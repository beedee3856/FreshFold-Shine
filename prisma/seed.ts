/** Idempotent. Creates roles, the first administrator and a starter catalogue (sample prices — edit them in Admin). */
import { randomBytes } from "crypto";
import { db } from "../src/server/db";
import { hashPassword } from "../src/server/auth";
import { PERMISSIONS, ROLES } from "../src/lib/constants";
import { buildSlug, LAUNDRY, CARWASH, VEHICLES } from "./catalog-data";

const demo = process.env.SEED_DEMO === "true";

async function main() {
  for (const code of PERMISSIONS) await db.permission.upsert({ where: { code }, update: {}, create: { code } });
  for (const [code, r] of Object.entries(ROLES)) {
    const permissions = r.perms.map((c) => ({ code: c }));
    await db.role.upsert({ where: { code }, update: { name: r.name, permissions: { set: permissions } }, create: { code, name: r.name, permissions: { connect: permissions } } });
  }
  const role = async (code: string) => (await db.role.findUniqueOrThrow({ where: { code } })).id;

  if (!(await db.branch.count())) {
    await db.branch.create({ data: { name: "Main Branch", address: "Set your street address in Admin → Branches", phone: "+254700000000", lat: -1.2921, lng: 36.8219, openDays: [0, 1, 2, 3, 4, 5, 6], bays: { create: [{ name: "Bay 1" }, { name: "Bay 2" }, { name: "Bay 3" }] } } });
  }
  const branch = await db.branch.findFirstOrThrow({ orderBy: { createdAt: "asc" } });

  const staff = async (email: string, phone: string, fullName: string, code: string, employeeCode: string, password: string) => {
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) return existing;
    return db.user.create({
      data: { email, phone, fullName, type: "STAFF", roleId: await role(code), passwordHash: await hashPassword(password), emailVerifiedAt: new Date(),
        employeeProfile: { create: { employeeCode, position: ROLES[code].name, branchId: ["SUPER_ADMIN", "BUSINESS_ADMIN"].includes(code) ? null : branch.id } },
        ...(code === "DRIVER" ? { driver: { create: { vehiclePlate: "KXX 000X", allowanceCents: 15000 } } } : {}) },
    });
  };
  if (!(await db.user.count({ where: { role: { code: "SUPER_ADMIN" } } }))) {
    const email = process.env.ADMIN_EMAIL || "admin@example.com";
    const password = process.env.ADMIN_PASSWORD || (demo ? "Demo1234!" : randomBytes(9).toString("base64url") + "1a");
    await staff(email, process.env.ADMIN_PHONE || "+254700000001", "System Administrator", "SUPER_ADMIN", "ADM-001", password);
    console.log(`Super administrator: ${email}${process.env.ADMIN_PASSWORD ? "" : `  password: ${password}  (change it after first login)`}`);
  }

  if (!(await db.service.count())) {
    const vehicles: { id: string; name: string }[] = [];
    for (const [i, name] of VEHICLES.entries()) vehicles.push(await db.vehicleCategory.create({ data: { name, sort: i } }));
    for (const [ci, [category, list]] of Object.entries(LAUNDRY).entries()) {
      const cat = await db.serviceCategory.create({ data: { name: category, kind: "LAUNDRY", sort: ci } });
      for (const s of list) {
        await db.service.create({ data: {
          categoryId: cat.id, kind: "LAUNDRY", name: s.name, slug: buildSlug(s.name), description: s.description, pricingMethod: s.method, processingHours: s.hours,
          options: s.options ?? [], workflow: s.workflow, imageUrl: "/images/laundry.jpg", instructions: s.instructions ?? "",
          prices: { create: s.prices.map(([label, unit, kes]) => ({ label, unit, priceCents: kes * 100 })) } } });
      }
    }
    const washCats: Record<string, string> = {};
    for (const [i, name] of ["Washing", "Detailing", "Specialist and fleet"].entries()) washCats[name] = (await db.serviceCategory.create({ data: { name, kind: "CARWASH", sort: i } })).id;
    const factor = [1, 0.9, 1.3, 1.4, 1.3, 1.5, 1.9, 0.5, 2.2];
    for (const s of CARWASH) {
      await db.service.create({ data: {
        categoryId: washCats[s.category], kind: "CARWASH", name: s.name, slug: buildSlug("car " + s.name), description: s.description, pricingMethod: s.quote ? "QUOTE" : "VEHICLE",
        durationMinutes: s.minutes, imageUrl: s.category === "Detailing" ? "/images/detailing.jpg" : "/images/carwash.jpg",
        prices: s.quote ? undefined : { create: vehicles.flatMap((v, i) => (s.only && !s.only.includes(v.name) ? [] : [{ label: v.name, unit: "vehicle", vehicleCategoryId: v.id, priceCents: Math.round((s.price * factor[i]) / 50) * 5000 }])) } } });
    }
    await db.serviceAddon.createMany({ data: [
      { kind: "LAUNDRY", name: "Stain treatment", priceCents: 20000 }, { kind: "LAUNDRY", name: "Fragrance-free detergent", priceCents: 10000 }, { kind: "LAUNDRY", name: "Hanger packaging", priceCents: 15000 },
      { kind: "CARWASH", name: "Air freshener", priceCents: 10000, minutes: 0 }, { kind: "CARWASH", name: "Tyre shine", priceCents: 20000, minutes: 10 }, { kind: "CARWASH", name: "Underbody rinse", priceCents: 30000, minutes: 15 },
    ] });
    const full = await db.service.findFirstOrThrow({ where: { slug: "car-full-car-wash" } });
    await db.package.create({ data: { name: "Monthly Shine — 4 washes", description: "Four full washes within 30 days.", serviceId: full.id, credits: 4, validDays: 30, priceCents: 250000 } });
    await db.promotion.create({ data: { code: "WELCOME10", name: "10% off your first order", description: "For new customers on any service.", type: "PERCENT", value: 10, firstOrderOnly: true } });
    await db.faq.createMany({ data: [
      ["How does pickup and delivery work?", "Choose a saved address and a time when you order. A driver collects your laundry and returns it once it is clean. You can follow each step on the tracking page."],
      ["What if my laundry weighs more than I estimated?", "We weigh it at our facility. If the price goes up we show you the new total and wait for your approval before continuing."],
      ["How do I pay?", "M-Pesa, bank transfer, card or cash, depending on the options shown at checkout. Orders are marked paid only after the payment is verified."],
      ["Can I reschedule a car wash?", "Yes, from My Bookings, up to the notice period shown in our cancellation policy."],
      ["Do you serve businesses?", "Yes. Hotels, restaurants, offices and fleets can have contract pricing and monthly statements. Contact us to set up an account."],
    ].map(([question, answer], sort) => ({ question, answer, sort })) });
    const supplier = await db.supplier.create({ data: { name: "Sample Supplies Ltd", phone: "+254700000099" } });
    await db.inventoryItem.createMany({ data: ([["DET-01", "Detergent", "Detergents", "L", 250], ["PWD-01", "Washing powder", "Washing powders", "kg", 300], ["SOF-01", "Fabric softener", "Fabric softeners", "L", 220], ["STN-01", "Stain remover", "Stain removers", "L", 450], ["BLC-01", "Bleach", "Bleach", "L", 150], ["PKG-01", "Packaging bags", "Packaging materials", "pcs", 8], ["BAG-01", "Laundry bags", "Laundry bags", "pcs", 120], ["SHM-01", "Car shampoo", "Car shampoo", "L", 350], ["POL-01", "Vehicle polish", "Vehicle polish", "L", 900], ["WAX-01", "Car wax", "Wax", "kg", 1200], ["CHM-01", "Degreaser", "Cleaning chemicals", "L", 400], ["MFT-01", "Microfiber towels", "Microfiber towels", "pcs", 150], ["BRS-01", "Scrubbing brushes", "Brushes", "pcs", 200]] as const)
      .map(([sku, name, category, unit, cost]) => ({ branchId: branch.id, sku, name, category, unit, costCents: cost * 100, quantity: 0, reorderLevel: 10, supplierId: supplier.id })) });
    await db.equipment.createMany({ data: [{ branchId: branch.id, name: "Washer 1", type: "Washing machine" }, { branchId: branch.id, name: "Dryer 1", type: "Dryer" }, { branchId: branch.id, name: "Pressure washer 1", type: "Pressure washer" }] });
  }

  if (demo) {
    await db.systemSetting.upsert({ where: { key: "business" }, update: {}, create: { key: "business", value: { name: "FreshFold & Shine", address: "Nairobi, Kenya" } } });
    const pw = "Demo1234!";
    await staff("manager@example.com", "+254700000002", "Demo Branch Manager", "BRANCH_MANAGER", "EMP-002", pw);
    await staff("laundry@example.com", "+254700000003", "Demo Laundry Attendant", "LAUNDRY_ATTENDANT", "EMP-003", pw);
    await staff("wash@example.com", "+254700000004", "Demo Wash Attendant", "CARWASH_ATTENDANT", "EMP-004", pw);
    await staff("cashier@example.com", "+254700000005", "Demo Cashier", "CASHIER", "EMP-005", pw);
    await staff("driver@example.com", "+254700000006", "Demo Driver", "DRIVER", "EMP-006", pw);
    if (!(await db.user.findUnique({ where: { email: "customer@example.com" } })))
      await db.user.create({ data: { fullName: "Demo Customer", email: "customer@example.com", phone: "+254712000001", roleId: await role("CUSTOMER"), passwordHash: await hashPassword(pw), emailVerifiedAt: new Date(), loyalty: { create: {} }, customerProfile: { create: { referralCode: "DEMO2026" } },
        addresses: { create: { label: "Home", line: "Kilimani, Nairobi", instructions: "Gate B", lat: -1.2906, lng: 36.7856 } } } });
    console.log("Demo accounts created (password Demo1234!). Never use SEED_DEMO in production.");
  }
  console.log("Seed complete");
}
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => db.$disconnect());
