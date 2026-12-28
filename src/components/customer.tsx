"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { api, Badge, Form, Load, Modal, Msg, Spinner, Stat, Table, Timeline, useAction, useApi } from "./client";
import { PageHead } from "./shell";
import { NotificationsPage, PaymentList, PayBox, ProfilePage, Tickets, TicketView, useCatalog } from "./common";
import { dateTime, localDate, money, zoned } from "@/lib/format";
import { BOOKING_FLOW, PAYMENT_METHODS, STATUS_LABELS } from "@/lib/constants";

const MapView = dynamic(() => import("./map"), { ssr: false, loading: () => <Spinner /> });
const query = () => (typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(location.search));

function Dashboard() {
  const q = useApi("account/dashboard", ["orders", "bookings", "payments"]);
  const me = useApi("auth/me");
  return (
    <>
      <PageHead title={`Welcome${me.data?.user ? `, ${me.data.user.fullName.split(" ")[0]}` : ""}`}><Link href="/account/order" className="btn-primary">Order laundry</Link><Link href="/account/book" className="btn-navy">Book car wash</Link></PageHead>
      <Load q={q}>{(d) => (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Total orders" value={d.total} /><Stat label="Active" value={d.active} /><Stat label="Completed" value={d.completed} tone="ok" /><Stat label="Pending payments" value={money(d.pendingCents)} tone={d.pendingCents ? "warn" : undefined} /></div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="card"><h2 className="mb-2 font-bold">Upcoming car wash</h2>{d.upcoming.length ? d.upcoming.map((b: any) => <Link key={b.id} href={`/account/bookings/${b.id}`} className="flex justify-between gap-2 border-b py-2 text-sm last:border-0"><span>{b.serviceName} · {b.registration}<span className="block text-xs text-slate-500">{dateTime(b.startsAt)}</span></span><Badge s={b.status} /></Link>) : <p className="text-sm text-slate-500">Nothing booked.</p>}</div>
            <div className="card"><h2 className="mb-2 font-bold">Upcoming deliveries</h2>{d.deliveries.length ? d.deliveries.map((o: any) => <Link key={o.id} href={`/account/orders/${o.id}`} className="flex justify-between gap-2 border-b py-2 text-sm last:border-0"><span>{o.number}<span className="block text-xs text-slate-500">Ready about {dateTime(o.estimatedReadyAt)}</span></span><Badge s={o.status} /></Link>) : <p className="text-sm text-slate-500">No deliveries in progress.</p>}</div>
          </div>
          <h2 className="mb-2 mt-6 font-bold">Recent transactions</h2><PaymentList payments={d.payments} />
        </>
      )}</Load>
    </>
  );
}

/** Also used by staff to create orders on a customer's behalf. */
export function PlaceOrder({ customerId, onCreated }: { customerId?: string; onCreated?: (id: string) => void }) {
  const router = useRouter();
  const cat = useCatalog();
  const own = useApi<any[]>(customerId ? null : "account/addresses");
  const profile = useApi<any>(customerId ? `admin/customers/${customerId}` : null);
  const addresses: any[] = (customerId ? profile.data?.addresses : own.data) ?? [];
  const rewards = useApi<any>(customerId ? null : "account/rewards");
  const me = useApi<any>("auth/me");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [addons, setAddons] = useState<string[]>([]);
  const [f, setF] = useState<any>({ pickupType: "PICKUP", fulfilment: "DELIVERY", pickupAddressId: "", deliveryAddressId: "", pickupAt: "", deliveryAt: "", notes: "", promoCode: "", paymentMethod: "MPESA_STK", redeemPoints: 0, branchId: "" });
  const [step, setStep] = useState(1);
  const [quote, setQuote] = useState<any>();
  const [newAddress, setNewAddress] = useState(false);
  const favs = useApi<string[]>(customerId ? null : "account/favorites");
  const a = useAction();
  const set = (k: string, v: any) => setF((s: any) => ({ ...s, [k]: v }));
  const items = useMemo(() => Object.entries(qty).filter(([, q]) => q > 0).map(([priceId, q]) => ({ priceId, qty: q })), [qty]);
  const branchId = f.branchId || cat.data?.branches[0]?.id;
  useEffect(() => { if (addresses.length) setF((s: any) => ({ ...s, pickupAddressId: s.pickupAddressId || addresses[0].id, deliveryAddressId: s.deliveryAddressId || addresses[0].id })); }, [addresses.length]); // eslint-disable-line
  useEffect(() => {
    if (!items.length || !branchId || customerId) return setQuote(undefined);
    const t = setTimeout(() => api("public/quote", "POST", { items, addonIds: addons, branchId, pickupType: f.pickupType, fulfilment: f.fulfilment, promoCode: f.promoCode || undefined, redeemPoints: Number(f.redeemPoints) || undefined }).then((q) => { setQuote(q); a.setError(""); }).catch((e) => { setQuote(undefined); a.setError(e.message); }), 350);
    return () => clearTimeout(t);
  }, [items, addons, branchId, f.pickupType, f.fulfilment, f.promoCode, f.redeemPoints]); // eslint-disable-line
  const c = cat.data;
  if (!c) return <Load q={cat}>{() => null}</Load>;
  const serviceFilter = query().get("service");
  const services = c.services.filter((s) => s.kind === "LAUNDRY" && s.prices.length).sort((x, y) => Number(y.id === serviceFilter) - Number(x.id === serviceFilter) || Number(!!favs.data?.includes(y.id)) - Number(!!favs.data?.includes(x.id)));
  const iso = (v: string) => (v ? zoned(v.slice(0, 10), v.slice(11, 16), c.timeZone).toISOString() : undefined);
  const submit = () => a.run(async () => {
    const body = { ...f, branchId, items, addonIds: addons, promoCode: f.promoCode || undefined, redeemPoints: Number(f.redeemPoints) || undefined, pickupAt: f.pickupType === "PICKUP" ? iso(f.pickupAt) : undefined, deliveryAt: iso(f.deliveryAt), pickupAddressId: f.pickupType === "PICKUP" ? f.pickupAddressId || undefined : undefined, deliveryAddressId: f.fulfilment === "DELIVERY" ? f.deliveryAddressId || undefined : undefined };
    const r = await api(customerId ? "staff/orders" : "account/orders", "POST", customerId ? { ...body, customerId } : body);
    if (onCreated) onCreated(r.id); else router.push(`/account/orders/${r.id}?new=1`);
  }, "Order placed");
  const select = (k: string, label: string) => (
    <label><span className="label">{label}</span><select className="input" value={f[k]} onChange={(e) => set(k, e.target.value)}><option value="">Choose address</option>{addresses.map((x) => <option key={x.id} value={x.id}>{x.label} — {x.line}</option>)}</select></label>
  );
  const methods = c.paymentMethods.filter((m) => m !== "CASH" || customerId || f.fulfilment === "COLLECTION");
  if (me.data?.user?.corporate && !customerId) methods.push("CORPORATE_CREDIT");
  return (
    <>
      <PageHead title="Place a laundry order" />
      <ol className="mb-4 flex gap-2 text-xs font-semibold">{["Items", "Pickup & delivery", "Review & pay"].map((s, i) => <li key={s} className={`flex-1 rounded-full px-3 py-2 text-center ${step === i + 1 ? "bg-navy text-white" : step > i + 1 ? "bg-green-100 text-green-800" : "bg-slate-200"}`}>{i + 1}. {s}</li>)}</ol>
      {step === 1 && (
        <div className="space-y-3">
          {c.branches.length > 1 && <label className="block max-w-sm"><span className="label">Branch</span><select className="input" value={branchId} onChange={(e) => set("branchId", e.target.value)}>{c.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
          <div className="grid gap-3 md:grid-cols-2">{services.map((s) => <div key={s.id} className={`card !p-4 ${s.id === serviceFilter ? "ring-2 ring-aqua" : ""}`}><div className="flex items-start justify-between gap-2"><h3 className="font-bold">{s.name}</h3>{!customerId && <button type="button" className="text-2xl leading-none text-amber-500" aria-label={`Favourite ${s.name}`} aria-pressed={!!favs.data?.includes(s.id)} onClick={() => a.run(async () => { await api("account/favorites", "POST", { serviceId: s.id }); await favs.reload(); }, "")}>{favs.data?.includes(s.id) ? "★" : "☆"}</button>}</div><p className="text-xs text-slate-500">{s.description} Ready in about {s.processingHours}h.</p>{s.prices.map((p) => <div key={p.id} className="mt-2 flex items-center justify-between gap-2 text-sm"><span>{p.label}<span className="block text-xs text-slate-500">{money(p.priceCents, c.currency)} / {p.unit}</span></span><div className="flex items-center gap-1"><button type="button" aria-label={`Less ${p.label}`} className="btn-ghost btn-sm" onClick={() => setQty({ ...qty, [p.id]: Math.max(0, (qty[p.id] ?? 0) - 1) })}>−</button><input aria-label={`${s.name} ${p.label} quantity`} type="number" min={0} step={p.unit === "kg" ? 0.5 : 1} className="input !w-16 text-center" value={qty[p.id] ?? 0} onChange={(e) => setQty({ ...qty, [p.id]: Number(e.target.value) })} /><button type="button" aria-label={`Add ${p.label}`} className="btn-ghost btn-sm" onClick={() => setQty({ ...qty, [p.id]: (qty[p.id] ?? 0) + 1 })}>+</button></div></div>)}</div>)}</div>
          <p className="text-xs text-slate-500">Kilogram quantities are estimates. We weigh your laundry and ask you to approve any increase.</p>
          <div className="flex flex-wrap gap-2">{c.addons.filter((x) => x.kind === "LAUNDRY").map((x) => <button key={x.id} type="button" aria-pressed={addons.includes(x.id)} className={`btn btn-sm ${addons.includes(x.id) ? "bg-aqua text-white" : "border bg-white"}`} onClick={() => setAddons(addons.includes(x.id) ? addons.filter((i) => i !== x.id) : [...addons, x.id])}>+ {x.name} {money(x.priceCents, c.currency)}</button>)}</div>
        </div>
      )}
      {step === 2 && (
        <div className="card grid gap-3 sm:grid-cols-2">
          <label><span className="label">Drop-off option</span><select className="input" value={f.pickupType} onChange={(e) => set("pickupType", e.target.value)}><option value="PICKUP">Collect from me</option><option value="DROPOFF">I will drop it off</option></select></label>
          <label><span className="label">Return option</span><select className="input" value={f.fulfilment} onChange={(e) => set("fulfilment", e.target.value)}><option value="DELIVERY">Deliver to me</option><option value="COLLECTION">I will collect</option></select></label>
          {f.pickupType === "PICKUP" && <>{select("pickupAddressId", "Pickup address")}<label><span className="label">Pickup date & time</span><input type="datetime-local" className="input" value={f.pickupAt} onChange={(e) => set("pickupAt", e.target.value)} /></label></>}
          {f.fulfilment === "DELIVERY" && <>{select("deliveryAddressId", "Delivery address")}<label><span className="label">Preferred delivery (optional)</span><input type="datetime-local" className="input" value={f.deliveryAt} onChange={(e) => set("deliveryAt", e.target.value)} /></label></>}
          {!customerId && <button type="button" className="btn-ghost sm:col-span-2" onClick={() => setNewAddress(true)}>+ Add an address</button>}
          <label className="sm:col-span-2"><span className="label">Washing instructions</span><textarea className="input" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
        </div>
      )}
      {step === 3 && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="card space-y-3">
            <label className="block"><span className="label">Promo code</span><input className="input" value={f.promoCode} onChange={(e) => set("promoCode", e.target.value.toUpperCase())} /></label>
            {!!rewards.data?.account?.points && <label className="block"><span className="label">Use loyalty points (you have {rewards.data.account.points})</span><input type="number" min={0} max={rewards.data.account.points} className="input" value={f.redeemPoints} onChange={(e) => set("redeemPoints", e.target.value)} /></label>}
            <label className="block"><span className="label">Payment method</span><select className="input" value={f.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value)}>{methods.map((m) => <option key={m} value={m}>{PAYMENT_METHODS[m]}</option>)}</select></label>
            <p className="text-xs text-slate-500">You can pay from the order page after confirming.</p>
          </div>
          <div className="card text-sm"><h2 className="mb-2 font-bold">Order summary</h2>
            {quote ? <>{quote.items.map((i: any) => <div key={i.priceId} className="flex justify-between py-0.5"><span>{i.qty} × {i.description}</span><span>{money(i.totalCents, c.currency)}</span></div>)}{quote.addons.map((i: any) => <div key={i.id} className="flex justify-between py-0.5"><span>{i.name}</span><span>{money(i.priceCents, c.currency)}</span></div>)}
              <div className="mt-2 border-t pt-2">{([["Subtotal", quote.subtotal], ["Discount", -quote.discount], ["Pickup fee", quote.pickupFee], ["Delivery fee", quote.deliveryFee], [c.pricing.taxInclusive ? "Tax (included)" : "Tax", quote.tax]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex justify-between"><span>{k}</span><span>{money(v, c.currency)}</span></div>)}<div className="flex justify-between text-lg font-bold text-navy"><span>Estimated total</span><span>{money(quote.total, c.currency)}</span></div></div></> : customerId ? <p>{items.length} line(s). The server prices the order on confirmation.</p> : <p className="text-slate-500">Calculating…</p>}
          </div>
        </div>
      )}
      <div className="sticky bottom-0 mt-4 space-y-2 rounded-2xl border bg-white/95 p-3 backdrop-blur">
        <Msg a={a} />
        {quote && !quote.meetsMinimum && <p className="text-sm text-amber-700">Minimum order is {money(quote.minOrder, c.currency)} before fees.</p>}
        <div className="flex items-center justify-between gap-2">{step > 1 ? <button className="btn-ghost" onClick={() => setStep(step - 1)}>Back</button> : <span />}{quote && <b className="text-navy">{money(quote.total, c.currency)}</b>}{step < 3 ? <button className="btn-primary" disabled={!items.length || (quote && !quote.meetsMinimum)} onClick={() => setStep(step + 1)}>Continue</button> : <button className="btn-primary" disabled={a.busy || !items.length} onClick={submit}>{a.busy ? "Placing…" : "Confirm order"}</button>}</div>
      </div>
      {newAddress && <Modal title="Add address" onClose={() => setNewAddress(false)}><AddressForm onSaved={() => { setNewAddress(false); void own.reload(); }} /></Modal>}
    </>
  );
}

export function SlotPicker({ branchId, serviceId, addonIds, value, onChange, timeZone, booking }: { branchId: string; serviceId: string; addonIds: string[]; value: string; onChange: (v: string) => void; timeZone: string; booking?: string }) {
  const [date, setDate] = useState(localDate(new Date(), timeZone));
  const q = useApi<{ startsAt: string; time: string; free: number }[]>(branchId && serviceId ? `public/availability?branchId=${branchId}&serviceId=${serviceId}&date=${date}&addonIds=${addonIds.join()}${booking ? `&booking=${booking}` : ""}` : null, ["bookings"]);
  return (
    <div className="space-y-2">
      <label className="block"><span className="label">Date</span><input type="date" className="input" min={localDate(new Date(), timeZone)} value={date} onChange={(e) => { setDate(e.target.value); onChange(""); }} /></label>
      <Load q={q}>{(slots) => slots.length ? <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{slots.map((s: any) => <button type="button" key={s.startsAt} disabled={!s.free} aria-pressed={value === s.startsAt} onClick={() => onChange(s.startsAt)} className={`btn btn-sm flex-col !gap-0 !py-2 ${value === s.startsAt ? "bg-aqua text-white" : "border bg-white"}`}>{s.time}<span className="text-[10px] font-normal">{s.free ? `${s.free} free` : "full"}</span></button>)}</div> : <p className="text-sm text-slate-500">No slots on this date. Try another day.</p>}</Load>
    </div>
  );
}

export function BookWash({ customerId, onCreated }: { customerId?: string; onCreated?: (id: string) => void }) {
  const router = useRouter();
  const cat = useCatalog();
  const vehicles = useApi<any[]>(customerId ? null : "account/vehicles");
  const rewards = useApi<any>(customerId ? null : "account/rewards");
  const me = useApi<any>("auth/me");
  const [f, setF] = useState<any>({ branchId: "", serviceId: "", vehicleCategoryId: "", registration: "", make: "", model: "", startsAt: "", paymentMethod: "MPESA_STK", notes: "", promoCode: "", membershipId: "" });
  const [addons, setAddons] = useState<string[]>([]);
  const [quote, setQuote] = useState<any>();
  const a = useAction();
  const set = (k: string, v: any) => setF((s: any) => ({ ...s, [k]: v }));
  useEffect(() => { const s = query().get("service"); if (s) set("serviceId", s); }, []);
  const branchId = f.branchId || cat.data?.branches[0]?.id || "";
  useEffect(() => {
    if (!f.serviceId || !f.vehicleCategoryId) return setQuote(undefined);
    api("public/quote", "POST", { serviceId: f.serviceId, vehicleCategoryId: f.vehicleCategoryId, addonIds: addons, promoCode: f.promoCode || undefined, branchId }).then((q) => { setQuote(q); a.setError(""); }).catch((e) => { setQuote(undefined); a.setError(e.message); });
  }, [f.serviceId, f.vehicleCategoryId, addons, f.promoCode, branchId]); // eslint-disable-line
  const c = cat.data;
  if (!c) return <Load q={cat}>{() => null}</Load>;
  const memberships = (rewards.data?.memberships ?? []).filter((m: any) => m.status === "ACTIVE" && m.remaining > 0 && m.package.serviceId === f.serviceId);
  const methods = c.paymentMethods.filter((m) => m !== "ON_DELIVERY");
  if (me.data?.user?.corporate && !customerId) methods.push("CORPORATE_CREDIT");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      if (!f.startsAt) throw new Error("Choose a time slot");
      const body = { ...f, branchId, addonIds: addons, promoCode: f.promoCode || undefined, membershipId: f.membershipId || undefined };
      const r = await api(customerId ? "staff/bookings" : "account/bookings", "POST", customerId ? { ...body, customerId } : body);
      if (onCreated) onCreated(r.id); else router.push(`/account/bookings/${r.id}?new=1`);
    }, "Booked");
  };
  const input = (k: string, label: string) => <label><span className="label">{label} *</span><input className="input" required value={f[k]} onChange={(e) => set(k, e.target.value)} /></label>;
  return (
    <form onSubmit={submit} className="space-y-4">
      <PageHead title="Book a car wash" />
      <div className="card grid gap-3 sm:grid-cols-2">
        {c.branches.length > 1 && <label><span className="label">Branch</span><select className="input" value={branchId} onChange={(e) => set("branchId", e.target.value)}>{c.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <label><span className="label">Service *</span><select className="input" required value={f.serviceId} onChange={(e) => { set("serviceId", e.target.value); set("startsAt", ""); }}><option value="">Choose…</option>{c.services.filter((s) => s.kind === "CARWASH" && s.prices.length).map((s) => <option key={s.id} value={s.id}>{s.name} (~{s.durationMinutes} min)</option>)}</select></label>
        {!!vehicles.data?.length && <label><span className="label">My saved vehicle</span><select className="input" onChange={(e) => { const v = vehicles.data!.find((x) => x.id === e.target.value); if (v) setF((s: any) => ({ ...s, registration: v.registration, make: v.make, model: v.model, vehicleCategoryId: v.categoryId })); }}><option value="">Enter manually</option>{vehicles.data.map((v) => <option key={v.id} value={v.id}>{v.registration} — {v.make} {v.model}</option>)}</select></label>}
        <label><span className="label">Vehicle category *</span><select className="input" required value={f.vehicleCategoryId} onChange={(e) => set("vehicleCategoryId", e.target.value)}><option value="">Choose…</option>{c.vehicleCategories.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
        {input("registration", "Registration number")}{input("make", "Make")}{input("model", "Model")}
      </div>
      <div className="card"><h2 className="mb-2 font-bold">Time</h2>{f.serviceId ? <SlotPicker branchId={branchId} serviceId={f.serviceId} addonIds={addons} value={f.startsAt} onChange={(v) => set("startsAt", v)} timeZone={c.timeZone} /> : <p className="text-sm text-slate-500">Choose a service to see free slots.</p>}</div>
      <div className="card space-y-3">
        <div className="flex flex-wrap gap-2">{c.addons.filter((x) => x.kind === "CARWASH" && (!x.serviceId || x.serviceId === f.serviceId)).map((x) => <button key={x.id} type="button" aria-pressed={addons.includes(x.id)} className={`btn btn-sm ${addons.includes(x.id) ? "bg-aqua text-white" : "border bg-white"}`} onClick={() => setAddons(addons.includes(x.id) ? addons.filter((i) => i !== x.id) : [...addons, x.id])}>+ {x.name} {money(x.priceCents, c.currency)}</button>)}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          {memberships.length > 0 && <label><span className="label">Use subscription</span><select className="input" value={f.membershipId} onChange={(e) => set("membershipId", e.target.value)}><option value="">No</option>{memberships.map((m: any) => <option key={m.id} value={m.id}>{m.package.name} ({m.remaining} left)</option>)}</select></label>}
          <label><span className="label">Promo code</span><input className="input" value={f.promoCode} onChange={(e) => set("promoCode", e.target.value.toUpperCase())} /></label>
          <label><span className="label">Payment method</span><select className="input" value={f.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value)}>{methods.map((m) => <option key={m} value={m}>{m === "CASH" ? "Cash at the branch" : PAYMENT_METHODS[m]}</option>)}</select></label>
          <label><span className="label">Notes</span><input className="input" value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
        </div>
        {quote && <p className="text-lg font-bold text-navy">Total: {money(f.membershipId ? quote.subtotal - quote.base : quote.total, c.currency)}</p>}
        <Msg a={a} />
        <button className="btn-primary w-full" disabled={a.busy}>{a.busy ? "Reserving…" : "Confirm booking"}</button>
      </div>
    </form>
  );
}

function Orders() {
  const q = useApi<any[]>("account/orders", ["orders"]);
  const bookings = useApi<any[]>("account/bookings", ["bookings"]);
  const [type, setType] = useState("all");
  const [term, setTerm] = useState("");
  const rows = [...(q.data ?? []).map((o) => ({ ...o, type: "Laundry", url: `/account/orders/${o.id}`, what: o.items.map((i: any) => i.description.split(" – ")[0]).filter((v: string, i: number, s: string[]) => s.indexOf(v) === i).join(", ") })), ...(bookings.data ?? []).map((b) => ({ ...b, type: "Car wash", url: `/account/bookings/${b.id}`, what: `${b.serviceName} · ${b.registration}` }))]
    .filter((o) => (type === "all" || o.type === type) && o.number.includes(term.toUpperCase())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <PageHead title="My orders" />
      <div className="mb-3 flex gap-2"><select aria-label="Service type" className="input !w-40" value={type} onChange={(e) => setType(e.target.value)}><option value="all">All services</option><option>Laundry</option><option>Car wash</option></select><input className="input" placeholder="Search order number" aria-label="Search" value={term} onChange={(e) => setTerm(e.target.value)} /></div>
      <Load q={q}>{() => <Table rows={rows} empty="No orders yet." cols={[{ h: "Number", c: (o) => <Link href={o.url} className="font-semibold text-aqua">{o.number}</Link> }, { h: "Service", c: (o) => o.what }, { h: "Date", c: (o) => dateTime(o.createdAt) }, { h: "Total", c: (o) => money(o.totalCents) }, { h: "Payment", c: (o) => <Badge s={o.paymentStatus} /> }, { h: "Status", c: (o) => <Badge s={o.status} /> }, { h: "", c: (o) => <Link href={o.url} className="btn-ghost btn-sm">{o.type === "Laundry" ? "Track" : "View"}</Link> }]} />}</Load>
    </>
  );
}

function Review({ body }: { body: object }) {
  return <div className="card"><h2 className="mb-2 font-bold">Rate this service</h2><Form submit="Submit review" success="Thank you for your feedback" initial={{ rating: "5" }} fields={[{ name: "rating", label: "Rating", type: "select", required: true, options: [["5", "★★★★★"], ["4", "★★★★"], ["3", "★★★"], ["2", "★★"], ["1", "★"]] }, { name: "comment", label: "Comment", type: "textarea", required: true }]} onSubmit={(v) => api("account/reviews", "POST", { ...body, ...v })} /></div>;
}

function OrderTracking({ id }: { id: string }) {
  const q = useApi<any>(`orders/${id}`, ["orders", "location", "payments"]);
  const catalog = useCatalog();
  const a = useAction(q.reload);
  const [modal, setModal] = useState<"" | "cancel" | "repeat">("");
  const router = useRouter();
  const business = useApi<any>("public/settings");
  const o = q.data;
  const active = o?.assignments.find((x: any) => !["DELIVERED", "COLLECTED", "FAILED"].includes(x.status));
  const markers = useMemo(() => active ? [...(active.destination ? [{ ...active.destination, label: "Your address", kind: "dest" as const }] : []), ...(active.location ? [{ ...active.location, label: active.driver.name, kind: "driver" as const }] : [])] : [], [JSON.stringify(active)]); // eslint-disable-line
  return (
    <Load q={q}>{(o) => (
      <>
        <PageHead title={o.number}><Badge s={o.status} /><Badge s={o.paymentStatus} /></PageHead>
        {query().get("new") && <p className="mb-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">Order confirmed. Your tracking number is <b>{o.number}</b>.</p>}
        {o.status === "AWAITING_CONFIRMATION" && (
          <div className="card mb-4 border-amber-300 bg-amber-50"><h2 className="font-bold">Please approve the new price</h2><p className="text-sm">New total <b>{money(o.totalCents)}</b> (previously {money(o.approvedTotalCents)}). {o.extraReason}</p><div className="mt-3 flex gap-2"><button className="btn-primary" disabled={a.busy} onClick={() => a.run(() => api(`account/orders/${id}/decision`, "POST", { approve: true }), "Approved")}>Approve</button><button className="btn-danger" disabled={a.busy} onClick={() => a.run(() => api(`account/orders/${id}/decision`, "POST", { approve: false }), "Declined — we will contact you")}>Decline</button></div></div>
        )}
        <Msg a={a} />
        <div className="mt-2 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
          <div className="card"><h2 className="mb-3 font-bold">Progress</h2><Timeline workflow={o.workflow} status={o.status} history={o.history} collection={o.fulfilment === "COLLECTION"} /></div>
          <div className="space-y-4">
            {active && <div className="card space-y-3"><div className="flex justify-between gap-2"><h2 className="font-bold">{active.kind === "PICKUP" ? "Pickup" : "Delivery"} driver</h2><Badge s={active.status} /></div>
              <p className="text-sm">{active.driver.name} · <a className="text-aqua" href={`tel:${active.driver.phone}`}>{active.driver.phone}</a>{active.driver.plate && ` · ${active.driver.plate}`}</p>
              {active.etaAt && <p className="text-sm">Estimated arrival <b>{dateTime(active.etaAt)}</b> <span className="text-xs text-slate-500">({active.etaSource})</span></p>}
              {active.location ? <><MapView markers={markers} /><p className="text-xs text-slate-500">Driver location updated {dateTime(active.location.at)}{Date.now() - +new Date(active.location.at) > 120_000 && " — signal may be lost; showing last known position"}</p></> : <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-600">Live location is not available right now. Latest confirmed status: <b>{active.status.replaceAll("_", " ").toLowerCase()}</b>.</p>}
              {active.otp && <div className="rounded-xl bg-navy p-3 text-center text-white"><p className="text-xs">Give this code to the driver only when you receive your laundry</p><p className="text-3xl font-bold tracking-[0.4em]">{active.otp}</p></div>}
            </div>}
            <div className="card grid gap-3 text-sm sm:grid-cols-2">
              <div><span className="label">Pickup</span>{o.pickupType === "PICKUP" ? <>{o.pickupAddress}<br />{dateTime(o.pickupAt)}</> : "Drop-off at " + o.branch.name}</div>
              <div><span className="label">{o.fulfilment === "DELIVERY" ? "Delivery" : "Collection"}</span>{o.fulfilment === "DELIVERY" ? <>{o.deliveryAddress}<br />{o.deliveryAt ? dateTime(o.deliveryAt) : "After processing"}</> : o.branch.address}</div>
              <div><span className="label">Estimated completion</span>{dateTime(o.estimatedReadyAt)}</div>
              <div><span className="label">Support</span><a className="text-aqua" href={`tel:${o.branch.phone}`}>{o.branch.phone}</a>{business.data?.business.whatsapp && <> · <a className="text-aqua" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${business.data.business.whatsapp}?text=${o.number}`}>WhatsApp</a></>}</div>
              {o.notes && <div className="sm:col-span-2"><span className="label">Your notes</span>{o.notes}</div>}
            </div>
            <div className="card text-sm"><h2 className="mb-2 font-bold">Summary</h2>
              {o.items.map((i: any) => <div key={i.id} className="flex justify-between gap-2 py-0.5"><span>{i.qty} {i.unit} · {i.description}</span><span>{money(i.totalCents)}</span></div>)}
              {o.addons.map((i: any) => <div key={i.id} className="flex justify-between py-0.5"><span>{i.name}</span><span>{money(i.priceCents)}</span></div>)}
              <div className="mt-2 border-t pt-2">{[["Discount", -o.discountCents], ["Pickup", o.pickupFeeCents], ["Delivery", o.deliveryFeeCents], [o.extraReason || "Additional charge", o.extraCents]].filter(([, v]) => v).map(([k, v]) => <div key={k as string} className="flex justify-between"><span>{k}</span><span>{money(v as number)}</span></div>)}
                <div className="flex justify-between font-bold"><span>Total</span><span>{money(o.totalCents)}</span></div><div className="flex justify-between text-ok"><span>Paid</span><span>{money(o.paidCents)}</span></div><div className="flex justify-between"><span>Balance</span><b>{money(Math.max(0, o.totalCents - o.paidCents))}</b></div></div>
            </div>
            {!["CANCELLED", "AWAITING_CONFIRMATION"].includes(o.status) && o.totalCents > o.paidCents && o.paymentMethod !== "CORPORATE_CREDIT" && <div className="card"><h2 className="mb-2 font-bold">Pay</h2><PayBox target={{ orderId: id }} balance={o.totalCents - o.paidCents} preferred={o.paymentMethod} onDone={q.reload} /></div>}
            <div className="flex flex-wrap gap-2">
              {o.invoice && <a className="btn-ghost btn-sm" href={`/api/documents/invoice/${o.invoice.id}`} target="_blank">Invoice PDF</a>}
              <button className="btn-ghost btn-sm" onClick={() => setModal("repeat")}>Reorder / repeat</button>
              <Link className="btn-ghost btn-sm" href={`/account/support?order=${o.number}`}>Contact support</Link>
              {!["COMPLETED", "CANCELLED", "DELIVERED"].includes(o.status) && <button className="btn-danger btn-sm" onClick={() => setModal("cancel")}>Cancel order</button>}
            </div>
            {o.payments.length > 0 && <PaymentList payments={o.payments} />}
            {["DELIVERED", "COMPLETED"].includes(o.status) && <Review body={{ orderId: id }} />}
          </div>
        </div>
        {modal === "cancel" && <Modal title="Cancel order" onClose={() => setModal("")}><p className="mb-3 text-sm">{catalog.data ? "Orders can be cancelled before we collect your laundry." : ""}</p><Form submit="Cancel this order" fields={[{ name: "reason", label: "Reason", required: true, full: true }]} onSubmit={async (v) => { await api(`orders/${id}/cancel`, "POST", v); setModal(""); await q.reload(); }} /></Modal>}
        {modal === "repeat" && <Modal title="Repeat this order" onClose={() => setModal("")}><p className="mb-3 text-sm">Schedule the same items automatically. Each order is created a day before pickup.</p><Form submit="Set up recurring order" initial={{ intervalDays: 7 }} fields={[{ name: "firstPickup", label: "Next pickup", type: "datetime-local", required: true }, { name: "intervalDays", label: "Every (days)", type: "number", required: true }]} onSubmit={async (v) => { await api("account/recurring", "POST", { ...v, orderId: id }); router.push("/account/rewards"); }} /></Modal>}
      </>
    )}</Load>
  );
}

function Bookings() {
  const q = useApi<any[]>("account/bookings", ["bookings"]);
  const table = (rows: any[]) => <Table rows={rows} empty="Nothing here." cols={[{ h: "Booking", c: (b) => <Link className="font-semibold text-aqua" href={`/account/bookings/${b.id}`}>{b.number}</Link> }, { h: "Service", c: (b) => b.serviceName }, { h: "Vehicle", c: (b) => b.registration }, { h: "When", c: (b) => dateTime(b.startsAt) }, { h: "Total", c: (b) => money(b.totalCents) }, { h: "Status", c: (b) => <Badge s={b.status} /> }, { h: "", c: (b) => <Link className="btn-ghost btn-sm" href={`/account/bookings/${b.id}`}>Manage</Link> }]} />;
  const upcoming = (b: any) => !["COMPLETED", "CANCELLED", "NO_SHOW"].includes(b.status);
  return <><PageHead title="My bookings"><Link href="/account/book" className="btn-primary">Book a wash</Link></PageHead><Load q={q}>{(rows) => <><h2 className="mb-2 font-bold">Upcoming</h2>{table(rows.filter(upcoming))}<h2 className="mb-2 mt-6 font-bold">Previous</h2>{table(rows.filter((b: any) => !upcoming(b)))}</>}</Load></>;
}

function BookingView({ id }: { id: string }) {
  const q = useApi<any>(`bookings/${id}`, ["bookings", "payments"]);
  const c = useCatalog();
  const [modal, setModal] = useState<"" | "cancel" | "move">("");
  const [slot, setSlot] = useState("");
  const a = useAction(q.reload);
  return (
    <Load q={q}>{(b) => {
      const open = ["BOOKED", "CONFIRMED"].includes(b.status);
      return (
        <>
          <PageHead title={b.number}><Badge s={b.status} /><Badge s={b.paymentStatus} /></PageHead>
          {query().get("new") && <p className="mb-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">Your slot is reserved. Booking reference <b>{b.number}</b>.</p>}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card"><h2 className="mb-3 font-bold">Progress</h2><Timeline workflow={BOOKING_FLOW} status={b.status} history={b.history} /></div>
            <div className="space-y-4">
              <div className="card grid grid-cols-2 gap-3 text-sm">
                {[["Service", b.serviceName], ["When", dateTime(b.startsAt)], ["Vehicle", `${b.registration} · ${b.make} ${b.model} (${b.vehicleCategory})`], ["Where", `${b.branch.name}${b.bay ? `, ${b.bay}` : ""}`], ["Attendant", b.attendant ?? "To be assigned"], ["Add-ons", b.addons.map((x: any) => x.name).join(", ") || "None"], ["Total", money(b.totalCents)], ["Paid", money(b.paidCents)], ...(b.extraCents ? [["Additional charge", `${money(b.extraCents)} — ${b.extraReason}`]] : [])].map(([k, v]) => <div key={k}><span className="label">{k}</span>{v}</div>)}
              </div>
              {b.status !== "CANCELLED" && b.totalCents > b.paidCents && b.paymentMethod !== "CORPORATE_CREDIT" && <div className="card"><PayBox target={{ bookingId: id }} balance={b.totalCents - b.paidCents} preferred={b.paymentMethod} onDone={q.reload} /></div>}
              <div className="flex flex-wrap gap-2">{b.invoice && <a className="btn-ghost btn-sm" target="_blank" href={`/api/documents/invoice/${b.invoice.id}`}>Invoice PDF</a>}{open && <><button className="btn-ghost btn-sm" onClick={() => setModal("move")}>Reschedule</button><button className="btn-danger btn-sm" onClick={() => setModal("cancel")}>Cancel</button></>}<Link className="btn-ghost btn-sm" href={`/account/support?order=${b.number}`}>Contact support</Link></div>
              {b.payments.length > 0 && <PaymentList payments={b.payments} />}
              {b.status === "COMPLETED" && <Review body={{ bookingId: id }} />}
            </div>
          </div>
          {modal === "move" && c.data && <Modal title="Reschedule" onClose={() => setModal("")}><SlotPicker branchId={b.branchId} serviceId={b.serviceId} addonIds={b.addons.map((x: any) => x.id)} booking={id} value={slot} onChange={setSlot} timeZone={c.data.timeZone} /><Msg a={a} /><button className="btn-primary mt-3 w-full" disabled={!slot || a.busy} onClick={async () => { if (await a.run(() => api(`bookings/${id}/reschedule`, "POST", { startsAt: slot }), "Rescheduled")) setModal(""); }}>Move booking</button></Modal>}
          {modal === "cancel" && <Modal title="Cancel booking" onClose={() => setModal("")}><Form submit="Cancel this booking" fields={[{ name: "reason", label: "Reason", required: true, full: true }]} onSubmit={async (v) => { await api(`bookings/${id}/cancel`, "POST", v); setModal(""); await q.reload(); }} /></Modal>}
        </>
      );
    }}</Load>
  );
}

function AddressForm({ initial, onSaved }: { initial?: any; onSaved: () => void }) {
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(initial?.lat != null ? { lat: initial.lat, lng: initial.lng } : null);
  const markers = useMemo(() => (pos ? [{ ...pos, label: "Selected", kind: "dest" as const }] : []), [pos]);
  const a = useAction();
  return (
    <Form submit="Save address" initial={initial} fields={[{ name: "label", label: "Label (Home, Work…)", required: true }, { name: "line", label: "Address", required: true }, { name: "instructions", label: "Directions for the driver", type: "textarea" }]} onSubmit={async (v) => { await api(initial ? `account/addresses/${initial.id}` : "account/addresses", initial ? "PUT" : "POST", { ...v, lat: pos?.lat ?? null, lng: pos?.lng ?? null }); onSaved(); }}>
      <p className="text-sm">Tap the map to pin the exact spot (needed for driver ETA). {pos ? <b>Pinned ✓</b> : "Not pinned"}</p>
      <MapView height={220} markers={markers} onPick={(lat, lng) => setPos({ lat, lng })} />
      <button type="button" className="btn-ghost btn-sm" onClick={() => a.run(() => new Promise<void>((res, rej) => navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => { setPos({ lat: p.coords.latitude, lng: p.coords.longitude }); res(); }, () => rej(new Error("Location permission was not granted")), { enableHighAccuracy: true, timeout: 10000 }) : rej(new Error("Location is not supported"))), "Location captured")}>Use my current location</button>
      <Msg a={a} />
    </Form>
  );
}

function Crud({ title, path, fields, cols, form }: { title: string; path: string; fields?: any[]; cols: any[]; form?: (initial: any, saved: () => void) => React.ReactNode }) {
  const q = useApi<any[]>(path);
  const [edit, setEdit] = useState<any>(null);
  const a = useAction(q.reload);
  const saved = () => { setEdit(null); void q.reload(); };
  return (
    <>
      <PageHead title={title}><button className="btn-primary" onClick={() => setEdit({})}>Add</button></PageHead>
      <Msg a={a} />
      <Load q={q}>{(rows) => <Table rows={rows} cols={[...cols, { h: "", c: (r: any) => <div className="flex justify-end gap-2"><button className="btn-ghost btn-sm" onClick={() => setEdit(r)}>Edit</button><button className="btn-danger btn-sm" onClick={() => confirm("Remove this?") && a.run(() => api(`${path}/${r.id}`, "DELETE"), "Removed")}>Delete</button></div> }]} />}</Load>
      {edit && <Modal title={edit.id ? "Edit" : "Add"} onClose={() => setEdit(null)}>{form ? form(edit.id ? edit : undefined, saved) : <Form submit="Save" initial={edit} fields={fields!} onSubmit={async (v) => { await api(edit.id ? `${path}/${edit.id}` : path, edit.id ? "PUT" : "POST", v); saved(); }} />}</Modal>}
    </>
  );
}
function Vehicles() {
  const c = useCatalog();
  const cats = c.data?.vehicleCategories ?? [];
  return <Crud title="My vehicles" path="account/vehicles" cols={[{ h: "Registration", c: (v: any) => <b>{v.registration}</b> }, { h: "Vehicle", c: (v: any) => `${v.make} ${v.model} ${v.year ?? ""}` }, { h: "Category", c: (v: any) => cats.find((x) => x.id === v.categoryId)?.name }, { h: "Colour", c: (v: any) => v.color }, { h: "Notes", c: (v: any) => v.notes }]} fields={[{ name: "registration", label: "Registration number", required: true }, { name: "categoryId", label: "Category", type: "select", required: true, options: cats.map((x) => [x.id, x.name]) }, { name: "make", label: "Make", required: true }, { name: "model", label: "Model", required: true }, { name: "year", label: "Year", type: "number" }, { name: "color", label: "Colour" }, { name: "notes", label: "Notes", type: "textarea" }]} />;
}
const Addresses = () => <Crud title="My addresses" path="account/addresses" cols={[{ h: "Label", c: (x: any) => <b>{x.label}</b> }, { h: "Address", c: (x: any) => x.line }, { h: "Directions", c: (x: any) => x.instructions }, { h: "Map pin", c: (x: any) => (x.lat != null ? "Yes" : "No") }]} form={(initial, saved) => <AddressForm initial={initial} onSaved={saved} />} />;

function Payments({ invoicesOnly }: { invoicesOnly?: boolean }) {
  const q = useApi<any>("account/payments", ["payments", "orders"]);
  useEffect(() => { const id = query().get("check"); if (id) void api(`payments/${id}/check`, "POST").then(q.reload).catch(() => {}); }, []); // eslint-disable-line
  return (
    <><PageHead title={invoicesOnly ? "Invoices" : "Payments"} />
      <Load q={q}>{(d) => invoicesOnly ? (
        <Table rows={d.invoices} empty="No invoices yet." cols={[{ h: "Invoice", c: (i) => i.number }, { h: "For", c: (i) => i.order?.number ?? i.booking?.number ?? "Account statement" }, { h: "Total", c: (i) => money(i.totalCents) }, { h: "Outstanding", c: (i) => money(Math.max(0, i.totalCents - i.paidCents)) }, { h: "Date", c: (i) => dateTime(i.createdAt) }, { h: "Download", c: (i) => <a className="text-aqua underline" target="_blank" href={`/api/documents/invoice/${i.id}`}>PDF</a> }]} />
      ) : <PaymentList payments={d.payments} />}</Load></>
  );
}

function Deliveries() {
  const q = useApi<any[]>("account/orders", ["orders"]);
  return <><PageHead title="Track deliveries" /><Load q={q}>{(rows) => { const live = rows.filter((o: any) => !["COMPLETED", "CANCELLED", "DELIVERED"].includes(o.status)); return live.length ? <div className="grid gap-3 md:grid-cols-2">{live.map((o: any) => <Link key={o.id} href={`/account/orders/${o.id}`} className="card"><div className="flex justify-between"><b>{o.number}</b><Badge s={o.status} /></div><p className="mt-1 text-sm text-slate-500">Step {Math.max(1, o.workflow.indexOf(o.status) + 1)} of {o.workflow.length} · {STATUS_LABELS[o.status]}</p><div className="mt-2 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-aqua transition-all" style={{ width: `${((o.workflow.indexOf(o.status) + 1) / o.workflow.length) * 100}%` }} /></div></Link>)}</div> : <p className="card text-sm text-slate-500">No active orders to track.</p>; }}</Load></>;
}

function Rewards() {
  const q = useApi<any>("account/rewards", ["payments"]);
  const rec = useApi<any[]>("account/recurring");
  const c = useCatalog();
  const a = useAction(() => { void q.reload(); void rec.reload(); });
  return (
    <><PageHead title="Loyalty rewards" />
      <Load q={q}>{(d) => (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3"><Stat label="Points" value={d.account?.points ?? 0} tone="ok" sub={`Worth ${money((d.account?.points ?? 0) * d.settings.pointValueCents)}`} /><Stat label="Earn rate" value={`${d.settings.pointsPer100} pt`} sub="per KES 100 on fully paid orders" /><Stat label="Referral code" value={d.referralCode ?? "—"} sub={`You both get ${d.settings.referralPoints} points`} /></div>
          <Msg a={a} />
          <h2 className="font-bold">Subscriptions</h2>
          {d.memberships.filter((m: any) => m.status !== "PENDING").map((m: any) => <div key={m.id} className="card flex justify-between text-sm"><span><b>{m.package.name}</b> · {m.remaining} washes left · expires {dateTime(m.expiresAt)}</span><Badge s={m.status} /></div>)}
          {d.memberships.filter((m: any) => m.status === "PENDING").map((m: any) => <div key={m.id} className="card"><p className="mb-2 font-bold">Complete payment: {m.package.name}</p><PayBox target={{ membershipId: m.id }} balance={m.package.priceCents} onDone={q.reload} /></div>)}
          <div className="grid gap-3 md:grid-cols-3">{c.data?.packages.map((p) => <div key={p.id} className="card"><b>{p.name}</b><p className="text-sm text-slate-500">{p.description}</p><p className="my-2 text-lg font-bold">{money(p.priceCents)}</p><button className="btn-primary btn-sm" onClick={() => a.run(() => api("account/memberships", "POST", { packageId: p.id }), "Now pay below to activate")}>Subscribe</button></div>)}</div>
          <h2 className="font-bold">Recurring orders</h2>
          <Table rows={rec.data ?? []} empty="None. Open a past order and choose “Reorder / repeat”." cols={[{ h: "Every", c: (r) => `${r.intervalDays} days` }, { h: "Next pickup", c: (r) => dateTime(r.nextRunAt) }, { h: "State", c: (r) => (r.active ? "Active" : "Paused") }, { h: "Issue", c: (r) => r.lastError ?? "—" }, { h: "", c: (r) => <button className="btn-ghost btn-sm" onClick={() => a.run(() => api(`account/recurring/${r.id}/toggle`, "POST"), "Updated")}>{r.active ? "Pause" : "Resume"}</button> }]} />
          <h2 className="font-bold">Points history</h2>
          <Table rows={d.account?.transactions ?? []} empty="No activity yet." cols={[{ h: "Date", c: (t) => dateTime(t.createdAt) }, { h: "Reason", c: (t) => t.reason }, { h: "Reference", c: (t) => t.reference }, { h: "Points", c: (t) => (t.points > 0 ? `+${t.points}` : t.points) }]} />
        </div>
      )}</Load></>
  );
}

export default function CustomerApp({ slug }: { slug: string[] }) {
  const [page, id] = slug;
  switch (page) {
    case undefined: return <Dashboard />;
    case "order": return <PlaceOrder />;
    case "book": return <BookWash />;
    case "orders": return id ? <OrderTracking id={id} /> : <Orders />;
    case "deliveries": return <Deliveries />;
    case "bookings": return id ? <BookingView id={id} /> : <Bookings />;
    case "vehicles": return <Vehicles />;
    case "addresses": return <Addresses />;
    case "payments": return <Payments />;
    case "invoices": return <Payments invoicesOnly />;
    case "notifications": return <NotificationsPage />;
    case "rewards": return <Rewards />;
    case "support": return id ? <TicketView id={id} /> : <Tickets base="/account/support" orderRef={query().get("order") ?? ""} />;
    case "profile": return <ProfilePage />;
    default: return <p className="card">Page not found.</p>;
  }
}
