import { z } from "zod";
import { randomBytes } from "crypto";
import { route } from "../http";
import { db } from "../db";
import { bad, HttpError } from "../errors";
import { checkPassword, createSession, devCode, hashPassword, issueCode, rateLimit, readToken, sessionCookie, sha, useCode } from "../auth";
import { notify, sendEmail, sendSms } from "../notify";
import { getSettings } from "../settings";

export const phone = z.string().trim().transform((v) => v.replace(/[\s()-]/g, "").replace(/^0/, "+254").replace(/^254/, "+254")).refine((v) => /^\+\d{9,15}$/.test(v), "Enter a valid phone number");
export const email = z.string().trim().toLowerCase().email("Enter a valid email");
export const password = z.string().min(8, "Use at least 8 characters").max(100).regex(/[a-zA-Z]/, "Include a letter").regex(/\d/, "Include a number");
export const referral = () => randomBytes(4).toString("hex").toUpperCase();

const withCookie = (data: object, token: string, req: Request) => Response.json(data, { headers: { "Set-Cookie": sessionCookie(token, req), "Cache-Control": "no-store" } });
const byIdentifier = (id: string) => {
  const v = id.trim().toLowerCase();
  return db.user.findFirst({ where: v.includes("@") ? { email: v } : { phone: phone.safeParse(v).data ?? v }, include: { role: true } });
};
export const home = (role: string) => (role === "CUSTOMER" ? "/account" : role === "DRIVER" ? "/driver" : ["SUPER_ADMIN", "BUSINESS_ADMIN", "BRANCH_MANAGER"].includes(role) ? "/admin" : "/staff");

async function sendCode(user: { id: string; email: string; phone: string }, purpose: string, channel: "email" | "phone") {
  const code = await issueCode(user.id, purpose);
  const s = await getSettings();
  const text = `${code} is your ${s.business.name} code. It expires in 15 minutes.`;
  const status = channel === "email" ? await sendEmail(user.email, `${s.business.name} code`, text) : await sendSms(user.phone, text);
  return { delivery: status, ...devCode(code) };
}

route("POST", "auth/register", {
  public: true,
  body: z.object({ fullName: z.string().trim().min(3, "Enter your full name").max(80), email, phone, password, referralCode: z.string().trim().max(20).optional() }),
}, async ({ body, ip, req }) => {
  await rateLimit(`register:${ip}`, 10, 3600);
  const referrer = body.referralCode ? await db.customerProfile.findUnique({ where: { referralCode: body.referralCode.toUpperCase() } }) : null;
  if (body.referralCode && !referrer) throw bad("That referral code does not exist");
  const role = await db.role.findUniqueOrThrow({ where: { code: "CUSTOMER" } });
  const user = await db.user.create({
    data: { fullName: body.fullName, email: body.email, phone: body.phone, passwordHash: await hashPassword(body.password), roleId: role.id, customerProfile: { create: { referralCode: referral(), referredById: referrer?.userId } }, loyalty: { create: {} } },
  });
  await notify(user.id, "ACCOUNT_CREATED", {}, "/account/profile");
  const sent = await sendCode(user, "VERIFY_email", "email");
  return withCookie({ ok: true, home: "/account", ...sent }, await createSession(user.id), req);
});

route("POST", "auth/login", { public: true, body: z.object({ identifier: z.string().min(3), password: z.string().min(1) }) }, async ({ body, ip, req }) => {
  await rateLimit(`login:${ip}`, 30, 900);
  await rateLimit(`login-id:${body.identifier.toLowerCase()}`, 10, 900);
  const user = await byIdentifier(body.identifier);
  const ok = user && (!user.lockedUntil || user.lockedUntil < new Date()) && (await checkPassword(body.password, user.passwordHash));
  if (!ok) {
    if (user) await db.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 }, ...(user.failedLogins >= 7 ? { lockedUntil: new Date(Date.now() + 15 * 60_000), failedLogins: 0 } : {}) } });
    throw new HttpError(401, "Incorrect email/phone or password");
  }
  if (user.status !== "ACTIVE") throw new HttpError(403, "This account is suspended. Please contact us.");
  await db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
  return withCookie({ ok: true, home: home(user.role.code) }, await createSession(user.id), req);
});

route("POST", "auth/logout", { public: true }, async ({ req }) => {
  const token = readToken(req.headers.get("cookie"));
  if (token) await db.session.deleteMany({ where: { id: sha(token) } });
  return withCookie({ ok: true }, "", req);
});

route("GET", "auth/me", { public: true }, ({ user }) => ({ user: user ? { id: user.id, fullName: user.fullName, email: user.email, phone: user.phone, type: user.type, role: user.role.name, roleCode: user.roleCode, perms: user.perms, emailVerified: !!user.emailVerifiedAt, phoneVerified: !!user.phoneVerifiedAt, notifyEmail: user.notifyEmail, notifySms: user.notifySms, notifyWhatsapp: user.notifyWhatsapp, referralCode: user.customerProfile?.referralCode, corporate: !!user.customerProfile?.corporateAccountId, home: home(user.roleCode) } : null }));

const channel = z.enum(["email", "phone"]);
route("POST", "auth/verify/send", { body: z.object({ channel }) }, async ({ user, body }) => {
  await rateLimit(`code:${user.id}`, 5, 900);
  return sendCode(user, `VERIFY_${body.channel}`, body.channel);
});
route("POST", "auth/verify", { body: z.object({ channel, code: z.string().length(6, "Enter the 6-digit code") }) }, async ({ user, body }) => {
  await useCode(user.id, `VERIFY_${body.channel}`, body.code);
  await db.user.update({ where: { id: user.id }, data: body.channel === "email" ? { emailVerifiedAt: new Date() } : { phoneVerifiedAt: new Date() } });
});

route("POST", "auth/forgot", { public: true, body: z.object({ identifier: z.string().min(3) }) }, async ({ body, ip }) => {
  await rateLimit(`forgot:${ip}`, 8, 900);
  const user = await byIdentifier(body.identifier);
  const sent = user ? await sendCode(user, "RESET", body.identifier.includes("@") ? "email" : "phone") : {};
  // Same response whether or not the account exists (the dev code is only present in development).
  return { message: "If that account exists, a code has been sent.", ...("devCode" in sent ? { devCode: sent.devCode } : {}) };
});
route("POST", "auth/reset", { public: true, body: z.object({ identifier: z.string(), code: z.string().length(6), password }) }, async ({ body, ip }) => {
  await rateLimit(`reset:${ip}`, 10, 900);
  const user = await byIdentifier(body.identifier);
  if (!user) throw bad("That code has expired. Request a new one.");
  await useCode(user.id, "RESET", body.code);
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.password), failedLogins: 0, lockedUntil: null } });
  await db.session.deleteMany({ where: { userId: user.id } });
});
route("POST", "auth/password", { body: z.object({ current: z.string(), password }) }, async ({ user, body, req }) => {
  await rateLimit(`pw:${user.id}`, 8, 900);
  const full = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  if (!(await checkPassword(body.current, full.passwordHash))) throw bad("Your current password is incorrect");
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.password) } });
  await db.session.deleteMany({ where: { userId: user.id } });
  return withCookie({ ok: true }, await createSession(user.id), req);
});
route("PUT", "auth/profile", { body: z.object({ fullName: z.string().trim().min(3).max(80), email, phone, notifyEmail: z.boolean(), notifySms: z.boolean(), notifyWhatsapp: z.boolean() }) }, async ({ user, body }) => {
  await db.user.update({ where: { id: user.id }, data: { ...body, ...(body.email !== user.email ? { emailVerifiedAt: null } : {}), ...(body.phone !== user.phone ? { phoneVerifiedAt: null } : {}) } });
});
