import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import bwipjs from "bwip-js/node";
import { db } from "../db";
import { getSettings } from "../settings";
import { PAYMENT_METHODS } from "@/lib/constants";
import { dateTime, money } from "@/lib/format";

async function build(draw: (doc: PDFKit.PDFDocument) => void, size: any = "A4") {
  const doc = new PDFDocument({ margin: 40, size });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((res) => { doc.on("data", (d) => chunks.push(d)); doc.on("end", () => res(Buffer.concat(chunks))); });
  draw(doc);
  doc.end();
  return done;
}
const barcode = (text: string) => bwipjs.toBuffer({ bcid: "code128", text, scale: 3, height: 12, includetext: true });

export async function invoicePdf(id: string) {
  const i = await db.invoice.findUniqueOrThrow({ where: { id }, include: { order: { include: { items: true, customer: true } }, booking: { include: { customer: true } } } });
  const s = await getSettings();
  const cur = s.locale.currency, src = i.order ?? i.booking;
  const account = i.corporateAccountId ? await db.corporateAccount.findUnique({ where: { id: i.corporateAccountId } }) : null;
  const lines: [string, number][] = [];
  if (i.order) {
    for (const x of i.order.items) lines.push([`${x.description} × ${x.qty} ${x.unit} @ ${money(x.unitPriceCents, cur)}`, x.totalCents]);
    for (const a of i.order.addons as any[]) lines.push([a.name, a.priceCents]);
  } else if (i.booking) {
    const addons = i.booking.addons as any[];
    lines.push([`${i.booking.serviceName} — ${i.booking.vehicleCategory} ${i.booking.registration}`, i.booking.subtotalCents - addons.reduce((n, a) => n + a.priceCents, 0)]);
    for (const a of addons) lines.push([a.name, a.priceCents]);
  } else {
    const where = { statementId: i.id };
    for (const x of [...(await db.laundryOrder.findMany({ where })), ...(await db.carWashBooking.findMany({ where }))]) lines.push([`${x.number} (${dateTime(x.createdAt, s.locale.timeZone)})`, x.totalCents]);
  }
  if (src) {
    if (src.discountCents) lines.push(["Discount", -src.discountCents]);
    if (i.order?.pickupFeeCents) lines.push(["Pickup", i.order.pickupFeeCents]);
    if (i.order?.deliveryFeeCents) lines.push(["Delivery", i.order.deliveryFeeCents]);
    if (src.extraCents) lines.push([`Additional: ${src.extraReason}`, src.extraCents]);
    if (src.taxCents) lines.push([s.pricing.taxInclusive ? "Tax (included above)" : "Tax", src.taxCents]);
  }
  const qr = src ? await QRCode.toBuffer(src.number, { margin: 0, width: 90 }) : null;
  return build((doc) => {
    doc.fontSize(20).fillColor(s.business.primary).text(s.business.name);
    doc.fontSize(9).fillColor("#555").text(`${s.business.address}\n${s.business.phone} · ${s.business.email}`).moveDown();
    if (qr) doc.image(qr, doc.page.width - 130, 40, { width: 90 });
    doc.fontSize(14).fillColor("#000").text(`${i.periodStart ? "STATEMENT" : "INVOICE"} ${i.number}`);
    doc.fontSize(9).text(`Issued ${dateTime(i.createdAt, s.locale.timeZone)}${src ? ` · Ref ${src.number}` : ""}${i.dueAt ? ` · Due ${dateTime(i.dueAt, s.locale.timeZone)}` : ""}`);
    doc.text(`Billed to: ${account?.name ?? src?.customer.fullName ?? ""}${src && !account ? ` · ${src.customer.phone}` : ""}`).moveDown(2);
    const row = (label: string, value: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).text(label, 40, y, { width: 370 });
      const after = doc.y;
      doc.text(value, 420, y, { width: 135, align: "right" });
      doc.x = 40; doc.y = after + 4;
    };
    for (const [l, v] of lines) row(l, money(v, cur));
    doc.moveDown();
    row("Total", money(i.totalCents, cur), true);
    row("Paid", money(i.paidCents, cur));
    row("Balance due", money(i.totalCents - i.paidCents, cur), true);
  });
}

export async function receiptPdf(paymentId: string) {
  const p = await db.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { customer: true, order: true, booking: true } });
  const s = await getSettings();
  return build((doc) => {
    doc.fontSize(13).text(s.business.name, { align: "center" });
    doc.fontSize(8).text(`${s.business.address}\n${s.business.phone}`, { align: "center" }).moveDown();
    doc.fontSize(11).text("PAYMENT RECEIPT", { align: "center" }).moveDown();
    const rows = [["Receipt", p.receipt ?? p.reference], ["Reference", p.reference], ["Date", dateTime(p.confirmedAt, s.locale.timeZone)], ["Customer", p.customer.fullName], ["For", p.order?.number ?? p.booking?.number ?? (p.membershipId ? "Subscription" : "Account statement")], ["Method", PAYMENT_METHODS[p.method]], ["Amount", money(p.amountCents, s.locale.currency)], ...(p.refundedCents ? [["Refunded", money(p.refundedCents, s.locale.currency)]] : [])];
    doc.fontSize(9);
    for (const [k, v] of rows) doc.text(`${k}: ${v}`);
    doc.moveDown().text("Thank you for your business.", { align: "center" });
  }, "A6");
}

export async function labelPdf(orderId: string) {
  const o = await db.laundryOrder.findUniqueOrThrow({ where: { id: orderId }, include: { customer: true, items: true } });
  const [bar, qr] = [await barcode(o.number), await QRCode.toBuffer(o.number, { margin: 0, width: 120 })];
  return build((doc) => {
    doc.fontSize(14).text(o.number, 40, 30);
    doc.fontSize(9).text(`${o.customer.fullName}\n${o.items.length} line(s) · ${o.fulfilment === "DELIVERY" ? "Deliver" : "Collect"}`);
    doc.image(bar, 40, 85, { width: 220 });
    doc.image(qr, 290, 40, { width: 85 });
  }, [400, 170]);
}
