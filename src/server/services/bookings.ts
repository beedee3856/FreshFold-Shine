import { z } from "zod";
import { CarWashBooking } from "@prisma/client";
import { db, nextNumber, Tx } from "../db";
import { bad, conflict, forbidden, notFound } from "../errors";
import { getSettings, Settings } from "../settings";
import { publish } from "../realtime";
import { notify, notifyStaff } from "../notify";
import { AuthUser } from "../auth";
import { audit, has } from "../http";
import { BOOKING_FLOW, PAYMENT_METHODS, STATUS_LABELS } from "@/lib/constants";
import { dateTime, localDate, localTime, zoned } from "@/lib/format";
import { applyPromo, applyTax, corporateContext } from "./pricing";
import { checkCredit, redeem, releaseRewards } from "./orders";

export const bookingInput = z.object({
  branchId: z.string().min(1), serviceId: z.string().min(1), vehicleCategoryId: z.string().min(1, "Choose a vehicle category"),
  registration: z.string().trim().min(3, "Enter the registration number").max(15).transform((v) => v.toUpperCase()),
  make: z.string().trim().min(1, "Enter the make").max(40), model: z.string().trim().min(1, "Enter the model").max(40),
  startsAt: z.coerce.date(), addonIds: z.array(z.string()).default([]), notes: z.string().max(1000).default(""),
  promoCode: z.string().max(40).optional(), membershipId: z.string().optional(),
  paymentMethod: z.string().refine((m) => m in PAYMENT_METHODS, "Choose a payment method"),
});

export async function quoteBooking(input: { serviceId: string; vehicleCategoryId: string; addonIds?: string[]; promoCode?: string }, userId?: string, branchId?: string, tx: Tx = db) {
  const s = await getSettings();
  const service = await tx.service.findFirst({ where: { id: input.serviceId, active: true, kind: "CARWASH" }, include: { prices: { where: { active: true } }, branches: true } });
  if (!service) throw bad("That service is not available");
  if (branchId && service.branches.some((b) => b.branchId === branchId && !b.available)) throw bad("That service is not offered at this branch");
  const options = service.prices.filter((p) => p.vehicleCategoryId === input.vehicleCategoryId && (!p.branchId || p.branchId === branchId));
  const price = options.find((p) => p.branchId) ?? options[0];
  if (!price) throw bad("This service is not priced for that vehicle type. Please request a quotation.");
  const addons = await tx.serviceAddon.findMany({ where: { id: { in: input.addonIds ?? [] }, active: true, kind: "CARWASH", OR: [{ serviceId: null }, { serviceId: service.id }] } });
  const corp = await corporateContext(tx, userId);
  const base = corp.prices.get(price.id) ?? price.priceCents;
  const subtotal = base + addons.reduce((n, a) => n + a.priceCents, 0);
  let discount = 0, promotionId: string | null = null;
  if (input.promoCode) { const r = await applyPromo(tx, input.promoCode, "CARWASH", subtotal, { [service.id]: base }, userId); discount = r.discount; promotionId = r.promotion.id; }
  const { tax, total } = applyTax(subtotal - discount, s.pricing.taxRate, s.pricing.taxInclusive);
  return { service, base, addons: addons.map((a) => ({ id: a.id, name: a.name, priceCents: a.priceCents })), subtotal, discount, tax, total, promotionId, corporateAccountId: corp.accountId, minutes: service.durationMinutes + addons.reduce((n, a) => n + a.minutes, 0) };
}

/** Free bays for an interval; bay time is exclusive. */
async function freeBays(tx: Tx, branchId: string, from: Date, to: Date, ignoreBooking?: string) {
  return tx.washBay.findMany({
    where: { branchId, active: true, slots: { none: { startsAt: { lt: to }, endsAt: { gt: from }, ...(ignoreBooking ? { bookingId: { not: ignoreBooking } } : {}) } } },
    orderBy: { name: "asc" },
  });
}

function checkWindow(s: Settings, branch: { openTime: string; closeTime: string; openDays: number[] }, start: Date, minutes: number) {
  const tz = s.locale.timeZone, day = localDate(start, tz);
  if (s.booking.holidays.includes(day)) return "We are closed on that date";
  if (!branch.openDays.includes(new Date(day + "T12:00:00Z").getUTCDay())) return "The branch is closed on that day";
  if (start < zoned(day, branch.openTime, tz) || start.getTime() + minutes * 60_000 > zoned(day, branch.closeTime, tz).getTime()) return "Outside business hours";
  if (start.getTime() < Date.now() + s.booking.minNoticeMinutes * 60_000) return "Please book a little further ahead";
  if (start.getTime() > Date.now() + s.booking.maxDaysAhead * 864e5) return `Bookings open ${s.booking.maxDaysAhead} days ahead`;
  return null;
}

export async function availability(branchId: string, date: string, minutes: number, ignoreBooking?: string) {
  const s = await getSettings();
  const branch = await db.branch.findFirst({ where: { id: branchId, active: true } });
  if (!branch || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad("Choose a branch and date");
  const tz = s.locale.timeZone;
  const open = zoned(date, branch.openTime, tz), close = zoned(date, branch.closeTime, tz);
  const bays = await db.washBay.findMany({ where: { branchId, active: true }, include: { slots: { where: { startsAt: { lt: close }, endsAt: { gt: open }, ...(ignoreBooking ? { bookingId: { not: ignoreBooking } } : {}) } } } });
  const slots: { startsAt: string; time: string; free: number }[] = [];
  for (let t = open.getTime(); t + minutes * 60_000 <= close.getTime(); t += s.booking.slotMinutes * 60_000) {
    const start = new Date(t), end = new Date(t + minutes * 60_000);
    if (checkWindow(s, branch, start, minutes)) continue;
    const free = bays.filter((b) => !b.slots.some((x) => x.startsAt < end && x.endsAt > start)).length;
    slots.push({ startsAt: start.toISOString(), time: localTime(start, tz), free });
  }
  return slots;
}

/** Serialises reservations per branch; the DB exclusion constraint is the final safety net. */
async function reserve(tx: Tx, bookingId: string, branchId: string, startsAt: Date, endsAt: Date) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"bays:" + branchId}))`;
  const [bay] = await freeBays(tx, branchId, startsAt, endsAt, bookingId);
  if (!bay) throw conflict("That time slot was just taken. Please choose another.");
  await tx.bookingTimeSlot.upsert({ where: { bookingId }, update: { bayId: bay.id, startsAt, endsAt }, create: { bookingId, bayId: bay.id, startsAt, endsAt } });
}

export async function publishBooking(b: Pick<CarWashBooking, "id" | "customerId" | "assignedStaffId">, extra: (string | null)[] = []) {
  await publish({ topic: "bookings", id: b.id, users: [b.customerId, b.assignedStaffId, ...extra], perms: ["carwash.view"] });
}

export async function createBooking(customerId: string, input: z.infer<typeof bookingInput>, actor: AuthUser) {
  const s = await getSettings();
  if ((input.paymentMethod !== "CORPORATE_CREDIT" && !s.payments.enabled.includes(input.paymentMethod)) || input.paymentMethod === "ON_DELIVERY") throw bad("That payment method is not available for car wash");
  const branch = await db.branch.findFirst({ where: { id: input.branchId, active: true } });
  if (!branch) throw bad("That branch is not available");

  const booking = await db.$transaction(async (tx) => {
    const q = await quoteBooking(input, customerId, branch.id, tx);
    const problem = checkWindow(s, branch, input.startsAt, q.minutes);
    if (problem) throw bad(problem);
    let { total, discount, tax, promotionId } = q;
    if (input.membershipId) {
      const m = await tx.membership.findFirst({ where: { id: input.membershipId, userId: customerId, status: "ACTIVE" }, include: { package: true } });
      if (!m || m.remaining < 1 || (m.expiresAt && m.expiresAt < input.startsAt) || m.package.serviceId !== input.serviceId) throw bad("That subscription cannot be used for this booking");
      const used = await tx.membership.updateMany({ where: { id: m.id, remaining: { gt: 0 } }, data: { remaining: { decrement: 1 } } });
      if (!used.count) throw conflict("No washes left on that subscription");
      // The subscription covers the wash itself; add-ons are still charged.
      const t = applyTax(q.subtotal - q.base, s.pricing.taxRate, s.pricing.taxInclusive);
      total = t.total; tax = t.tax; discount = q.base; promotionId = null;
    }
    if (input.paymentMethod === "CORPORATE_CREDIT") await checkCredit(tx, q.corporateAccountId, total);
    const number = await nextNumber(tx, "CW");
    const category = await tx.vehicleCategory.findUniqueOrThrow({ where: { id: input.vehicleCategoryId } });
    const endsAt = new Date(input.startsAt.getTime() + q.minutes * 60_000);
    const b = await tx.carWashBooking.create({
      data: {
        number, customerId, branchId: branch.id, serviceId: q.service.id, serviceName: q.service.name, vehicleCategoryId: category.id, vehicleCategory: category.name,
        registration: input.registration, make: input.make, model: input.model, startsAt: input.startsAt, endsAt, paymentMethod: input.paymentMethod,
        addons: q.addons, subtotalCents: q.subtotal, discountCents: discount, taxCents: tax, totalCents: total, promotionId, membershipId: input.membershipId,
        paymentStatus: total === 0 ? "PAID" : "UNPAID", corporateAccountId: input.paymentMethod === "CORPORATE_CREDIT" ? q.corporateAccountId : null, notes: input.notes,
        history: { create: { status: "BOOKED", userId: actor.id } },
      },
    });
    await reserve(tx, b.id, branch.id, input.startsAt, endsAt);
    await redeem(tx, customerId, b.id, promotionId, 0, number);
    await tx.invoice.create({ data: { number: await nextNumber(tx, "INV"), bookingId: b.id, totalCents: total, corporateAccountId: b.corporateAccountId } });
    return b;
  });
  await audit(actor, "booking.create", "CarWashBooking", booking.id, { number: booking.number });
  await notify(customerId, "BOOKING_CONFIRMED", { number: booking.number, time: dateTime(booking.startsAt, s.locale.timeZone) }, `/account/bookings/${booking.id}`);
  await notifyStaff("carwash.manage", "NEW_BOOKING", `New car wash booking ${booking.number}`, `/admin/carwash/${booking.id}`);
  await publishBooking(booking);
  return booking;
}

async function ownBooking(tx: Tx, id: string, user: AuthUser) {
  await tx.$executeRaw`SELECT id FROM car_wash_bookings WHERE id = ${id} FOR UPDATE`;
  const b = await tx.carWashBooking.findUnique({ where: { id } });
  if (!b || (b.customerId !== user.id && !has(user, "carwash.manage"))) throw notFound("Booking not found");
  if (!["BOOKED", "CONFIRMED"].includes(b.status)) throw bad("This booking can no longer be changed");
  const s = await getSettings();
  if (b.customerId === user.id && b.startsAt.getTime() - Date.now() < s.booking.cancelNoticeHours * 3600_000)
    throw bad(`Changes need at least ${s.booking.cancelNoticeHours} hours' notice. Please call us.`);
  return b;
}

export async function reschedule(id: string, startsAt: Date, user: AuthUser) {
  const s = await getSettings();
  const b = await db.$transaction(async (tx) => {
    const old = await ownBooking(tx, id, user);
    const minutes = (old.endsAt.getTime() - old.startsAt.getTime()) / 60_000;
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: old.branchId } });
    const problem = checkWindow(s, branch, startsAt, minutes);
    if (problem) throw bad(problem);
    const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
    await reserve(tx, old.id, old.branchId, startsAt, endsAt);
    await tx.bookingHistory.create({ data: { bookingId: id, status: old.status, userId: user.id, note: `Rescheduled to ${dateTime(startsAt, s.locale.timeZone)}` } });
    return tx.carWashBooking.update({ where: { id }, data: { startsAt, endsAt, reminderSentAt: null } });
  });
  await audit(user, "booking.reschedule", "CarWashBooking", id, { startsAt });
  await notify(b.customerId, "BOOKING_RESCHEDULED", { number: b.number, time: dateTime(b.startsAt, s.locale.timeZone) }, `/account/bookings/${id}`);
  await publishBooking(b);
  return b;
}

export async function cancelBooking(id: string, user: AuthUser, reason: string) {
  const b = await db.$transaction(async (tx) => {
    const old = await ownBooking(tx, id, user);
    await tx.bookingTimeSlot.deleteMany({ where: { bookingId: id } });
    await releaseRewards(tx, old.customerId, old.id, old.promotionId, 0, old.number);
    if (old.membershipId) await tx.membership.update({ where: { id: old.membershipId }, data: { remaining: { increment: 1 } } });
    await tx.bookingHistory.create({ data: { bookingId: id, status: "CANCELLED", userId: user.id, note: reason } });
    return tx.carWashBooking.update({ where: { id }, data: { status: "CANCELLED", cancelReason: reason } });
  });
  await audit(user, "booking.cancel", "CarWashBooking", id, { reason });
  await notify(b.customerId, "BOOKING_CANCELLED", { number: b.number }, `/account/bookings/${id}`);
  if (b.paidCents > 0) await notifyStaff("refunds.process", "REFUND_NEEDED", `Cancelled booking ${b.number} has payments to refund`, `/admin/carwash/${id}`);
  await publishBooking(b);
  return b;
}

export async function bookingStatus(id: string, status: string, user: AuthUser, note = "") {
  const b = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM car_wash_bookings WHERE id = ${id} FOR UPDATE`;
    const old = await tx.carWashBooking.findUnique({ where: { id } });
    if (!old) throw notFound("Booking not found");
    if (!has(user, "carwash.manage") && old.assignedStaffId !== user.id) throw forbidden("This job is not assigned to you");
    if (["COMPLETED", "CANCELLED", "NO_SHOW"].includes(old.status)) throw bad("This booking is closed");
    if (status === "NO_SHOW") {
      if (!has(user, "carwash.manage")) throw forbidden();
      await tx.bookingTimeSlot.deleteMany({ where: { bookingId: id } });
    } else if (BOOKING_FLOW.indexOf(status) <= BOOKING_FLOW.indexOf(old.status)) throw bad("Jobs can only move forward");
    await tx.bookingHistory.create({ data: { bookingId: id, status, userId: user.id, note } });
    return tx.carWashBooking.update({
      where: { id },
      data: { status, ...(status === "IN_PROGRESS" ? { startedAt: new Date() } : {}), ...(status === "COMPLETED" ? { completedAt: new Date(), startedAt: old.startedAt ?? new Date() } : {}) },
    });
  });
  await audit(user, "booking.status", "CarWashBooking", id, { status });
  await notify(b.customerId, "BOOKING_UPDATE", { number: b.number, status: STATUS_LABELS[status] }, `/account/bookings/${id}`);
  await publishBooking(b);
  return b;
}

export async function assignAttendant(id: string, staffId: string, user: AuthUser) {
  const b = await db.$transaction(async (tx) => {
    const old = await tx.carWashBooking.findUnique({ where: { id } });
    if (!old) throw notFound("Booking not found");
    const staff = await tx.user.findFirst({ where: { id: staffId, type: "STAFF", status: "ACTIVE", role: { permissions: { some: { code: "carwash.process" } } } } });
    if (!staff) throw bad("Choose an active car wash employee");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"staff:" + staffId}))`;
    const clash = await tx.carWashBooking.findFirst({ where: { id: { not: id }, assignedStaffId: staffId, status: { notIn: ["CANCELLED", "NO_SHOW", "COMPLETED"] }, startsAt: { lt: old.endsAt }, endsAt: { gt: old.startsAt } } });
    if (clash) throw conflict(`${staff.fullName} is already on ${clash.number} at that time`);
    return tx.carWashBooking.update({ where: { id }, data: { assignedStaffId: staffId } });
  });
  await audit(user, "booking.assign", "CarWashBooking", id, { staffId });
  await publishBooking(b);
  return b;
}
