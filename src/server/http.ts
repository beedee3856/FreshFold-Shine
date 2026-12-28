import { Prisma } from "@prisma/client";
import { ZodError, ZodTypeAny, z } from "zod";
import { AuthUser, readToken, userFromToken } from "./auth";
import { HttpError, forbidden } from "./errors";
import { db } from "./db";

export type Ctx<B = any> = { req: Request; user: AuthUser; params: Record<string, string>; query: URLSearchParams; body: B; ip: string };
type Opts<S extends ZodTypeAny> = {
  public?: boolean;
  /** Any one of these permissions grants access. */
  perm?: string | string[];
  customer?: boolean;
  body?: S;
  /** External provider callbacks: no CSRF header, raw body. */
  webhook?: boolean;
};
type Route = { method: string; parts: string[]; opts: Opts<any>; fn: (c: Ctx) => unknown };
const routes: Route[] = [];
export function route<S extends ZodTypeAny = ZodTypeAny>(method: string, path: string, opts: Opts<S>, fn: (c: Ctx<z.infer<S>>) => unknown) {
  routes.push({ method, parts: path.split("/").filter(Boolean), opts, fn: fn as any });
}

export const has = (u: AuthUser, ...p: string[]) => p.some((x) => u.perms.includes(x));
/** Staff without "branches.all" are confined to their own branch. */
export const branchScope = (u: AuthUser) => (has(u, "branches.all") || !u.branchId ? {} : { branchId: u.branchId });

export async function audit(user: AuthUser | null, action: string, entity: string, entityId: string, data: object = {}) {
  await db.auditLog.create({ data: { userId: user?.id, actor: user?.fullName ?? "system", action, entity, entityId, data: JSON.parse(JSON.stringify(data)) } });
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

export async function handle(req: Request, segments: string[]) {
  try {
    let params: Record<string, string> = {};
    const match = routes.find((r) => {
      if (r.method !== req.method || r.parts.length !== segments.length) return false;
      const p: Record<string, string> = {};
      const ok = r.parts.every((part, i) => (part.startsWith(":") ? ((p[part.slice(1)] = segments[i]), true) : part === segments[i]));
      if (ok) params = p;
      return ok;
    });
    if (!match) return json({ error: "Not found" }, 404);
    const { opts } = match;
    const mutating = req.method !== "GET";
    // CSRF: browsers cannot send a custom header cross-origin without a preflight, which we never approve.
    if (mutating && !opts.webhook && req.headers.get("x-app") !== "1") throw forbidden("Request blocked");

    const user = await userFromToken(readToken(req.headers.get("cookie")));
    if (!opts.public && !opts.webhook) {
      if (!user) throw new HttpError(401, "Please sign in to continue");
      if (opts.perm && !has(user, ...[opts.perm].flat())) throw forbidden();
      if (opts.customer && user.type !== "CUSTOMER") throw forbidden("This action is for customer accounts");
    }
    let body: any = {};
    if (mutating && !opts.webhook) {
      const text = await req.text();
      // Only image uploads need a large body; keeping the rest small bounds the work done by validation.
      if (text.length > (segments.join("/") === "files" ? 3_000_000 : 200_000)) throw new HttpError(413, "Request is too large");
      try { body = text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, "Invalid JSON"); }
    }
    if (opts.body) body = opts.body.parse(body);
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
    const out = await match.fn({ req, user: user!, params, query: new URL(req.url).searchParams, body, ip });
    return out instanceof Response ? out : json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, fields: e.fields }, e.status);
    if (e instanceof ZodError) {
      const fields = Object.fromEntries(e.issues.map((i) => [i.path.join("."), i.message]));
      return json({ error: e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "), fields }, 422);
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === "P2002") return json({ error: `That ${(e.meta?.target as string[])?.join(", ") ?? "value"} is already in use` }, 409);
      if (e.code === "P2025") return json({ error: "Record not found" }, 404);
      if (e.code === "P2003") return json({ error: "This record is linked to other data. Deactivate it instead." }, 409);
    }
    if (String((e as Error).message).includes("booking_slot_no_overlap")) return json({ error: "That time slot was just taken. Please choose another." }, 409);
    console.error(e);
    return json({ error: "Something went wrong on our side. Please try again." }, 500);
  }
}
