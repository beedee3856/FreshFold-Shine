import { z } from "zod";
import { route, has, audit, branchScope } from "../http";
import { db } from "../db";
import { bad, conflict, forbidden, notFound } from "../errors";
import { hashPassword } from "../auth";
import { clearSettingsCache, DEFAULTS, getSettings } from "../settings";
import { channels, notifyStaff } from "../notify";
import { publish } from "../realtime";
import { applySuccess, c2bConfirmation, callbackSecretOk, corporateStatement, markFailed, matchTransaction, paystackWebhook, providers, refund, stkCallback } from "../services/payments";
import { report, REPORTS, toExcel, toPdf } from "../services/reports";
import { invoicePdf, labelPdf, receiptPdf } from "../services/documents";
import { runJobs } from "../services/jobs";
import { ROLES } from "@/lib/constants";
import { localDate, zoned } from "@/lib/format";
import { email, password, phone, referral } from "./auth";

/* ---------- dashboard ---------- */
route("GET", "admin/dashboard", { perm: "dashboard.view" }, async ({ user, query }) => {
  const s = await getSettings(), tz = s.locale.timeZone, scope = branchScope(user);
  const today = localDate(new Date(), tz), dayStart = zoned(today, "00:00", tz), monthStart = zoned(today.slice(0, 8) + "01", "00:00", tz);
  const period = query.get("period") ?? "daily";
  const spans: Record<string, [number, string]> = { daily: [14, "day"], weekly: [84, "week"], monthly: [365, "month"], quarterly: [730, "quarter"], yearly: [1825, "year"] };
  const [days, group] = spans[period] ?? spans.daily;
  const ok = { status: { in: ["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"] }, ...("branchId" in scope ? { OR: [{ order: scope }, { booking: scope }] } : {}) };
  const rev = async (since?: Date) => { const r = await db.payment.aggregate({ where: { ...ok, ...(since ? { confirmedAt: { gte: since } } : {}) }, _sum: { amountCents: true, refundedCents: true } }); return (r._sum.amountCents ?? 0) - (r._sum.refundedCents ?? 0); };
  const closed = ["COMPLETED", "CANCELLED", "DELIVERED"];
  const count = (where: object) => db.laundryOrder.count({ where: { ...scope, ...where } });
  const [total, todayRev, monthRev, orders, active, completed, bookings, pendingDeliveries, doneDeliveries, pendingPay, customers, newCustomers, top, topWash, recent, lowStock] = await Promise.all([
    rev(), rev(dayStart), rev(monthStart), count({}), count({ status: { notIn: closed } }), count({ status: { in: ["COMPLETED", "DELIVERED"] } }),
    db.carWashBooking.count({ where: { ...scope, status: { not: "CANCELLED" } } }),
    count({ fulfilment: "DELIVERY", status: { in: ["READY", "DELIVERY_ASSIGNED", "OUT_FOR_DELIVERY"] } }),
    db.driverAssignment.count({ where: { status: "DELIVERED" } }),
    count({ paymentStatus: { in: ["UNPAID", "PARTIAL"] }, status: { not: "CANCELLED" } }),
    db.user.count({ where: { type: "CUSTOMER" } }), db.user.count({ where: { type: "CUSTOMER", createdAt: { gte: monthStart } } }),
    db.laundryOrderItem.groupBy({ by: ["description"], _count: true, where: { order: scope }, orderBy: { _count: { description: "desc" } }, take: 5 }),
    db.carWashBooking.groupBy({ by: ["serviceName"], _count: true, where: { ...scope, status: { not: "CANCELLED" } }, orderBy: { _count: { serviceName: "desc" } }, take: 5 }),
    db.laundryOrder.findMany({ where: scope, orderBy: { createdAt: "desc" }, take: 8, include: { customer: { select: { fullName: true } } } }),
    db.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM inventory_items WHERE quantity <= "reorderLevel"`,
  ]);
  const from = localDate(new Date(Date.now() - (days - 1) * 864e5), tz);
  const trend = await report("sales", { from, to: today, group, ...(scope as object) });
  const staff = await report("employees", { from: localDate(monthStart, tz), to: today, ...(scope as object) });
  return {
    currency: s.locale.currency,
    stats: { totalRevenue: total, todayRevenue: todayRev, monthRevenue: monthRev, orders, active, completed, bookings, pendingDeliveries, doneDeliveries, pendingPay, customers, newCustomers, lowStock: Number(lowStock[0].n) },
    trend: trend.rows.map((r) => ({ label: String(r[0]).replace("Week of ", ""), value: Number(r[4]) })),
    popular: [...top.map((t) => ({ label: t.description, value: t._count })), ...topWash.map((t) => ({ label: t.serviceName, value: t._count }))].sort((a, b) => b.value - a.value).slice(0, 7),
    employees: staff.rows.map((r) => ({ label: String(r[0]), value: Number(r[6]) })).filter((r) => r.value).sort((a, b) => b.value - a.value).slice(0, 6),
    recent,
  };
});

/* ---------- reports & documents ---------- */
const file = (data: Buffer, type: string, name: string, inline = false) => new Response(new Uint8Array(data), { headers: { "Content-Type": type, "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`, "Cache-Control": "private, no-store" } });
route("GET", "admin/reports", { perm: "reports.view" }, () => REPORTS);
route("GET", "admin/reports/:name", { perm: "reports.view" }, async ({ params, query, user }) => {
  const f = { from: query.get("from") ?? "", to: query.get("to") ?? "", branchId: query.get("branchId") || undefined, serviceId: query.get("serviceId") || undefined, method: query.get("method") || undefined, staffId: query.get("staffId") || undefined, group: query.get("group") || undefined, ...branchScope(user) };
  const r = await report(params.name, f);
  const format = query.get("format");
  if (format === "xlsx") return file(await toExcel(r, f), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `${params.name}-${f.from}-${f.to}.xlsx`);
  if (format === "pdf") return file(await toPdf(r, f), "application/pdf", `${params.name}-${f.from}-${f.to}.pdf`);
  return r;
});
route("GET", "documents/invoice/:id", {}, async ({ params, user }) => {
  const i = await db.invoice.findUnique({ where: { id: params.id }, include: { order: true, booking: true } });
  const own = i && (i.order?.customerId === user.id || i.booking?.customerId === user.id || (!!i.periodStart && i.corporateAccountId === user.customerProfile?.corporateAccountId && !!i.corporateAccountId));
  if (!i || (!own && !has(user, "finance.view", "payments.record", "orders.view", "corporate.manage"))) throw notFound();
  return file(await invoicePdf(i.id), "application/pdf", `${i.number}.pdf`, true);
});
route("GET", "documents/receipt/:id", {}, async ({ params, user }) => {
  const p = await db.payment.findUnique({ where: { id: params.id } });
  if (!p || (p.customerId !== user.id && !has(user, "finance.view", "payments.record"))) throw notFound();
  if (!p.confirmedAt) throw bad("A receipt is available once the payment is confirmed");
  return file(await receiptPdf(p.id), "application/pdf", `receipt-${p.reference}.pdf`, true);
});
route("GET", "documents/label/:id", { perm: ["orders.view", "laundry.process"] }, async ({ params }) => file(await labelPdf(params.id), "application/pdf", "label.pdf", true));

/* ---------- finance ---------- */
route("GET", "admin/payments", { perm: ["finance.view", "payments.record"] }, async ({ user }) => ({
  payments: await db.payment.findMany({ where: "branchId" in branchScope(user) ? { OR: [{ order: branchScope(user) }, { booking: branchScope(user) }] } : {}, orderBy: { createdAt: "desc" }, take: 300, include: { customer: { select: { fullName: true, phone: true } }, order: { select: { number: true, id: true } }, booking: { select: { number: true, id: true } } } }),
  unmatched: await db.paymentTransaction.findMany({ where: { matched: false, kind: "C2B" }, orderBy: { createdAt: "desc" } }),
  awaiting: [
    ...(await db.laundryOrder.findMany({ where: { ...branchScope(user), paymentStatus: { in: ["UNPAID", "PARTIAL"] }, status: { not: "CANCELLED" }, corporateAccountId: null }, include: { customer: { select: { fullName: true, phone: true } } }, take: 100, orderBy: { createdAt: "desc" } })).map((o) => ({ orderId: o.id, number: o.number, customer: o.customer, balance: o.totalCents - o.paidCents, status: o.status })),
    ...(await db.carWashBooking.findMany({ where: { ...branchScope(user), paymentStatus: { in: ["UNPAID", "PARTIAL"] }, status: { notIn: ["CANCELLED", "NO_SHOW"] }, corporateAccountId: null }, include: { customer: { select: { fullName: true, phone: true } } }, take: 100, orderBy: { createdAt: "desc" } })).map((o) => ({ bookingId: o.id, number: o.number, customer: o.customer, balance: o.totalCents - o.paidCents, status: o.status })),
  ],
}));
route("POST", "admin/payments/:id/verify", { perm: "payments.record", body: z.object({ approve: z.boolean(), receipt: z.string().trim().toUpperCase().optional() }) }, async ({ params, body, user }) => {
  const p = await db.payment.findUnique({ where: { id: params.id } });
  if (!p || p.status !== "PENDING" || !p.providerRef?.startsWith("CLAIM:")) throw bad("Only customer-submitted bank or M-Pesa codes can be verified by hand");
  if (body.approve) await applySuccess(p.id, body.receipt || p.providerRef.slice(6), p.amountCents);
  else await markFailed(p.id, "We could not find that transaction");
  await db.payment.update({ where: { id: p.id }, data: { recordedById: user.id } });
  await audit(user, "payment.verify", "Payment", p.id, body);
});
route("POST", "admin/payments/:id/refund", { perm: "refunds.process", body: z.object({ amount: z.coerce.number().positive(), reason: z.string().trim().min(3, "Give a reason"), externalRef: z.string().trim().min(3, "Enter the reversal / transfer reference") }) }, async ({ params, body, user }) => { await refund(params.id, Math.round(body.amount * 100), body.reason, body.externalRef, user); });
route("POST", "admin/transactions/:id/match", { perm: "finance.manage", body: z.object({ number: z.string().trim().toUpperCase() }) }, async ({ params, body, user }) => {
  if (!(await matchTransaction(params.id, body.number))) throw bad("No order or booking has that number");
  await audit(user, "payment.match", "PaymentTransaction", params.id, body);
});

/* ---------- provider callbacks ---------- */
route("POST", "payments/mpesa/callback/:secret", { webhook: true }, async ({ params, req }) => {
  if (!callbackSecretOk(params.secret)) throw forbidden();
  await stkCallback(await req.json());
  return { ResultCode: 0, ResultDesc: "Accepted" };
});
route("POST", "payments/mpesa/c2b/:secret/validation", { webhook: true }, ({ params }) => { if (!callbackSecretOk(params.secret)) throw forbidden(); return { ResultCode: 0, ResultDesc: "Accepted" }; });
route("POST", "payments/mpesa/c2b/:secret/confirmation", { webhook: true }, async ({ params, req }) => {
  if (!callbackSecretOk(params.secret)) throw forbidden();
  await c2bConfirmation(await req.json());
  return { ResultCode: 0, ResultDesc: "Accepted" };
});
route("POST", "payments/paystack/webhook", { webhook: true }, async ({ req }) => { await paystackWebhook(await req.text(), req.headers.get("x-paystack-signature") ?? ""); });
route("POST", "cron/run", { webhook: true }, async ({ req }) => {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) throw forbidden();
  return runJobs();
});

/* ---------- customers ---------- */
route("GET", "admin/customers", { perm: "customers.view" }, ({ query }) => {
  const q = query.get("q")?.trim();
  return db.user.findMany({ where: { type: "CUSTOMER", ...(q ? { OR: [{ fullName: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }, { email: { contains: q, mode: "insensitive" } }] } : {}) }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, fullName: true, email: true, phone: true, status: true, createdAt: true, customerProfile: { include: { corporateAccount: { select: { name: true } } } }, _count: { select: { orders: true, bookings: true } } } });
});
route("GET", "admin/customers/:id", { perm: "customers.view" }, async ({ params }) => {
  const u = await db.user.findFirst({ where: { id: params.id, type: "CUSTOMER" }, select: { id: true, fullName: true, email: true, phone: true, status: true, createdAt: true, customerProfile: true, loyalty: true, addresses: true, vehicles: true, orders: { orderBy: { createdAt: "desc" } }, bookings: { orderBy: { createdAt: "desc" } }, payments: { orderBy: { createdAt: "desc" } }, tickets: { orderBy: { createdAt: "desc" } } } });
  if (!u) throw notFound();
  return u;
});
const customer = z.object({ fullName: z.string().trim().min(3).max(80), email, phone, status: z.enum(["ACTIVE", "SUSPENDED"]).default("ACTIVE"), corporateAccountId: z.string().nullable().optional(), notes: z.string().max(1000).optional() });
route("POST", "admin/customers", { perm: "customers.manage", body: customer.extend({ password }) }, async ({ body, user }) => {
  const role = await db.role.findUniqueOrThrow({ where: { code: "CUSTOMER" } });
  const { password: pw, corporateAccountId, notes, ...data } = body;
  if (corporateAccountId && !has(user, "corporate.manage")) throw forbidden("Only administrators can link corporate accounts");
  const u = await db.user.create({ data: { ...data, passwordHash: await hashPassword(pw), roleId: role.id, loyalty: { create: {} }, customerProfile: { create: { referralCode: referral(), notes, corporateAccountId: corporateAccountId || null } } } });
  await audit(user, "customer.create", "User", u.id, { fullName: u.fullName });
  return { id: u.id };
});
route("PUT", "admin/customers/:id", { perm: "customers.manage", body: customer }, async ({ params, body, user }) => {
  if (!(await db.user.findFirst({ where: { id: params.id, type: "CUSTOMER" } }))) throw notFound();
  const { corporateAccountId, notes, ...data } = body;
  if (corporateAccountId !== undefined && !has(user, "corporate.manage")) {
    const current = await db.customerProfile.findUnique({ where: { userId: params.id } });
    if ((corporateAccountId || null) !== current?.corporateAccountId) throw forbidden("Only administrators can link corporate accounts");
  }
  await db.user.update({ where: { id: params.id }, data: { ...data, customerProfile: { update: { notes, ...(corporateAccountId !== undefined ? { corporateAccountId: corporateAccountId || null } : {}) } } } });
  if (body.status !== "ACTIVE") await db.session.deleteMany({ where: { userId: params.id } });
  await audit(user, "customer.update", "User", params.id, body);
});
route("GET", "admin/corporate/:id", { perm: "corporate.manage" }, async ({ params }) => ({
  account: await db.corporateAccount.findUniqueOrThrow({ where: { id: params.id }, include: { members: { include: { user: { select: { id: true, fullName: true, phone: true } } } } } }),
  orders: await db.laundryOrder.findMany({ where: { corporateAccountId: params.id }, orderBy: { createdAt: "desc" }, take: 100 }),
  bookings: await db.carWashBooking.findMany({ where: { corporateAccountId: params.id }, orderBy: { createdAt: "desc" }, take: 100 }),
  statements: await db.invoice.findMany({ where: { corporateAccountId: params.id, periodStart: { not: null } }, orderBy: { createdAt: "desc" } }),
}));
route("POST", "admin/corporate/:id/statement", { perm: "corporate.manage" }, ({ params, user }) => corporateStatement(params.id, user));

/* ---------- employees ---------- */
route("GET", "admin/employees", { perm: "employees.manage" }, async () => ({
  roles: await db.role.findMany({ where: { code: { not: "CUSTOMER" } }, orderBy: { name: "asc" } }),
  employees: await db.user.findMany({ where: { type: "STAFF" }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true, email: true, phone: true, status: true, role: true, employeeProfile: { include: { branch: { select: { name: true } } } }, driver: true } }),
}));
const employee = z.object({
  fullName: z.string().trim().min(3).max(80), email, phone, roleId: z.string(), status: z.enum(["ACTIVE", "SUSPENDED"]),
  employeeCode: z.string().trim().min(2, "Enter an employee ID").max(20), position: z.string().max(60).default(""), department: z.string().max(60).default(""),
  branchId: z.string().nullable().optional(), dateEmployed: z.coerce.date(), salary: z.coerce.number().min(0).default(0),
  vehiclePlate: z.string().max(15).default(""), allowance: z.coerce.number().min(0).default(0), password: z.union([password, z.literal("")]).optional(),
});
async function saveEmployee(body: z.infer<typeof employee>, actor: any, id?: string) {
  const role = await db.role.findUnique({ where: { id: body.roleId } });
  if (!role || role.code === "CUSTOMER") throw bad("Choose a staff role");
  const existing = id ? await db.user.findFirst({ where: { id, type: "STAFF" }, include: { role: true } }) : null;
  if (id && !existing) throw notFound();
  // Only a super administrator may create, change or demote a super administrator.
  if (actor.roleCode !== "SUPER_ADMIN" && (role.code === "SUPER_ADMIN" || existing?.role.code === "SUPER_ADMIN")) throw forbidden("Only a Super Administrator can manage that role");
  if (id === actor.id && (body.status !== "ACTIVE" || body.roleId !== existing!.roleId)) throw conflict("You cannot suspend yourself or change your own role");
  if (!id && !body.password) throw bad("Set a temporary password");
  const base = { fullName: body.fullName, email: body.email, phone: body.phone, roleId: role.id, status: body.status, ...(body.password ? { passwordHash: await hashPassword(body.password) } : {}) };
  const profile = { employeeCode: body.employeeCode, position: body.position, department: body.department, branchId: body.branchId || null, dateEmployed: body.dateEmployed, salaryCents: Math.round(body.salary * 100) };
  const u = id
    ? await db.user.update({ where: { id }, data: { ...base, employeeProfile: { upsert: { create: profile, update: profile } } } })
    : await db.user.create({ data: { ...(base as any), type: "STAFF", employeeProfile: { create: profile } } });
  if (role.code === "DRIVER") {
    const d = { vehiclePlate: body.vehiclePlate, allowanceCents: Math.round(body.allowance * 100) };
    await db.driver.upsert({ where: { userId: u.id }, update: d, create: { userId: u.id, ...d } });
  }
  if (id && (body.status !== "ACTIVE" || body.password || existing!.roleId !== role.id)) await db.session.deleteMany({ where: { userId: id } });
  await audit(actor, id ? "employee.update" : "employee.create", "User", u.id, { ...body, password: undefined });
  return { id: u.id };
}
route("POST", "admin/employees", { perm: "employees.manage", body: employee }, ({ body, user }) => saveEmployee(body, user));
route("PUT", "admin/employees/:id", { perm: "employees.manage", body: employee }, ({ body, user, params }) => saveEmployee(body, user, params.id));
route("GET", "admin/roles", { perm: "employees.manage" }, async () => (await db.role.findMany({ include: { permissions: true } })).map((r) => ({ code: r.code, name: ROLES[r.code]?.name ?? r.name, permissions: r.permissions.map((p) => p.code) })));

/* ---------- inventory ---------- */
route("GET", "admin/inventory", { perm: "inventory.manage" }, async ({ user }) => ({
  items: await db.inventoryItem.findMany({ where: branchScope(user), include: { supplier: true, branch: { select: { name: true } } }, orderBy: { name: "asc" } }),
  movements: await db.inventoryMovement.findMany({ where: { item: branchScope(user) }, include: { item: { select: { name: true, unit: true } } }, orderBy: { createdAt: "desc" }, take: 60 }),
}));
const item = z.object({ branchId: z.string().min(1, "Choose a branch"), sku: z.string().trim().min(2).max(30).transform((v) => v.toUpperCase()), barcode: z.string().max(40).default(""), name: z.string().trim().min(2).max(80), category: z.string().min(2), unit: z.string().min(1).max(10), reorderLevel: z.coerce.number().min(0), cost: z.coerce.number().min(0), supplierId: z.string().nullable().optional() });
const itemData = ({ cost, supplierId, ...d }: z.infer<typeof item>) => ({ ...d, costCents: Math.round(cost * 100), supplierId: supplierId || null });
const myBranch = (user: any, branchId: string) => { const s: any = branchScope(user); if (s.branchId && s.branchId !== branchId) throw forbidden("That belongs to another branch"); };
route("POST", "admin/inventory", { perm: "inventory.manage", body: item }, async ({ body, user }) => { myBranch(user, body.branchId); const i = await db.inventoryItem.create({ data: itemData(body) }); await audit(user, "inventory.create", "InventoryItem", i.id, body); return i; });
route("PUT", "admin/inventory/:id", { perm: "inventory.manage", body: item }, async ({ body, user, params }) => {
  const old = await db.inventoryItem.findUniqueOrThrow({ where: { id: params.id } });
  myBranch(user, old.branchId); myBranch(user, body.branchId);
  if (old.branchId !== body.branchId) throw bad("Use a transfer to move stock between branches");
  await db.inventoryItem.update({ where: { id: params.id }, data: itemData(body) });
  await audit(user, "inventory.update", "InventoryItem", params.id, body);
});
route("POST", "admin/inventory/:id/move", { perm: "inventory.manage", body: z.object({ type: z.enum(["RECEIVE", "USAGE", "ADJUST", "TRANSFER"]), quantity: z.coerce.number(), cost: z.coerce.number().min(0).optional(), reference: z.string().max(40).default(""), note: z.string().max(200).default(""), toBranchId: z.string().optional() }) }, async ({ params, body, user }) => {
  if (!body.quantity || (body.type !== "ADJUST" && body.quantity < 0)) throw bad("Enter a positive quantity");
  if (body.type === "ADJUST" && !body.note) throw bad("Explain the adjustment");
  const low = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM inventory_items WHERE id = ${params.id} FOR UPDATE`;
    const i = await tx.inventoryItem.findUnique({ where: { id: params.id } });
    if (!i) throw notFound();
    myBranch(user, i.branchId);
    const delta = body.type === "RECEIVE" || body.type === "ADJUST" ? body.quantity : -body.quantity;
    if (i.quantity + delta < 0) throw bad(`Only ${i.quantity} ${i.unit} in stock`);
    const incoming = body.cost !== undefined ? Math.round(body.cost * 100) : i.costCents;
    // Weighted average cost on receipt.
    const costCents = body.type === "RECEIVE" ? Math.round((i.quantity * i.costCents + delta * incoming) / (i.quantity + delta)) : i.costCents;
    await tx.inventoryItem.update({ where: { id: i.id }, data: { quantity: i.quantity + delta, costCents } });
    const log = { itemId: i.id, userId: user.id, reference: body.reference.toUpperCase(), note: body.note };
    await tx.inventoryMovement.create({ data: { ...log, type: body.type === "TRANSFER" ? "TRANSFER_OUT" : body.type, quantity: delta, unitCostCents: body.type === "RECEIVE" ? incoming : i.costCents } });
    if (body.type === "TRANSFER") {
      if (!has(user, "branches.all")) throw forbidden("Only administrators can transfer stock");
      if (!body.toBranchId || body.toBranchId === i.branchId) throw bad("Choose the destination branch");
      const dest = await tx.inventoryItem.upsert({ where: { branchId_sku: { branchId: body.toBranchId, sku: i.sku } }, update: { quantity: { increment: body.quantity } }, create: { branchId: body.toBranchId, sku: i.sku, barcode: i.barcode, name: i.name, category: i.category, unit: i.unit, quantity: body.quantity, reorderLevel: i.reorderLevel, costCents: i.costCents, supplierId: i.supplierId } });
      await tx.inventoryMovement.create({ data: { ...log, itemId: dest.id, type: "TRANSFER_IN", quantity: body.quantity, unitCostCents: i.costCents } });
    }
    return i.quantity > i.reorderLevel && i.quantity + delta <= i.reorderLevel ? i.name : null;
  });
  await audit(user, "inventory.move", "InventoryItem", params.id, body);
  if (low) await notifyStaff("inventory.manage", "LOW_STOCK", `${low} is at or below its reorder level`, "/admin/inventory");
  await publish({ topic: "inventory", perms: ["inventory.manage"] });
});
route("POST", "admin/equipment/:id/log", { perm: "inventory.manage", body: z.object({ kind: z.enum(["MAINTENANCE", "USAGE", "FAULT"]), note: z.string().max(300).default(""), cycles: z.coerce.number().int().min(0).default(0), cost: z.coerce.number().min(0).default(0) }) }, async ({ params, body, user }) => {
  const e = await db.equipment.findUniqueOrThrow({ where: { id: params.id } });
  myBranch(user, e.branchId);
  const { cost, ...d } = body;
  await db.equipmentLog.create({ data: { equipmentId: e.id, userId: user.id, costCents: Math.round(cost * 100), ...d } });
  if (body.kind === "FAULT") await db.equipment.update({ where: { id: e.id }, data: { status: "NEEDS_SERVICE" } });
  if (body.kind === "MAINTENANCE") await db.equipment.update({ where: { id: e.id }, data: { status: "OPERATIONAL" } });
  if (cost) await db.expense.create({ data: { branchId: e.branchId, category: "Equipment maintenance", amountCents: Math.round(cost * 100), date: new Date(), description: `${e.name}: ${body.note || body.kind}`, recordedById: user.id } });
});
route("GET", "admin/equipment-logs", { perm: "inventory.manage" }, () => db.equipmentLog.findMany({ include: { equipment: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 50 }));

/* ---------- website content, audit, settings ---------- */
route("GET", "admin/content", { perm: "content.manage" }, async () => ({
  reviews: await db.review.findMany({ include: { user: { select: { fullName: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
  messages: await db.contactMessage.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
  subscribers: await db.newsletterSubscriber.findMany({ orderBy: { createdAt: "desc" }, take: 500 }),
}));
route("PUT", "admin/reviews/:id", { perm: "content.manage", body: z.object({ approved: z.boolean() }) }, async ({ params, body, user }) => { await db.review.update({ where: { id: params.id }, data: body }); await audit(user, "review.moderate", "Review", params.id, body); });
route("PUT", "admin/messages/:id", { perm: "content.manage", body: z.object({ handled: z.boolean() }) }, async ({ params, body }) => { await db.contactMessage.update({ where: { id: params.id }, data: body }); });
route("GET", "admin/audit", { perm: "audit.view" }, ({ query }) => {
  const q = query.get("q")?.trim();
  return db.auditLog.findMany({ where: q ? { OR: [{ actor: { contains: q, mode: "insensitive" } }, { action: { contains: q, mode: "insensitive" } }, { entityId: q }] } : {}, orderBy: { createdAt: "desc" }, take: 300 });
});
route("GET", "admin/settings", { perm: ["settings.manage", "content.manage"] }, async () => ({
  settings: await getSettings(),
  integrations: { ...providers(), ...channels(), paystackWebhook: `${process.env.APP_URL}/api/payments/paystack/webhook`, routing: process.env.ROUTING_URL ?? "public OSRM server" },
}));
route("PUT", "admin/settings", { perm: "settings.manage" }, async ({ body, user }) => {
  const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #0b1f3a");
  const url = z.union([z.literal(""), z.string().url("Enter a full https:// link").regex(/^https?:\/\//)]);
  const cents = z.coerce.number().int().min(0);
  const schema = z.object({
    business: z.object({ name: z.string().trim().min(2), slogan: z.string(), logoFileId: z.string(), faviconFileId: z.string(), phone: z.string(), whatsapp: z.string().regex(/^\d*$/, "Digits only, with country code"), email: z.string(), address: z.string(), mapQuery: z.string(), facebook: url, instagram: url, x: url, tiktok: url, primary: color, accent: color, success: color, about: z.string(), mission: z.string(), vision: z.string(), values: z.string() }).partial(),
    locale: z.object({ currency: z.string().length(3), timeZone: z.string().refine((t) => { try { new Intl.DateTimeFormat("en", { timeZone: t }); return true; } catch { return false; } }, "Unknown time zone"), country: z.string().length(2) }).partial(),
    pricing: z.object({ pickupFee: cents, deliveryFee: cents, minOrder: cents, freeDeliveryThreshold: cents, taxRate: z.coerce.number().min(0).max(50), taxInclusive: z.boolean() }).partial(),
    booking: z.object({ slotMinutes: z.coerce.number().int().min(10).max(240), minNoticeMinutes: cents, maxDaysAhead: z.coerce.number().int().min(1).max(365), cancelNoticeHours: cents, holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must be YYYY-MM-DD")) }).partial(),
    policy: z.object({ cancellation: z.string(), refund: z.string(), requirePaymentBeforeDispatch: z.boolean() }).partial(),
    payments: z.object({ enabled: z.array(z.string()), paybill: z.string(), till: z.string(), bankDetails: z.string() }).partial(),
    loyalty: z.object({ pointsPer100: cents, pointValueCents: cents, referralPoints: cents }).partial(),
    templates: z.record(z.string().max(500)),
  }).partial().parse(body);
  for (const [key, value] of Object.entries(schema)) {
    if (!(key in DEFAULTS)) continue;
    const old = (await db.systemSetting.findUnique({ where: { key } }))?.value as object | undefined;
    const merged = { ...old, ...(value as object) };
    await db.systemSetting.upsert({ where: { key }, update: { value: merged as any }, create: { key, value: merged as any } });
  }
  clearSettingsCache();
  await audit(user, "settings.update", "SystemSetting", Object.keys(schema).join(","), schema);
});
