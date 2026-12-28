import { createHash, randomBytes, randomInt } from "crypto";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { HttpError, bad } from "./errors";

export const COOKIE = "sid";
const DAYS = 14;
export const sha = (v: string) => createHash("sha256").update(v).digest("hex");
export const hashPassword = (p: string) => bcrypt.hash(p, 11);
export const checkPassword = (p: string, h: string) => bcrypt.compare(p, h);

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  await db.session.create({ data: { id: sha(token), userId, expiresAt: new Date(Date.now() + DAYS * 864e5) } });
  return token;
}
export function sessionCookie(token: string, req: Request) {
  const https = (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol).startsWith("https");
  const age = token ? DAYS * 86400 : 0;
  // SameSite=None only when explicitly needed for iframe embedding (CSRF is enforced by a required custom header).
  const site = https && process.env.EMBEDDED_COOKIES === "true" ? "None; Partitioned" : "Lax";
  return `${COOKIE}=${token}; Path=/; HttpOnly; Max-Age=${age}; SameSite=${site}${https ? "; Secure" : ""}`;
}
export function readToken(cookieHeader: string | null) {
  return cookieHeader?.split(/;\s*/).find((c) => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1) || null;
}
export async function userFromToken(token: string | null) {
  if (!token) return null;
  const s = await db.session.findUnique({
    where: { id: sha(token) },
    include: { user: { include: { role: { include: { permissions: true } }, employeeProfile: true, customerProfile: true } } },
  });
  if (!s || s.expiresAt < new Date() || s.user.status !== "ACTIVE") return null;
  const { passwordHash: _, ...u } = s.user;
  return { ...u, roleCode: u.role.code, perms: u.role.permissions.map((p) => p.code), branchId: u.employeeProfile?.branchId ?? null };
}
export type AuthUser = NonNullable<Awaited<ReturnType<typeof userFromToken>>>;

export async function rateLimit(key: string, max: number, seconds: number) {
  if (process.env.DISABLE_RATE_LIMIT === "true" && process.env.NODE_ENV !== "production") return;
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO rate_limits (key, count, "resetAt") VALUES (${key}, 1, (now() at time zone 'utc') + make_interval(secs => ${seconds}))
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits."resetAt" < (now() at time zone 'utc') THEN 1 ELSE rate_limits.count + 1 END,
      "resetAt" = CASE WHEN rate_limits."resetAt" < (now() at time zone 'utc') THEN EXCLUDED."resetAt" ELSE rate_limits."resetAt" END
    RETURNING count`;
  if (rows[0].count > max) throw new HttpError(429, "Too many attempts. Please wait and try again.");
}

/** One-time codes for email/phone verification and password reset. */
export async function issueCode(userId: string, purpose: string) {
  const code = String(randomInt(100000, 1000000));
  await db.authToken.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: new Date() } });
  await db.authToken.create({ data: { userId, purpose, hash: sha(code), expiresAt: new Date(Date.now() + 15 * 60_000) } });
  return code;
}
export async function useCode(userId: string, purpose: string, code: string) {
  const t = await db.authToken.findFirst({ where: { userId, purpose, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
  if (!t || t.attempts >= 5) throw bad("That code has expired. Request a new one.");
  if (t.hash !== sha(code)) {
    await db.authToken.update({ where: { id: t.id }, data: { attempts: { increment: 1 } } });
    throw bad("Incorrect code");
  }
  await db.authToken.update({ where: { id: t.id }, data: { usedAt: new Date() } });
}
// Never on a public HTTPS deployment, even if the flag is left on by mistake.
export const devCode = (code: string) => (process.env.EXPOSE_DEV_CODES === "true" && !process.env.APP_URL?.startsWith("https://") ? { devCode: code } : {});
