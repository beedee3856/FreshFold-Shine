import { db, Tx } from "../db";
import { bad } from "../errors";
import { getSettings } from "../settings";

export type CartInput = {
  items: { priceId: string; qty: number }[]; addonIds?: string[]; pickupType?: string; fulfilment?: string;
  promoCode?: string; redeemPoints?: number;
};

/** Validates a promotion and returns the discount in cents. */
export async function applyPromo(tx: Tx, code: string, kind: "LAUNDRY" | "CARWASH", subtotal: number, serviceTotals: Record<string, number>, userId?: string) {
  const p = await tx.promotion.findUnique({ where: { code: code.trim().toUpperCase() } });
  const now = new Date();
  if (!p || !p.active || (p.startsAt && p.startsAt > now) || (p.endsAt && p.endsAt < now)) throw bad("That promo code is not valid");
  if (p.appliesTo !== "ALL" && p.appliesTo !== kind) throw bad(`This code only applies to ${p.appliesTo === "LAUNDRY" ? "laundry" : "car wash"} services`);
  if (p.usageLimit != null && p.usedCount >= p.usageLimit) throw bad("This code has reached its usage limit");
  if (subtotal < p.minOrderCents) throw bad(`This code needs a minimum of ${p.minOrderCents / 100}`);
  const base = p.serviceId ? serviceTotals[p.serviceId] ?? 0 : subtotal;
  if (!base) throw bad("This code does not apply to the selected services");
  if (userId) {
    if (p.perUserLimit && (await tx.promotionUse.count({ where: { promotionId: p.id, userId } })) >= p.perUserLimit) throw bad("You have already used this code");
    if (p.firstOrderOnly) {
      const prior = (await tx.laundryOrder.count({ where: { customerId: userId, status: { not: "CANCELLED" } } })) + (await tx.carWashBooking.count({ where: { customerId: userId, status: { not: "CANCELLED" } } }));
      if (prior) throw bad("This offer is for first orders only");
    }
  }
  const discount = p.type === "PERCENT" ? Math.round((base * Math.min(p.value, 100)) / 100) : Math.min(p.value, base);
  return { promotion: p, discount };
}

export function applyTax(net: number, rate: number, inclusive: boolean) {
  if (!rate) return { tax: 0, total: net };
  if (inclusive) return { tax: Math.round(net - net / (1 + rate / 100)), total: net };
  const tax = Math.round((net * rate) / 100);
  return { tax, total: net + tax };
}

/** Contract price for a corporate customer, falling back to the list price. */
export async function corporateContext(tx: Tx, userId?: string) {
  if (!userId) return { accountId: null as string | null, prices: new Map<string, number>() };
  const p = await tx.customerProfile.findUnique({ where: { userId }, include: { corporateAccount: { include: { prices: true } } } });
  const a = p?.corporateAccount?.active ? p.corporateAccount : null;
  return { accountId: a?.id ?? null, prices: new Map(a?.prices.map((x) => [x.priceId, x.priceCents]) ?? []) };
}

export async function quoteLaundry(input: CartInput, userId?: string, branchId?: string, tx: Tx = db) {
  const s = await getSettings();
  if (!input.items.length) throw bad("Add at least one item");
  const rows = await tx.servicePrice.findMany({
    where: { id: { in: input.items.map((i) => i.priceId) }, active: true, service: { active: true, kind: "LAUNDRY" } },
    include: { service: { include: { branches: true } } },
  });
  const corp = await corporateContext(tx, userId);
  const serviceTotals: Record<string, number> = {};
  const items = input.items.map((i) => {
    const r = rows.find((x) => x.id === i.priceId);
    if (!r || (r.branchId && r.branchId !== branchId)) throw bad("One of the selected items is no longer available");
    if (branchId && r.service.branches.some((b) => b.branchId === branchId && !b.available)) throw bad(`${r.service.name} is not offered at this branch`);
    if (!(i.qty > 0 && i.qty <= 1000)) throw bad("Quantities must be between 0 and 1000");
    if (r.unit !== "kg" && !Number.isInteger(i.qty)) throw bad("Item and package quantities must be whole numbers");
    const unitPriceCents = corp.prices.get(r.id) ?? r.priceCents;
    const totalCents = Math.round(unitPriceCents * i.qty);
    serviceTotals[r.serviceId] = (serviceTotals[r.serviceId] ?? 0) + totalCents;
    return { serviceId: r.serviceId, priceId: r.id, description: `${r.service.name} – ${r.label}`, unit: r.unit, qty: i.qty, unitPriceCents, totalCents };
  });
  const serviceIds = [...new Set(items.map((i) => i.serviceId))];
  const addonRows = await tx.serviceAddon.findMany({ where: { id: { in: input.addonIds ?? [] }, active: true, kind: "LAUNDRY", OR: [{ serviceId: null }, { serviceId: { in: serviceIds } }] } });
  const addons = addonRows.map((a) => ({ id: a.id, name: a.name, priceCents: a.priceCents }));
  const subtotal = items.reduce((n, i) => n + i.totalCents, 0) + addons.reduce((n, a) => n + a.priceCents, 0);

  let discount = 0, promotionId: string | null = null;
  if (input.promoCode) {
    const r = await applyPromo(tx, input.promoCode, "LAUNDRY", subtotal, serviceTotals, userId);
    discount = r.discount; promotionId = r.promotion.id;
  }
  let pointsRedeemed = 0;
  if (input.redeemPoints && userId) {
    const acct = await tx.loyaltyAccount.findUnique({ where: { userId } });
    pointsRedeemed = Math.min(Math.floor(input.redeemPoints), acct?.points ?? 0, Math.floor((subtotal - discount) / Math.max(1, s.loyalty.pointValueCents)));
    discount += pointsRedeemed * s.loyalty.pointValueCents;
  }
  const net = subtotal - discount;
  const free = s.pricing.freeDeliveryThreshold > 0 && net >= s.pricing.freeDeliveryThreshold;
  const pickupFee = input.pickupType === "DROPOFF" || free ? 0 : s.pricing.pickupFee;
  const deliveryFee = input.fulfilment === "COLLECTION" || free ? 0 : s.pricing.deliveryFee;
  const { tax, total } = applyTax(net + pickupFee + deliveryFee, s.pricing.taxRate, s.pricing.taxInclusive);
  const processingHours = Math.max(...rows.map((r) => r.service.processingHours));
  return {
    items, addons, subtotal, discount, pickupFee, deliveryFee, tax, total, promotionId, pointsRedeemed, serviceIds,
    processingHours, corporateAccountId: corp.accountId, minOrder: s.pricing.minOrder, meetsMinimum: subtotal >= s.pricing.minOrder,
  };
}
