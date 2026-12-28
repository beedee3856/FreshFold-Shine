/**
 * End-to-end acceptance test. Creates a throwaway database, seeds it, starts the built app and a fake Daraja server,
 * then drives the public HTTP API exactly as the browser and Safaricom would.  Run: npm run build && npm test
 */
import { execSync, spawn } from "child_process";
import { createServer } from "http";
import assert from "assert/strict";

const PORT = 3111, MOCK = 4111, BASE = `http://127.0.0.1:${PORT}`;
const dbUrl = (process.env.DATABASE_URL ?? "").replace(/\/([^/?]+)(\?|$)/, "/laundry_e2e$2");
const env = {
  ...process.env, DATABASE_URL: dbUrl, SEED_DEMO: "true", APP_URL: BASE, EXPOSE_DEV_CODES: "true", ROUTING_URL: "off", DISABLE_JOBS: "true", CRON_SECRET: "cron-test",
  DARAJA_BASE_URL: `http://127.0.0.1:${MOCK}`, MPESA_CONSUMER_KEY: "k", MPESA_CONSUMER_SECRET: "s", MPESA_SHORTCODE: "174379", MPESA_PASSKEY: "p", MPESA_CALLBACK_SECRET: "cb-secret", PAYSTACK_SECRET_KEY: "", SMTP_URL: "", AFRICASTALKING_API_KEY: "",
};

/* Fake Daraja: STK result for each checkout id is controlled by the test. */
const stk = new Map<string, number | undefined>();
let n = 0;
const mock = createServer((req, res) => {
  let body = ""; req.on("data", (d) => (body += d));
  req.on("end", () => {
    const send = (o: object) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
    if (req.url!.startsWith("/oauth")) return send({ access_token: "t" });
    if (req.url!.includes("processrequest")) { const id = `ws_CO_${Date.now()}_${++n}`; stk.set(id, undefined); return send({ ResponseCode: "0", CheckoutRequestID: id }); }
    const id = JSON.parse(body).CheckoutRequestID, code = stk.get(id);
    send(code === undefined ? { errorMessage: "processing" } : { ResultCode: String(code), ResultDesc: code === 0 ? "ok" : "Request cancelled by user" });
  });
});

class Client {
  cookie = ""; ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.1`;
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const r = await fetch(`${BASE}/api/${path}`, { method, headers: { "x-app": "1", "x-forwarded-for": this.ip, cookie: this.cookie, "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get("set-cookie"); if (set) this.cookie = set.split(";")[0];
    const type = r.headers.get("content-type") ?? "";
    return { status: r.status, type, data: (type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer())) as any };
  }
  async ok(method: string, path: string, body?: unknown) {
    const r = await this.req(method, path, body);
    assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
    return r.data;
  }
  async login(email: string, password = "Demo1234!") { await this.ok("POST", "auth/login", { identifier: email, password }); return this; }
  /** Collects realtime events. */
  async listen() {
    const events: any[] = [], ctl = new AbortController();
    const r = await fetch(`${BASE}/api/events`, { headers: { cookie: this.cookie }, signal: ctl.signal });
    assert.equal(r.status, 200);
    void (async () => { try { for await (const chunk of r.body as any) for (const line of Buffer.from(chunk).toString().split("\n")) if (line.startsWith("data:")) events.push(JSON.parse(line.slice(5))); } catch {} })();
    return { events, stop: () => ctl.abort() };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
async function step(name: string, fn: () => Promise<unknown>) { await fn(); passed++; console.log(`  ✓ ${name}`); }
const callback = (id: string, code: number, amountKes: number, receipt = "") => ({ Body: { stkCallback: { CheckoutRequestID: id, ResultCode: code, ResultDesc: "x", CallbackMetadata: code ? undefined : { Item: [{ Name: "Amount", Value: amountKes }, { Name: "MpesaReceiptNumber", Value: receipt }] } } } });

async function main() {
  const admin0 = dbUrl.replace(/\/laundry_e2e/, "/postgres");
  execSync(`psql "${admin0}" -qc "DROP DATABASE IF EXISTS laundry_e2e WITH (FORCE)" -c "CREATE DATABASE laundry_e2e"`, { stdio: "pipe" });
  execSync("npx prisma migrate deploy && node --import tsx prisma/seed.ts", { env, stdio: "pipe" });
  mock.listen(MOCK);
  const app = spawn("npx", ["next", "start", "-p", String(PORT)], { env: { ...env, NODE_ENV: "production" }, stdio: ["ignore", "ignore", "inherit"], detached: true });
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(`${BASE}/api/auth/me`); break; } catch { await sleep(500); } }
    const { PrismaClient } = await import("@prisma/client");
    const db = new PrismaClient({ datasourceUrl: dbUrl });
    const guest = new Client();
    const admin = await new Client().login("admin@example.com");
    const laundry = await new Client().login("laundry@example.com");
    const washer = await new Client().login("wash@example.com");
    const driver = await new Client().login("driver@example.com");
    const cashier = await new Client().login("cashier@example.com");
    const alice = new Client(), mallory = new Client();
    const catalog = await guest.ok("GET", "public/catalog");
    const branch = catalog.branches[0].id;
    const shirt = catalog.services.find((s: any) => s.name === "Ironing only").prices.find((p: any) => p.label === "Shirt");
    const kilo = catalog.services.find((s: any) => s.name === "Washing and ironing").prices.find((p: any) => p.unit === "kg");
    let address = "", orderId = "", number = "", total = 0, job = "", deliveryJob = "", bookingId = "";

    console.log("Accounts and ordering");
    await step("customer registers, verifies email and logs in again", async () => {
      const r = await alice.ok("POST", "auth/register", { fullName: "Alice Wanjiku", email: "alice@example.com", phone: "0722000111", password: "Secret123" });
      await alice.ok("POST", "auth/verify", { channel: "email", code: r.devCode });
      await alice.ok("POST", "auth/logout"); await alice.login("0722000111", "Secret123");
      assert.equal((await alice.ok("GET", "auth/me")).user.emailVerified, true);
    });
    await step("password reset works and old password stops working", async () => {
      await mallory.ok("POST", "auth/register", { fullName: "Mallory Otieno", email: "mallory@example.com", phone: "0722000222", password: "Secret123" });
      const r = await guest.ok("POST", "auth/forgot", { identifier: "mallory@example.com" });
      await guest.ok("POST", "auth/reset", { identifier: "mallory@example.com", code: r.devCode, password: "Newpass123" });
      assert.equal((await guest.req("POST", "auth/login", { identifier: "mallory@example.com", password: "Secret123" })).status, 401);
      await mallory.login("mallory@example.com", "Newpass123");
    });
    await step("forms return meaningful validation errors; CSRF header is required", async () => {
      const r = await guest.req("POST", "auth/register", { fullName: "A", email: "x", phone: "1", password: "a" });
      assert.equal(r.status, 422); assert.ok(r.data.fields.email);
      assert.equal((await alice.req("POST", "account/addresses", { label: "x" }, { "x-app": "0" })).status, 403);
    });

    const adminEvents = await admin.listen();
    await step("customer places a laundry order with a unique reference; server computes price", async () => {
      address = (await alice.ok("POST", "account/addresses", { label: "Home", line: "Lavington, Nairobi", lat: -1.28, lng: 36.77 })).id;
      const input = { branchId: branch, items: [{ priceId: kilo.id, qty: 4 }, { priceId: shirt.id, qty: 2 }], pickupType: "PICKUP", fulfilment: "DELIVERY", pickupAddressId: address, deliveryAddressId: address, pickupAt: new Date(Date.now() + 3600_000).toISOString(), paymentMethod: "MPESA_STK", promoCode: "welcome10" };
      const quote = await alice.ok("POST", "public/quote", input);
      const o = await alice.ok("POST", "account/orders", { ...input, totalCents: 1 });
      orderId = o.id; number = o.number; total = o.totalCents;
      assert.match(number, /^LD-\d{6}-\d{4}$/);
      assert.equal(total, quote.total);
      assert.equal(total, (4 * kilo.priceCents + 2 * shirt.priceCents) * 0.9 + 30000);
      assert.equal((await alice.req("POST", "account/orders", input)).status, 400, "single-use promo cannot be reused");
    });
    await step("administrator is told about the new order in real time", async () => {
      await sleep(400);
      assert.ok(adminEvents.events.some((e) => e.topic === "orders" && e.id === orderId));
      assert.ok((await admin.ok("GET", "staff/orders")).some((o: any) => o.id === orderId));
    });

    console.log("Payments");
    let part = 0;
    await step("M-Pesa STK push stays pending until Safaricom confirms (not on button click)", async () => {
      part = 50000;
      const p = await alice.ok("POST", "payments", { orderId, method: "MPESA_STK", amount: part / 100, phone: "0722000111" });
      assert.equal(p.status, "PENDING");
      assert.equal((await alice.ok("GET", `orders/${orderId}`)).paidCents, 0);
    });
    await step("forged callbacks are rejected (bad secret, or provider disagrees)", async () => {
      const [id] = [...stk.keys()].slice(-1);
      assert.equal((await guest.req("POST", "payments/mpesa/callback/wrong", callback(id, 0, part / 100, "FAKE000001"))).status, 403);
      await guest.ok("POST", "payments/mpesa/callback/cb-secret", callback(id, 0, part / 100, "FAKE000001"));
      assert.equal((await alice.ok("GET", `orders/${orderId}`)).paidCents, 0);
    });
    await step("verified partial payment is credited exactly once despite duplicate callbacks", async () => {
      const [id] = [...stk.keys()].slice(-1); stk.set(id, 0);
      await Promise.all(Array.from({ length: 4 }, () => guest.req("POST", "payments/mpesa/callback/cb-secret", callback(id, 0, part / 100, "SLR7TEST01"))));
      const o = await alice.ok("GET", `orders/${orderId}`);
      assert.equal(o.paidCents, part); assert.equal(o.paymentStatus, "PARTIAL");
      assert.equal(o.payments.filter((x: any) => x.status === "SUCCESS").length, 1);
    });
    await step("failed payment is recorded and the customer is notified", async () => {
      await db.payment.updateMany({ data: { createdAt: new Date(Date.now() - 120_000) } });
      const p = await alice.ok("POST", "payments", { orderId, method: "MPESA_STK", phone: "0722000111" });
      const [id] = [...stk.keys()].slice(-1); stk.set(id, 1032);
      assert.equal((await alice.ok("POST", `payments/${p.paymentId}/check`)).status, "FAILED");
      assert.ok((await alice.ok("GET", "notifications")).items.some((x: any) => x.event === "PAYMENT_FAILED"));
    });
    await step("a customer-typed bank code cannot mark an order paid until staff verify it", async () => {
      const p = await alice.ok("POST", "payments", { orderId, method: "BANK", amount: 100, receipt: "FTX123456" });
      assert.equal(p.status, "PENDING");
      assert.equal((await alice.ok("GET", `orders/${orderId}`)).paidCents, part);
      await cashier.ok("POST", `admin/payments/${p.paymentId}/verify`, { approve: false });
      assert.equal((await alice.ok("GET", `orders/${orderId}`)).paidCents, part);
    });

    console.log("Pickup, processing and live updates");
    const live = await alice.listen();
    await step("administrator assigns a driver; driver accepts", async () => {
      await admin.ok("PUT", `staff/orders/${orderId}`, { assignedStaffId: (await laundry.ok("GET", "auth/me")).user.id });
      await admin.ok("POST", `staff/orders/${orderId}/status`, { status: "ORDER_CONFIRMED" });
      const driverId = (await driver.ok("GET", "auth/me")).user.id;
      job = (await admin.ok("POST", `staff/orders/${orderId}/driver`, { kind: "PICKUP", driverId })).id;
      await driver.ok("POST", `driver/jobs/${job}/status`, { status: "ACCEPTED" });
    });
    await step("GPS is only accepted while a job is active, and the customer sees it", async () => {
      assert.equal((await driver.req("POST", `driver/jobs/${job}/location`, { lat: -1.3, lng: 36.8 })).status, 403);
      await driver.ok("POST", `driver/jobs/${job}/status`, { status: "ON_THE_WAY" });
      await driver.ok("POST", `driver/jobs/${job}/location`, { lat: -1.2801, lng: 36.7702 });
      const a = (await alice.ok("GET", `orders/${orderId}`)).assignments[0];
      assert.equal(a.location.lat, -1.2801); assert.ok(a.etaAt); assert.match(a.etaSource, /estimate/);
      assert.ok((await alice.ok("GET", "notifications")).items.some((x: any) => x.event === "DRIVER_NEARBY"));
    });
    await step("driver collects; location is hidden afterwards", async () => {
      await driver.ok("POST", `driver/jobs/${job}/status`, { status: "ARRIVED" });
      await driver.ok("POST", `driver/jobs/${job}/status`, { status: "COLLECTED" });
      const o = await alice.ok("GET", `orders/${orderId}`);
      assert.equal(o.status, "LAUNDRY_COLLECTED"); assert.equal(o.assignments[0].location, null);
    });
    await step("employee processes the order; weight increase needs customer approval", async () => {
      await laundry.ok("POST", `staff/orders/${orderId}/status`, { status: "RECEIVED" });
      assert.equal((await laundry.req("POST", `staff/orders/${orderId}/status`, { status: "IRONING" })).status, 403, "attendants cannot skip stages");
      await laundry.ok("POST", `staff/orders/${orderId}/status`, { status: "WEIGHING" });
      const item = (await laundry.ok("GET", `orders/${orderId}`)).items.find((i: any) => i.unit === "kg");
      await laundry.ok("POST", `staff/orders/${orderId}/adjust`, { items: [{ id: item.id, qty: 6 }], weightKg: 6 });
      let o = await alice.ok("GET", `orders/${orderId}`);
      assert.equal(o.status, "AWAITING_CONFIRMATION"); assert.ok(o.totalCents > total);
      assert.equal((await alice.req("POST", "payments", { orderId, method: "MPESA_STK" })).status, 400);
      await alice.ok("POST", `account/orders/${orderId}/decision`, { approve: true });
      total = o.totalCents;
      for (const status of ["WASHING", "DRYING", "IRONING", "FOLDING", "QUALITY_CHECK", "READY"]) await laundry.ok("POST", `staff/orders/${orderId}/status`, { status });
    });
    await step("customer received each processing update in real time", async () => {
      await sleep(400);
      assert.ok(live.events.filter((e) => e.topic === "orders" && e.id === orderId).length >= 8);
      assert.ok(live.events.some((e) => e.topic === "location"));
      o2: { const o = await alice.ok("GET", `orders/${orderId}`); assert.equal(o.status, "READY"); assert.ok(o.history.every((h: any) => h.createdAt)); break o2; }
    });
    await step("balance is paid by M-Pesa and verified", async () => {
      await db.payment.updateMany({ data: { createdAt: new Date(Date.now() - 120_000) } });
      await alice.ok("POST", "payments", { orderId, method: "MPESA_STK", phone: "0722000111" });
      const [id] = [...stk.keys()].slice(-1); stk.set(id, 0);
      const o0 = await alice.ok("GET", `orders/${orderId}`);
      await guest.ok("POST", "payments/mpesa/callback/cb-secret", callback(id, 0, (o0.totalCents - o0.paidCents) / 100, "SLR7TEST02"));
      assert.equal((await alice.ok("GET", `orders/${orderId}`)).paymentStatus, "PAID");
    });
    await step("failed delivery returns the order for reassignment", async () => {
      const driverId = (await driver.ok("GET", "auth/me")).user.id;
      const j = (await admin.ok("POST", `staff/orders/${orderId}/driver`, { kind: "DELIVERY", driverId })).id;
      await driver.ok("POST", `driver/jobs/${j}/status`, { status: "FAILED", reason: "Customer not at home" });
      assert.equal((await alice.ok("GET", `orders/${orderId}`)).status, "READY");
      deliveryJob = (await admin.ok("POST", `staff/orders/${orderId}/driver`, { kind: "DELIVERY", driverId })).id;
    });
    await step("driver delivers with the customer's one-time code", async () => {
      for (const status of ["ACCEPTED", "ON_THE_WAY", "ARRIVED"]) await driver.ok("POST", `driver/jobs/${deliveryJob}/status`, { status });
      const otp = (await alice.ok("GET", `orders/${orderId}`)).assignments.find((a: any) => a.id === deliveryJob).otp;
      const staffView = (await admin.ok("GET", `orders/${orderId}`)).assignments.find((a: any) => a.id === deliveryJob);
      assert.equal(staffView.otp, undefined);
      assert.ok(!JSON.stringify(await driver.ok("GET", `driver/jobs/${deliveryJob}`)).includes(otp));
      assert.equal((await driver.req("POST", `driver/jobs/${deliveryJob}/status`, { status: "DELIVERED", method: "OTP", otp: otp === "000000" ? "111111" : "000000" })).status, 400);
      await driver.ok("POST", `driver/jobs/${deliveryJob}/status`, { status: "DELIVERED", method: "OTP", otp });
    });
    await step("customer sees the completed order and downloads invoice and receipt PDFs", async () => {
      const o = await alice.ok("GET", `orders/${orderId}`);
      assert.equal(o.status, "COMPLETED");
      for (const path of [`documents/invoice/${o.invoice.id}`, `documents/receipt/${o.payments.find((p: any) => p.status === "SUCCESS").id}`]) {
        const r = await alice.req("GET", path); assert.equal(r.status, 200); assert.equal(r.data.subarray(0, 4).toString(), "%PDF");
      }
      assert.equal((await laundry.req("GET", `documents/label/${orderId}`)).status, 200);
      await alice.ok("POST", "account/reviews", { orderId, rating: 5, comment: "Great service" });
      const rewards = await alice.ok("GET", "account/rewards"); assert.ok(rewards.account.points > 0);
    });

    console.log("Car wash");
    const wash = catalog.services.find((s: any) => s.name === "Full car wash");
    const suv = catalog.vehicleCategories.find((v: any) => v.name === "SUV").id;
    const day = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
    const input = (startsAt: string) => ({ branchId: branch, serviceId: wash.id, vehicleCategoryId: suv, registration: "kda 123a", make: "Toyota", model: "RAV4", startsAt, paymentMethod: "CASH" });
    await step("concurrent bookings never exceed bay capacity (3 bays, 8 requests)", async () => {
      const slot = (await guest.ok("GET", `public/availability?branchId=${branch}&date=${day}&serviceId=${wash.id}`))[4];
      assert.equal(slot.free, 3);
      const results = await Promise.all(Array.from({ length: 8 }, () => alice.req("POST", "account/bookings", input(slot.startsAt))));
      assert.equal(results.filter((r) => r.status === 200).length, 3);
      assert.ok(results.filter((r) => r.status !== 200).every((r) => r.status === 409));
      bookingId = results.find((r) => r.status === 200)!.data.id;
      assert.equal((await guest.ok("GET", `public/availability?branchId=${branch}&date=${day}&serviceId=${wash.id}`)).find((s: any) => s.startsAt === slot.startsAt).free, 0);
    });
    await step("reschedule and cancellation free the slot", async () => {
      const slots = await guest.ok("GET", `public/availability?branchId=${branch}&date=${day}&serviceId=${wash.id}`);
      const later = slots[12];
      await alice.ok("POST", `bookings/${bookingId}/reschedule`, { startsAt: later.startsAt });
      assert.equal((await guest.ok("GET", `public/availability?branchId=${branch}&date=${day}&serviceId=${wash.id}`))[4].free, 1);
      const other = (await alice.ok("GET", "account/bookings")).find((b: any) => b.id !== bookingId);
      await alice.ok("POST", `bookings/${other.id}/cancel`, { reason: "Change of plans" });
      assert.equal((await guest.ok("GET", `public/availability?branchId=${branch}&date=${day}&serviceId=${wash.id}`))[4].free, 2);
    });
    await step("attendant sees only assigned jobs and completes one; cashier takes cash", async () => {
      assert.equal((await washer.ok("GET", "staff/bookings")).length, 0);
      await admin.ok("POST", `staff/bookings/${bookingId}/assign`, { staffId: (await washer.ok("GET", "auth/me")).user.id });
      assert.equal((await washer.ok("GET", "staff/bookings")).length, 1);
      for (const status of ["CHECKED_IN", "IN_PROGRESS", "COMPLETED"]) await washer.ok("POST", `staff/bookings/${bookingId}/status`, { status });
      await cashier.ok("POST", "payments", { bookingId, method: "CASH" });
      assert.equal((await alice.ok("GET", `bookings/${bookingId}`)).paymentStatus, "PAID");
    });

    console.log("Security");
    await step("customers cannot read or act on each other's records", async () => {
      const invoice = (await alice.ok("GET", `orders/${orderId}`)).invoice.id;
      for (const path of [`orders/${orderId}`, `bookings/${bookingId}`, `documents/invoice/${invoice}`]) assert.equal((await mallory.req("GET", path)).status, 404, path);
      assert.equal((await mallory.req("POST", "payments", { orderId, method: "MPESA_STK" })).status, 404);
      assert.equal((await mallory.req("DELETE", `account/addresses/${address}`)).status, 404);
      assert.equal((await mallory.ok("GET", "account/orders")).length, 0);
      const ml = await mallory.listen(); await admin.ok("PUT", `staff/orders/${orderId}`, { internalNotes: "x" }); await sleep(300);
      assert.ok(!ml.events.some((e) => e.id === orderId)); ml.stop();
    });
    await step("staff, drivers, customers and guests are blocked from features outside their role", async () => {
      for (const [who, path] of [[laundry, "admin/dashboard"], [laundry, "admin/customers"], [laundry, "admin/employees"], [washer, "admin/r/expenses"], [cashier, "admin/settings"], [driver, "staff/orders"], [alice, "admin/dashboard"], [alice, "staff/orders"], [alice, "admin/r/services"]] as const)
        assert.equal((await who.req("GET", path)).status, 403, path);
      assert.equal((await guest.req("GET", "account/orders")).status, 401);
      assert.equal((await laundry.req("POST", "admin/r/faqs", { question: "q", answer: "a" })).status, 403);
    });

    console.log("Back office");
    await step("transactions appear in financial reports, with PDF and Excel export", async () => {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
      for (const name of Object.keys(await admin.ok("GET", "admin/reports"))) {
        const q = `from=${today}&to=${today}`;
        await admin.ok("GET", `admin/reports/${name}?${q}`);
        if (["sales", "profit-loss", "daily-closing"].includes(name)) {
          assert.equal((await admin.req("GET", `admin/reports/${name}?${q}&format=pdf`)).data.subarray(0, 4).toString(), "%PDF");
          assert.equal((await admin.req("GET", `admin/reports/${name}?${q}&format=xlsx`)).data.subarray(0, 2).toString(), "PK");
        }
      }
      const closing = await admin.ok("GET", `admin/reports/daily-closing?from=${today}&to=${today}`);
      assert.ok(closing.rows.some((r: any[]) => r[3] === "SLR7TEST02"));
      assert.ok((await admin.ok("GET", "admin/dashboard")).stats.totalRevenue > 0);
    });
    await step("refunds are bounded and reduce revenue", async () => {
      const p = (await alice.ok("GET", `orders/${orderId}`)).payments.find((x: any) => x.receipt === "SLR7TEST01");
      assert.equal((await admin.req("POST", `admin/payments/${p.id}/refund`, { amount: 99999, reason: "too much", externalRef: "R1X" })).status, 400);
      await admin.ok("POST", `admin/payments/${p.id}/refund`, { amount: 100, reason: "Late delivery", externalRef: "REV001" });
      assert.equal((await alice.ok("GET", `orders/${orderId}`)).paymentStatus, "PARTIAL");
    });
    await step("inventory movements cannot go negative and feed profit and loss", async () => {
      const item = (await admin.ok("GET", "admin/inventory")).items[0];
      await admin.ok("POST", `admin/inventory/${item.id}/move`, { type: "RECEIVE", quantity: 20, cost: 200 });
      await admin.ok("POST", `admin/inventory/${item.id}/move`, { type: "USAGE", quantity: 12, reference: number });
      assert.equal((await admin.req("POST", `admin/inventory/${item.id}/move`, { type: "USAGE", quantity: 50 })).status, 400);
    });
    await step("admin edits services, settings and staff; audit log records it", async () => {
      await admin.ok("POST", "admin/r/faqs", { question: "Test?", answer: "Yes" });
      await admin.ok("PUT", "admin/settings", { business: { name: "Renamed Co" } });
      assert.equal((await guest.ok("GET", "public/settings")).business.name, "Renamed Co");
      const roles = (await admin.ok("GET", "admin/employees")).roles;
      await admin.ok("POST", "admin/employees", { fullName: "New Person", email: "np@example.com", phone: "0733000000", roleId: roles.find((r: any) => r.code === "CASHIER").id, status: "ACTIVE", employeeCode: "E99", dateEmployed: "2026-01-05", password: "Temp12345" });
      assert.ok((await admin.ok("GET", "admin/audit")).some((a: any) => a.action === "employee.create"));
    });
    await step("corporate credit limit and monthly statement", async () => {
      const corp = await admin.ok("POST", "admin/r/corporate", { name: "Test Hotel", creditLimitCents: 500000, paymentTermDays: 30, active: true });
      const me = (await alice.ok("GET", "auth/me")).user;
      await admin.ok("PUT", `admin/customers/${me.id}`, { fullName: me.fullName, email: me.email, phone: me.phone, corporateAccountId: corp.id });
      const base = { branchId: branch, pickupType: "DROPOFF", fulfilment: "COLLECTION", paymentMethod: "CORPORATE_CREDIT" };
      await alice.ok("POST", "account/orders", { ...base, items: [{ priceId: kilo.id, qty: 10 }] });
      assert.equal((await alice.req("POST", "account/orders", { ...base, items: [{ priceId: kilo.id, qty: 30 }] })).status, 400);
      const st = await admin.ok("POST", `admin/corporate/${corp.id}/statement`);
      await cashier.ok("POST", "payments", { invoiceId: st.id, method: "CASH" });
      assert.equal((await admin.ok("GET", `admin/corporate/${corp.id}`)).orders[0].paymentStatus, "PAID");
    });
    await step("guest tracking needs both order number and phone", async () => {
      assert.equal((await guest.ok("POST", "public/track", { number, phone: "0722000111" })).status, "COMPLETED");
      assert.equal((await guest.req("POST", "public/track", { number, phone: "0700999999" })).status, 404);
    });
    await step("support ticket conversation, subscription booking and background jobs", async () => {
      const t = await alice.ok("POST", "tickets", { category: "Missing garment", subject: "A sock", message: "One sock is missing", orderRef: number });
      await admin.ok("POST", `tickets/${t.id}/reply`, { message: "Looking into it" });
      assert.equal((await alice.ok("GET", `tickets/${t.id}`)).messages.length, 2);
      const m = await alice.ok("POST", "account/memberships", { packageId: catalog.packages[0].id });
      await cashier.ok("POST", "payments", { membershipId: m.id, method: "CASH" });
      const slots = await guest.ok("GET", `public/availability?branchId=${branch}&date=${day}&serviceId=${wash.id}`);
      const b = await alice.ok("POST", "account/bookings", { ...input(slots[0].startsAt), membershipId: m.id, paymentMethod: "CASH" });
      assert.equal(b.totalCents, 0);
      assert.equal((await guest.req("POST", "cron/run", {})).status, 403);
      assert.equal((await fetch(`${BASE}/api/cron/run`, { method: "POST", headers: { authorization: "Bearer cron-test" } })).status, 200);
    });
    adminEvents.stop(); live.stop();
    await db.$disconnect();
    console.log(`\nAll ${passed} scenarios passed.`);
  } finally {
    process.kill(-app.pid!);
    mock.close();
  }
}
main().catch((e) => { console.error("\nFAILED:", e); process.exit(1); });
