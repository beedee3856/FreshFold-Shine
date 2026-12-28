import { db } from "../db";
import { getSettings } from "../settings";
import { notify, notifyStaff } from "../notify";
import { dateTime, localDate, money, zoned } from "@/lib/format";
import { createOrder, orderInput } from "./orders";
import { markFailed, verifyWithProvider } from "./payments";

/** Periodic work. An advisory lock keeps multiple instances from doing it twice. */
export async function runJobs() {
  const [{ locked }] = await db.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(727274) AS locked`;
  if (!locked) return { skipped: true };
  const out: Record<string, number> = {};
  try {
    const s = await getSettings(), now = new Date(), tz = s.locale.timeZone;
    // Booking reminders (within 3 hours)
    const due = await db.carWashBooking.findMany({ where: { reminderSentAt: null, status: { in: ["BOOKED", "CONFIRMED"] }, startsAt: { gt: now, lt: new Date(+now + 3 * 3600_000) } } });
    for (const b of due) {
      await db.carWashBooking.update({ where: { id: b.id }, data: { reminderSentAt: now } });
      await notify(b.customerId, "BOOKING_REMINDER", { number: b.number, time: dateTime(b.startsAt, tz) }, `/account/bookings/${b.id}`);
    }
    out.reminders = due.length;

    // Recurring laundry orders, created one day ahead of pickup
    for (const r of await db.recurringOrder.findMany({ where: { active: true, nextRunAt: { lt: new Date(+now + 864e5) } }, include: { user: { include: { role: true } } } })) {
      const pickupAt = r.nextRunAt > now ? r.nextRunAt : new Date(+now + 2 * 3600_000);
      await db.recurringOrder.update({ where: { id: r.id }, data: { nextRunAt: new Date(+r.nextRunAt + r.intervalDays * 864e5), lastError: null } });
      try {
        const input = orderInput.parse({ ...(r.template as object), pickupAt });
        await createOrder(r.userId, input, { ...r.user, perms: [], roleCode: "CUSTOMER", branchId: null } as any);
        out.recurring = (out.recurring ?? 0) + 1;
      } catch (e) {
        await db.recurringOrder.update({ where: { id: r.id }, data: { lastError: (e as Error).message.slice(0, 300) } });
      }
    }

    // Reconcile pending online payments with the provider; expire stale prompts
    for (const p of await db.payment.findMany({ where: { status: "PENDING", method: { in: ["MPESA_STK", "CARD"] }, createdAt: { lt: new Date(+now - 90_000) } }, take: 25 })) {
      try { await verifyWithProvider(p); } catch (e) { console.error("reconcile", (e as Error).message); }
      if (+now - +p.createdAt > 24 * 3600_000) await markFailed(p.id, "Payment request expired");
    }

    // Overdue orders: alert once per order per day
    const today = localDate(now, tz);
    const overdue = await db.laundryOrder.findMany({ where: { estimatedReadyAt: { lt: now }, status: { notIn: ["READY", "DELIVERY_ASSIGNED", "OUT_FOR_DELIVERY", "DELIVERED", "COMPLETED", "CANCELLED"] } } });
    const marker = async (key: string) => (await db.counter.createMany({ data: { key, value: 1 }, skipDuplicates: true })).count > 0;
    for (const o of overdue) if (await marker(`overdue:${o.id}:${today}`)) await notifyStaff("orders.manage", "ORDER_OVERDUE", `${o.number} is past its estimated ready time`, `/admin/orders/${o.id}`);
    out.overdue = overdue.length;

    // Daily business summary after 19:00 local
    if (now >= zoned(today, "19:00", tz) && (await marker(`summary:${today}`))) {
      const start = zoned(today, "00:00", tz);
      const paid = await db.payment.aggregate({ where: { confirmedAt: { gte: start } }, _sum: { amountCents: true, refundedCents: true } });
      const orders = await db.laundryOrder.count({ where: { createdAt: { gte: start } } });
      const bookings = await db.carWashBooking.count({ where: { createdAt: { gte: start } } });
      const low = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM inventory_items WHERE quantity <= "reorderLevel"`;
      await notifyStaff("finance.view", "DAILY_SUMMARY", `Today: ${money((paid._sum.amountCents ?? 0) - (paid._sum.refundedCents ?? 0), s.locale.currency)} collected, ${orders} laundry orders, ${bookings} bookings, ${low[0].n} low-stock items.`, "/admin/reports");
    }
    await db.session.deleteMany({ where: { expiresAt: { lt: now } } });
    await db.rateLimit.deleteMany({ where: { resetAt: { lt: new Date(+now - 864e5) } } });
  } finally {
    await db.$queryRaw`SELECT pg_advisory_unlock(727274)`;
  }
  return out;
}
