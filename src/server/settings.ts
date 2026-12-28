import { db } from "./db";

export const DEFAULT_TEMPLATES: Record<string, string> = {
  ACCOUNT_CREATED: "Welcome to {{business}}, {{name}}. Your account is ready.",
  ORDER_RECEIVED: "We received your order {{number}}. Total {{total}}.",
  ORDER_CONFIRMED: "Order {{number}} is confirmed.",
  PICKUP_SCHEDULED: "Pickup for order {{number}} is scheduled.",
  DRIVER_ASSIGNED: "{{driver}} has been assigned to order {{number}}.",
  DRIVER_STARTED: "{{driver}} is on the way for order {{number}}.",
  RECEIVED: "Your laundry for order {{number}} has arrived at our facility.",
  PROCESSING: "Processing has started on order {{number}}.",
  LAUNDRY_COMPLETED: "Laundry for order {{number}} is clean and packed.",
  READY: "Order {{number}} is ready.",
  OUT_FOR_DELIVERY: "Order {{number}} is out for delivery.",
  DRIVER_NEARBY: "Your driver is approaching for order {{number}}.",
  DELIVERED: "Order {{number}} has been delivered. Thank you!",
  CONFIRMATION_NEEDED: "The price of order {{number}} changed to {{total}}. Please review and approve it.",
  STATUS_UPDATE: "Order {{number}} is now: {{status}}.",
  PAYMENT_SUCCESS: "We received {{amount}} for {{number}}. Receipt {{receipt}}.",
  PAYMENT_FAILED: "Your payment of {{amount}} for {{number}} did not go through. {{reason}}",
  BOOKING_CONFIRMED: "Car wash booking {{number}} is reserved for {{time}}.",
  BOOKING_RESCHEDULED: "Booking {{number}} moved to {{time}}.",
  BOOKING_CANCELLED: "Booking {{number}} was cancelled.",
  BOOKING_REMINDER: "Reminder: your car wash {{number}} is at {{time}}.",
  BOOKING_UPDATE: "Booking {{number}} is now: {{status}}.",
};

export const DEFAULTS = {
  business: {
    name: "Your Business Name", slogan: "Fresh laundry. Spotless cars. Delivered.", logoFileId: "", faviconFileId: "",
    phone: "+254 700 000 000", whatsapp: "254700000000", email: "hello@example.com", address: "Nairobi, Kenya",
    mapQuery: "Nairobi, Kenya", facebook: "", instagram: "", x: "", tiktok: "",
    primary: "#0b1f3a", accent: "#0fa3b1", success: "#16a34a",
    about: "We provide professional laundry, dry-cleaning and vehicle care with pickup and delivery.",
    mission: "To give every customer back their time with dependable, careful cleaning.",
    vision: "To be the most trusted garment and vehicle care provider in our region.",
    values: "Care, Honesty, Punctuality, Hygiene",
  },
  locale: { currency: "KES", timeZone: "Africa/Nairobi", country: "KE" },
  pricing: { pickupFee: 15000, deliveryFee: 15000, minOrder: 50000, freeDeliveryThreshold: 300000, taxRate: 0, taxInclusive: true },
  booking: { slotMinutes: 30, minNoticeMinutes: 60, maxDaysAhead: 30, cancelNoticeHours: 2, holidays: [] as string[] },
  policy: {
    cancellation: "Laundry orders can be cancelled free of charge before collection. Car wash bookings can be cancelled or rescheduled up to the notice period shown at booking.",
    refund: "Approved refunds are returned to the original payment method within 7 working days.",
    requirePaymentBeforeDispatch: false,
  },
  payments: { enabled: ["MPESA_STK", "MPESA_PAYBILL", "MPESA_TILL", "BANK", "CARD", "CASH", "ON_DELIVERY"], paybill: "", till: "", bankDetails: "" },
  loyalty: { pointsPer100: 1, pointValueCents: 100, referralPoints: 100 },
  templates: DEFAULT_TEMPLATES,
};
export type Settings = typeof DEFAULTS;

let cache: { at: number; value: Settings } | null = null;
export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < 3000) return cache.value;
  const rows = await db.systemSetting.findMany();
  const value = structuredClone(DEFAULTS) as any;
  for (const r of rows) if (r.key in value) value[r.key] = { ...value[r.key], ...(r.value as object) };
  cache = { at: Date.now(), value };
  return value;
}
export const clearSettingsCache = () => { cache = null; };
