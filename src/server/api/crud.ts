import { z, ZodTypeAny } from "zod";
import { route, audit, has } from "../http";
import { db } from "../db";
import { forbidden, notFound } from "../errors";
import { Field, RESOURCES } from "@/lib/resources";
import { clearSettingsCache } from "../settings";

function zodFor(f: Field): ZodTypeAny {
  const empty = (v: unknown) => (v === "" || v === undefined ? null : v);
  let s: ZodTypeAny;
  switch (f.type) {
    case "int": case "money": s = z.coerce.number().int().min(0).max(2_000_000_000); break;
    case "float": s = z.coerce.number(); break;
    case "bool": return z.boolean().optional();
    case "date": s = z.coerce.date(); break;
    case "list": case "stages": return z.array(z.string().max(100)).default([]);
    case "days": return z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5, 6]);
    case "select": s = z.enum(f.options as [string, ...string[]]); break;
    default: s = z.string().trim().max(3000);
  }
  if (f.required) return f.type === "text" || f.type === "textarea" || f.type === "ref" ? z.string().trim().min(1, `${f.label} is required`).max(3000) : z.preprocess((v) => (v === "" || v === null ? undefined : v), s);
  if (f.type === "text" || f.type === "textarea" || f.type === "image") return s.optional();
  if (["int", "money", "date", "float", "ref", "select"].includes(f.type)) {
    // Optional numbers left blank fall back to the column default / NULL.
    return z.preprocess(empty, s.nullable()).optional();
  }
  return s.optional();
}
const NULLABLE = new Set(["vehicleCategoryId", "branchId", "serviceId", "supplierId", "startsAt", "endsAt", "usageLimit", "nextServiceAt", "lat", "lng"]);

for (const [name, r] of Object.entries(RESOURCES)) {
  const shape = Object.fromEntries(r.fields.map((f) => [f.name, zodFor(f)]));
  const schema = z.object(shape).transform((d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => v !== undefined && (v !== null || NULLABLE.has(k)))));
  const table = () => (db as any)[r.model];
  const composite = r.model === "branchService";
  const where = (id: string) => {
    if (!composite) return { id };
    const [branchId, serviceId] = id.split("~");
    return { branchId_serviceId: { branchId, serviceId } };
  };
  route("GET", `admin/r/${name}`, {}, async ({ user }) => {
    // Lists are readable by anyone allowed into the back office (needed for dropdowns); writes are gated.
    if (user.type !== "STAFF" || !has(user, "dashboard.view", r.perm)) throw forbidden();
    const rows = await table().findMany({ orderBy: r.order, take: 1000 });
    return composite ? rows.map((x: any) => ({ ...x, id: `${x.branchId}~${x.serviceId}` })) : rows;
  });
  const after = async (user: any, action: string, id: string, data: object) => { clearSettingsCache(); await audit(user, `${name}.${action}`, r.model, id, data); };
  route("POST", `admin/r/${name}`, { perm: r.perm, body: schema }, async ({ body, user }) => {
    const row = await table().create({ data: { ...body, ...(r.model === "expense" ? { recordedById: user.id } : {}) } });
    await after(user, "create", row.id ?? "", body);
    return row;
  });
  route("PUT", `admin/r/${name}/:id`, { perm: r.perm, body: schema }, async ({ body, params, user }) => {
    const row = await table().update({ where: where(params.id), data: body });
    await after(user, "update", params.id, body);
    return row;
  });
  route("DELETE", `admin/r/${name}/:id`, { perm: r.perm }, async ({ params, user }) => {
    const res = await table().delete({ where: where(params.id) });
    if (!res) throw notFound();
    await after(user, "delete", params.id, res);
  });
}
