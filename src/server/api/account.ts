import { z } from "zod";
import { route, has } from "../http";
import { db, nextNumber } from "../db";
import { bad, forbidden, notFound } from "../errors";
import { rateLimit, AuthUser } from "../auth";
import { notifyStaff, notify } from "../notify";
import { publish } from "../realtime";
import { getSettings } from "../settings";
import { TICKET_CATEGORIES } from "@/lib/constants";
import { adjustOrder, adjustInput, cancelOrder, createOrder, customerDecision, orderInput } from "../services/orders";
import { bookingInput, cancelBooking, createBooking, reschedule } from "../services/bookings";
import { initiate, owing, verifyWithProvider } from "../services/payments";
import { LIVE } from "../services/delivery";
export { adjustOrder, adjustInput };

/* ---------- order & booking detail shared by customers and staff ---------- */
const assignmentsInclude = {
  orderBy: { createdAt: "desc" as const },
  include: { driver: { include: { user: { select: { fullName: true, phone: true } } } }, tracking: { orderBy: { createdAt: "desc" as const }, take: 1 } },
};

export async function orderDetail(id: string, user: AuthUser) {
  const o = await db.laundryOrder.findUnique({
    where: { id },
    include: {
      items: true, branch: { select: { name: true, phone: true, address: true } }, invoice: true,
      customer: { select: { id: true, fullName: true, phone: true, email: true } },
      history: { orderBy: { createdAt: "asc" } }, payments: { orderBy: { createdAt: "desc" } }, itemReports: true,
      pickups: { include: { assignments: assignmentsInclude } },
      deliveries: { include: { assignments: assignmentsInclude } },
    },
  });
  const owner = o?.customerId === user.id;
  const staff = !!o && user.type === "STAFF" && (has(user, "orders.view", "delivery.manage") || o.assignedStaffId === user.id);
  if (!o || (!owner && !staff)) throw notFound("Order not found");
  const jobs = [...o.pickups, ...o.deliveries].flatMap((r) => r.assignments.map((a) => ({ a, r }))).sort((x, y) => +y.a.createdAt - +x.a.createdAt);
  const assignments = jobs.filter(({ a }) => !["REASSIGNED", "CANCELLED"].includes(a.status)).map(({ a, r }) => {
    const live = LIVE.includes(a.status) && !(a.kind === "PICKUP" && a.status === "COLLECTED");
    return {
      id: a.id, kind: a.kind, status: a.status, etaAt: a.etaAt, etaSource: a.etaSource, completedAt: a.completedAt, proofMethod: a.proofMethod, failureReason: a.failureReason,
      driver: { name: a.driver.user.fullName, phone: a.driver.user.phone, plate: a.driver.vehiclePlate },
      destination: r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null,
      location: live && a.tracking[0] ? { lat: a.tracking[0].lat, lng: a.tracking[0].lng, at: a.tracking[0].createdAt } : null,
      // The handover code is shown to the customer only; drivers and staff never receive it.
      otp: owner && a.kind === "DELIVERY" && !["DELIVERED", "FAILED"].includes(a.status) ? a.otp : undefined,
      proofUrl: a.proofFileId ? `/api/files/${a.proofFileId}` : null, signature: a.signature,
    };
  });
  const users = await db.user.findMany({ where: { id: { in: [o.assignedStaffId, ...o.history.map((h) => h.userId)].filter(Boolean) as string[] } }, select: { id: true, fullName: true } });
  const name = (uid: string | null) => users.find((u) => u.id === uid)?.fullName;
  const { pickups: _p, deliveries: _d, internalNotes, inspectionNotes, itemReports, history, payments, customer, ...rest } = o;
  return {
    ...rest, assignments,
    history: history.map((h) => ({ status: h.status, note: h.note, createdAt: h.createdAt, by: owner ? undefined : name(h.userId!) })),
    payments: payments.map((p) => ({ id: p.id, reference: p.reference, method: p.method, status: p.status, amountCents: p.amountCents, refundedCents: p.refundedCents, receipt: p.receipt, createdAt: p.createdAt, failureReason: p.failureReason })),
    ...(staff ? { internalNotes, inspectionNotes, itemReports, customer, assignedStaffName: name(o.assignedStaffId) } : {}),
  };
}

export async function bookingDetail(id: string, user: AuthUser) {
  const b = await db.carWashBooking.findUnique({ where: { id }, include: { branch: { select: { name: true, phone: true, address: true } }, invoice: true, slot: { include: { bay: true } }, history: { orderBy: { createdAt: "asc" } }, payments: { orderBy: { createdAt: "desc" } }, customer: { select: { id: true, fullName: true, phone: true, email: true } } } });
  const owner = b?.customerId === user.id;
  const staff = !!b && user.type === "STAFF" && (has(user, "carwash.view") || b.assignedStaffId === user.id);
  if (!b || (!owner && !staff)) throw notFound("Booking not found");
  const attendant = b.assignedStaffId ? await db.user.findUnique({ where: { id: b.assignedStaffId }, select: { fullName: true } }) : null;
  const { inspectionNotes, customer, payments, history, slot, ...rest } = b;
  return {
    ...rest, bay: slot?.bay.name, attendant: attendant?.fullName,
    history: history.map((h) => ({ status: h.status, note: h.note, createdAt: h.createdAt })),
    payments: payments.map((p) => ({ id: p.id, reference: p.reference, method: p.method, status: p.status, amountCents: p.amountCents, refundedCents: p.refundedCents, receipt: p.receipt, createdAt: p.createdAt, failureReason: p.failureReason })),
    ...(staff ? { inspectionNotes, customer } : {}),
  };
}

route("GET", "orders/:id", {}, ({ params, user }) => orderDetail(params.id, user));
route("GET", "bookings/:id", {}, ({ params, user }) => bookingDetail(params.id, user));

/* ---------- customer ---------- */
const mine = { customer: true } as const;

route("GET", "account/dashboard", mine, async ({ user }) => {
  const [orders, bookings, payments, unpaidO, unpaidB, upcoming, deliveries] = await Promise.all([
    db.laundryOrder.findMany({ where: { customerId: user.id }, select: { status: true } }),
    db.carWashBooking.findMany({ where: { customerId: user.id }, select: { status: true } }),
    db.payment.findMany({ where: { customerId: user.id }, orderBy: { createdAt: "desc" }, take: 5 }),
    db.laundryOrder.findMany({ where: { customerId: user.id, paymentStatus: { in: ["UNPAID", "PARTIAL"] }, status: { not: "CANCELLED" } }, select: { totalCents: true, paidCents: true } }),
    db.carWashBooking.findMany({ where: { customerId: user.id, paymentStatus: { in: ["UNPAID", "PARTIAL"] }, status: { not: "CANCELLED" } }, select: { totalCents: true, paidCents: true } }),
    db.carWashBooking.findMany({ where: { customerId: user.id, startsAt: { gte: new Date() }, status: { in: ["BOOKED", "CONFIRMED"] } }, orderBy: { startsAt: "asc" }, take: 5 }),
    db.laundryOrder.findMany({ where: { customerId: user.id, fulfilment: "DELIVERY", status: { notIn: ["COMPLETED", "CANCELLED", "DELIVERED"] } }, orderBy: { createdAt: "desc" }, take: 5 }),
  ]);
  const all = [...orders, ...bookings];
  const closed = ["COMPLETED", "CANCELLED", "NO_SHOW", "DELIVERED"];
  return {
    total: all.length, active: all.filter((x) => !closed.includes(x.status)).length, completed: all.filter((x) => ["COMPLETED", "DELIVERED"].includes(x.status)).length,
    pendingCents: [...unpaidO, ...unpaidB].reduce((n, x) => n + x.totalCents - x.paidCents, 0), upcoming, deliveries, payments,
  };
});

route("GET", "account/orders", mine, ({ user }) => db.laundryOrder.findMany({ where: { customerId: user.id }, orderBy: { createdAt: "desc" }, include: { items: true } }));
route("POST", "account/orders", { ...mine, body: orderInput }, async ({ user, body }) => {
  await rateLimit(`order:${user.id}`, 30, 3600);
  const o = await createOrder(user.id, body, user);
  return { id: o.id, number: o.number, totalCents: o.totalCents };
});
route("POST", "orders/:id/cancel", { body: z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) }) }, async ({ params, user, body }) => { await cancelOrder(params.id, user, body.reason); });
route("POST", "account/orders/:id/decision", { ...mine, body: z.object({ approve: z.boolean() }) }, async ({ params, user, body }) => { await customerDecision(params.id, user, body.approve); });

route("GET", "account/bookings", mine, ({ user }) => db.carWashBooking.findMany({ where: { customerId: user.id }, orderBy: { startsAt: "desc" } }));
route("POST", "account/bookings", { ...mine, body: bookingInput }, async ({ user, body }) => {
  await rateLimit(`booking:${user.id}`, 30, 3600);
  const b = await createBooking(user.id, body, user);
  return { id: b.id, number: b.number, totalCents: b.totalCents };
});
route("POST", "bookings/:id/reschedule", { body: z.object({ startsAt: z.coerce.date() }) }, async ({ params, user, body }) => { await reschedule(params.id, body.startsAt, user); });
route("POST", "bookings/:id/cancel", { body: z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) }) }, async ({ params, user, body }) => { await cancelBooking(params.id, user, body.reason); });

/* ---------- payments ---------- */
const target = { orderId: z.string().optional(), bookingId: z.string().optional(), membershipId: z.string().optional(), invoiceId: z.string().optional() };
route("POST", "payments", { body: z.object({ ...target, method: z.string(), amount: z.coerce.number().positive().optional(), phone: z.string().optional(), receipt: z.string().max(30).optional() }) }, async ({ user, body }) => {
  await rateLimit(`pay:${user.id}`, 30, 600);
  const { method, amount, phone, receipt, ...t } = body;
  if (Object.values(t).filter(Boolean).length !== 1) throw bad("Choose exactly one thing to pay for");
  return initiate(user, t, method, { amountCents: amount ? Math.round(amount * 100) : undefined, phone, receipt });
});
route("POST", "payments/:id/check", {}, async ({ params, user }) => {
  const p = await db.payment.findUnique({ where: { id: params.id } });
  if (!p || (p.customerId !== user.id && !has(user, "payments.record"))) throw notFound();
  await rateLimit(`check:${p.id}`, 20, 300);
  if (p.status === "PENDING") await verifyWithProvider(p);
  const now = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
  return { status: now.status, failureReason: now.failureReason };
});
route("GET", "account/payments", mine, async ({ user }) => ({
  payments: await db.payment.findMany({ where: { customerId: user.id }, orderBy: { createdAt: "desc" }, include: { order: { select: { number: true } }, booking: { select: { number: true } } } }),
  invoices: await db.invoice.findMany({ where: { OR: [{ order: { customerId: user.id } }, { booking: { customerId: user.id } }, ...(user.customerProfile?.corporateAccountId ? [{ corporateAccountId: user.customerProfile.corporateAccountId, periodStart: { not: null } }] : [])] }, orderBy: { createdAt: "desc" }, include: { order: { select: { number: true } }, booking: { select: { number: true } } } }),
}));

/* ---------- addresses, vehicles, favourites ---------- */
const address = z.object({ label: z.string().trim().min(2, "Name this address").max(40), line: z.string().trim().min(5, "Enter the address").max(200), instructions: z.string().max(300).default(""), lat: z.number().min(-90).max(90).nullable().optional(), lng: z.number().min(-180).max(180).nullable().optional() });
const vehicle = z.object({ registration: z.string().trim().min(3).max(15).transform((v) => v.toUpperCase()), make: z.string().trim().min(1).max(40), model: z.string().trim().min(1).max(40), year: z.coerce.number().int().min(1950).max(2100).nullable().optional(), categoryId: z.string().min(1, "Choose a category"), color: z.string().max(30).default(""), notes: z.string().max(300).default("") });
for (const [path, table, schema] of [["account/addresses", "customerAddress", address], ["account/vehicles", "customerVehicle", vehicle]] as const) {
  const t = () => db[table] as any;
  route("GET", path, mine, ({ user }) => t().findMany({ where: { userId: user.id } }));
  route("POST", path, { ...mine, body: schema }, ({ user, body }) => t().create({ data: { ...(body as object), userId: user.id } }));
  route("PUT", `${path}/:id`, { ...mine, body: schema }, async ({ user, body, params }) => { if (!(await t().updateMany({ where: { id: params.id, userId: user.id }, data: body })).count) throw notFound(); });
  route("DELETE", `${path}/:id`, mine, async ({ user, params }) => { if (!(await t().deleteMany({ where: { id: params.id, userId: user.id } })).count) throw notFound(); });
}
route("GET", "account/favorites", mine, async ({ user }) => (await db.favorite.findMany({ where: { userId: user.id } })).map((f) => f.serviceId));
route("POST", "account/favorites", { ...mine, body: z.object({ serviceId: z.string() }) }, async ({ user, body }) => {
  const key = { userId_serviceId: { userId: user.id, serviceId: body.serviceId } };
  if (await db.favorite.findUnique({ where: key })) { await db.favorite.delete({ where: key }); return { favorite: false }; }
  await db.favorite.create({ data: { userId: user.id, serviceId: body.serviceId } });
  return { favorite: true };
});

/* ---------- notifications ---------- */
route("GET", "notifications", {}, async ({ user }) => ({
  unread: await db.notification.count({ where: { userId: user.id, readAt: null } }),
  items: await db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 60 }),
}));
route("POST", "notifications/read", { body: z.object({ id: z.string().optional() }) }, async ({ user, body }) => {
  await db.notification.updateMany({ where: { userId: user.id, readAt: null, ...(body.id ? { id: body.id } : {}) }, data: { readAt: new Date() } });
  await publish({ topic: "notifications", users: [user.id] });
});

/* ---------- rewards, subscriptions, recurring ---------- */
route("GET", "account/rewards", mine, async ({ user }) => ({
  account: await db.loyaltyAccount.findUnique({ where: { userId: user.id }, include: { transactions: { orderBy: { createdAt: "desc" }, take: 50 } } }),
  memberships: await db.membership.findMany({ where: { userId: user.id }, include: { package: true }, orderBy: { createdAt: "desc" } }),
  referralCode: user.customerProfile?.referralCode, settings: (await getSettings()).loyalty,
}));
route("POST", "account/memberships", { ...mine, body: z.object({ packageId: z.string() }) }, async ({ user, body }) => {
  const p = await db.package.findFirst({ where: { id: body.packageId, active: true } });
  if (!p) throw notFound("Package not available");
  const existing = await db.membership.findFirst({ where: { userId: user.id, packageId: p.id, status: "PENDING" } });
  return existing ?? db.membership.create({ data: { userId: user.id, packageId: p.id } });
});
route("GET", "account/recurring", mine, ({ user }) => db.recurringOrder.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } }));
route("POST", "account/recurring", { ...mine, body: z.object({ orderId: z.string(), intervalDays: z.coerce.number().int().min(3).max(90), firstPickup: z.coerce.date() }) }, async ({ user, body }) => {
  const o = await db.laundryOrder.findFirst({ where: { id: body.orderId, customerId: user.id }, include: { items: true } });
  if (!o) throw notFound("Order not found");
  if (o.pickupType !== "PICKUP") throw bad("Recurring orders need a pickup");
  if (body.firstPickup < new Date()) throw bad("Choose a future date");
  const addresses = await db.customerAddress.findMany({ where: { userId: user.id } });
  const match = (text: string) => addresses.find((a) => text.startsWith(a.line))?.id;
  const template = {
    branchId: o.branchId, items: o.items.filter((i) => i.priceId && i.qty > 0).map((i) => ({ priceId: i.priceId, qty: i.qty })), addonIds: (o.addons as { id: string }[]).map((a) => a.id),
    notes: o.notes, pickupType: o.pickupType, fulfilment: o.fulfilment, pickupAddressId: match(o.pickupAddress), deliveryAddressId: match(o.deliveryAddress),
    paymentMethod: o.paymentMethod,
  };
  return db.recurringOrder.create({ data: { userId: user.id, template, intervalDays: body.intervalDays, nextRunAt: body.firstPickup } });
});
route("POST", "account/recurring/:id/toggle", mine, async ({ user, params }) => {
  const r = await db.recurringOrder.findFirst({ where: { id: params.id, userId: user.id } });
  if (!r) throw notFound();
  await db.recurringOrder.update({ where: { id: r.id }, data: { active: !r.active, lastError: null } });
});

route("POST", "account/reviews", { ...mine, body: z.object({ orderId: z.string().optional(), bookingId: z.string().optional(), rating: z.coerce.number().int().min(1).max(5), comment: z.string().trim().min(3, "Add a short comment").max(600) }) }, async ({ user, body }) => {
  const o = body.orderId ? await db.laundryOrder.findFirst({ where: { id: body.orderId, customerId: user.id, status: { in: ["DELIVERED", "COMPLETED"] } }, include: { items: true } }) : null;
  const b = body.bookingId ? await db.carWashBooking.findFirst({ where: { id: body.bookingId, customerId: user.id, status: "COMPLETED" } }) : null;
  if (!o && !b) throw bad("You can review a service once it is completed");
  await db.review.create({ data: { userId: user.id, serviceId: o?.items[0]?.serviceId ?? b?.serviceId, reference: (o ?? b)!.number, rating: body.rating, comment: body.comment } });
  await notifyStaff("content.manage", "NEW_REVIEW", `New review for ${(o ?? b)!.number}`, "/admin/website");
});

/* ---------- support ---------- */
const canSupport = (u: AuthUser) => has(u, "support.manage");
route("GET", "tickets", {}, ({ user }) => db.supportTicket.findMany({ where: canSupport(user) ? {} : { customerId: user.id }, orderBy: { updatedAt: "desc" }, include: { customer: { select: { fullName: true } } }, take: 200 }));
route("POST", "tickets", { customer: true, body: z.object({ category: z.string().refine((c) => TICKET_CATEGORIES.includes(c), "Choose a category"), subject: z.string().trim().min(4, "Add a subject").max(120), message: z.string().trim().min(5, "Describe the issue").max(3000), orderRef: z.string().max(30).default("") }) }, async ({ user, body }) => {
  await rateLimit(`ticket:${user.id}`, 10, 3600);
  const t = await db.$transaction(async (tx) => tx.supportTicket.create({ data: { number: await nextNumber(tx, "TK"), customerId: user.id, category: body.category, subject: body.subject, orderRef: body.orderRef, priority: ["Missing garment", "Damaged item"].includes(body.category) ? "HIGH" : "NORMAL", messages: { create: { userId: user.id, author: user.fullName, body: body.message } } } }));
  await notifyStaff("support.manage", "NEW_TICKET", `${t.number}: ${t.subject}`, `/admin/support/${t.id}`);
  return t;
});
route("GET", "tickets/:id", {}, async ({ user, params }) => {
  const t = await db.supportTicket.findUnique({ where: { id: params.id }, include: { messages: { orderBy: { createdAt: "asc" } }, customer: { select: { fullName: true, phone: true, email: true } } } });
  if (!t || (t.customerId !== user.id && !canSupport(user))) throw notFound();
  return t;
});
route("POST", "tickets/:id/reply", { body: z.object({ message: z.string().trim().min(1).max(3000) }) }, async ({ user, params, body }) => {
  const t = await db.supportTicket.findUnique({ where: { id: params.id } });
  if (!t || (t.customerId !== user.id && !canSupport(user))) throw notFound();
  const staff = t.customerId !== user.id;
  await db.ticketMessage.create({ data: { ticketId: t.id, userId: user.id, author: user.fullName, body: body.message } });
  await db.supportTicket.update({ where: { id: t.id }, data: { status: staff ? "AWAITING_CUSTOMER" : "OPEN" } });
  if (staff) await notify(t.customerId, "STATUS_UPDATE", { number: t.number, status: "replied" }, `/account/support/${t.id}`);
  await publish({ topic: "tickets", id: t.id, users: [t.customerId, t.assignedToId], perms: ["support.manage"] });
});
route("PUT", "tickets/:id", { perm: "support.manage", body: z.object({ status: z.enum(["OPEN", "IN_PROGRESS", "AWAITING_CUSTOMER", "RESOLVED", "CLOSED"]), priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]), assignedToId: z.string().nullable().optional(), resolution: z.string().max(2000).default("") }) }, async ({ params, body }) => {
  if (body.assignedToId && !(await db.user.findFirst({ where: { id: body.assignedToId, type: "STAFF" } }))) throw forbidden();
  const t = await db.supportTicket.update({ where: { id: params.id }, data: { ...body, assignedToId: body.assignedToId || null } });
  await publish({ topic: "tickets", id: t.id, users: [t.customerId], perms: ["support.manage"] });
});
export { owing };
