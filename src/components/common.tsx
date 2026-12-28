"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, Badge, Form, Load, Msg, Table, useAction, useApi } from "./client";
import { PageHead } from "./shell";
import { dateTime, money } from "@/lib/format";
import { PAYMENT_METHODS, TICKET_CATEGORIES } from "@/lib/constants";
import type { Catalog } from "@/server/services/catalog";

export const useCatalog = () => useApi<Catalog & { providers: { mpesa: boolean; card: boolean } }>("public/catalog");

export function NotificationsPage() {
  const q = useApi<{ items: any[]; unread: number }>("notifications", ["notifications"]);
  const a = useAction(q.reload);
  return (
    <>
      <PageHead title="Notifications">{!!q.data?.unread && <button className="btn-ghost btn-sm" onClick={() => a.run(() => api("notifications/read", "POST", {}))}>Mark all read</button>}</PageHead>
      <Load q={q}>{(d) => d.items.length ? <ul className="space-y-2">{d.items.map((n: any) => <li key={n.id}><Link href={n.link || "#"} onClick={() => !n.readAt && api("notifications/read", "POST", { id: n.id })} className={`card block !p-3 ${n.readAt ? "opacity-70" : "border-l-4 border-l-aqua"}`}><p className="text-sm font-semibold text-navy">{n.title}</p><p className="text-sm">{n.body}</p><p className="text-xs text-slate-500">{dateTime(n.createdAt)}</p></Link></li>)}</ul> : <p className="card text-sm text-slate-500">You have no notifications.</p>}</Load>
    </>
  );
}

export function ProfilePage() {
  const q = useApi<{ user: any }>("auth/me");
  const a = useAction(q.reload);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [dev, setDev] = useState<Record<string, string>>({});
  useEffect(() => { const c = sessionStorage.getItem("devCode"); if (c) setDev({ email: c }); }, []);
  return (
    <>
      <PageHead title="Profile settings" />
      <Load q={q}>{({ user: u }) => (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card"><h2 className="mb-3 font-bold">Your details</h2><Form submit="Save profile" initial={u} fields={[{ name: "fullName", label: "Full name", required: true, full: true }, { name: "email", label: "Email", type: "email", required: true }, { name: "phone", label: "Phone", type: "tel", required: true }, { name: "notifyEmail", label: "Email notifications", type: "checkbox" }, { name: "notifySms", label: "SMS notifications", type: "checkbox" }, { name: "notifyWhatsapp", label: "WhatsApp notifications", type: "checkbox" }]} onSubmit={async (v) => { await api("auth/profile", "PUT", v); await q.reload(); }} /></div>
          <div className="space-y-4">
            <div className="card space-y-3"><h2 className="font-bold">Verification</h2>
              {(["email", "phone"] as const).map((ch) => (
                <div key={ch} className="text-sm">
                  <div className="flex items-center justify-between"><span className="capitalize">{ch}: {u[ch]}</span>{u[ch + "Verified"] ? <Badge s="COMPLETED" /> : <button className="btn-ghost btn-sm" onClick={() => a.run(async () => { const r = await api("auth/verify/send", "POST", { channel: ch }); setDev((d) => ({ ...d, [ch]: r.devCode })); if (r.delivery !== "SENT" && !r.devCode) throw new Error(`${ch} sending is not configured yet`); }, "Code issued")}>Send code</button>}</div>
                  {!u[ch + "Verified"] && <>{dev[ch] && <p className="mt-1 rounded bg-amber-50 p-2 text-xs">Development mode — code: <b>{dev[ch]}</b></p>}<div className="mt-1 flex gap-2"><input className="input" inputMode="numeric" maxLength={6} placeholder="6-digit code" aria-label={`${ch} code`} value={codes[ch] ?? ""} onChange={(e) => setCodes({ ...codes, [ch]: e.target.value })} /><button className="btn-primary btn-sm" onClick={() => a.run(() => api("auth/verify", "POST", { channel: ch, code: codes[ch] }), "Verified")}>Verify</button></div></>}
                </div>
              ))}
              <Msg a={a} />
            </div>
            <div className="card"><h2 className="mb-3 font-bold">Change password</h2><Form submit="Change password" success="Password changed" fields={[{ name: "current", label: "Current password", type: "password", required: true, full: true }, { name: "password", label: "New password", type: "password", required: true, full: true }]} onSubmit={(v) => api("auth/password", "POST", v)} /></div>
          </div>
        </div>
      )}</Load>
    </>
  );
}

/** Pay the outstanding balance, in full or in part. Success is only shown once the server has verified it. */
export function PayBox({ target, balance, currency = "KES", preferred, onDone, staff }: { target: Record<string, string>; balance: number; currency?: string; preferred?: string; onDone?: () => void; staff?: boolean }) {
  const cat = useCatalog();
  const [method, setMethod] = useState(preferred && preferred !== "CORPORATE_CREDIT" && preferred !== "ON_DELIVERY" ? preferred : staff ? "CASH" : "MPESA_STK");
  const [amount, setAmount] = useState(String(balance / 100));
  const [phone, setPhone] = useState("");
  const [receipt, setReceipt] = useState("");
  const [pending, setPending] = useState<{ id: string; message: string } | null>(null);
  const a = useAction();
  useEffect(() => setAmount(String(balance / 100)), [balance]);
  useEffect(() => {
    if (!pending) return;
    let n = 0;
    const t = setInterval(async () => {
      if (++n > 20) return clearInterval(t);
      const r = await api(`payments/${pending.id}/check`, "POST").catch(() => null);
      if (r && r.status !== "PENDING") { clearInterval(t); setPending(null); if (r.status === "FAILED") a.setError(r.failureReason || "Payment failed"); onDone?.(); }
    }, 6000);
    return () => clearInterval(t);
  }, [pending]); // eslint-disable-line
  if (balance <= 0) return null;
  const c = cat.data;
  const methods = (c?.paymentMethods ?? []).filter((m) => (staff ? true : !["CASH", "ON_DELIVERY"].includes(m)));
  const ready = method === "MPESA_STK" ? c?.providers.mpesa : method === "CARD" ? c?.providers.card : true;
  const manual = ["MPESA_PAYBILL", "MPESA_TILL", "BANK"].includes(method);
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { const r = await api("payments", "POST", { ...target, method, amount: Number(amount), phone: phone || undefined, receipt: receipt || undefined }); if (r.redirect) location.href = r.redirect; else if (method === "MPESA_STK") setPending({ id: r.paymentId, message: r.message }); else { setReceipt(""); a.setError(""); onDone?.(); if (r.status === "PENDING") setPending({ id: r.paymentId, message: r.message }); } }, ""); }}>
      <p className="text-sm">Outstanding: <b>{money(balance, currency)}</b></p>
      <label><span className="label">Payment method</span><select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((m) => <option key={m} value={m}>{PAYMENT_METHODS[m]}</option>)}</select></label>
      <label><span className="label">Amount ({currency})</span><input className="input" type="number" min={1} max={balance / 100} step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      {method === "MPESA_STK" && <label><span className="label">M-Pesa phone (leave blank for your account phone)</span><input className="input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0712 345678" /></label>}
      {method === "MPESA_PAYBILL" && <p className="rounded-xl bg-sky-50 p-3 text-sm">{c?.payments.paybill ? <>Lipa na M-Pesa → Paybill <b>{c.payments.paybill}</b>, account = your order number.</> : "Paybill number not configured yet."}</p>}
      {method === "MPESA_TILL" && <p className="rounded-xl bg-sky-50 p-3 text-sm">{c?.payments.till ? <>Lipa na M-Pesa → Buy Goods till <b>{c.payments.till}</b>.</> : "Till number not configured yet."}</p>}
      {method === "BANK" && <p className="whitespace-pre-line rounded-xl bg-sky-50 p-3 text-sm">{c?.payments.bankDetails || "Bank details not configured yet."}</p>}
      {(manual || (staff && ["CASH", "ON_DELIVERY"].includes(method))) && <label><span className="label">{manual ? "Transaction code" : "Receipt number (optional)"}</span><input className="input" required={manual} value={receipt} onChange={(e) => setReceipt(e.target.value)} /></label>}
      {!ready && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{PAYMENT_METHODS[method]} is not configured on this system yet. Choose another method.</p>}
      {pending && <p role="status" className="animate-pulse rounded-xl bg-amber-50 p-3 text-sm">{pending.message}</p>}
      <Msg a={{ error: a.error }} />
      <button className="btn-primary w-full" disabled={a.busy || !ready || (!!pending && method === "MPESA_STK")}>{a.busy ? "Please wait…" : staff && ["CASH", "ON_DELIVERY"].includes(method) ? "Record payment" : manual ? "Submit transaction code" : "Pay now"}</button>
    </form>
  );
}

export function PaymentList({ payments, currency }: { payments: any[]; currency?: string }) {
  return <Table rows={payments} empty="No payments yet." cols={[
    { h: "Reference", c: (p) => <span>{p.reference}{p.receipt && <span className="block text-xs text-slate-500">{p.receipt}</span>}</span> },
    ...(payments[0]?.order !== undefined ? [{ h: "For", c: (p: any) => p.order?.number ?? p.booking?.number ?? "Subscription / account" }] : []),
    { h: "Amount", c: (p) => <span>{money(p.amountCents, currency)}{p.refundedCents > 0 && <span className="block text-xs text-red-600">Refunded {money(p.refundedCents, currency)}</span>}</span> },
    { h: "Method", c: (p) => PAYMENT_METHODS[p.method] },
    { h: "Date", c: (p) => dateTime(p.createdAt) },
    { h: "Status", c: (p) => <><Badge s={p.status} />{p.failureReason && <span className="block text-xs text-slate-500">{p.failureReason}</span>}</> },
    { h: "Receipt", c: (p) => ["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status) ? <a className="text-aqua underline" href={`/api/documents/receipt/${p.id}`} target="_blank">Download</a> : "—" },
  ]} />;
}

export function Tickets({ base, staff, orderRef }: { base: string; staff?: boolean; orderRef?: string }) {
  const q = useApi<any[]>("tickets", ["tickets"]);
  return (
    <>
      <PageHead title={staff ? "Support tickets" : "Support"} />
      {!staff && <div className="card mb-4"><h2 className="mb-3 font-bold">New request</h2><Form submit="Submit ticket" success="Ticket created" initial={{ orderRef }} fields={[{ name: "category", label: "Category", type: "select", options: TICKET_CATEGORIES.map((c) => [c, c] as [string, string]), required: true }, { name: "orderRef", label: "Order / booking number (optional)" }, { name: "subject", label: "Subject", required: true, full: true }, { name: "message", label: "Details", type: "textarea", required: true }]} onSubmit={async (v) => { await api("tickets", "POST", v); await q.reload(); }} /></div>}
      <Load q={q}>{(rows) => <Table rows={rows} empty="No tickets." cols={[
        { h: "Ticket", c: (t) => <Link className="font-semibold text-aqua" href={`${base}/${t.id}`}>{t.number}</Link> }, { h: "Subject", c: (t) => t.subject }, ...(staff ? [{ h: "Customer", c: (t: any) => t.customer.fullName }] : []),
        { h: "Category", c: (t) => t.category }, { h: "Priority", c: (t) => t.priority }, { h: "Status", c: (t) => <Badge s={t.status} /> }, { h: "Updated", c: (t) => dateTime(t.updatedAt) }]} />}</Load>
    </>
  );
}
export function TicketView({ id, staff }: { id: string; staff?: boolean }) {
  const q = useApi<any>(`tickets/${id}`, ["tickets"]);
  const people = useApi<any[]>(staff ? "staff/people" : null);
  const [text, setText] = useState("");
  const a = useAction(q.reload);
  return (
    <Load q={q}>{(t) => (
      <>
        <PageHead title={`${t.number} · ${t.subject}`}><Badge s={t.status} /></PageHead>
        <p className="mb-3 text-sm text-slate-500">{t.category} · priority {t.priority}{t.orderRef && ` · ${t.orderRef}`}{staff && ` · ${t.customer.fullName} ${t.customer.phone}`}</p>
        <div className="space-y-2">{t.messages.map((m: any) => <div key={m.id} className={`card max-w-xl !p-3 ${m.userId !== t.customerId ? "ml-auto bg-sky-50" : ""}`}><p className="text-xs font-semibold text-slate-500">{m.author} · {dateTime(m.createdAt)}</p><p className="whitespace-pre-wrap text-sm">{m.body}</p></div>)}</div>
        {t.resolution && <p className="mt-3 rounded-xl bg-green-50 p-3 text-sm"><b>Resolution:</b> {t.resolution}</p>}
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api(`tickets/${id}/reply`, "POST", { message: text }); setText(""); }, ""); }}><input className="input" required aria-label="Reply" placeholder="Write a reply…" value={text} onChange={(e) => setText(e.target.value)} /><button className="btn-primary" disabled={a.busy}>Send</button></form>
        <Msg a={{ error: a.error }} />
        {staff && <div className="card mt-4"><h2 className="mb-3 font-bold">Manage ticket</h2><Form submit="Update" initial={t} fields={[{ name: "status", label: "Status", type: "select", required: true, options: ["OPEN", "IN_PROGRESS", "AWAITING_CUSTOMER", "RESOLVED", "CLOSED"] }, { name: "priority", label: "Priority", type: "select", required: true, options: ["LOW", "NORMAL", "HIGH", "URGENT"] }, { name: "assignedToId", label: "Assigned agent", type: "select", options: (people.data ?? []).filter((p) => p.perms.includes("support.manage")).map((p) => [p.id, p.fullName]) }, { name: "resolution", label: "Resolution notes", type: "textarea" }]} onSubmit={async (v) => { await api(`tickets/${id}`, "PUT", v); await q.reload(); }} /></div>}
      </>
    )}</Load>
  );
}
