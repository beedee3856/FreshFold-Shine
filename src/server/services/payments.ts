import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { Payment, Prisma } from "@prisma/client";
import { db, nextNumber, Tx } from "../db";
import { bad, conflict, notFound } from "../errors";
import { getSettings } from "../settings";
import { notify, notifyStaff } from "../notify";
import { publish } from "../realtime";
import { AuthUser } from "../auth";
import { audit, has } from "../http";
import { money } from "@/lib/format";
import { publishOrder } from "./orders";
import { publishBooking } from "./bookings";

const env = process.env;
export const providers = () => ({
  mpesa: !!(env.MPESA_CONSUMER_KEY && env.MPESA_CONSUMER_SECRET && env.MPESA_SHORTCODE && env.MPESA_PASSKEY && env.MPESA_CALLBACK_SECRET),
  card: !!env.PAYSTACK_SECRET_KEY,
});
const reference = () => "PAY-" + randomBytes(5).toString("hex").toUpperCase();
const darajaBase = () => env.DARAJA_BASE_URL || (env.MPESA_ENV === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke");

async function http(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, data: data as any };
}
async function darajaToken() {
  const auth = Buffer.from(`${env.MPESA_CONSUMER_KEY}:${env.MPESA_CONSUMER_SECRET}`).toString("base64");
  const { ok, data } = await http(`${darajaBase()}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${auth}` } });
  if (!ok || !data.access_token) throw bad("M-Pesa is unavailable right now. Please try again shortly.");
  return data.access_token as string;
}
function stkPassword() {
  const timestamp = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Nairobi", dateStyle: "short", timeStyle: "medium" }).format(new Date()).replace(/\D/g, "");
  return { Timestamp: timestamp, Password: Buffer.from(`${env.MPESA_SHORTCODE}${env.MPESA_PASSKEY}${timestamp}`).toString("base64"), BusinessShortCode: env.MPESA_SHORTCODE };
}
export function msisdn(phone: string) {
  const d = phone.replace(/\D/g, "").replace(/^0/, "254").replace(/^([17]\d{8})$/, "254$1");
  if (!/^254[17]\d{8}$/.test(d)) throw bad("Enter a valid Safaricom number, e.g. 0712 345678");
  return d;
}

export type Target = { orderId?: string; bookingId?: string; membershipId?: string; invoiceId?: string };

/** What is owed on a target, scoped to the owner unless the caller is staff. */
export async function owing(t: Target, user: AuthUser) {
  const staff = has(user, "payments.record");
  if (t.orderId) {
    const o = await db.laundryOrder.findUnique({ where: { id: t.orderId } });
    if (!o || (!staff && o.customerId !== user.id)) throw notFound("Order not found");
    if (o.status === "CANCELLED") throw bad("This order was cancelled");
    if (o.status === "AWAITING_CONFIRMATION") throw bad("Approve or decline the new price before paying");
    return { customerId: o.customerId, balance: o.totalCents - o.paidCents, number: o.number };
  }
  if (t.bookingId) {
    const b = await db.carWashBooking.findUnique({ where: { id: t.bookingId } });
    if (!b || (!staff && b.customerId !== user.id)) throw notFound("Booking not found");
    if (b.status === "CANCELLED") throw bad("This booking was cancelled");
    return { customerId: b.customerId, balance: b.totalCents - b.paidCents, number: b.number };
  }
  if (t.membershipId) {
    const m = await db.membership.findUnique({ where: { id: t.membershipId }, include: { package: true } });
    if (!m || (!staff && m.userId !== user.id)) throw notFound("Subscription not found");
    return { customerId: m.userId, balance: m.status === "PENDING" ? m.package.priceCents : 0, number: m.package.name };
  }
  if (t.invoiceId) {
    const i = await db.invoice.findUnique({ where: { id: t.invoiceId } });
    const p = await db.customerProfile.findUnique({ where: { userId: user.id } });
    if (!i?.periodStart || (!staff && p?.corporateAccountId !== i.corporateAccountId)) throw notFound("Statement not found");
    return { customerId: user.id, balance: i.totalCents - i.paidCents, number: i.number };
  }
  throw bad("Nothing to pay");
}

export async function initiate(user: AuthUser, t: Target, method: string, opts: { amountCents?: number; phone?: string; receipt?: string }) {
  const s = await getSettings();
  if (!s.payments.enabled.includes(method) || method === "CORPORATE_CREDIT") throw bad("That payment method is not available");
  const due = await owing(t, user);
  if (due.balance <= 0) throw bad("There is nothing left to pay");
  const amount = opts.amountCents ?? due.balance;
  if (amount <= 0 || amount > due.balance) throw bad("Enter an amount up to the outstanding balance");
  if (t.membershipId && amount !== due.balance) throw bad("Subscriptions are paid in full");
  const base = { reference: reference(), customerId: due.customerId, ...t, method, amountCents: amount };

  if (method === "CASH" || method === "ON_DELIVERY") {
    if (!has(user, "payments.record")) throw bad("Cash is recorded by our staff when they receive it");
    const p = await db.payment.create({ data: { ...base, recordedById: user.id } });
    await applySuccess(p.id, opts.receipt || p.reference, amount);
    await audit(user, "payment.record", "Payment", p.id, { method, amount });
    return { paymentId: p.id, status: "SUCCESS", message: "Payment recorded" };
  }
  if (method === "BANK" || method === "MPESA_PAYBILL" || method === "MPESA_TILL") {
    const code = opts.receipt?.trim().toUpperCase();
    if (!code || !/^[A-Z0-9-]{6,30}$/.test(code)) throw bad("Enter the transaction code from your bank or M-Pesa message");
    // A customer-typed code is a claim only; it stays PENDING until verified by staff or a provider callback.
    const confirmed = await db.payment.findUnique({ where: { receipt: code } });
    if (confirmed) throw conflict("That transaction code has already been used");
    const p = await db.payment.create({ data: { ...base, providerRef: `CLAIM:${code}` } });
    if (has(user, "payments.record")) {
      await applySuccess(p.id, code, amount);
      await db.payment.update({ where: { id: p.id }, data: { recordedById: user.id } });
      await audit(user, "payment.verify", "Payment", p.id, { method, code });
      return { paymentId: p.id, status: "SUCCESS", message: "Payment recorded" };
    }
    await notifyStaff("payments.record", "PAYMENT_TO_VERIFY", `${due.number}: verify ${code} (${money(amount, s.locale.currency)})`, "/admin/finance");
    return { paymentId: p.id, status: "PENDING", message: "Thank you. We will confirm once we have verified the transaction." };
  }
  if (method === "MPESA_STK") {
    if (!providers().mpesa) throw bad("Online M-Pesa is not configured yet. Choose another payment method.");
    if (amount % 100) throw bad("M-Pesa amounts must be whole shillings");
    const phone = msisdn(opts.phone || user.phone);
    const recent = await db.payment.findFirst({ where: { ...t, method, status: "PENDING", createdAt: { gt: new Date(Date.now() - 60_000) } } });
    if (recent) throw conflict("A payment prompt was just sent. Check your phone or wait a minute.");
    const p = await db.payment.create({ data: { ...base, phone } });
    try {
      const token = await darajaToken();
      const body = {
        ...stkPassword(), TransactionType: env.MPESA_TRANSACTION_TYPE || "CustomerPayBillOnline", Amount: amount / 100, PartyA: phone,
        PartyB: env.MPESA_TILL_NUMBER || env.MPESA_SHORTCODE, PhoneNumber: phone, AccountReference: due.number.slice(0, 12), TransactionDesc: "Services",
        CallBackURL: `${env.MPESA_CALLBACK_BASE_URL || env.APP_URL}/api/payments/mpesa/callback/${env.MPESA_CALLBACK_SECRET}`,
      };
      const { ok, data } = await http(`${darajaBase()}/mpesa/stkpush/v1/processrequest`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      await db.paymentTransaction.create({ data: { paymentId: p.id, provider: "MPESA", kind: "INIT", payload: data } });
      if (!ok || data.ResponseCode !== "0") throw bad(data.errorMessage || data.ResponseDescription || "M-Pesa rejected the request");
      await db.payment.update({ where: { id: p.id }, data: { providerRef: data.CheckoutRequestID } });
      return { paymentId: p.id, status: "PENDING", message: "Check your phone and enter your M-Pesa PIN." };
    } catch (e) {
      await markFailed(p.id, "Could not start the M-Pesa prompt");
      throw e;
    }
  }
  if (method === "CARD") {
    if (!providers().card) throw bad("Card payments are not configured yet. Choose another payment method.");
    const p = await db.payment.create({ data: { ...base, providerRef: base.reference } });
    const { ok, data } = await http(`${env.PAYSTACK_BASE_URL || "https://api.paystack.co"}/transaction/initialize`, {
      method: "POST", headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email, amount, currency: s.locale.currency, reference: p.reference, callback_url: `${env.APP_URL}/account/payments?check=${p.id}` }),
    });
    if (!ok || !data.status) { await markFailed(p.id, data.message || "Gateway error"); throw bad("The card gateway rejected the request"); }
    return { paymentId: p.id, status: "PENDING", redirect: data.data.authorization_url as string, message: "Redirecting to the secure card page" };
  }
  throw bad("Unsupported payment method");
}

/** Credits a payment exactly once, whatever the number of callbacks. */
export async function applySuccess(paymentId: string, receipt: string | null, paidCents: number) {
  const done = await db.$transaction(async (tx) => {
    const flip = await tx.payment.updateMany({
      where: { id: paymentId, status: { in: ["PENDING", "FAILED"] } },
      data: { status: "SUCCESS", receipt, amountCents: paidCents, confirmedAt: new Date(), failureReason: null },
    });
    if (!flip.count) return null;
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
    await credit(tx, p, p.amountCents);
    return p;
  });
  if (done) await afterPayment(done, "PAYMENT_SUCCESS");
  return !!done;
}

const state = (paid: number, total: number, refunded = false) => (paid >= total ? "PAID" : paid > 0 ? "PARTIAL" : refunded ? "REFUNDED" : "UNPAID") as "PAID" | "PARTIAL" | "UNPAID" | "REFUNDED";

/** Adds (or, when negative, removes) money from whatever the payment was for. */
async function credit(tx: Tx, p: Payment, amount: number) {
  if (p.orderId) {
    await tx.$executeRaw`SELECT id FROM laundry_orders WHERE id = ${p.orderId} FOR UPDATE`;
    const o = await tx.laundryOrder.update({ where: { id: p.orderId }, data: { paidCents: { increment: amount } } });
    const status = state(o.paidCents, o.totalCents, amount < 0);
    await tx.laundryOrder.update({ where: { id: o.id }, data: { paymentStatus: status } });
    await tx.invoice.updateMany({ where: { orderId: o.id }, data: { paidCents: o.paidCents } });
    if (status === "PAID" && amount > 0) await reward(tx, o.customerId, o.totalCents, o.number);
  } else if (p.bookingId) {
    const b = await tx.carWashBooking.update({ where: { id: p.bookingId }, data: { paidCents: { increment: amount } } });
    const status = state(b.paidCents, b.totalCents, amount < 0);
    await tx.carWashBooking.update({ where: { id: b.id }, data: { paymentStatus: status } });
    await tx.invoice.updateMany({ where: { bookingId: b.id }, data: { paidCents: b.paidCents } });
    if (status === "PAID" && amount > 0) await reward(tx, b.customerId, b.totalCents, b.number);
  } else if (p.membershipId) {
    const m = await tx.membership.findUniqueOrThrow({ where: { id: p.membershipId }, include: { package: true } });
    await tx.membership.update({
      where: { id: m.id },
      data: amount > 0 ? { status: "ACTIVE", remaining: m.package.credits, expiresAt: new Date(Date.now() + m.package.validDays * 864e5) } : { status: "CANCELLED", remaining: 0 },
    });
  } else if (p.invoiceId) {
    // Corporate statement: allocate to the oldest unpaid work first.
    await tx.invoice.update({ where: { id: p.invoiceId }, data: { paidCents: { increment: amount } } });
    let left = amount;
    for (const model of ["laundryOrder", "carWashBooking"] as const) {
      const rows = await (tx[model] as any).findMany({ where: { statementId: p.invoiceId }, orderBy: { createdAt: amount > 0 ? "asc" : "desc" } });
      for (const r of rows) {
        const part = left > 0 ? Math.min(left, r.totalCents - r.paidCents) : -Math.min(-left, r.paidCents);
        if (!part) continue;
        await (tx[model] as any).update({ where: { id: r.id }, data: { paidCents: r.paidCents + part, paymentStatus: state(r.paidCents + part, r.totalCents, part < 0) } });
        left -= part;
      }
    }
  }
}

/** Loyalty points (once per reference) and the one-time referral bonus. */
async function reward(tx: Tx, userId: string, totalCents: number, number: string) {
  const s = await getSettings();
  const add = async (uid: string, points: number, reason: string) => {
    if (points <= 0) return;
    await tx.loyaltyAccount.upsert({ where: { userId: uid }, update: { points: { increment: points } }, create: { userId: uid, points } });
    await tx.loyaltyTransaction.create({ data: { userId: uid, points, reason, reference: number } });
  };
  if (await tx.loyaltyTransaction.findFirst({ where: { userId, reference: number, reason: "Earned" } })) return;
  await add(userId, Math.floor(totalCents / 10000) * s.loyalty.pointsPer100, "Earned");
  const profile = await tx.customerProfile.findUnique({ where: { userId } });
  if (profile?.referredById && !profile.referralRewardedAt) {
    await tx.customerProfile.update({ where: { userId }, data: { referralRewardedAt: new Date() } });
    await add(profile.referredById, s.loyalty.referralPoints, "Referral bonus");
    await add(userId, s.loyalty.referralPoints, "Welcome referral bonus");
  }
}

async function afterPayment(p: Payment, event: "PAYMENT_SUCCESS" | "PAYMENT_FAILED") {
  const s = await getSettings();
  const o = p.orderId ? await db.laundryOrder.findUnique({ where: { id: p.orderId } }) : null;
  const b = p.bookingId ? await db.carWashBooking.findUnique({ where: { id: p.bookingId } }) : null;
  await notify(p.customerId, event, {
    amount: money(p.amountCents, s.locale.currency), number: o?.number ?? b?.number ?? p.reference, receipt: p.receipt ?? p.reference, reason: p.failureReason ?? "",
  }, o ? `/account/orders/${o.id}` : b ? `/account/bookings/${b.id}` : "/account/payments");
  await publish({ topic: "payments", id: p.id, users: [p.customerId], perms: ["finance.view", "payments.record"] });
  if (o) await publishOrder(o);
  if (b) await publishBooking(b);
}

export async function markFailed(paymentId: string, reason: string) {
  const n = await db.payment.updateMany({ where: { id: paymentId, status: "PENDING" }, data: { status: "FAILED", failureReason: reason } });
  if (n.count) await afterPayment(await db.payment.findUniqueOrThrow({ where: { id: paymentId } }), "PAYMENT_FAILED");
}

/** Asks the provider for the truth about a pending payment. */
export async function verifyWithProvider(p: Payment, callback?: { receipt?: string; amountCents?: number }) {
  if (p.method === "MPESA_STK" && p.providerRef && providers().mpesa) {
    const token = await darajaToken();
    const { data } = await http(`${darajaBase()}/mpesa/stkpushquery/v1/query`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ ...stkPassword(), CheckoutRequestID: p.providerRef }) });
    await db.paymentTransaction.create({ data: { paymentId: p.id, provider: "MPESA", kind: "QUERY", payload: data } });
    if (data.ResultCode === undefined) return; // still processing
    if (String(data.ResultCode) === "0") {
      // The query API confirms success but returns no receipt; use the callback's when we have it.
      await applySuccess(p.id, callback?.receipt ?? null, p.amountCents);
    } else await markFailed(p.id, data.ResultDesc || "Payment was not completed");
  }
  if (p.method === "CARD" && providers().card) {
    const { data } = await http(`${env.PAYSTACK_BASE_URL || "https://api.paystack.co"}/transaction/verify/${encodeURIComponent(p.reference)}`, { headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` } });
    await db.paymentTransaction.create({ data: { paymentId: p.id, provider: "PAYSTACK", kind: "QUERY", payload: data } });
    if (data.data?.status === "success" && data.data.amount === p.amountCents) await applySuccess(p.id, `PSK-${data.data.id}`, p.amountCents);
    else if (["failed", "abandoned", "reversed"].includes(data.data?.status)) await markFailed(p.id, "Card payment was not completed");
  }
}

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const callbackSecretOk = (v: string) => !!env.MPESA_CALLBACK_SECRET && safeEqual(v, env.MPESA_CALLBACK_SECRET);

async function logOnce(data: Prisma.PaymentTransactionUncheckedCreateInput) {
  try { return await db.paymentTransaction.create({ data }); }
  catch (e) { if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null; throw e; }
}

export async function stkCallback(payload: any) {
  const cb = payload?.Body?.stkCallback;
  if (!cb?.CheckoutRequestID) throw bad("Malformed callback");
  const p = await db.payment.findUnique({ where: { providerRef: String(cb.CheckoutRequestID) } });
  const meta = Object.fromEntries((cb.CallbackMetadata?.Item ?? []).map((i: any) => [i.Name, i.Value]));
  await logOnce({ paymentId: p?.id, provider: "MPESA", kind: "CALLBACK", dedupeKey: `stk:${cb.CheckoutRequestID}:${cb.ResultCode}`, matched: !!p, payload });
  if (!p) return;
  if (p.status === "SUCCESS") {
    if (!p.receipt && meta.MpesaReceiptNumber) await db.payment.update({ where: { id: p.id }, data: { receipt: String(meta.MpesaReceiptNumber) } });
    return;
  }
  if (Number(cb.ResultCode) === 0 && Math.round(Number(meta.Amount) * 100) !== p.amountCents) {
    await notifyStaff("finance.manage", "PAYMENT_MISMATCH", `Amount mismatch on ${p.reference}. Reconcile manually.`, "/admin/finance");
    return;
  }
  // The callback is unsigned, so the provider is queried before any money is credited.
  await verifyWithProvider(p, { receipt: meta.MpesaReceiptNumber ? String(meta.MpesaReceiptNumber) : undefined });
}

/** Paybill / Till confirmations (C2B). Authenticated by the secret URL registered with Safaricom. */
export async function c2bConfirmation(payload: any) {
  const receipt = String(payload?.TransID ?? "");
  const amount = Math.round(Number(payload?.TransAmount) * 100);
  if (!receipt || !(amount > 0)) throw bad("Malformed confirmation");
  const log = await logOnce({ provider: "MPESA", kind: "C2B", dedupeKey: `c2b:${receipt}`, matched: false, payload });
  if (!log || (await db.payment.findUnique({ where: { receipt } }))) return;
  const claim = await db.payment.findUnique({ where: { providerRef: `CLAIM:${receipt}` } });
  if (claim) { await applySuccess(claim.id, receipt, amount); await db.paymentTransaction.update({ where: { id: log.id }, data: { matched: true, paymentId: claim.id } }); return; }
  const ref = String(payload.BillRefNumber ?? "").trim().toUpperCase();
  if (await matchTransaction(log.id, ref)) return;
  await notifyStaff("finance.manage", "UNMATCHED_PAYMENT", `M-Pesa ${receipt} could not be matched to an order`, "/admin/finance");
}

export async function matchTransaction(logId: string, number: string) {
  const log = await db.paymentTransaction.findUnique({ where: { id: logId } });
  const payload = log?.payload as any;
  if (!log || log.matched || log.kind !== "C2B") return false;
  const o = await db.laundryOrder.findUnique({ where: { number } });
  const b = o ? null : await db.carWashBooking.findUnique({ where: { number } });
  if (!o && !b) return false;
  const amount = Math.round(Number(payload.TransAmount) * 100);
  const p = await db.payment.create({ data: { reference: reference(), customerId: (o ?? b)!.customerId, orderId: o?.id, bookingId: b?.id, method: env.MPESA_TILL_NUMBER ? "MPESA_TILL" : "MPESA_PAYBILL", amountCents: amount, phone: String(payload.MSISDN ?? "") } });
  await db.paymentTransaction.update({ where: { id: logId }, data: { matched: true, paymentId: p.id } });
  await applySuccess(p.id, String(payload.TransID), amount);
  return true;
}

export async function paystackWebhook(raw: string, signature: string) {
  if (!env.PAYSTACK_SECRET_KEY) throw bad("Not configured");
  const expected = createHmac("sha512", env.PAYSTACK_SECRET_KEY).update(raw).digest("hex");
  if (!safeEqual(expected, signature)) throw bad("Bad signature");
  const body = JSON.parse(raw);
  const p = await db.payment.findUnique({ where: { reference: String(body.data?.reference) } });
  await logOnce({ paymentId: p?.id, provider: "PAYSTACK", kind: "CALLBACK", dedupeKey: `psk:${body.event}:${body.data?.id}`, matched: !!p, payload: body });
  if (p && p.status !== "SUCCESS") await verifyWithProvider(p);
}

export async function refund(paymentId: string, amountCents: number, reason: string, externalRef: string, user: AuthUser) {
  const p = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM payments WHERE id = ${paymentId} FOR UPDATE`;
    const x = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!x || !["SUCCESS", "PARTIALLY_REFUNDED"].includes(x.status)) throw bad("Only successful payments can be refunded");
    if (amountCents <= 0 || amountCents > x.amountCents - x.refundedCents) throw bad("Refund exceeds what is left on this payment");
    const refundedCents = x.refundedCents + amountCents;
    const u = await tx.payment.update({ where: { id: x.id }, data: { refundedCents, status: refundedCents === x.amountCents ? "REFUNDED" : "PARTIALLY_REFUNDED" } });
    await tx.paymentTransaction.create({ data: { paymentId: x.id, provider: "MANUAL", kind: "REFUND", payload: { amountCents, reason, externalRef, by: user.fullName } } });
    await credit(tx, x, -amountCents);
    return u;
  });
  await audit(user, "payment.refund", "Payment", p.id, { amountCents, reason, externalRef });
  await publish({ topic: "payments", id: p.id, users: [p.customerId], perms: ["finance.view"] });
  return p;
}

export async function corporateStatement(accountId: string, user: AuthUser) {
  const account = await db.corporateAccount.findUniqueOrThrow({ where: { id: accountId } });
  const inv = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"credit:" + accountId}))`;
    const where = { corporateAccountId: accountId, statementId: null, status: { not: "CANCELLED" } };
    const orders = await tx.laundryOrder.findMany({ where });
    const bookings = await tx.carWashBooking.findMany({ where });
    const all = [...orders, ...bookings];
    if (!all.length) throw bad("There is nothing new to invoice");
    const inv = await tx.invoice.create({
      data: {
        number: await nextNumber(tx, "ST"), corporateAccountId: accountId, periodStart: new Date(Math.min(...all.map((x) => +x.createdAt))), periodEnd: new Date(),
        totalCents: all.reduce((n, x) => n + x.totalCents, 0), paidCents: all.reduce((n, x) => n + x.paidCents, 0), dueAt: new Date(Date.now() + account.paymentTermDays * 864e5),
      },
    });
    await tx.laundryOrder.updateMany({ where: { id: { in: orders.map((o) => o.id) } }, data: { statementId: inv.id } });
    await tx.carWashBooking.updateMany({ where: { id: { in: bookings.map((o) => o.id) } }, data: { statementId: inv.id } });
    return inv;
  });
  await audit(user, "corporate.statement", "Invoice", inv.id, { accountId });
  return inv;
}
