"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, Badge, Form, Load, Modal, Msg, Table, Timeline, useAction, useApi } from "./client";
import { PageHead } from "./shell";
import { PaymentList, PayBox, useCatalog } from "./common";
import { dateTime, localDate, money } from "@/lib/format";
import { BOOKING_FLOW, HOLD_STATES, PAYMENT_METHODS, STAFF_STAGES, STATUS_LABELS } from "@/lib/constants";

export const useMe = () => useApi<{ user: { id: string; perms: string[]; fullName: string } }>("auth/me").data?.user;

export function OrderList({ base, preset = "ACTIVE", title = "Orders", children }: { base: string; preset?: string; title?: string; children?: React.ReactNode }) {
  const [status, setStatus] = useState(preset);
  const [q, setQ] = useState("");
  const data = useApi<any[]>(`staff/orders?status=${status}&q=${encodeURIComponent(q)}`, ["orders"]);
  return (
    <>
      <PageHead title={title}>{children}</PageHead>
      <div className="mb-3 flex flex-wrap gap-2"><select aria-label="Status filter" className="input !w-52" value={status} onChange={(e) => setStatus(e.target.value)}><option value="ACTIVE">All active</option><option value="">All</option>{["ORDER_PLACED", "RECEIVED", "WASHING", "DRYING", "IRONING", "READY", "AWAITING_CONFIRMATION", "ON_HOLD", "COMPLETED", "CANCELLED"].map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</select><input className="input !w-64" placeholder="Number, name or phone" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Load q={data}>{(rows) => <Table rows={rows} empty="No matching orders." cols={[{ h: "Order", c: (o) => <Link className="font-semibold text-aqua" href={`${base}/${o.id}`}>{o.number}</Link> }, { h: "Customer", c: (o) => <>{o.customer.fullName}<span className="block text-xs text-slate-500">{o.customer.phone}</span></> }, { h: "Branch", c: (o) => o.branch.name }, { h: "Due", c: (o) => <span className={o.estimatedReadyAt && new Date(o.estimatedReadyAt) < new Date() && !["READY", "COMPLETED", "CANCELLED", "DELIVERED", "OUT_FOR_DELIVERY", "DELIVERY_ASSIGNED"].includes(o.status) ? "font-bold text-red-600" : ""}>{dateTime(o.estimatedReadyAt)}</span> }, { h: "Total", c: (o) => money(o.totalCents) }, { h: "Payment", c: (o) => <Badge s={o.paymentStatus} /> }, { h: "Status", c: (o) => <Badge s={o.status} /> }, { h: "", c: (o) => <Link className="btn-ghost btn-sm" href={`${base}/${o.id}`}>Open</Link> }]} />}</Load>
    </>
  );
}

export function OrderManage({ id }: { id: string }) {
  const me = useMe();
  const q = useApi<any>(`orders/${id}`, ["orders", "payments", "location"]);
  const can = (p: string) => !!me?.perms.includes(p);
  const people = useApi<any[]>(can("orders.manage") || can("delivery.manage") ? "staff/people" : null);
  const catalog = useCatalog();
  const a = useAction(q.reload);
  const [modal, setModal] = useState("");
  const [note, setNote] = useState("");
  return (
    <Load q={q}>{(o) => {
      const closed = ["COMPLETED", "CANCELLED"].includes(o.status);
      const from = o.workflow.indexOf(o.status);
      const uncollected = o.pickupType === "PICKUP" && !o.history.some((h: any) => ["LAUNDRY_COLLECTED", "RECEIVED"].includes(h.status)) && (!can("orders.manage") || o.assignments.some((x: any) => x.kind === "PICKUP" && ["ASSIGNED", "ACCEPTED", "ON_THE_WAY", "ARRIVED"].includes(x.status)));
      const stages = uncollected || closed || HOLD_STATES.includes(o.status) ? [] : o.workflow.slice(from + 1).filter((s: string) => STAFF_STAGES.includes(s) && !(o.fulfilment === "DELIVERY" && (s === "COMPLETED" ? o.status !== "DELIVERED" : from >= o.workflow.indexOf("DELIVERY_ASSIGNED"))));
      const status = (s: string) => a.run(async () => { await api(`staff/orders/${id}/status`, "POST", { status: s, note }); setNote(""); }, "Status updated");
      const needsDriver = o.pickupType === "PICKUP" && ["ORDER_PLACED", "ORDER_CONFIRMED", "PICKUP_SCHEDULED", "DRIVER_ASSIGNED", "DRIVER_EN_ROUTE"].includes(o.status) ? "PICKUP" : o.fulfilment === "DELIVERY" && ["READY", "DELIVERY_ASSIGNED", "OUT_FOR_DELIVERY"].includes(o.status) ? "DELIVERY" : null;
      return (
        <>
          <PageHead title={o.number}><Badge s={o.status} /><Badge s={o.paymentStatus} /></PageHead>
          <p className="mb-3 text-sm text-slate-600">{o.customer?.fullName} · <a className="text-aqua" href={`tel:${o.customer?.phone}`}>{o.customer?.phone}</a> · {o.branch.name} · {PAYMENT_METHODS[o.paymentMethod]}{o.assignedStaffName && ` · Assigned to ${o.assignedStaffName}`}</p>
          <Msg a={a} />
          <div className="mt-2 grid gap-4 lg:grid-cols-[1.3fr_1fr]">
            <div className="space-y-4">
              {!closed && (can("laundry.process") || can("orders.manage")) && (
                <div className="card space-y-3"><h2 className="font-bold">Update stage</h2>
                  <input className="input" placeholder="Note for the history (optional)" aria-label="Status note" value={note} onChange={(e) => setNote(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    {stages.map((s: string, i: number) => (can("orders.manage") || i === 0) && <button key={s} disabled={a.busy} className={i === 0 ? "btn-primary" : "btn-ghost btn-sm"} onClick={() => status(s)}>{i === 0 ? "Next: " : ""}{STATUS_LABELS[s]}</button>)}
                    {HOLD_STATES.includes(o.status) ? <button className="btn-primary" onClick={() => status("RESUME")}>Resume</button> : <button className="btn-ghost btn-sm" onClick={() => status("ON_HOLD")}>Put on hold</button>}
                    {can("orders.manage") && !HOLD_STATES.includes(o.status) && <><button className="btn-ghost btn-sm" onClick={() => status("PAYMENT_PENDING")}>Payment pending</button><button className="btn-ghost btn-sm" onClick={() => status("PAYMENT_FAILED")}>Payment failed</button></>}
                  </div>
                  {!stages.length && !HOLD_STATES.includes(o.status) && <p className="text-sm text-slate-500">{uncollected ? "Waiting for the laundry to be collected." : "The next step is handled by the driver."}</p>}
                </div>
              )}
              <div className="card"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">Items</h2><div className="flex gap-2"><a className="btn-ghost btn-sm" target="_blank" href={`/api/documents/label/${id}`}>Print barcode label</a>{o.invoice && <a className="btn-ghost btn-sm" target="_blank" href={`/api/documents/invoice/${o.invoice.id}`}>Invoice</a>}</div></div>
                {o.items.map((i: any) => <div key={i.id} className="flex justify-between gap-2 border-b py-1 text-sm"><span>{i.qty} {i.unit} · {i.description}</span><span>{money(i.totalCents)}</span></div>)}
                {o.addons.map((i: any) => <div key={i.id} className="flex justify-between py-1 text-sm"><span>{i.name}</span><span>{money(i.priceCents)}</span></div>)}
                <p className="mt-2 text-right text-sm">Discount {money(o.discountCents)} · Fees {money(o.pickupFeeCents + o.deliveryFeeCents)} · Extra {money(o.extraCents)} · <b>Total {money(o.totalCents)}</b> · Paid {money(o.paidCents)}</p>
                {o.notes && <p className="mt-2 rounded-xl bg-amber-50 p-2 text-sm"><b>Customer instructions:</b> {o.notes}</p>}
                {o.inspectionNotes && <p className="mt-2 text-sm"><b>Inspection:</b> {o.inspectionNotes}</p>}
                {o.weightKg != null && <p className="text-sm"><b>Recorded weight:</b> {o.weightKg} kg</p>}
                {!closed && <div className="mt-3 flex flex-wrap gap-2"><button className="btn-ghost btn-sm" onClick={() => setModal("weigh")}>Weigh / inspect / re-price</button><button className="btn-ghost btn-sm" onClick={() => setModal("report")}>Report damaged or missing</button></div>}
                {o.itemReports.map((r: any) => <p key={r.id} className="mt-2 rounded-xl bg-red-50 p-2 text-sm"><b>{r.type}:</b> {r.description}</p>)}
              </div>
              {o.payments.length > 0 && <PaymentList payments={o.payments} />}
              {o.assignments.map((x: any) => <div key={x.id} className="card text-sm"><div className="flex justify-between"><b>{x.kind === "PICKUP" ? "Pickup" : "Delivery"} · {x.driver.name}</b><Badge s={x.status} /></div>{x.failureReason && <p className="text-red-600">{x.failureReason}</p>}{x.proofMethod && <p>Confirmed by {x.proofMethod.toLowerCase()} on {dateTime(x.completedAt)}</p>}{x.signature && <img src={x.signature} alt="Customer signature" className="mt-1 h-20 rounded border bg-white" />}{x.proofUrl && <a className="text-aqua underline" target="_blank" href={x.proofUrl}>View delivery photo</a>}</div>)}
            </div>
            <div className="space-y-4">
              {needsDriver && can("delivery.manage") && <div className="card"><h2 className="mb-2 font-bold">Assign {needsDriver.toLowerCase()} driver</h2><Form key={needsDriver} submit="Assign driver" success="Driver assigned" fields={[{ name: "driverId", label: "Driver", type: "select", required: true, full: true, options: (people.data ?? []).filter((p) => p.driver?.available).map((p) => [p.id, `${p.fullName} (${p.driver.open} open)`]) }]} onSubmit={async (v) => { await api(`staff/orders/${id}/driver`, "POST", { ...v, kind: needsDriver }); await q.reload(); }} /></div>}
              {can("orders.manage") && <div className="card"><h2 className="mb-2 font-bold">Manage order</h2><Form key={o.updatedAt} submit="Save" initial={o} fields={[{ name: "assignedStaffId", label: "Laundry attendant", type: "select", full: true, options: (people.data ?? []).filter((p) => p.perms.includes("laundry.process")).map((p) => [p.id, `${p.fullName} — ${p.role}`]) }, ...(can("branches.all") ? [{ name: "branchId", label: "Branch (transfer)", type: "select", required: true, full: true, options: (catalog.data?.branches ?? []).map((b) => [b.id, b.name] as [string, string]) }] : []), { name: "deliveryAt", label: "Delivery time", type: "datetime-local" }, { name: "pickupAt", label: "Pickup time", type: "datetime-local" }, { name: "internalNotes", label: "Internal notes", type: "textarea" }]} onSubmit={async (v) => { await api(`staff/orders/${id}`, "PUT", { ...v, assignedStaffId: v.assignedStaffId || null, deliveryAt: v.deliveryAt ?? null, pickupAt: v.pickupAt ?? null }); await q.reload(); }} />
                {!closed && o.status !== "DELIVERED" && <button className="btn-danger btn-sm mt-3" onClick={() => setModal("cancel")}>Cancel order</button>}</div>}
              {can("payments.record") && o.status !== "CANCELLED" && o.status !== "AWAITING_CONFIRMATION" && o.totalCents > o.paidCents && !o.corporateAccountId && <div className="card"><h2 className="mb-2 font-bold">Take payment</h2><PayBox staff target={{ orderId: id }} balance={o.totalCents - o.paidCents} onDone={q.reload} /></div>}
              <div className="card"><h2 className="mb-3 font-bold">History</h2><Timeline workflow={o.workflow} status={o.status} history={o.history} collection={o.fulfilment === "COLLECTION"} /></div>
            </div>
          </div>
          {modal === "weigh" && <Modal title="Weighing and inspection" onClose={() => setModal("")}><p className="mb-3 text-sm text-slate-600">Change quantities to the measured values. If the total rises, the customer must approve it.</p><Form submit="Save and re-price" initial={{ ...Object.fromEntries(o.items.map((i: any) => [i.id, i.qty])), weightKg: o.weightKg ?? "", extra: o.extraCents / 100, extraReason: o.extraReason, inspectionNotes: o.inspectionNotes }} fields={[...o.items.map((i: any) => ({ name: i.id, label: `${i.description} (${i.unit})`, type: "number", full: true })), { name: "weightKg", label: "Total weight (kg)", type: "number" }, { name: "extra", label: "Additional charge (KES)", type: "number" }, { name: "extraReason", label: "Reason for extra charge", full: true }, { name: "inspectionNotes", label: "Inspection results", type: "textarea" }]} onSubmit={async ({ weightKg, extra, extraReason, inspectionNotes, ...rest }) => { await api(`staff/orders/${id}/adjust`, "POST", { items: Object.entries(rest).filter(([, v]) => v !== "").map(([k, v]) => ({ id: k, qty: v })), weightKg: weightKg === "" ? undefined : weightKg, extra: extra === "" ? undefined : extra, extraReason, inspectionNotes }); setModal(""); await q.reload(); }} /></Modal>}
          {modal === "report" && <Modal title="Report an item" onClose={() => setModal("")}><Form submit="Record report" fields={[{ name: "type", label: "Type", type: "select", required: true, options: ["DAMAGED", "MISSING", "REWASH"] }, { name: "description", label: "What happened?", type: "textarea", required: true }]} onSubmit={async (v) => { await api(`staff/orders/${id}/report`, "POST", v); setModal(""); await q.reload(); }} /></Modal>}
          {modal === "cancel" && <Modal title="Cancel order" onClose={() => setModal("")}><Form submit="Cancel order" fields={[{ name: "reason", label: "Reason", required: true, full: true }]} onSubmit={async (v) => { await api(`orders/${id}/cancel`, "POST", v); setModal(""); await q.reload(); }} /></Modal>}
        </>
      );
    }}</Load>
  );
}

export function BookingBoard({ base, title = "Car wash", children }: { base: string; title?: string; children?: React.ReactNode }) {
  const [date, setDate] = useState(localDate());
  const q = useApi<any[]>(`staff/bookings${date ? `?date=${date}` : ""}`, ["bookings"]);
  const bays = [...new Set((q.data ?? []).map((b) => b.slot?.bay.name).filter(Boolean))].sort();
  return (
    <>
      <PageHead title={title}>{children}</PageHead>
      <div className="mb-3 flex flex-wrap items-center gap-2"><input type="date" aria-label="Date" className="input !w-48" value={date} onChange={(e) => setDate(e.target.value)} /><button className="btn-ghost btn-sm" onClick={() => setDate(localDate())}>Today</button><button className="btn-ghost btn-sm" onClick={() => setDate("")}>All bookings</button></div>
      <Load q={q}>{(rows) => (
        <>
          {date && bays.length > 0 && <div className="mb-4 grid gap-3 md:grid-cols-3">{bays.map((bay) => <div key={bay} className="card !p-3"><h3 className="mb-2 font-bold">{bay}</h3>{rows.filter((b: any) => b.slot?.bay.name === bay).map((b: any) => <Link key={b.id} href={`${base}/${b.id}`} className="mb-2 block rounded-xl border-l-4 border-aqua bg-sky-50 p-2 text-sm"><b>{new Date(b.startsAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}–{new Date(b.endsAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</b> {b.registration}<span className="block text-xs">{b.serviceName} <Badge s={b.status} /></span></Link>)}</div>)}</div>}
          <h2 className="mb-2 font-bold">{date ? "Service queue" : "Booking history"}</h2>
          <Table rows={rows} empty="No bookings." cols={[{ h: "Booking", c: (b) => <Link className="font-semibold text-aqua" href={`${base}/${b.id}`}>{b.number}</Link> }, { h: "Time", c: (b) => dateTime(b.startsAt) }, { h: "Vehicle", c: (b) => <>{b.registration}<span className="block text-xs text-slate-500">{b.make} {b.model} · {b.vehicleCategory}</span></> }, { h: "Service", c: (b) => b.serviceName }, { h: "Customer", c: (b) => b.customer.fullName }, { h: "Bay", c: (b) => b.slot?.bay.name ?? "—" }, { h: "Status", c: (b) => <Badge s={b.status} /> }, { h: "", c: (b) => <Link className="btn-ghost btn-sm" href={`${base}/${b.id}`}>Open</Link> }]} />
        </>
      )}</Load>
    </>
  );
}

export function BookingManage({ id }: { id: string }) {
  const me = useMe();
  const can = (p: string) => !!me?.perms.includes(p);
  const q = useApi<any>(`bookings/${id}`, ["bookings", "payments"]);
  const people = useApi<any[]>(can("carwash.manage") ? "staff/people" : null);
  const a = useAction(q.reload);
  const [note, setNote] = useState("");
  return (
    <Load q={q}>{(b) => {
      const open = !["COMPLETED", "CANCELLED", "NO_SHOW"].includes(b.status);
      const next = open ? BOOKING_FLOW.slice(BOOKING_FLOW.indexOf(b.status) + 1) : [];
      const status = (s: string) => a.run(async () => { await api(`staff/bookings/${id}/status`, "POST", { status: s, note }); setNote(""); }, "Updated");
      return (
        <>
          <PageHead title={b.number}><Badge s={b.status} /><Badge s={b.paymentStatus} /></PageHead>
          <Msg a={a} />
          <div className="mt-2 grid gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <div className="card grid grid-cols-2 gap-3 text-sm">{[["Customer", `${b.customer?.fullName} · ${b.customer?.phone}`], ["Vehicle", `${b.registration} · ${b.make} ${b.model} (${b.vehicleCategory})`], ["Service", b.serviceName], ["Add-ons", b.addons.map((x: any) => x.name).join(", ") || "None"], ["Scheduled", dateTime(b.startsAt)], ["Bay", b.bay ?? "—"], ["Started", dateTime(b.startedAt)], ["Completed", dateTime(b.completedAt)], ["Total / paid", `${money(b.totalCents)} / ${money(b.paidCents)}`], ["Attendant", b.attendant ?? "Unassigned"], ["Customer notes", b.notes || "—"]].map(([k, v]) => <div key={k}><span className="label">{k}</span>{v}</div>)}</div>
              {open && (can("carwash.process") || can("carwash.manage")) && <div className="card space-y-3"><h2 className="font-bold">Progress the job</h2><input className="input" placeholder="Service note" aria-label="Service note" value={note} onChange={(e) => setNote(e.target.value)} /><div className="flex flex-wrap gap-2">{next.map((s, i) => <button key={s} className={i === 0 ? "btn-primary" : "btn-ghost btn-sm"} disabled={a.busy} onClick={() => status(s)}>{STATUS_LABELS[s]}</button>)}{can("carwash.manage") && ["BOOKED", "CONFIRMED"].includes(b.status) && <><button className="btn-danger btn-sm" onClick={() => status("NO_SHOW")}>No show</button><button className="btn-danger btn-sm" onClick={() => { const reason = prompt("Reason for cancelling?"); if (reason) void a.run(() => api(`bookings/${id}/cancel`, "POST", { reason }), "Cancelled"); }}>Cancel booking</button></>}</div></div>}
              {(can("carwash.process") || can("carwash.manage")) && !["CANCELLED", "NO_SHOW"].includes(b.status) && <div className="card"><h2 className="mb-2 font-bold">Inspection and extra charges</h2><Form submit="Save" initial={{ inspectionNotes: b.inspectionNotes, extra: b.extraCents / 100, extraReason: b.extraReason }} fields={[{ name: "inspectionNotes", label: "Vehicle inspection notes", type: "textarea" }, { name: "extra", label: "Additional charge (KES)", type: "number" }, { name: "extraReason", label: "Reason" }]} onSubmit={async (v) => { await api(`staff/bookings/${id}`, "PUT", { ...v, extra: Number(v.extra || 0) }); await q.reload(); }} /></div>}
            </div>
            <div className="space-y-4">
              {can("carwash.manage") && open && <div className="card"><h2 className="mb-2 font-bold">Assign attendant</h2><Form submit="Assign" success="Assigned" fields={[{ name: "staffId", label: "Employee", type: "select", required: true, full: true, options: (people.data ?? []).filter((p) => p.perms.includes("carwash.process")).map((p) => [p.id, `${p.fullName} — ${p.role}`]) }]} onSubmit={async (v) => { await api(`staff/bookings/${id}/assign`, "POST", v); await q.reload(); }} /></div>}
              {can("payments.record") && b.status !== "CANCELLED" && b.totalCents > b.paidCents && !b.corporateAccountId && <div className="card"><h2 className="mb-2 font-bold">Take payment</h2><PayBox staff target={{ bookingId: id }} balance={b.totalCents - b.paidCents} onDone={q.reload} /></div>}
              {b.payments.length > 0 && <PaymentList payments={b.payments} />}
              <div className="card"><h2 className="mb-3 font-bold">History</h2><Timeline workflow={BOOKING_FLOW} status={b.status} history={b.history} /></div>
            </div>
          </div>
        </>
      );
    }}</Load>
  );
}

/** Camera scanning where the browser supports it; USB/Bluetooth scanners simply type into the field. */
export function Scanner({ base }: { base: string }) {
  const [code, setCode] = useState("");
  const [camera, setCamera] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const a = useAction();
  const open = (value: string) => a.run(async () => { const r = await api(`staff/scan?code=${encodeURIComponent(value)}`); location.href = `${base}/${r.id}`; }, "Found");
  useEffect(() => {
    if (!camera) return;
    let stream: MediaStream, timer: ReturnType<typeof setInterval>;
    (async () => {
      try {
        const Detector = (window as any).BarcodeDetector;
        if (!Detector) throw new Error("This browser cannot scan with the camera. Use a handheld scanner or type the number.");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        video.current!.srcObject = stream; await video.current!.play();
        const detector = new Detector({ formats: ["code_128", "qr_code"] });
        timer = setInterval(async () => { const [hit] = await detector.detect(video.current!).catch(() => []); if (hit) { clearInterval(timer); setCamera(false); void open(hit.rawValue); } }, 400);
      } catch (e) { a.setError((e as Error).message); setCamera(false); }
    })();
    return () => { clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [camera]); // eslint-disable-line
  return (
    <div className="card mb-4 space-y-2">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void open(code); setCode(""); }}>
        <input className="input !w-64" placeholder="Scan or type order number" aria-label="Barcode" value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn-navy">Open order</button>
        <button type="button" className="btn-ghost" onClick={() => setCamera(!camera)}>{camera ? "Stop camera" : "Use camera"}</button>
      </form>
      {camera && <video ref={video} muted playsInline className="max-h-64 rounded-xl" />}
      <Msg a={{ error: a.error }} />
    </div>
  );
}
