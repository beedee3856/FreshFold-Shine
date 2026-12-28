import { randomInt, timingSafeEqual } from "crypto";
import { db } from "../db";
import { bad, conflict, forbidden, notFound } from "../errors";
import { getSettings } from "../settings";
import { notify, notifyStaff } from "../notify";
import { publish } from "../realtime";
import { AuthUser } from "../auth";
import { audit } from "../http";
import { announce, publishOrder, writeStatus } from "./orders";

export const LIVE = ["ON_THE_WAY", "ARRIVED", "COLLECTED", "IN_TRANSIT"];
export const OPEN = ["ASSIGNED", "ACCEPTED", "ON_THE_WAY", "ARRIVED", "IN_TRANSIT"];

export async function assignDriver(orderId: string, kind: "PICKUP" | "DELIVERY", driverId: string, user: AuthUser) {
  const s = await getSettings();
  const result = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM laundry_orders WHERE id = ${orderId} FOR UPDATE`;
    let order = await tx.laundryOrder.findUnique({ where: { id: orderId } });
    if (!order) throw notFound("Order not found");
    const driver = await tx.driver.findFirst({ where: { userId: driverId, user: { status: "ACTIVE" } }, include: { user: true } });
    if (!driver?.available) throw bad("That driver is not available");
    const effective = order.status;
    if (kind === "PICKUP") {
      if (order.pickupType !== "PICKUP" || !["ORDER_PLACED", "ORDER_CONFIRMED", "PICKUP_SCHEDULED", "DRIVER_ASSIGNED", "DRIVER_EN_ROUTE"].includes(effective)) throw bad("This order is not waiting for pickup");
    } else {
      if (order.fulfilment !== "DELIVERY" || !["READY", "DELIVERY_ASSIGNED", "OUT_FOR_DELIVERY"].includes(effective)) throw bad("The order must be ready before a delivery driver is assigned");
      if (s.policy.requirePaymentBeforeDispatch && order.paymentStatus !== "PAID" && !["ON_DELIVERY", "CORPORATE_CREDIT"].includes(order.paymentMethod)) throw bad("Payment is required before dispatch");
    }
    const table: any = kind === "PICKUP" ? tx.pickupRequest : tx.deliveryRequest;
    const base = kind === "PICKUP"
      ? { orderId, address: order.pickupAddress, lat: order.pickupLat, lng: order.pickupLng, scheduledAt: order.pickupAt }
      : { orderId, address: order.deliveryAddress, lat: order.deliveryLat, lng: order.deliveryLng, scheduledAt: order.deliveryAt };
    const request = (await table.findFirst({ where: { orderId, status: { notIn: ["COMPLETED", "CANCELLED"] } } })) ?? (await table.create({ data: base }));
    const link = kind === "PICKUP" ? { pickupRequestId: request.id } : { deliveryRequestId: request.id };
    await tx.driverAssignment.updateMany({ where: { ...link, status: { in: [...OPEN, "COLLECTED"] } }, data: { status: "REASSIGNED" } });
    const a = await tx.driverAssignment.create({ data: { driverId, kind, ...link, otp: String(randomInt(100000, 1000000)) } });
    await table.update({ where: { id: request.id }, data: { status: "ASSIGNED" } });
    const target = kind === "PICKUP" ? "DRIVER_ASSIGNED" : "DELIVERY_ASSIGNED";
    if (order.status !== target) order = await writeStatus(tx, order, target, user.id, `Driver: ${driver.user.fullName}`);
    return { a, order, driver };
  });
  await audit(user, "delivery.assign", "LaundryOrder", orderId, { kind, driverId });
  await notify(result.order.customerId, "DRIVER_ASSIGNED", { number: result.order.number, driver: result.driver.user.fullName }, `/account/orders/${orderId}`);
  await notify(driverId, "NEW_ASSIGNMENT", {}, `/driver/jobs/${result.a.id}`);
  await publishOrder(result.order);
  await publish({ topic: "deliveries", id: result.a.id, users: [driverId], perms: ["delivery.manage"] });
  return { id: result.a.id };
}

async function mine(id: string, user: AuthUser) {
  const a = await db.driverAssignment.findUnique({ where: { id }, include: { pickupRequest: { include: { order: true } }, deliveryRequest: { include: { order: true } }, driver: { include: { user: true } } } });
  if (!a || a.driverId !== user.id) throw notFound("Assignment not found");
  const request = (a.pickupRequest ?? a.deliveryRequest)!;
  return { a, request, order: request.order };
}

export type Proof = { method?: "OTP" | "SIGNATURE" | "PHOTO"; otp?: string; signature?: string; photoFileId?: string; reason?: string };
const NEXT: Record<string, Record<string, string[]>> = {
  PICKUP: { ASSIGNED: ["ACCEPTED", "FAILED"], ACCEPTED: ["ON_THE_WAY", "FAILED"], ON_THE_WAY: ["ARRIVED", "FAILED"], ARRIVED: ["COLLECTED", "FAILED"] },
  DELIVERY: { ASSIGNED: ["ACCEPTED", "FAILED"], ACCEPTED: ["ON_THE_WAY", "FAILED"], ON_THE_WAY: ["ARRIVED", "IN_TRANSIT", "FAILED"], IN_TRANSIT: ["ARRIVED", "FAILED"], ARRIVED: ["DELIVERED", "FAILED"] },
};
export const nextSteps = (kind: string, status: string) => NEXT[kind]?.[status] ?? [];

export async function driverUpdate(id: string, status: string, proof: Proof, user: AuthUser) {
  const { a, request, order } = await mine(id, user);
  if (!nextSteps(a.kind, a.status).includes(status)) throw bad("That update is not possible right now");
  if (["CANCELLED", "COMPLETED"].includes(order.status)) throw bad("This order is closed");

  if (status === "DELIVERED") {
    if (proof.method === "OTP") {
      if (a.otpAttempts >= 5) throw bad("Too many wrong codes. Use a signature or photo.");
      const ok = proof.otp?.length === 6 && timingSafeEqual(Buffer.from(proof.otp), Buffer.from(a.otp));
      if (!ok) { await db.driverAssignment.update({ where: { id }, data: { otpAttempts: { increment: 1 } } }); throw bad("That delivery code is not correct"); }
    } else if (proof.method === "SIGNATURE") {
      if (!proof.signature?.startsWith("data:image/png;base64,") || proof.signature.length < 500 || proof.signature.length > 300_000) throw bad("Capture the customer's signature");
    } else if (proof.method === "PHOTO") {
      if (!proof.photoFileId || !(await db.storedFile.findFirst({ where: { id: proof.photoFileId, ownerId: user.id } }))) throw bad("Upload a delivery photo");
    } else throw bad("Choose how the delivery is being confirmed");
    if (order.paymentMethod === "ON_DELIVERY" && order.paymentStatus !== "PAID") throw bad("Payment on delivery must be recorded by a cashier or received online first");
  }
  if (status === "FAILED" && !proof.reason?.trim()) throw bad("Give a reason");

  const orderStatus =
    status === "ON_THE_WAY" ? (a.kind === "PICKUP" ? "DRIVER_EN_ROUTE" : "OUT_FOR_DELIVERY")
    : status === "COLLECTED" ? "LAUNDRY_COLLECTED"
    : status === "DELIVERED" ? "DELIVERED"
    : status === "FAILED" ? (a.kind === "PICKUP" ? "PICKUP_SCHEDULED" : "READY") : null;

  const updated = await db.$transaction(async (tx) => {
    const done = ["COLLECTED", "DELIVERED", "FAILED"].includes(status);
    const n = await tx.driverAssignment.updateMany({
      where: { id, status: a.status },
      data: {
        status, ...(status === "ON_THE_WAY" ? { startedAt: new Date() } : {}), ...(done ? { completedAt: new Date(), etaAt: null } : {}),
        ...(status === "DELIVERED" ? { proofMethod: proof.method, signature: proof.method === "SIGNATURE" ? proof.signature : null, proofFileId: proof.method === "PHOTO" ? proof.photoFileId : null } : {}),
        ...(status === "FAILED" ? { failureReason: proof.reason } : {}),
      },
    });
    if (!n.count) throw conflict("This assignment was just updated. Refresh and retry.");
    if (done) {
      const data = { status: status === "FAILED" ? "PENDING" : "COMPLETED" };
      if (a.kind === "PICKUP") await tx.pickupRequest.update({ where: { id: request.id }, data });
      else await tx.deliveryRequest.update({ where: { id: request.id }, data });
    }
    if (orderStatus && !["ON_HOLD", "AWAITING_CONFIRMATION"].includes(order.status) && orderStatus !== order.status) {
      let o = await writeStatus(tx, order, orderStatus, user.id, status === "FAILED" ? `${a.kind === "PICKUP" ? "Pickup" : "Delivery"} failed: ${proof.reason}` : "");
      if (status === "DELIVERED" && o.paymentStatus === "PAID") o = await writeStatus(tx, o, "COMPLETED", user.id);
      return o;
    }
    return order;
  });
  await audit(user, "delivery.status", "DriverAssignment", id, { status, method: proof.method, reason: proof.reason });
  if (status === "ON_THE_WAY") await notify(order.customerId, "DRIVER_STARTED", { number: order.number, driver: user.fullName }, `/account/orders/${order.id}`);
  if (status === "DELIVERED") await notify(order.customerId, "DELIVERED", { number: order.number }, `/account/orders/${order.id}`);
  else if (orderStatus) await announce(updated, order.status);
  if (status === "FAILED") await notifyStaff("delivery.manage", "DELIVERY_FAILED", `${order.number}: ${proof.reason}`, `/admin/orders/${order.id}`);
  await publishOrder(updated);
  await publish({ topic: "deliveries", id, users: [user.id, order.customerId], perms: ["delivery.manage"] });
}

export const metres = (a: [number, number], b: [number, number]) => {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(h));
};

/** Road ETA from an OSRM-compatible routing service; labelled estimate if unreachable. */
async function eta(from: [number, number], to: [number, number]) {
  const base = process.env.ROUTING_URL ?? "https://router.project-osrm.org";
  if (base !== "off") {
    try {
      const r = await fetch(`${base}/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=false`, { signal: AbortSignal.timeout(3000) });
      const seconds = (await r.json()).routes?.[0]?.duration;
      if (r.ok && seconds !== undefined) return { etaAt: new Date(Date.now() + seconds * 1000), etaSource: "route" };
    } catch {}
  }
  return { etaAt: new Date(Date.now() + ((metres(from, to) * 1.4) / (22_000 / 3600)) * 1000), etaSource: "straight-line estimate" };
}

export async function recordLocation(id: string, lat: number, lng: number, accuracy: number | undefined, user: AuthUser) {
  const { a, request, order } = await mine(id, user);
  if (!LIVE.includes(a.status)) throw forbidden("Location is only shared during an active job");
  if (a.kind === "PICKUP" && a.status === "COLLECTED") throw forbidden("This pickup is finished");
  const last = await db.deliveryTracking.findFirst({ where: { assignmentId: id }, orderBy: { createdAt: "desc" } });
  if (last && Date.now() - +last.createdAt < 2000) return { throttled: true };
  await db.deliveryTracking.create({ data: { assignmentId: id, lat, lng, accuracy } });
  if (request.lat != null && request.lng != null) {
    const to: [number, number] = [request.lat, request.lng];
    const e = await eta([lat, lng], to);
    await db.driverAssignment.update({ where: { id }, data: e });
    if (!a.nearNotifiedAt && metres([lat, lng], to) < 600) {
      const first = await db.driverAssignment.updateMany({ where: { id, nearNotifiedAt: null }, data: { nearNotifiedAt: new Date() } });
      if (first.count) await notify(order.customerId, "DRIVER_NEARBY", { number: order.number }, `/account/orders/${order.id}`);
    }
  }
  await publish({ topic: "location", id: order.id, users: [order.customerId], perms: ["delivery.manage"] });
  return { ok: true };
}
