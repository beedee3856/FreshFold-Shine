"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Menu, X } from "lucide-react";
import { api, Badge, Form, Msg, Timeline, useAction, useApi, useLive } from "./client";
import { recordSessionActivity } from "./session-timeout";
import { money } from "@/lib/format";
import type { Catalog } from "@/server/services/catalog";

export function PwaRegister() {
  useEffect(() => { if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => {}); }, []);
  return null;
}

const NAV = [["/", "Home"], ["/about", "About"], ["/laundry", "Laundry"], ["/car-wash", "Car Wash"], ["/pricing", "Pricing"], ["/promotions", "Promotions"], ["/contact", "Contact"], ["/track", "Track Order"]];
export function SiteHeader({ name, logo, portal }: { name: string; logo?: string; portal: string | null }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  const account = portal ? <Link href={portal} className="btn-navy btn-sm">My portal</Link> : <><Link href="/login" className="btn-ghost btn-sm">Login</Link><Link href="/register" className="btn-primary btn-sm">Register</Link></>;
  return (
    <header className="sticky top-0 z-[1000] border-b bg-white/95 backdrop-blur">
      <div className="container-x flex h-16 items-center gap-3">
        <Link href="/" className="flex min-w-0 items-center gap-2 font-bold text-navy">{logo ? <img src={logo} alt="" className="h-9 w-9 object-contain" /> : <img src="/icon-192.png" alt="" className="h-9 w-9 rounded-lg" />}<span className="truncate">{name}</span></Link>
        <nav className="ml-auto hidden items-center gap-1 xl:flex" aria-label="Main">{NAV.map(([h, l]) => <Link key={h} href={h} className={`rounded-lg px-2.5 py-2 text-sm font-medium ${path === h ? "bg-sky-50 text-aqua" : "text-slate-600 hover:text-navy"}`}>{l}</Link>)}</nav>
        <div className="ml-auto hidden gap-2 sm:flex xl:ml-3">{account}</div>
        <button className="btn-ghost btn-sm ml-auto sm:ml-0 xl:hidden" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={18} /> : <Menu size={18} />}</button>
      </div>
      {open && <nav className="grid grid-cols-2 gap-1 border-t p-3 xl:hidden" aria-label="Mobile">{NAV.map(([h, l]) => <Link key={h} href={h} className="rounded-xl bg-slate-50 px-3 py-3 text-sm font-medium">{l}</Link>)}<div className="col-span-2 flex gap-2 pt-1 sm:hidden">{account}</div></nav>}
    </header>
  );
}

export function Newsletter() {
  const a = useAction();
  const [email, setEmail] = useState("");
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void a.run(() => api("public/newsletter", "POST", { email }), "You are subscribed."); }}>
      <div className="flex gap-2"><input type="email" required aria-label="Email address" placeholder="Your email" className="input text-slate-800" value={email} onChange={(e) => setEmail(e.target.value)} /><button className="btn-primary" disabled={a.busy}>Subscribe</button></div>
      <Msg a={a} />
    </form>
  );
}
export function ContactForm() {
  const [key, setKey] = useState(0);
  return <Form key={key} submit="Send message" success="Thank you. We will get back to you shortly." fields={[{ name: "name", label: "Your name", required: true }, { name: "phone", label: "Phone", type: "tel" }, { name: "email", label: "Email", type: "email", required: true, full: true }, { name: "message", label: "Message", type: "textarea", required: true }]} onSubmit={(v) => api("public/contact", "POST", v)} />;
}

export function Tracker() {
  const [form, setForm] = useState({ number: "", phone: "" });
  const [result, setResult] = useState<any>();
  const a = useAction();
  const load = () => api("public/track", "POST", form).then(setResult);
  useEffect(() => { if (!result) return; const t = setInterval(() => load().catch(() => {}), 20000); return () => clearInterval(t); }, [result?.number]); // guests have no live channel, so poll
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <form className="card grid gap-3" onSubmit={(e) => { e.preventDefault(); setResult(undefined); void a.run(load, ""); }}>
        <label><span className="label">Order or booking number</span><input className="input" required placeholder="LD-261224-0001" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} /></label>
        <label><span className="label">Phone number on the order</span><input className="input" type="tel" required placeholder="0712 345678" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <button className="btn-primary" disabled={a.busy}>{a.busy ? "Searching…" : "Track"}</button>
        <Msg a={{ error: a.error }} />
      </form>
      {result && <div className="card fade-in"><div className="mb-4 flex items-center justify-between"><div><p className="text-xs text-slate-500">{result.kind}</p><h2 className="font-bold">{result.number}</h2></div><Badge s={result.status} /></div><Timeline workflow={result.workflow} status={result.status} history={result.history} /><p className="mt-4 text-xs text-slate-500">Sign in for payment details, driver information and live updates.</p></div>}
    </div>
  );
}

/** Server-priced estimator used on the pricing page. */
export function Calculator({ catalog }: { catalog: Catalog }) {
  const [kind, setKind] = useState<"LAUNDRY" | "CARWASH">("LAUNDRY");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [wash, setWash] = useState({ serviceId: "", vehicleCategoryId: "" });
  const [addons, setAddons] = useState<string[]>([]);
  const [promo, setPromo] = useState("");
  const [quote, setQuote] = useState<any>();
  const [error, setError] = useState("");
  const items = useMemo(() => Object.entries(qty).filter(([, q]) => q > 0).map(([priceId, q]) => ({ priceId, qty: q })), [qty]);
  const laundry = catalog.services.filter((s) => s.kind === "LAUNDRY" && s.prices.length);
  const washes = catalog.services.filter((s) => s.kind === "CARWASH" && s.prices.length);
  const run = async () => {
    setError(""); setQuote(undefined);
    try {
      if (kind === "LAUNDRY") { if (items.length) setQuote(await api("public/quote", "POST", { items, addonIds: addons, promoCode: promo || undefined, branchId: catalog.branches[0]?.id })); }
      else if (wash.serviceId && wash.vehicleCategoryId) setQuote(await api("public/quote", "POST", { ...wash, addonIds: addons, promoCode: promo || undefined, branchId: catalog.branches[0]?.id }));
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { const t = setTimeout(run, 300); return () => clearTimeout(t); }, [kind, items, wash, addons]); // eslint-disable-line
  return (
    <div className="card grid gap-4 md:grid-cols-[1fr_280px]">
      <div className="space-y-3">
        <div className="flex gap-2">{(["LAUNDRY", "CARWASH"] as const).map((k) => <button key={k} className={`btn btn-sm ${kind === k ? "bg-navy text-white" : "border"}`} onClick={() => { setKind(k); setAddons([]); }}>{k === "LAUNDRY" ? "Laundry" : "Car wash"}</button>)}</div>
        {kind === "LAUNDRY" ? <div className="max-h-72 space-y-1 overflow-y-auto pr-1">{laundry.flatMap((s) => s.prices.map((p) => <label key={p.id} className="flex items-center justify-between gap-3 border-b py-1.5 text-sm"><span>{s.name} — {p.label} <span className="text-slate-500">({money(p.priceCents, catalog.currency)}/{p.unit})</span></span><input type="number" min={0} step={p.unit === "kg" ? 0.5 : 1} className="input !w-20" value={qty[p.id] ?? ""} onChange={(e) => setQty({ ...qty, [p.id]: Number(e.target.value) })} /></label>))}</div> : (
          <div className="grid gap-3 sm:grid-cols-2">
            <select aria-label="Service" className="input" value={wash.serviceId} onChange={(e) => setWash({ ...wash, serviceId: e.target.value })}><option value="">Choose service</option>{washes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            <select aria-label="Vehicle category" className="input" value={wash.vehicleCategoryId} onChange={(e) => setWash({ ...wash, vehicleCategoryId: e.target.value })}><option value="">Choose vehicle</option>{catalog.vehicleCategories.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
          </div>)}
        <div className="flex flex-wrap gap-2">{catalog.addons.filter((x) => x.kind === kind && (!x.serviceId || x.serviceId === wash.serviceId)).map((x) => <button key={x.id} aria-pressed={addons.includes(x.id)} className={`btn btn-sm ${addons.includes(x.id) ? "bg-aqua text-white" : "border"}`} onClick={() => setAddons(addons.includes(x.id) ? addons.filter((i) => i !== x.id) : [...addons, x.id])}>+ {x.name} {money(x.priceCents, catalog.currency)}</button>)}</div>
        <div className="flex gap-2"><input className="input" placeholder="Promo code" value={promo} onChange={(e) => setPromo(e.target.value.toUpperCase())} /><button className="btn-ghost" onClick={run}>Apply</button></div>
      </div>
      <aside className="rounded-2xl bg-navy p-4 text-white">
        <h3 className="font-bold !text-white">Your estimate</h3>
        {error && <p className="mt-2 text-sm text-amber-300">{error}</p>}
        {quote ? <dl className="mt-2 space-y-1 text-sm">
          {[["Services", quote.subtotal], ["Discount", -quote.discount], ["Pickup", quote.pickupFee], ["Delivery", quote.deliveryFee]].filter(([, v]) => v).map(([k, v]) => <div key={k as string} className="flex justify-between"><dt>{k}</dt><dd>{money(v as number, catalog.currency)}</dd></div>)}
          <div className="flex justify-between border-t border-white/20 pt-2 text-lg font-bold"><dt>Total</dt><dd>{money(quote.total, catalog.currency)}</dd></div>
          {quote.meetsMinimum === false && <p className="text-amber-300">Minimum order: {money(quote.minOrder, catalog.currency)}</p>}
        </dl> : <p className="mt-2 text-sm text-slate-300">Select services to see a price.</p>}
        <Link href={kind === "LAUNDRY" ? "/account/order" : "/account/book"} className="btn-primary mt-4 w-full">{kind === "LAUNDRY" ? "Order laundry" : "Book a car wash"}</Link>
        <Link href="/contact" className="mt-2 block text-center text-xs underline">Request a custom quotation</Link>
      </aside>
    </div>
  );
}

export function AuthForms({ mode }: { mode: "login" | "register" | "forgot" }) {
  const [sent, setSent] = useState<{ identifier: string; devCode?: string } | null>(null);
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => { const n = new URLSearchParams(location.search).get("next"); if (n?.startsWith("/") && !n.startsWith("//") && !n.includes("\\")) setNext(n); }, []);
  const go = (home: string) => { location.href = next && (home !== "/account" || next.startsWith("/account")) ? next : home; };
  if (mode === "login") return <><Form submit="Sign in" success="Signed in" fields={[{ name: "identifier", label: "Email or phone", required: true, full: true }, { name: "password", label: "Password", type: "password", required: true, full: true }]} onSubmit={async (v) => { const r = await api("auth/login", "POST", v); recordSessionActivity(); go(r.home); }} /><p className="mt-4 text-sm"><Link className="text-aqua underline" href="/forgot-password">Forgot password?</Link> · New here? <Link className="text-aqua underline" href="/register">Create an account</Link></p></>;
  if (mode === "register") return <><Form submit="Create account" success="Account created" fields={[{ name: "fullName", label: "Full name", required: true, full: true }, { name: "phone", label: "Phone", type: "tel", required: true }, { name: "email", label: "Email", type: "email", required: true }, { name: "password", label: "Password", type: "password", required: true, help: "8+ characters with a letter and a number" }, { name: "referralCode", label: "Referral code (optional)" }]} onSubmit={async (v) => { const r = await api("auth/register", "POST", v); recordSessionActivity(); if (r.devCode) sessionStorage.setItem("devCode", r.devCode); location.href = "/account/profile?verify=1"; }} /><p className="mt-4 text-sm">Already registered? <Link className="text-aqua underline" href="/login">Sign in</Link></p></>;
  return !sent ? <Form key="a" submit="Send reset code" fields={[{ name: "identifier", label: "Email or phone", required: true, full: true }]} onSubmit={async (v) => { const r = await api("auth/forgot", "POST", v); setSent({ identifier: v.identifier, devCode: r.devCode }); }} /> : (
    <>{sent.devCode && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm">Development mode — your code is <b>{sent.devCode}</b></p>}<p className="mb-3 text-sm text-slate-600">If that account exists, a code was sent.</p>
      <Form key="b" submit="Set new password" success="Password changed" fields={[{ name: "code", label: "6-digit code", required: true, full: true }, { name: "password", label: "New password", type: "password", required: true, full: true }]} onSubmit={async (v) => { await api("auth/reset", "POST", { identifier: sent.identifier, ...v }); location.href = "/login"; }} /></>
  );
}
