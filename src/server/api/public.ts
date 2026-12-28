import { z } from "zod";
import { route, has } from "../http";
import { db } from "../db";
import { bad, forbidden, notFound } from "../errors";
import { rateLimit } from "../auth";
import { getSettings } from "../settings";
import { notifyStaff } from "../notify";
import { providers } from "../services/payments";
import { quoteLaundry } from "../services/pricing";
import { availability, quoteBooking } from "../services/bookings";
import { catalog } from "../services/catalog";
import { email } from "./auth";

route("GET", "public/catalog", { public: true }, async () => ({ ...(await catalog()), providers: providers() }));

route("POST", "public/quote", { public: true }, async ({ body, user, ip }) => {
  await rateLimit(`quote:${ip}`, 300, 300);
  const uid = user?.type === "CUSTOMER" ? user.id : undefined;
  if (body.serviceId) { const { service: _, ...q } = await quoteBooking(body, uid, body.branchId); return q; }
  return quoteLaundry({ ...body, items: (body.items ?? []).map((i: any) => ({ priceId: String(i.priceId), qty: Number(i.qty) })) }, uid, body.branchId);
});

route("GET", "public/availability", { public: true }, async ({ query }) => {
  const addons = (query.get("addonIds") || "").split(",").filter(Boolean);
  const service = await db.service.findFirst({ where: { id: query.get("serviceId") ?? "", kind: "CARWASH", active: true } });
  if (!service) throw bad("Choose a service");
  const extra = await db.serviceAddon.aggregate({ where: { id: { in: addons } }, _sum: { minutes: true } });
  return availability(query.get("branchId") ?? "", query.get("date") ?? "", service.durationMinutes + (extra._sum.minutes ?? 0), query.get("booking") || undefined);
});

route("POST", "public/contact", { public: true, body: z.object({ name: z.string().trim().min(2, "Enter your name").max(80), email, phone: z.string().max(20).default(""), message: z.string().trim().min(10, "Tell us a little more").max(2000) }) }, async ({ body, ip }) => {
  await rateLimit(`contact:${ip}`, 5, 3600);
  await db.contactMessage.create({ data: body });
  await notifyStaff("support.manage", "CONTACT_MESSAGE", `Website message from ${body.name}`, "/admin/support");
});
route("POST", "public/newsletter", { public: true, body: z.object({ email }) }, async ({ body, ip }) => {
  await rateLimit(`news:${ip}`, 5, 3600);
  await db.newsletterSubscriber.upsert({ where: { email: body.email }, update: {}, create: body });
});

/** Guest tracking: number + phone, returns progress only (no personal details). */
route("POST", "public/track", { public: true, body: z.object({ number: z.string().trim().toUpperCase(), phone: z.string().min(9, "Enter the phone number on the order") }) }, async ({ body, ip }) => {
  await rateLimit(`track:${ip}`, 20, 600);
  const tail = body.phone.replace(/\D/g, "").slice(-9);
  const o = await db.laundryOrder.findFirst({ where: { number: body.number, customer: { phone: { endsWith: tail } } }, include: { history: { orderBy: { createdAt: "asc" } } } });
  if (o) return { kind: "Laundry", number: o.number, status: o.status, workflow: o.workflow, history: o.history.map((h) => ({ status: h.status, createdAt: h.createdAt })), estimatedReadyAt: o.estimatedReadyAt, deliveryAt: o.deliveryAt };
  const b = await db.carWashBooking.findFirst({ where: { number: body.number, customer: { phone: { endsWith: tail } } }, include: { history: { orderBy: { createdAt: "asc" } } } });
  if (b) return { kind: "Car wash", number: b.number, status: b.status, workflow: ["BOOKED", "CONFIRMED", "CHECKED_IN", "IN_PROGRESS", "QUALITY_CHECK", "COMPLETED"], history: b.history.map((h) => ({ status: h.status, createdAt: h.createdAt })), startsAt: b.startsAt };
  throw notFound("No order matches that number and phone");
});

route("GET", "files/:id", { public: true }, async ({ params, user }) => {
  const file = await db.storedFile.findUnique({ where: { id: params.id } });
  if (!file) throw notFound();
  if (!file.isPublic && file.ownerId !== user?.id && !(user && has(user, "delivery.manage", "orders.manage"))) {
    const proof = user && (await db.driverAssignment.findFirst({ where: { proofFileId: file.id, deliveryRequest: { order: { customerId: user.id } } } }));
    if (!proof) throw forbidden();
  }
  return new Response(new Uint8Array(file.data), { headers: { "Content-Type": file.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": file.isPublic ? "public, max-age=86400" : "private, no-store" } });
});

const MAGIC: [string, number[]][] = [["image/png", [0x89, 0x50, 0x4e, 0x47]], ["image/jpeg", [0xff, 0xd8, 0xff]], ["image/webp", [0x52, 0x49, 0x46, 0x46]]];
route("POST", "files", { body: z.object({ data: z.string(), public: z.boolean().default(false) }) }, async ({ body, user }) => {
  await rateLimit(`upload:${user.id}`, 60, 3600);
  const bytes = Buffer.from(body.data.replace(/^data:[^,]+,/, ""), "base64");
  // Type is decided by the file's bytes, never by what the client claims. SVG is rejected (scriptable).
  const mime = MAGIC.find(([, sig]) => sig.every((b, i) => bytes[i] === b))?.[0];
  if (!mime) throw bad("Upload a PNG, JPEG or WebP image");
  if (bytes.length > 2_000_000) throw bad("Images must be under 2 MB");
  if (body.public && !has(user, "settings.manage", "services.manage", "content.manage")) throw forbidden();
  const f = await db.storedFile.create({ data: { mime, data: bytes, size: bytes.length, ownerId: user.id, isPublic: body.public } });
  return { id: f.id, url: `/api/files/${f.id}` };
});

route("GET", "public/settings", { public: true }, async () => { const s = await getSettings(); return { business: s.business, locale: s.locale }; });
