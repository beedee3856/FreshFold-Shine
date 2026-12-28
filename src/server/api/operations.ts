import { z } from "zod";
import { route, has, audit, branchScope } from "../http";
import { db } from "../db";
import { bad, forbidden, notFound } from "../errors";
import { adjustInput, adjustOrder, changeStatus, createOrder, orderInput, publishOrder } from "../services/orders";
import { assignAttendant, bookingInput, bookingStatus, createBooking, publishBooking } from "../services/bookings";
import { assignDriver, driverUpdate, nextSteps, recordLocation, OPEN, LIVE } from "../services/delivery";
import { zoned } from "@/lib/format";
import { getSettings } from "../settings";
import { notify } from "../notify";

const customerName = { select: { fullName: true, phone: true } };

/* ---------- staff: laundry ---------- */
route("GET", "staff/orders", { perm: ["orders.view", "tasks.view"] }, ({ user, query }) => {
  const q = query.get("q")?.trim(), status = query.get("status"), branch = query.get("branchId");
  const all = has(user, "orders.view");
  return db.laundryOrder.findMany({
    where: {
      ...branchScope(user), ...(all ? {} : { assignedStaffId: user.id }), ...(branch && has(user, "branches.all") ? { branchId: branch } : {}),
      ...(status === "ACTIVE" ? { status: { notIn: ["COMPLETED", "CANCELLED"] } } : status ? { status } : {}),
      ...(q ? { OR: [{ number: { contains: q.toUpperCase() } }, { customer: { fullName: { contains: q, mode: "insensitive" as const } } }, { customer: { phone: { contains: q } } }] } : {}),
    },
    include: { customer: customerName, branch: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 300,
  });
});
/** Barcode / QR scanning: the label encodes the order number. */
route("GET", "staff/scan", { perm: ["orders.view", "tasks.view"] }, async ({ user, query }) => {
  const number = (query.get("code") ?? "").trim().toUpperCase().split("/").pop()!;
  const o = await db.laundryOrder.findFirst({ where: { number, ...branchScope(user), ...(has(user, "orders.view") ? {} : { assignedStaffId: user.id }) } });
  if (!o) throw notFound("No order assigned to you matches that code");
  await audit(user, "order.scan", "LaundryOrder", o.id, { status: o.status });
  return { id: o.id };
});

async function inBranch(table: "laundryOrder" | "carWashBooking", id: string, user: any) {
  const row = await (db[table] as any).findFirst({ where: { id, ...branchScope(user) } });
  if (!row) throw notFound();
  return row;
}
route("POST", "staff/orders", { perm: "orders.manage", body: orderInput.extend({ customerId: z.string() }) }, async ({ body, user }) => {
  const { customerId, ...input } = body;
  if (!(await db.user.findFirst({ where: { id: customerId, type: "CUSTOMER" } }))) throw bad("Choose a customer");
  const o = await createOrder(customerId, input, user);
  return { id: o.id };
});
route("POST", "staff/orders/:id/status", { perm: ["orders.manage", "laundry.process"], body: z.object({ status: z.string(), note: z.string().max(500).default("") }) }, async ({ params, body, user }) => {
  await inBranch("laundryOrder", params.id, user);
  await changeStatus(params.id, body.status, user, body.note);
});
route("POST", "staff/orders/:id/adjust", { perm: ["orders.manage", "laundry.process"], body: adjustInput }, async ({ params, body, user }) => {
  await inBranch("laundryOrder", params.id, user);
  await adjustOrder(params.id, body, user);
});
route("PUT", "staff/orders/:id", { perm: "orders.manage", body: z.object({ assignedStaffId: z.string().nullable().optional(), internalNotes: z.string().max(3000).optional(), notes: z.string().max(1000).optional(), pickupAt: z.coerce.date().nullable().optional(), deliveryAt: z.coerce.date().nullable().optional(), branchId: z.string().optional() }) }, async ({ params, body, user }) => {
  const before = await inBranch("laundryOrder", params.id, user);
  if (body.branchId && body.branchId !== before.branchId) {
    if (!has(user, "branches.all")) throw forbidden("Only administrators can transfer orders between branches");
    await db.branch.findFirstOrThrow({ where: { id: body.branchId, active: true } });
  }
  if (body.assignedStaffId && !(await db.user.findFirst({ where: { id: body.assignedStaffId, type: "STAFF", status: "ACTIVE", role: { permissions: { some: { code: "laundry.process" } } } } }))) throw bad("Choose an active laundry employee");
  const o = await db.laundryOrder.update({ where: { id: params.id }, data: { ...body, ...(body.assignedStaffId === "" ? { assignedStaffId: null } : {}) } });
  await audit(user, body.branchId && body.branchId !== before.branchId ? "order.transfer" : "order.edit", "LaundryOrder", o.id, { ...body, previousBranch: before.branchId });
  if (body.assignedStaffId && body.assignedStaffId !== before.assignedStaffId) await notify(body.assignedStaffId, "NEW_TASK", {}, `/staff/orders/${o.id}`);
  await publishOrder(o, before.assignedStaffId ? [before.assignedStaffId] : []);
});
route("POST", "staff/orders/:id/report", { perm: ["orders.manage", "laundry.process"], body: z.object({ type: z.enum(["DAMAGED", "MISSING", "REWASH"]), description: z.string().trim().min(5, "Describe the problem").max(1000) }) }, async ({ params, body, user }) => {
  const o = await inBranch("laundryOrder", params.id, user);
  if (!has(user, "orders.manage") && o.assignedStaffId !== user.id) throw forbidden();
  await db.itemReport.create({ data: { orderId: o.id, userId: user.id, ...body } });
  await audit(user, "order.itemReport", "LaundryOrder", o.id, body);
  await publishOrder(o);
});
route("POST", "staff/orders/:id/driver", { perm: "delivery.manage", body: z.object({ kind: z.enum(["PICKUP", "DELIVERY"]), driverId: z.string().min(1, "Choose a driver") }) }, async ({ params, body, user }) => {
  await inBranch("laundryOrder", params.id, user);
  return assignDriver(params.id, body.kind, body.driverId, user);
});

/* ---------- staff: car wash ---------- */
route("GET", "staff/bookings", { perm: ["carwash.view", "tasks.view"] }, async ({ user, query }) => {
  const date = query.get("date");
  const tz = (await getSettings()).locale.timeZone;
  return db.carWashBooking.findMany({
    where: {
      ...branchScope(user), ...(has(user, "carwash.view") ? {} : { assignedStaffId: user.id }),
      ...(date ? { startsAt: { gte: zoned(date, "00:00", tz), lt: new Date(zoned(date, "00:00", tz).getTime() + 864e5) } } : {}),
    },
    include: { customer: customerName, slot: { include: { bay: true } } }, orderBy: { startsAt: date ? "asc" : "desc" }, take: 300,
  });
});
route("POST", "staff/bookings", { perm: "carwash.manage", body: bookingInput.extend({ customerId: z.string() }) }, async ({ body, user }) => {
  const { customerId, ...input } = body;
  if (!(await db.user.findFirst({ where: { id: customerId, type: "CUSTOMER" } }))) throw bad("Choose a customer");
  return { id: (await createBooking(customerId, input, user)).id };
});
route("POST", "staff/bookings/:id/status", { perm: ["carwash.manage", "carwash.process"], body: z.object({ status: z.enum(["CONFIRMED", "CHECKED_IN", "IN_PROGRESS", "QUALITY_CHECK", "COMPLETED", "NO_SHOW"]), note: z.string().max(500).default("") }) }, async ({ params, body, user }) => {
  await inBranch("carWashBooking", params.id, user);
  await bookingStatus(params.id, body.status, user, body.note);
});
route("POST", "staff/bookings/:id/assign", { perm: "carwash.manage", body: z.object({ staffId: z.string().min(1) }) }, async ({ params, body, user }) => {
  await inBranch("carWashBooking", params.id, user);
  await assignAttendant(params.id, body.staffId, user);
});
route("PUT", "staff/bookings/:id", { perm: ["carwash.manage", "carwash.process"], body: z.object({ inspectionNotes: z.string().max(2000).optional(), extra: z.coerce.number().min(0).max(1_000_000).optional(), extraReason: z.string().max(300).optional() }) }, async ({ params, body, user }) => {
  const b = await inBranch("carWashBooking", params.id, user);
  if (!has(user, "carwash.manage") && b.assignedStaffId !== user.id) throw forbidden();
  if (["CANCELLED", "NO_SHOW"].includes(b.status)) throw bad("This booking is closed");
  const extra = body.extra !== undefined ? Math.round(body.extra * 100) : b.extraCents;
  if (extra !== b.extraCents && extra && !body.extraReason) throw bad("Explain the additional charge to the customer");
  const total = b.totalCents - b.extraCents + extra;
  await db.carWashBooking.update({ where: { id: b.id }, data: { inspectionNotes: body.inspectionNotes ?? b.inspectionNotes, extraCents: extra, extraReason: body.extraReason ?? b.extraReason, totalCents: total, paymentStatus: b.paidCents >= total ? "PAID" : b.paidCents ? "PARTIAL" : "UNPAID" } });
  await db.invoice.updateMany({ where: { bookingId: b.id }, data: { totalCents: total } });
  await audit(user, "booking.edit", "CarWashBooking", b.id, body);
  if (extra > b.extraCents) await notify(b.customerId, "BOOKING_UPDATE", { number: b.number, status: `additional charge added: ${body.extraReason}` }, `/account/bookings/${b.id}`);
  await publishBooking(b);
});

/** People to assign work to. */
route("GET", "staff/people", { perm: ["orders.manage", "carwash.manage", "delivery.manage", "support.manage"] }, async ({ user }) => {
  const staff = await db.user.findMany({ where: { type: "STAFF", status: "ACTIVE", ...(has(user, "branches.all") || !user.branchId ? {} : { OR: [{ employeeProfile: { branchId: user.branchId } }, { driver: { isNot: null } }] }) }, select: { id: true, fullName: true, phone: true, driver: true, role: { select: { name: true, permissions: { select: { code: true } } } } } });
  const busy = await db.driverAssignment.groupBy({ by: ["driverId"], where: { status: { in: OPEN } }, _count: true });
  return staff.map((s) => ({ id: s.id, fullName: s.fullName, phone: s.phone, role: s.role.name, perms: s.role.permissions.map((p) => p.code), driver: s.driver ? { ...s.driver, open: busy.find((b) => b.driverId === s.id)?._count ?? 0 } : null }));
});

/* ---------- delivery monitoring ---------- */
route("GET", "staff/deliveries", { perm: "delivery.manage" }, async ({ user }) => {
  const jobs = await db.driverAssignment.findMany({
    where: { status: { not: "REASSIGNED" } }, orderBy: { createdAt: "desc" }, take: 200,
    include: { driver: { include: { user: customerName } }, tracking: { orderBy: { createdAt: "desc" }, take: 1 }, pickupRequest: { include: { order: true } }, deliveryRequest: { include: { order: true } } },
  });
  const waiting = await db.laundryOrder.findMany({
    where: { ...branchScope(user), OR: [{ pickupType: "PICKUP", status: { in: ["ORDER_PLACED", "ORDER_CONFIRMED", "PICKUP_SCHEDULED"] } }, { fulfilment: "DELIVERY", status: "READY" }] },
    include: { customer: customerName }, orderBy: { createdAt: "asc" },
  });
  return {
    waiting,
    jobs: jobs.map((a) => {
      const r = (a.pickupRequest ?? a.deliveryRequest)!;
      const t = LIVE.includes(a.status) ? a.tracking[0] : undefined;
      return { id: a.id, kind: a.kind, status: a.status, driver: a.driver.user.fullName, orderId: r.order.id, number: r.order.number, address: r.address, feeCents: a.kind === "PICKUP" ? r.order.pickupFeeCents : r.order.deliveryFeeCents, etaAt: a.etaAt, failureReason: a.failureReason, proofMethod: a.proofMethod, createdAt: a.createdAt, completedAt: a.completedAt, location: t ? { lat: t.lat, lng: t.lng, at: t.createdAt } : null };
    }),
  };
});

/* ---------- driver ---------- */
const drive = { perm: "delivery.drive" } as const;
const jobInclude = { pickupRequest: { include: { order: { include: { customer: customerName, items: true } } } }, deliveryRequest: { include: { order: { include: { customer: customerName, items: true } } } } };
function jobView(a: any) {
  const r = a.pickupRequest ?? a.deliveryRequest, o = r.order;
  return { id: a.id, kind: a.kind, status: a.status, next: nextSteps(a.kind, a.status), number: o.number, orderStatus: o.status, customer: o.customer, address: r.address, lat: r.lat, lng: r.lng, scheduledAt: r.scheduledAt, notes: o.notes, etaAt: a.etaAt, items: o.items.map((i: any) => `${i.qty} ${i.unit} ${i.description}`), dueCents: o.paymentMethod === "ON_DELIVERY" ? o.totalCents - o.paidCents : 0, completedAt: a.completedAt, createdAt: a.createdAt, proofMethod: a.proofMethod, failureReason: a.failureReason };
}
route("GET", "driver/jobs", drive, async ({ user }) => {
  const driver = await db.driver.findUnique({ where: { userId: user.id } });
  const jobs = await db.driverAssignment.findMany({ where: { driverId: user.id, status: { not: "REASSIGNED" } }, orderBy: { createdAt: "desc" }, take: 150, include: jobInclude });
  const done = jobs.filter((j) => ["COLLECTED", "DELIVERED"].includes(j.status));
  return { available: driver?.available ?? false, allowanceCents: driver?.allowanceCents ?? 0, completedThisMonth: done.filter((j) => j.completedAt && j.completedAt > new Date(Date.now() - 30 * 864e5)).length, jobs: jobs.filter((j) => j.status !== "CANCELLED").map(jobView) };
});
route("GET", "driver/jobs/:id", drive, async ({ user, params }) => {
  const a = await db.driverAssignment.findFirst({ where: { id: params.id, driverId: user.id, status: { notIn: ["REASSIGNED", "CANCELLED"] } }, include: jobInclude });
  if (!a) throw notFound("Assignment not found");
  const view = jobView(a);
  // Contact details disappear once the job is over.
  return ["DELIVERED", "COLLECTED", "FAILED"].includes(a.status) ? { ...view, customer: { fullName: view.customer.fullName, phone: "" } } : view;
});
route("POST", "driver/jobs/:id/status", { ...drive, body: z.object({ status: z.string(), method: z.enum(["OTP", "SIGNATURE", "PHOTO"]).optional(), otp: z.string().optional(), signature: z.string().optional(), photoFileId: z.string().optional(), reason: z.string().max(300).optional() }) }, async ({ user, params, body }) => {
  const { status, ...proof } = body;
  await driverUpdate(params.id, status, proof, user);
});
route("POST", "driver/jobs/:id/location", { ...drive, body: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().optional() }) }, ({ user, params, body }) => recordLocation(params.id, body.lat, body.lng, body.accuracy, user));
route("POST", "driver/availability", { ...drive, body: z.object({ available: z.boolean() }) }, async ({ user, body }) => { await db.driver.update({ where: { userId: user.id }, data: body }); });
