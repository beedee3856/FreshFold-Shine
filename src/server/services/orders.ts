import { z } from "zod";
import { LaundryOrder } from "@prisma/client";
import { db, nextNumber, Tx } from "../db";
import { bad, conflict, forbidden, notFound } from "../errors";
import { getSettings } from "../settings";
import { publish } from "../realtime";
import { notify, notifyStaff } from "../notify";
import { AuthUser } from "../auth";
import { audit, has } from "../http";
import { PROCESSING_STAGES, STAFF_STAGES, STATUS_LABELS, HOLD_STATES, PAYMENT_METHODS } from "@/lib/constants";
import { money } from "@/lib/format";
import { quoteLaundry, applyPromo, applyTax } from "./pricing";

export const orderInput = z.object({
  branchId: z.string().min(1, "Choose a branch"),
  items: z.array(z.object({ priceId: z.string(), qty: z.coerce.number().positive() })).min(1, "Add at least one item"),
  addonIds: z.array(z.string()).default([]),
  notes: z.string().max(1000).default(""),
  pickupType: z.enum(["PICKUP", "DROPOFF"]).default("PICKUP"),
  fulfilment: z.enum(["DELIVERY", "COLLECTION"]).default("DELIVERY"),
  pickupAddressId: z.string().optional(), deliveryAddressId: z.string().optional(),
  pickupAt: z.coerce.date().optional(), deliveryAt: z.coerce.date().optional(),
  promoCode: z.string().max(40).optional(), redeemPoints: z.coerce.number().int().min(0).optional(),
  paymentMethod: z.string().refine((m) => m in PAYMENT_METHODS, "Choose a payment method"),
});
export type OrderInput = z.infer<typeof orderInput>;

export function buildWorkflow(pickupType: string, fulfilment: string, serviceSteps: string[][]) {
  const wanted = new Set(serviceSteps.flat());
  return [
    "ORDER_PLACED", "ORDER_CONFIRMED",
    ...(pickupType === "PICKUP" ? ["PICKUP_SCHEDULED", "DRIVER_ASSIGNED", "DRIVER_EN_ROUTE", "LAUNDRY_COLLECTED"] : []),
    "RECEIVED", "WEIGHING",
    ...PROCESSING_STAGES.filter((s) => wanted.has(s)),
    "READY",
    ...(fulfilment === "DELIVERY" ? ["DELIVERY_ASSIGNED", "OUT_FOR_DELIVERY", "DELIVERED"] : []),
    "COMPLETED",
  ];
}

export async function createOrder(customerId: string, input: OrderInput, actor: AuthUser) {
  const s = await getSettings();
  if (input.paymentMethod !== "CORPORATE_CREDIT" && !s.payments.enabled.includes(input.paymentMethod)) throw bad("That payment method is not available");
  const branch = await db.branch.findFirst({ where: { id: input.branchId, active: true } });
  if (!branch) throw bad("That branch is not available");
  if (input.pickupType === "PICKUP" && (!input.pickupAddressId || !input.pickupAt)) throw bad("Choose a pickup address and time");
  if (input.fulfilment === "DELIVERY" && !input.deliveryAddressId) throw bad("Choose a delivery address");
  if (input.pickupAt && input.pickupAt.getTime() < Date.now() - 5 * 60_000) throw bad("Pickup time must be in the future");
  if (input.deliveryAt && input.deliveryAt <= (input.pickupAt ?? new Date())) throw bad("Delivery time must be after pickup");

  const order = await db.$transaction(async (tx) => {
    const address = async (id?: string) => {
      if (!id) return null;
      const a = await tx.customerAddress.findFirst({ where: { id, userId: customerId } });
      if (!a) throw bad("Address not found");
      return a;
    };
    const pickup = input.pickupType === "PICKUP" ? await address(input.pickupAddressId) : null;
    const delivery = input.fulfilment === "DELIVERY" ? await address(input.deliveryAddressId) : null;
    const q = await quoteLaundry(input, customerId, branch.id, tx);
    if (!q.meetsMinimum) throw bad(`The minimum order is ${money(s.pricing.minOrder, s.locale.currency)}`);

    if (input.paymentMethod === "CORPORATE_CREDIT") await checkCredit(tx, q.corporateAccountId, q.total);
    if (input.paymentMethod === "ON_DELIVERY" && input.fulfilment !== "DELIVERY") throw bad("Pay on delivery needs a delivery");

    const services = await tx.service.findMany({ where: { id: { in: q.serviceIds } } });
    const readyAt = new Date((input.pickupAt ?? new Date()).getTime() + q.processingHours * 3600_000);
    if (input.deliveryAt && input.deliveryAt < readyAt) throw bad(`These services need ${q.processingHours} hours. Choose a later delivery time.`);
    const text = (a: typeof pickup) => (a ? `${a.line}${a.instructions ? ` (${a.instructions})` : ""}` : "");
    const number = await nextNumber(tx, "LD");
    const o = await tx.laundryOrder.create({
      data: {
        number, customerId, branchId: branch.id, workflow: buildWorkflow(input.pickupType, input.fulfilment, services.map((x) => x.workflow)),
        paymentMethod: input.paymentMethod, pickupType: input.pickupType, fulfilment: input.fulfilment,
        pickupAddress: text(pickup), pickupLat: pickup?.lat, pickupLng: pickup?.lng,
        deliveryAddress: text(delivery), deliveryLat: delivery?.lat, deliveryLng: delivery?.lng,
        pickupAt: input.pickupAt, deliveryAt: input.deliveryAt, estimatedReadyAt: readyAt, notes: input.notes,
        subtotalCents: q.subtotal, discountCents: q.discount, pickupFeeCents: q.pickupFee, deliveryFeeCents: q.deliveryFee,
        taxCents: q.tax, totalCents: q.total, approvedTotalCents: q.total, promotionId: q.promotionId, pointsRedeemed: q.pointsRedeemed,
        corporateAccountId: input.paymentMethod === "CORPORATE_CREDIT" ? q.corporateAccountId : null, addons: q.addons,
        items: { create: q.items },
        history: { create: { status: "ORDER_PLACED", userId: actor.id } },
        ...(pickup ? { pickups: { create: { address: text(pickup), lat: pickup.lat, lng: pickup.lng, scheduledAt: input.pickupAt } } } : {}),
      },
    });
    await redeem(tx, customerId, o.id, q.promotionId, q.pointsRedeemed, number);
    await tx.invoice.create({ data: { number: await nextNumber(tx, "INV"), orderId: o.id, totalCents: o.totalCents, corporateAccountId: o.corporateAccountId } });
    return o;
  });

  await audit(actor, "order.create", "LaundryOrder", order.id, { number: order.number, total: order.totalCents });
  await notify(customerId, "ORDER_RECEIVED", { number: order.number, total: money(order.totalCents, s.locale.currency) }, `/account/orders/${order.id}`);
  await notifyStaff("orders.manage", "NEW_ORDER", `New laundry order ${order.number}`, `/admin/orders/${order.id}`);
  await publishOrder(order);
  return order;
}

export async function checkCredit(tx: Tx, accountId: string | null, amount: number) {
  if (!accountId) throw bad("Your profile is not linked to a corporate account");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"credit:" + accountId}))`;
  const a = await tx.corporateAccount.findUniqueOrThrow({ where: { id: accountId } });
  const where = { corporateAccountId: accountId, status: { not: "CANCELLED" } };
  const o = await tx.laundryOrder.aggregate({ where, _sum: { totalCents: true, paidCents: true } });
  const b = await tx.carWashBooking.aggregate({ where, _sum: { totalCents: true, paidCents: true } });
  const owed = (o._sum.totalCents ?? 0) - (o._sum.paidCents ?? 0) + (b._sum.totalCents ?? 0) - (b._sum.paidCents ?? 0);
  if (owed + amount > a.creditLimitCents) throw bad("This would exceed the company credit limit");
}

export async function redeem(tx: Tx, userId: string, reference: string, promotionId: string | null, points: number, number: string) {
  if (promotionId) {
    const p = await tx.promotion.findUniqueOrThrow({ where: { id: promotionId } });
    const n = await tx.promotion.updateMany({ where: { id: p.id, ...(p.usageLimit != null ? { usedCount: { lt: p.usageLimit } } : {}) }, data: { usedCount: { increment: 1 } } });
    if (!n.count) throw conflict("That promo code has just been used up");
    await tx.promotionUse.create({ data: { promotionId, userId, reference } });
  }
  if (points) {
    const n = await tx.loyaltyAccount.updateMany({ where: { userId, points: { gte: points } }, data: { points: { decrement: points } } });
    if (!n.count) throw conflict("Not enough loyalty points");
    await tx.loyaltyTransaction.create({ data: { userId, points: -points, reason: "Redeemed", reference: number } });
  }
}

export async function publishOrder(order: Pick<LaundryOrder, "id" | "customerId" | "assignedStaffId">, extraUsers: string[] = []) {
  const drivers = await db.driverAssignment.findMany({
    where: { OR: [{ pickupRequest: { orderId: order.id } }, { deliveryRequest: { orderId: order.id } }] }, select: { driverId: true },
  });
  await publish({ topic: "orders", id: order.id, users: [order.customerId, order.assignedStaffId, ...drivers.map((d) => d.driverId), ...extraUsers], perms: ["orders.view", "delivery.manage"] });
}

const EVENT_FOR: Record<string, string> = {
  ORDER_CONFIRMED: "ORDER_CONFIRMED", PICKUP_SCHEDULED: "PICKUP_SCHEDULED", RECEIVED: "RECEIVED", READY: "READY",
  OUT_FOR_DELIVERY: "OUT_FOR_DELIVERY", DELIVERED: "DELIVERED",
};

/** Single writer for status changes: history row + timestamps. Call announce() after commit. */
export async function writeStatus(tx: Tx, order: LaundryOrder, status: string, userId?: string, note = "") {
  const hold = HOLD_STATES.includes(status);
  const o = await tx.laundryOrder.update({
    where: { id: order.id },
    data: {
      status,
      resumeStatus: hold ? (HOLD_STATES.includes(order.status) ? order.resumeStatus : order.status) : null,
      ...(status === "COMPLETED" ? { completedAt: new Date() } : {}),
    },
  });
  await tx.laundryProcessingHistory.create({ data: { orderId: order.id, status, userId, note } });
  return o;
}

export async function announce(order: LaundryOrder, previous: string) {
  const { status } = order;
  const started = PROCESSING_STAGES.includes(status) && !PROCESSING_STAGES.includes(previous);
  const event = started ? "PROCESSING" : status === "FOLDING" ? "LAUNDRY_COMPLETED" : EVENT_FOR[status] ?? "STATUS_UPDATE";
  await notify(order.customerId, event, { number: order.number, status: STATUS_LABELS[status] }, `/account/orders/${order.id}`);
  await publishOrder(order);
}

export async function changeStatus(orderId: string, target: string, user: AuthUser, note = "") {
  const manage = has(user, "orders.manage");
  const { order, previous } = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM laundry_orders WHERE id = ${orderId} FOR UPDATE`;
    const o = await tx.laundryOrder.findUnique({ where: { id: orderId }, include: { history: { select: { status: true } } } });
    if (!o) throw notFound("Order not found");
    if (!manage && o.assignedStaffId !== user.id) throw forbidden("This order is not assigned to you");
    if (["COMPLETED", "CANCELLED"].includes(o.status)) throw bad("This order is closed");
    let next = target;
    if (target === "RESUME") {
      if (!HOLD_STATES.includes(o.status)) throw bad("Order is not on hold");
      if (o.status === "AWAITING_CONFIRMATION" && !manage) throw forbidden("Waiting for the customer to approve the new price");
      if (o.status === "AWAITING_CONFIRMATION") await tx.laundryOrder.update({ where: { id: o.id }, data: { approvedTotalCents: o.totalCents } });
      next = o.resumeStatus ?? "ORDER_PLACED";
    } else if (["ON_HOLD", "PAYMENT_PENDING", "PAYMENT_FAILED"].includes(target)) {
      if (!manage && target !== "ON_HOLD") throw forbidden();
    } else {
      if (o.pickupType === "PICKUP") {
        const waiting = await tx.driverAssignment.count({ where: { pickupRequest: { orderId: o.id }, status: { in: ["ASSIGNED", "ACCEPTED", "ON_THE_WAY", "ARRIVED"] } } });
        const collected = o.history.some((h) => ["LAUNDRY_COLLECTED", "RECEIVED"].includes(h.status));
        if (waiting || (!manage && !collected)) throw bad("This laundry has not been collected yet");
      }
      if (HOLD_STATES.includes(o.status)) throw bad("Resume the order before moving it forward");
      if (!STAFF_STAGES.includes(target) || !o.workflow.includes(target)) throw bad("That stage is not part of this order's workflow");
      const from = o.workflow.indexOf(o.status), to = o.workflow.indexOf(target);
      if (to <= from) throw bad("Orders can only move forward");
      const nextStaff = o.workflow.slice(from + 1).find((x) => STAFF_STAGES.includes(x));
      if (!manage && target !== nextStaff) throw forbidden(`The next stage is ${STATUS_LABELS[nextStaff!]}`);
      if (target === "COMPLETED") {
        if (o.fulfilment === "DELIVERY" && o.status !== "DELIVERED") throw bad("The driver must confirm delivery first");
        if (o.fulfilment === "COLLECTION" && o.paymentStatus !== "PAID" && !o.corporateAccountId) throw bad("Collect payment before handing over the laundry");
      } else if (o.fulfilment === "DELIVERY" && from >= o.workflow.indexOf("DELIVERY_ASSIGNED")) throw bad("Delivery stages are updated by the driver");
    }
    return { order: await writeStatus(tx, o, next, user.id, note), previous: o.status };
  });
  await audit(user, "order.status", "LaundryOrder", order.id, { from: previous, to: order.status, note });
  await announce(order, previous);
  return order;
}

export const adjustInput = z.object({
  items: z.array(z.object({ id: z.string(), qty: z.coerce.number().min(0).max(1000) })).default([]),
  weightKg: z.coerce.number().min(0).max(5000).optional(),
  extra: z.coerce.number().min(0).max(1_000_000).optional(),
  extraReason: z.string().max(300).default(""),
  inspectionNotes: z.string().max(2000).optional(),
});

/** Re-prices an order after weighing/inspection. Increases must be approved by the customer. */
export async function adjustOrder(orderId: string, input: z.infer<typeof adjustInput>, user: AuthUser) {
  const s = await getSettings();
  const { order, previous, before } = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM laundry_orders WHERE id = ${orderId} FOR UPDATE`;
    const o = await tx.laundryOrder.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!o) throw notFound("Order not found");
    if (!has(user, "orders.manage") && o.assignedStaffId !== user.id) throw forbidden("This order is not assigned to you");
    if (["COMPLETED", "CANCELLED", "DELIVERED", "OUT_FOR_DELIVERY"].includes(o.status)) throw bad("This order can no longer be re-priced");
    for (const change of input.items) {
      const item = o.items.find((i) => i.id === change.id);
      if (!item) throw bad("Unknown order item");
      item.qty = change.qty; item.totalCents = Math.round(item.unitPriceCents * change.qty);
      await tx.laundryOrderItem.update({ where: { id: item.id }, data: { qty: item.qty, totalCents: item.totalCents } });
    }
    const addons = (o.addons as { priceCents: number }[]).reduce((n, a) => n + a.priceCents, 0);
    const subtotal = o.items.reduce((n, i) => n + i.totalCents, 0) + addons;
    const points = o.pointsRedeemed * s.loyalty.pointValueCents;
    let promo = 0;
    if (o.promotionId) {
      const p = await tx.promotion.findUniqueOrThrow({ where: { id: o.promotionId } });
      const base = p.serviceId ? o.items.filter((i) => i.serviceId === p.serviceId).reduce((n, i) => n + i.totalCents, 0) : subtotal;
      promo = p.type === "PERCENT" ? Math.round((base * p.value) / 100) : Math.min(p.value, base);
    }
    const discount = Math.min(subtotal, promo + points);
    const extra = input.extra !== undefined ? Math.round(input.extra * 100) : o.extraCents;
    if (extra && !(input.extraReason || o.extraReason)) throw bad("Explain the additional charge to the customer");
    const { tax, total } = applyTax(subtotal - discount + o.pickupFeeCents + o.deliveryFeeCents + extra, s.pricing.taxRate, s.pricing.taxInclusive);
    const paymentStatus = o.paidCents >= total ? "PAID" : o.paidCents > 0 ? "PARTIAL" : "UNPAID";
    let updated = await tx.laundryOrder.update({
      where: { id: o.id },
      data: {
        subtotalCents: subtotal, discountCents: discount, extraCents: extra, extraReason: input.extraReason || o.extraReason, taxCents: tax, totalCents: total, paymentStatus,
        weightKg: input.weightKg ?? o.weightKg, inspectionNotes: input.inspectionNotes ?? o.inspectionNotes,
        approvedTotalCents: total <= o.approvedTotalCents ? total : o.approvedTotalCents,
      },
    });
    await tx.invoice.updateMany({ where: { orderId: o.id }, data: { totalCents: total } });
    if (total > o.approvedTotalCents && o.status !== "AWAITING_CONFIRMATION")
      updated = await writeStatus(tx, updated, "AWAITING_CONFIRMATION", user.id, `Price changed from ${money(o.approvedTotalCents, s.locale.currency)} to ${money(total, s.locale.currency)}. ${input.extraReason}`);
    else if (total <= o.approvedTotalCents && o.status === "AWAITING_CONFIRMATION")
      updated = await writeStatus(tx, updated, o.resumeStatus ?? "WEIGHING", user.id, "Price revised");
    return { order: updated, previous: o.status, before: o.totalCents };
  });
  await audit(user, "order.adjust", "LaundryOrder", order.id, { before, after: order.totalCents, ...input });
  if (order.status === "AWAITING_CONFIRMATION")
    await notify(order.customerId, "CONFIRMATION_NEEDED", { number: order.number, total: money(order.totalCents, s.locale.currency) }, `/account/orders/${order.id}`);
  await publishOrder(order);
  return order;
}

export async function customerDecision(orderId: string, user: AuthUser, approve: boolean) {
  const order = await db.$transaction(async (tx) => {
    const o = await tx.laundryOrder.findFirst({ where: { id: orderId, customerId: user.id } });
    if (!o) throw notFound("Order not found");
    if (o.status !== "AWAITING_CONFIRMATION") throw bad("Nothing to approve on this order");
    if (approve) {
      await tx.laundryOrder.update({ where: { id: o.id }, data: { approvedTotalCents: o.totalCents } });
      return writeStatus(tx, o, o.resumeStatus ?? "WEIGHING", user.id, "Customer approved the new price");
    }
    return writeStatus(tx, o, "ON_HOLD", user.id, "Customer declined the new price");
  });
  await notifyStaff("orders.manage", "PRICE_DECISION", `${order.number}: customer ${approve ? "approved" : "declined"} the price change`, `/admin/orders/${order.id}`);
  await publishOrder(order);
  return order;
}

export async function cancelOrder(orderId: string, user: AuthUser, reason: string) {
  const staff = has(user, "orders.manage");
  const order = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM laundry_orders WHERE id = ${orderId} FOR UPDATE`;
    const o = await tx.laundryOrder.findUnique({ where: { id: orderId } });
    if (!o || (!staff && o.customerId !== user.id)) throw notFound("Order not found");
    if (["COMPLETED", "CANCELLED", "DELIVERED"].includes(o.status)) throw bad("This order can no longer be cancelled");
    const effective = o.status === "ON_HOLD" ? o.resumeStatus ?? o.status : o.status;
    if (!staff && !["ORDER_PLACED", "ORDER_CONFIRMED", "PICKUP_SCHEDULED", "DRIVER_ASSIGNED"].includes(effective))
      throw bad("Your laundry is already with us. Open a support ticket to request cancellation.");
    await releaseRewards(tx, o.customerId, o.id, o.promotionId, o.pointsRedeemed, o.number);
    await tx.laundryOrder.update({ where: { id: o.id }, data: { cancelReason: reason } });
    await tx.driverAssignment.updateMany({ where: { OR: [{ pickupRequest: { orderId } }, { deliveryRequest: { orderId } }], status: { notIn: ["DELIVERED", "COLLECTED", "FAILED", "REASSIGNED"] } }, data: { status: "CANCELLED" } });
    await tx.pickupRequest.updateMany({ where: { orderId, status: { not: "COMPLETED" } }, data: { status: "CANCELLED" } });
    return writeStatus(tx, o, "CANCELLED", user.id, reason);
  });
  await audit(user, "order.cancel", "LaundryOrder", order.id, { reason });
  await announce(order, "");
  if (order.paidCents > 0) await notifyStaff("refunds.process", "REFUND_NEEDED", `Cancelled order ${order.number} has payments to refund`, `/admin/orders/${order.id}`);
  return order;
}

export async function releaseRewards(tx: Tx, userId: string, reference: string, promotionId: string | null, points: number, number: string) {
  if (promotionId) {
    const d = await tx.promotionUse.deleteMany({ where: { reference, promotionId } });
    if (d.count) await tx.promotion.update({ where: { id: promotionId }, data: { usedCount: { decrement: 1 } } });
  }
  if (points) {
    await tx.loyaltyAccount.upsert({ where: { userId }, update: { points: { increment: points } }, create: { userId, points } });
    await tx.loyaltyTransaction.create({ data: { userId, points, reason: "Returned after cancellation", reference: number } });
  }
}
export { applyPromo };
