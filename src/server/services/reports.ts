import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { db } from "../db";
import { getSettings } from "../settings";
import { bad } from "../errors";
import { PAYMENT_METHODS, STATUS_LABELS } from "@/lib/constants";
import { dateTime, localDate, zoned } from "@/lib/format";

export type Filters = { from: string; to: string; branchId?: string; serviceId?: string; method?: string; staffId?: string; group?: string };
export type Report = { title: string; columns: string[]; rows: (string | number)[][]; money: number[]; summary: [string, string | number, boolean?][] };

export const REPORTS: Record<string, string> = {
  sales: "Sales over time", "by-service": "Revenue by service", "by-method": "Revenue by payment method", "by-branch": "Revenue by branch",
  "profit-loss": "Profit and loss", "cash-flow": "Cash flow", "daily-closing": "Daily closing", outstanding: "Customer outstanding balances", refunds: "Refunds", expenses: "Expenses",
  laundry: "Laundry operations", carwash: "Car wash performance", delivery: "Deliveries and drivers", employees: "Employee productivity",
  customers: "Customers", feedback: "Ratings and complaints", inventory: "Inventory valuation", stock: "Stock movements",
};

const c = (n: number) => Math.round(n) / 100;
const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((n, r) => n + f(r), 0);
function group<T>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
}
function bucket(d: Date, g: string, tz: string) {
  const day = localDate(d, tz);
  if (g === "year") return day.slice(0, 4);
  if (g === "quarter") return `${day.slice(0, 4)} Q${Math.ceil(+day.slice(5, 7) / 3)}`;
  if (g === "month") return day.slice(0, 7);
  if (g === "week") { const x = new Date(day + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return "Week of " + x.toISOString().slice(0, 10); }
  return day;
}

async function money(f: Filters, tz: string) {
  const start = zoned(f.from, "00:00", tz), end = new Date(zoned(f.to, "00:00", tz).getTime() + 864e5);
  const range = { gte: start, lt: end };
  const payments = await db.payment.findMany({
    where: { status: { in: ["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"] }, confirmedAt: range, ...(f.method ? { method: f.method } : {}), ...(f.staffId ? { recordedById: f.staffId } : {}) },
    include: { order: { include: { items: true, branch: true } }, booking: { include: { branch: true } } },
  });
  const refunds = await db.paymentTransaction.findMany({ where: { kind: "REFUND", createdAt: range }, include: { payment: { include: { order: true, booking: true } } } });
  const inBranch = (p: any) => !f.branchId || (p.order?.branchId ?? p.booking?.branchId) === f.branchId;
  const inService = (p: any) => !f.serviceId || p.booking?.serviceId === f.serviceId || p.order?.items.some((i: any) => i.serviceId === f.serviceId);
  const kept = payments.filter((p) => inBranch(p) && inService(p));
  const refunded = refunds.filter((r) => inBranch(r.payment) && (!f.method || r.payment?.method === f.method)).map((r) => ({ ...r, amount: (r.payload as any).amountCents as number }));
  return { range, start, end, payments: kept, refunds: refunded };
}

export async function report(name: string, f: Filters): Promise<Report> {
  if (!REPORTS[name]) throw bad("Unknown report");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.from) || !/^\d{4}-\d{2}-\d{2}$/.test(f.to) || f.from > f.to) throw bad("Choose a valid date range");
  const s = await getSettings(), tz = s.locale.timeZone, title = REPORTS[name];
  const m = await money(f, tz);
  const { range } = m;
  const branch = f.branchId ? { branchId: f.branchId } : {};
  const gross = sum(m.payments, (p) => p.amountCents), back = sum(m.refunds, (r) => r.amount), net = gross - back;
  const moneySummary: Report["summary"] = [["Collected", c(gross), true], ["Refunds", c(back), true], ["Net revenue", c(net), true]];
  const expenses = () => db.expense.findMany({ where: { date: range, ...branch }, include: { branch: true }, orderBy: { date: "asc" } });
  const usage = () => db.inventoryMovement.findMany({ where: { type: "USAGE", createdAt: range, item: branch }, include: { item: true } });

  switch (name) {
    case "sales": {
      const g = f.group || "day";
      const events = [...m.payments.map((p) => ({ at: p.confirmedAt!, in: p.amountCents, out: 0 })), ...m.refunds.map((r) => ({ at: r.createdAt, in: 0, out: r.amount }))];
      return { title, columns: ["Period", "Payments", "Collected", "Refunds", "Net"], money: [2, 3, 4], summary: moneySummary,
        rows: group(events, (e) => bucket(e.at, g, tz)).map(([k, v]) => [k, v.filter((x) => x.in).length, c(sum(v, (x) => x.in)), c(sum(v, (x) => x.out)), c(sum(v, (x) => x.in - x.out))]) };
    }
    case "by-service": {
      // Each payment is apportioned across the order's lines.
      const services = new Map((await db.service.findMany()).map((x) => [x.id, x.name]));
      const lines: { name: string; cents: number }[] = [];
      for (const p of m.payments) {
        const kept = p.amountCents - p.refundedCents;
        if (p.booking) lines.push({ name: p.booking.serviceName, cents: kept });
        else if (p.order) { const total = sum(p.order.items, (i) => i.totalCents) || 1; for (const i of p.order.items) lines.push({ name: services.get(i.serviceId) ?? "Other", cents: (kept * i.totalCents) / total }); }
        else lines.push({ name: p.membershipId ? "Subscriptions" : "Corporate statements", cents: kept });
      }
      return { title, columns: ["Service", "Net revenue"], money: [1], summary: [["Total", c(sum(lines, (l) => l.cents)), true]], rows: group(lines, (l) => l.name).map(([k, v]) => [k, c(sum(v, (x) => x.cents))] as [string, number]).sort((a, b) => b[1] - a[1]) };
    }
    case "by-method": case "by-branch": {
      const key = name === "by-method" ? (p: any) => PAYMENT_METHODS[p.method] ?? p.method : (p: any) => p.order?.branch.name ?? p.booking?.branch.name ?? "Not branch-specific";
      return { title, columns: [name === "by-method" ? "Method" : "Branch", "Payments", "Net revenue"], money: [2], summary: [["Total", c(sum(m.payments, (p) => p.amountCents - p.refundedCents)), true]], rows: group(m.payments, key).map(([k, v]) => [k, v.length, c(sum(v, (p) => p.amountCents - p.refundedCents))]) };
    }
    case "profit-loss": {
      const ex = await expenses(), used = await usage();
      const materials = sum(used, (u) => Math.abs(u.quantity) * u.unitCostCents);
      const direct = materials + sum(ex.filter((e) => e.directCost && e.category !== "Supplier payment"), (e) => e.amountCents);
      const operating = ex.filter((e) => !e.directCost && e.category !== "Supplier payment");
      const gp = net - direct, np = gp - sum(operating, (e) => e.amountCents);
      return { title, columns: ["Line", "Amount"], money: [1], summary: [["Revenue", c(net), true], ["Gross profit", c(gp), true], ["Net profit", c(np), true]],
        rows: [["Revenue (net of refunds)", c(net)], ["Cost of materials used", c(-materials)], ["Other direct costs", c(-(direct - materials))], ["GROSS PROFIT", c(gp)], ...group(operating, (e) => e.category).map(([k, v]) => [`Expense: ${k}`, c(-sum(v, (e) => e.amountCents))] as [string, number]), ["NET PROFIT", c(np)]] };
    }
    case "cash-flow": {
      const ex = await expenses();
      const events = [...m.payments.map((p) => ({ at: p.confirmedAt!, in: p.amountCents, out: 0 })), ...m.refunds.map((r) => ({ at: r.createdAt, in: 0, out: r.amount })), ...ex.map((e) => ({ at: e.date, in: 0, out: e.amountCents }))];
      let running = 0;
      return { title, columns: ["Date", "Money in", "Money out", "Net", "Running net"], money: [1, 2, 3, 4], summary: [["Net cash flow", c(sum(events, (e) => e.in - e.out)), true]],
        rows: group(events, (e) => localDate(e.at, tz)).map(([k, v]) => { const i = sum(v, (x) => x.in), o = sum(v, (x) => x.out); running += i - o; return [k, c(i), c(o), c(i - o), c(running)]; }) };
    }
    case "daily-closing": {
      const ex = await expenses();
      return { title, columns: ["Time", "Reference", "Method", "Receipt", "For", "Amount"], money: [5], summary: [...moneySummary, ["Cash in drawer", c(sum(m.payments.filter((p) => ["CASH", "ON_DELIVERY"].includes(p.method)), (p) => p.amountCents)), true], ["Expenses", c(sum(ex, (e) => e.amountCents)), true]],
        rows: m.payments.sort((a, b) => +a.confirmedAt! - +b.confirmedAt!).map((p) => [dateTime(p.confirmedAt, tz), p.reference, PAYMENT_METHODS[p.method], p.receipt ?? "", p.order?.number ?? p.booking?.number ?? "Other", c(p.amountCents)]) };
    }
    case "outstanding": {
      const where = { ...branch, status: { not: "CANCELLED" }, paymentStatus: { in: ["UNPAID" as const, "PARTIAL" as const] } };
      const all = [...(await db.laundryOrder.findMany({ where, include: { customer: true } })), ...(await db.carWashBooking.findMany({ where, include: { customer: true } }))];
      return { title, columns: ["Reference", "Customer", "Phone", "Total", "Paid", "Balance"], money: [3, 4, 5], summary: [["Outstanding", c(sum(all, (o) => o.totalCents - o.paidCents)), true]], rows: all.map((o) => [o.number, o.customer.fullName, o.customer.phone, c(o.totalCents), c(o.paidCents), c(o.totalCents - o.paidCents)]) };
    }
    case "refunds": return { title, columns: ["Date", "Payment", "Reason", "By", "Amount"], money: [4], summary: [["Refunded", c(back), true]], rows: m.refunds.map((r) => [dateTime(r.createdAt, tz), r.payment!.reference, (r.payload as any).reason, (r.payload as any).by, c(r.amount)]) };
    case "expenses": { const ex = await expenses(); return { title, columns: ["Date", "Branch", "Category", "Description", "Amount"], money: [4], summary: [["Total", c(sum(ex, (e) => e.amountCents)), true]], rows: ex.map((e) => [localDate(e.date, tz), e.branch.name, e.category, e.description, c(e.amountCents)]) }; }
    case "laundry": {
      const orders = await db.laundryOrder.findMany({ where: { createdAt: range, ...branch, ...(f.staffId ? { assignedStaffId: f.staffId } : {}), ...(f.serviceId ? { items: { some: { serviceId: f.serviceId } } } : {}) }, include: { items: true, history: true, itemReports: true }, orderBy: { createdAt: "asc" } });
      const done = orders.filter((o) => o.history.some((h) => h.status === "READY"));
      const hours = (o: (typeof orders)[number]) => { const a = o.history.find((h) => h.status === "RECEIVED")?.createdAt, b = o.history.find((h) => h.status === "READY")?.createdAt; return a && b ? (+b - +a) / 3600_000 : null; };
      const timed = done.map(hours).filter((x): x is number => x != null);
      const late = (o: (typeof orders)[number]) => !!o.estimatedReadyAt && !["CANCELLED"].includes(o.status) && (o.history.find((h) => h.status === "READY")?.createdAt ?? new Date()) > o.estimatedReadyAt;
      return { title, columns: ["Order", "Status", "Items", "Weight (kg)", "Hours to ready", "Late", "Issues", "Value"], money: [7],
        summary: [["Orders", orders.length], ["Completed processing", done.length], ["Avg hours to ready", timed.length ? Math.round((sum(timed, (x) => x) / timed.length) * 10) / 10 : 0], ["Delayed", orders.filter(late).length], ["Garments", sum(orders.flatMap((o) => o.items).filter((i) => i.unit === "item"), (i) => i.qty)], ["Weight kg", sum(orders, (o) => o.weightKg ?? sum(o.items.filter((i) => i.unit === "kg"), (i) => i.qty))], ["Rewashes", orders.flatMap((o) => o.itemReports).filter((r) => r.type === "REWASH").length]],
        rows: orders.map((o) => [o.number, STATUS_LABELS[o.status], sum(o.items.filter((i) => i.unit === "item"), (i) => i.qty), o.weightKg ?? sum(o.items.filter((i) => i.unit === "kg"), (i) => i.qty), hours(o)?.toFixed(1) ?? "", late(o) ? "Yes" : "", o.itemReports.length, c(o.totalCents)]) };
    }
    case "carwash": {
      const b = await db.carWashBooking.findMany({ where: { startsAt: range, ...branch, ...(f.serviceId ? { serviceId: f.serviceId } : {}), ...(f.staffId ? { assignedStaffId: f.staffId } : {}) } });
      const done = b.filter((x) => x.status === "COMPLETED");
      const mins = done.filter((x) => x.startedAt && x.completedAt).map((x) => (+x.completedAt! - +x.startedAt!) / 60_000);
      return { title, columns: ["Vehicle category", "Service", "Bookings", "Completed", "Booked value", "Collected"], money: [4, 5],
        summary: [["Vehicles washed", done.length], ["Bookings", b.length], ["Cancelled", b.filter((x) => x.status === "CANCELLED").length], ["Avg minutes", mins.length ? Math.round(sum(mins, (x) => x) / mins.length) : 0], ["Collected", c(sum(b, (x) => x.paidCents)), true]],
        rows: group(b.filter((x) => x.status !== "CANCELLED"), (x) => `${x.vehicleCategory}|${x.serviceName}`).map(([k, v]) => [...k.split("|"), v.length, v.filter((x) => x.status === "COMPLETED").length, c(sum(v, (x) => x.totalCents)), c(sum(v, (x) => x.paidCents))]) };
    }
    case "delivery": {
      const jobs = await db.driverAssignment.findMany({ where: { createdAt: range, status: { notIn: ["REASSIGNED", "CANCELLED"] }, ...(f.staffId ? { driverId: f.staffId } : {}) }, include: { driver: { include: { user: true } } } });
      const ok = (j: (typeof jobs)[number]) => ["DELIVERED", "COLLECTED"].includes(j.status);
      const avg = (v: typeof jobs) => { const t = v.filter((j) => ok(j) && j.startedAt).map((j) => (+j.completedAt! - +j.startedAt!) / 60_000); return t.length ? Math.round(sum(t, (x) => x) / t.length) : 0; };
      const cost = (await expenses()).filter((e) => ["Fuel", "Vehicle maintenance", "Delivery"].includes(e.category));
      return { title, columns: ["Driver", "Jobs", "Successful", "Failed", "Success %", "Avg minutes", "Allowance"], money: [6],
        summary: [["Jobs", jobs.length], ["Successful", jobs.filter(ok).length], ["Failed", jobs.filter((j) => j.status === "FAILED").length], ["Avg minutes", avg(jobs)], ["Delivery expenses", c(sum(cost, (e) => e.amountCents)), true]],
        rows: group(jobs, (j) => j.driver.user.fullName).map(([k, v]) => [k, v.length, v.filter(ok).length, v.filter((j) => j.status === "FAILED").length, Math.round((v.filter(ok).length / v.length) * 100), avg(v), c(v.filter(ok).length * v[0].driver.allowanceCents)]) };
    }
    case "employees": {
      const staff = await db.user.findMany({ where: { type: "STAFF", ...(f.staffId ? { id: f.staffId } : {}), ...(f.branchId ? { employeeProfile: { branchId: f.branchId } } : {}) }, include: { role: true } });
      const logs = await db.auditLog.groupBy({ by: ["userId", "action"], where: { createdAt: range }, _count: true });
      const n = (id: string, ...a: string[]) => sum(logs.filter((l) => l.userId === id && a.includes(l.action)), (l) => l._count);
      return { title, columns: ["Employee", "Role", "Laundry updates", "Car wash updates", "Deliveries updates", "Payments recorded", "All actions"], money: [], summary: [],
        rows: staff.map((u) => [u.fullName, u.role.name, n(u.id, "order.status", "order.adjust"), n(u.id, "booking.status"), n(u.id, "delivery.status"), n(u.id, "payment.record", "payment.verify"), sum(logs.filter((l) => l.userId === u.id), (l) => l._count)]) };
    }
    case "customers": {
      const users = await db.user.findMany({ where: { type: "CUSTOMER" }, include: { orders: { where: { status: { not: "CANCELLED" } } }, bookings: { where: { status: { not: "CANCELLED" } } } } });
      const rows = users.map((u) => { const all = [...u.orders, ...u.bookings]; const inRange = all.filter((o) => o.createdAt >= m.start && o.createdAt < m.end); return { u, all, inRange }; });
      const active = rows.filter((r) => r.inRange.length);
      const returning = active.filter((r) => r.all.length > 1);
      return { title, columns: ["Customer", "Phone", "Orders in period", "Lifetime orders", "Paid in period"], money: [4],
        summary: [["New registrations", users.filter((u) => u.createdAt >= m.start && u.createdAt < m.end).length], ["Active", active.length], ["Returning", returning.length], ["Retention %", active.length ? Math.round((returning.length / active.length) * 100) : 0]],
        rows: active.sort((a, b) => b.inRange.length - a.inRange.length).map((r) => [r.u.fullName, r.u.phone, r.inRange.length, r.all.length, c(sum(m.payments.filter((p) => p.customerId === r.u.id), (p) => p.amountCents - p.refundedCents))]) };
    }
    case "feedback": {
      const reviews = await db.review.findMany({ where: { createdAt: range }, include: { user: true } });
      const tickets = await db.supportTicket.findMany({ where: { createdAt: range, category: { in: ["Complaint", "Missing garment", "Damaged item", "Refund request"] } }, include: { customer: true } });
      return { title, columns: ["Date", "Type", "Customer", "Reference", "Detail"], money: [], summary: [["Average rating", reviews.length ? (sum(reviews, (r) => r.rating) / reviews.length).toFixed(1) : "—"], ["Reviews", reviews.length], ["Complaints", tickets.length]],
        rows: [...reviews.map((r) => [localDate(r.createdAt, tz), `${r.rating}★ review`, r.user.fullName, r.reference, r.comment]), ...tickets.map((t) => [localDate(t.createdAt, tz), t.category, t.customer.fullName, t.number, t.subject])] };
    }
    case "inventory": {
      const items = await db.inventoryItem.findMany({ where: branch, include: { branch: true }, orderBy: { name: "asc" } });
      return { title, columns: ["SKU", "Item", "Branch", "Quantity", "Unit", "Unit cost", "Value"], money: [5, 6], summary: [["Stock value (today)", c(sum(items, (i) => i.quantity * i.costCents)), true], ["Low stock", items.filter((i) => i.quantity <= i.reorderLevel).length]], rows: items.map((i) => [i.sku, i.name, i.branch.name, i.quantity, i.unit, c(i.costCents), c(i.quantity * i.costCents)]) };
    }
    default: {
      const moves = await db.inventoryMovement.findMany({ where: { createdAt: range, item: branch }, include: { item: true }, orderBy: { createdAt: "asc" } });
      return { title, columns: ["Date", "Item", "Type", "Quantity", "Reference", "Note", "Value"], money: [6], summary: [["Materials used", c(sum(moves.filter((x) => x.type === "USAGE"), (x) => Math.abs(x.quantity) * x.unitCostCents)), true]], rows: moves.map((x) => [dateTime(x.createdAt, tz), x.item.name, x.type, x.quantity, x.reference, x.note, c(Math.abs(x.quantity) * x.unitCostCents)]) };
    }
  }
}

/** Neutralise spreadsheet formula injection from user-supplied text. */
const safe = (v: string | number) => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? "'" + v : v);

export async function toExcel(r: Report, f: Filters) {
  const s = await getSettings();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(r.title.slice(0, 31));
  ws.addRow([`${s.business.name} — ${r.title}`]).font = { bold: true, size: 14 };
  ws.addRow([`${f.from} to ${f.to} · amounts in ${s.locale.currency}`]);
  for (const [k, v, isMoney] of r.summary) { const row = ws.addRow([k, v]); if (isMoney) row.getCell(2).numFmt = "#,##0.00"; }
  ws.addRow([]);
  const head = ws.addRow(r.columns);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.eachCell((cell) => (cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } }));
  for (const row of r.rows) { const x = ws.addRow(row.map(safe)); for (const i of r.money) x.getCell(i + 1).numFmt = "#,##0.00"; }
  ws.columns.forEach((col) => (col.width = 20));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function toPdf(r: Report, f: Filters) {
  const s = await getSettings();
  const doc = new PDFDocument({ margin: 36, size: "A4", layout: r.columns.length > 5 ? "landscape" : "portrait" });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((res) => { doc.on("data", (d) => chunks.push(d)); doc.on("end", () => res(Buffer.concat(chunks))); });
  doc.fontSize(16).fillColor(s.business.primary).text(`${s.business.name} — ${r.title}`);
  doc.fontSize(9).fillColor("#555").text(`${f.from} to ${f.to} · amounts in ${s.locale.currency}`).moveDown();
  for (const [k, v, isMoney] of r.summary) doc.fillColor("#000").text(`${k}: ${isMoney ? Number(v).toLocaleString("en-KE", { minimumFractionDigits: 2 }) : v}`);
  doc.moveDown();
  const width = (doc.page.width - 72) / r.columns.length;
  const line = (cells: (string | number)[], bold = false) => {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8);
    const text = cells.map((v, i) => (!bold && r.money.includes(i) ? Number(v).toLocaleString("en-KE", { minimumFractionDigits: 2 }) : String(v)));
    const height = Math.max(...text.map((t) => doc.heightOfString(t, { width: width - 6 }))) + 5;
    if (doc.y + height > doc.page.height - 40) { doc.addPage(); if (!bold) line(r.columns, true); doc.font("Helvetica"); }
    const y = doc.y;
    text.forEach((t, i) => doc.text(t, 36 + i * width, y, { width: width - 6 }));
    doc.x = 36; doc.y = y + height;
  };
  line(r.columns, true);
  r.rows.forEach((row) => line(row));
  if (!r.rows.length) doc.text("No records for this period.");
  doc.end();
  return done;
}
