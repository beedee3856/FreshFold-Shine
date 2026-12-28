import nodemailer from "nodemailer";
import { db } from "./db";
import { getSettings } from "./settings";
import { publish } from "./realtime";

export const channels = () => ({
  email: !!process.env.SMTP_URL,
  sms: !!(process.env.AFRICASTALKING_API_KEY && process.env.AFRICASTALKING_USERNAME),
  whatsapp: !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID),
});

async function post(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}
export async function sendEmail(to: string, subject: string, text: string) {
  if (!channels().email) return "NOT_CONFIGURED";
  try { await nodemailer.createTransport(process.env.SMTP_URL).sendMail({ from: process.env.MAIL_FROM, to, subject, text }); return "SENT"; }
  catch (e) { console.error("email failed", (e as Error).message); return "FAILED"; }
}
export async function sendSms(to: string, message: string) {
  if (!channels().sms) return "NOT_CONFIGURED";
  try {
    const username = process.env.AFRICASTALKING_USERNAME!;
    const host = username === "sandbox" ? "api.sandbox.africastalking.com" : "api.africastalking.com";
    await post(`https://${host}/version1/messaging`, {
      method: "POST",
      headers: { apiKey: process.env.AFRICASTALKING_API_KEY!, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username, to, message, ...(process.env.SMS_SENDER_ID ? { from: process.env.SMS_SENDER_ID } : {}) }),
    });
    return "SENT";
  } catch (e) { console.error("sms failed", (e as Error).message); return "FAILED"; }
}
/** Business-initiated WhatsApp messages require a Meta-approved template with one body variable. */
async function sendWhatsApp(to: string, message: string) {
  if (!channels().whatsapp) return "NOT_CONFIGURED";
  try {
    await post(`https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: to.replace("+", ""), type: "template", template: { name: process.env.WHATSAPP_TEMPLATE || "order_update", language: { code: "en" }, components: [{ type: "body", parameters: [{ type: "text", text: message }] }] } }),
    });
    return "SENT";
  } catch (e) { console.error("whatsapp failed", (e as Error).message); return "FAILED"; }
}

/** Creates the in-app notification immediately; external channels are delivered in the background. */
export async function notify(userId: string, event: string, vars: Record<string, string> = {}, link = "") {
  const [user, s] = await Promise.all([db.user.findUnique({ where: { id: userId } }), getSettings()]);
  if (!user) return;
  const all: Record<string, string> = { business: s.business.name, name: user.fullName.split(" ")[0], ...vars };
  const body = (s.templates[event] ?? event).replace(/\{\{(\w+)\}\}/g, (_, k) => all[k] ?? "");
  const title = event.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
  const n = await db.notification.create({ data: { userId, event, title, body, link } });
  await publish({ topic: "notifications", users: [userId] });
  void (async () => {
    const deliveries: Record<string, string> = {};
    if (user.notifyEmail) deliveries.email = await sendEmail(user.email, `${s.business.name}: ${title}`, body);
    if (user.notifySms) deliveries.sms = await sendSms(user.phone, body);
    if (user.notifyWhatsapp) deliveries.whatsapp = await sendWhatsApp(user.phone, body);
    await db.notification.update({ where: { id: n.id }, data: { deliveries } });
  })().catch((e) => console.error(e.message));
}
/** Alert every active member of staff holding a permission. */
export async function notifyStaff(perm: string, event: string, body: string, link: string) {
  const staff = await db.user.findMany({ where: { status: "ACTIVE", type: "STAFF", role: { permissions: { some: { code: perm } } } }, select: { id: true } });
  if (staff.length) await db.notification.createMany({ data: staff.map((u) => ({ userId: u.id, event, title: event.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), body, link })) });
  await publish({ topic: "notifications", users: staff.map((u) => u.id) });
}
