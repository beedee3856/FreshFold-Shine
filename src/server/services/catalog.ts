import { db } from "../db";
import { getSettings } from "../settings";

/** Everything the website and order forms need. Contains no private data. */
export async function catalog() {
  const s = await getSettings();
  const now = new Date();
  const [branches, categories, vehicleCategories, addons, promotions, packages, ratings] = await Promise.all([
    db.branch.findMany({ where: { active: true }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, address: true, phone: true, openTime: true, closeTime: true, openDays: true } }),
    db.serviceCategory.findMany({ orderBy: { sort: "asc" }, include: { services: { where: { active: true }, orderBy: { createdAt: "asc" }, include: { prices: { where: { active: true }, orderBy: { priceCents: "asc" } } } } } }),
    db.vehicleCategory.findMany({ where: { active: true }, orderBy: { sort: "asc" } }),
    db.serviceAddon.findMany({ where: { active: true }, orderBy: { priceCents: "asc" } }),
    db.promotion.findMany({ where: { active: true, showOnSite: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }] }, select: { code: true, name: true, description: true, type: true, value: true, appliesTo: true, endsAt: true, minOrderCents: true } }),
    db.package.findMany({ where: { active: true }, orderBy: { priceCents: "asc" } }),
    db.review.groupBy({ by: ["serviceId"], where: { approved: true }, _avg: { rating: true }, _count: true }),
  ]);
  const services = categories.flatMap((c) => c.services.map((x) => {
    const r = ratings.find((y) => y.serviceId === x.id);
    return { ...x, category: c.name, rating: r?._avg.rating ?? null, reviewCount: r?._count ?? 0 };
  }));
  return { branches, categories: categories.map(({ services: _, ...c }) => c), services, vehicleCategories, addons, promotions, packages, currency: s.locale.currency, timeZone: s.locale.timeZone, pricing: s.pricing, booking: s.booking, paymentMethods: s.payments.enabled, payments: { paybill: s.payments.paybill, till: s.payments.till, bankDetails: s.payments.bankDetails }, loyalty: s.loyalty };
}
export type Catalog = Awaited<ReturnType<typeof catalog>>;
