"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { api, Badge, Load, Msg, readImage, Spinner, Stat, useAction, useApi } from "./client";
import { PageHead } from "./shell";
import { NotificationsPage, ProfilePage } from "./common";
import { dateTime, localDate, money } from "@/lib/format";

const MapView = dynamic(() => import("./map"), { ssr: false, loading: () => <Spinner /> });
const OPEN = ["ASSIGNED", "ACCEPTED", "ON_THE_WAY", "ARRIVED", "IN_TRANSIT"];
const LIVE = ["ON_THE_WAY", "ARRIVED", "COLLECTED", "IN_TRANSIT"];
const useJobs = () => useApi<any>("driver/jobs", ["deliveries", "orders"]);
const directions = (j: any) => `https://www.google.com/maps/dir/?api=1&destination=${j.lat != null ? `${j.lat},${j.lng}` : encodeURIComponent(j.address)}`;
const ACTION: Record<string, string> = { ACCEPTED: "Accept job", ON_THE_WAY: "Start — on the way", ARRIVED: "I have arrived", COLLECTED: "Laundry collected", IN_TRANSIT: "In transit with laundry", DELIVERED: "Confirm delivery", FAILED: "Report failure" };

function JobCard({ j }: { j: any }) {
  return <Link href={`/driver/jobs/${j.id}`} className="card block !p-4"><div className="flex justify-between gap-2"><b>{j.kind === "PICKUP" ? "⬆ Pickup" : "⬇ Delivery"} · {j.number}</b><Badge s={j.status} /></div><p className="text-sm">{j.customer.fullName}</p><p className="text-sm text-slate-500">{j.address}</p><p className="text-xs text-slate-500">{dateTime(j.scheduledAt)}</p></Link>;
}
function List({ title, filter, empty }: { title: string; filter: (j: any) => boolean; empty: string }) {
  const q = useJobs();
  return <><PageHead title={title} /><Load q={q}>{(d) => { const rows = d.jobs.filter(filter); return rows.length ? <div className="grid gap-3 md:grid-cols-2">{rows.map((j: any) => <JobCard key={j.id} j={j} />)}</div> : <p className="card text-sm text-slate-500">{empty}</p>; }}</Load></>;
}
type Stop = { lat: number; lng: number };
const distance = (a: Stop, b: Stop) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180));
/** Orders open stops by nearest-next from the driver's position. Straight-line, so it ignores roads and traffic. */
function Route({ jobs }: { jobs: any[] }) {
  const [route, setRoute] = useState<any[]>([]);
  const a = useAction();
  const pinned = jobs.filter((j) => j.lat != null);
  const plan = () => a.run(() => new Promise<void>((res, rej) => navigator.geolocation.getCurrentPosition((p) => {
    let at: Stop = { lat: p.coords.latitude, lng: p.coords.longitude };
    const left = [...pinned], out: any[] = [];
    while (left.length) { left.sort((x, y) => distance(at, x) - distance(at, y)); const next = left.shift()!; out.push(next); at = next; }
    setRoute(out); res();
  }, () => rej(new Error("Allow location access to plan a route")), { timeout: 10000 })), "");
  if (pinned.length < 2) return null;
  const last = route[route.length - 1];
  return (
    <div className="card mb-4 space-y-2">
      <button className="btn-navy w-full" onClick={plan}>Suggest stop order ({pinned.length} stops)</button>
      <Msg a={{ error: a.error }} />
      {last && <><ol className="list-inside list-decimal text-sm">{route.map((j) => <li key={j.id}><Link className="text-aqua" href={`/driver/jobs/${j.id}`}>{j.number}</Link> — {j.address}</li>)}</ol>
        <a className="btn-primary w-full" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${last.lat},${last.lng}&waypoints=${route.slice(0, -1).slice(0, 9).map((j) => `${j.lat},${j.lng}`).join("|")}`}>Open route in Google Maps</a>
        <p className="text-xs text-slate-500">Based on straight-line distance. Check scheduled times before setting off.</p></>}
    </div>
  );
}
function Dashboard() {
  const q = useJobs();
  const a = useAction(q.reload);
  return (
    <><PageHead title="Driver dashboard" />
      <Load q={q}>{(d) => { const open = d.jobs.filter((j: any) => OPEN.includes(j.status)); const today = open.filter((j: any) => !j.scheduledAt || localDate(new Date(j.scheduledAt)) <= localDate()); return <>
        <div className="mb-3 grid grid-cols-3 gap-2"><Stat label="Pickups" value={open.filter((j: any) => j.kind === "PICKUP").length} /><Stat label="Deliveries" value={open.filter((j: any) => j.kind === "DELIVERY").length} /><Stat label="Done (30d)" value={d.completedThisMonth} tone="ok" /></div>
        <button className={`btn mb-4 w-full ${d.available ? "bg-ok text-white" : "bg-slate-300"}`} onClick={() => a.run(() => api("driver/availability", "POST", { available: !d.available }), "Updated")}>{d.available ? "Available for jobs — tap to go off duty" : "Off duty — tap to become available"}</button>
        <Msg a={a} />
        <Route jobs={today} />
        <h2 className="mb-2 font-bold">Today's schedule</h2>
        <div className="grid gap-3 md:grid-cols-2">{today.length ? today.map((j: any) => <JobCard key={j.id} j={j} />) : <p className="card text-sm text-slate-500">No jobs due today.</p>}</div>
        {open.length > today.length && <><h2 className="mb-2 mt-4 font-bold">Upcoming</h2><div className="grid gap-3 md:grid-cols-2">{open.filter((j: any) => !today.includes(j)).map((j: any) => <JobCard key={j.id} j={j} />)}</div></>}
      </>; }}</Load></>
  );
}

function SignaturePad({ onChange }: { onChange: (v: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 500, ((e.clientY - r.top) / r.height) * 180] as const; };
  return (
    <div>
      <canvas ref={ref} width={500} height={180} aria-label="Customer signature area" className="w-full touch-none rounded-xl border-2 border-dashed bg-white"
        onPointerDown={(e) => { drawing.current = true; e.currentTarget.setPointerCapture(e.pointerId); const c = ref.current!.getContext("2d")!; c.lineWidth = 2.5; c.lineCap = "round"; c.beginPath(); c.moveTo(...pos(e)); }}
        onPointerMove={(e) => { if (!drawing.current) return; const c = ref.current!.getContext("2d")!; c.lineTo(...pos(e)); c.stroke(); }}
        onPointerUp={() => { drawing.current = false; onChange(ref.current!.toDataURL("image/png")); }} />
      <button type="button" className="btn-ghost btn-sm mt-1" onClick={() => { ref.current!.getContext("2d")!.clearRect(0, 0, 500, 180); onChange(""); }}>Clear</button>
    </div>
  );
}

/** Shares position only while the job is in a live state and only with the browser's permission. */
function useSharing(job: any) {
  const [state, setState] = useState<{ on: boolean; message: string; pos?: { lat: number; lng: number } }>({ on: false, message: "" });
  const watch = useRef<number | null>(null);
  const stop = useCallback((message = "Location sharing is off") => { if (watch.current != null) navigator.geolocation.clearWatch(watch.current); watch.current = null; setState((s) => ({ ...s, on: false, message })); }, []);
  const start = useCallback(() => {
    if (!navigator.geolocation) return setState({ on: false, message: "This device does not provide location" });
    let last = 0;
    watch.current = navigator.geolocation.watchPosition(
      (p) => {
        const pos = { lat: p.coords.latitude, lng: p.coords.longitude };
        setState({ on: true, message: "Sharing your live location with the customer", pos });
        if (Date.now() - last > 8000) { last = Date.now(); api(`driver/jobs/${job.id}/location`, "POST", { ...pos, accuracy: p.coords.accuracy }).catch((e) => setState((s) => ({ ...s, message: e.message }))); }
      },
      (e) => stop(e.code === 1 ? "Location permission denied. The customer sees status updates only." : "Cannot get a GPS fix right now"),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }, [job?.id, stop]);
  useEffect(() => { if (job && !LIVE.includes(job.status) && watch.current != null) stop(); }, [job?.status, stop]); // eslint-disable-line
  useEffect(() => () => { if (watch.current != null) navigator.geolocation.clearWatch(watch.current); }, []);
  return { ...state, start, stop };
}

function Job({ id }: { id: string }) {
  const q = useApi<any>(`driver/jobs/${id}`, ["deliveries", "orders"]);
  const j = q.data;
  const share = useSharing(j);
  const a = useAction(q.reload);
  const [method, setMethod] = useState("OTP");
  const [otp, setOtp] = useState("");
  const [signature, setSignature] = useState("");
  const [photo, setPhoto] = useState("");
  const [reason, setReason] = useState("");
  const [failing, setFailing] = useState(false);
  const markers = useMemo(() => [...(j?.lat != null ? [{ lat: j.lat, lng: j.lng, label: "Destination", kind: "dest" as const }] : []), ...(share.pos ? [{ ...share.pos, label: "You", kind: "driver" as const }] : [])], [j?.lat, j?.lng, share.pos?.lat, share.pos?.lng]); // eslint-disable-line
  const send = (status: string) => a.run(async () => {
    await api(`driver/jobs/${id}/status`, "POST", { status, ...(status === "DELIVERED" ? { method, otp: otp || undefined, signature: signature || undefined, photoFileId: photo || undefined } : {}), ...(status === "FAILED" ? { reason } : {}) });
    if (status === "ON_THE_WAY" && !share.on) share.start();
    setFailing(false);
  }, "Updated");
  return (
    <Load q={q}>{(j) => (
      <div className="space-y-3">
        <PageHead title={`${j.kind === "PICKUP" ? "Pickup" : "Delivery"} ${j.number}`}><Badge s={j.status} /></PageHead>
        <div className="card text-sm">
          <p className="text-lg font-bold">{j.customer.fullName}</p>
          <p>{j.address}</p><p className="text-slate-500">{dateTime(j.scheduledAt)}</p>
          {j.notes && <p className="mt-2 rounded-xl bg-amber-50 p-2">{j.notes}</p>}
          <ul className="mt-2 list-inside list-disc text-slate-600">{j.items.map((i: string) => <li key={i}>{i}</li>)}</ul>
          {j.dueCents > 0 && <p className="mt-2 font-bold text-amber-700">Payment on delivery due: {money(j.dueCents)}. It must be recorded by a cashier or paid online before you confirm.</p>}
          <div className="mt-3 grid grid-cols-2 gap-2">{j.customer.phone && <a className="btn-ghost" href={`tel:${j.customer.phone}`}>Call customer</a>}<a className="btn-navy" href={directions(j)} target="_blank" rel="noopener noreferrer">Navigate</a></div>
        </div>
        {LIVE.includes(j.status) && !(j.kind === "PICKUP" && j.status === "COLLECTED") && <div className="card space-y-2"><button className={share.on ? "btn-danger w-full" : "btn-primary w-full"} onClick={() => (share.on ? share.stop() : share.start())}>{share.on ? "Stop sharing location" : "Share my location"}</button><p role="status" className="text-center text-xs text-slate-500">{share.message || "The customer cannot see you until you allow this."} Keep this screen open while driving.</p></div>}
        <MapView markers={markers} height={220} />
        <Msg a={a} />
        {j.next.includes("DELIVERED") && (
          <div className="card space-y-3"><h2 className="font-bold">Proof of delivery</h2>
            <div className="grid grid-cols-3 gap-2">{[["OTP", "Code"], ["SIGNATURE", "Signature"], ["PHOTO", "Photo"]].map(([v, l]) => <button key={v} className={`btn btn-sm ${method === v ? "bg-navy text-white" : "border"}`} onClick={() => setMethod(v)}>{l}</button>)}</div>
            {method === "OTP" && <input className="input text-center text-2xl tracking-[0.4em]" inputMode="numeric" maxLength={6} aria-label="Customer delivery code" placeholder="000000" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} />}
            {method === "SIGNATURE" && <SignaturePad onChange={setSignature} />}
            {method === "PHOTO" && <><input type="file" accept="image/*" capture="environment" aria-label="Delivery photo" onChange={(e) => { const f = e.target.files?.[0]; if (f) void a.run(async () => setPhoto((await api("files", "POST", { data: await readImage(f) })).id), "Photo attached"); }} />{photo && <img src={`/api/files/${photo}`} alt="Delivery proof" className="h-32 rounded-xl" />}</>}
          </div>
        )}
        <div className="grid gap-2">{j.next.filter((s: string) => s !== "FAILED").map((s: string, i: number) => <button key={s} className={i === 0 ? "btn-primary !min-h-[56px] text-base" : "btn-ghost"} disabled={a.busy} onClick={() => send(s)}>{ACTION[s]}</button>)}
          {j.next.includes("FAILED") && !failing && <button className="btn-danger" onClick={() => setFailing(true)}>Cannot complete this job</button>}
          {failing && <div className="card space-y-2"><input className="input" aria-label="Failure reason" placeholder="Reason (e.g. customer not available)" value={reason} onChange={(e) => setReason(e.target.value)} /><button className="btn-danger w-full" disabled={!reason || a.busy} onClick={() => send("FAILED")}>Report failure</button></div>}
        </div>
      </div>
    )}</Load>
  );
}
function Earnings() {
  const q = useJobs();
  return <><PageHead title="Earnings and allowances" /><Load q={q}>{(d) => <div className="grid grid-cols-2 gap-3"><Stat label="Allowance per job" value={money(d.allowanceCents)} /><Stat label="Last 30 days" tone="ok" value={money(d.allowanceCents * d.completedThisMonth)} sub={`${d.completedThisMonth} completed jobs · estimate before payroll`} /></div>}</Load></>;
}
function Location() {
  const q = useJobs();
  const active = q.data?.jobs.find((j: any) => LIVE.includes(j.status));
  return <><PageHead title="Live location" /><div className="card text-sm"><p>Your location is shared only for a job you have started, only while you keep sharing switched on, and only with that customer and dispatch.</p>{active ? <Link className="btn-primary mt-3" href={`/driver/jobs/${active.id}`}>Open active job {active.number}</Link> : <p className="mt-3 font-semibold">No active job — nothing is being shared.</p>}</div></>;
}

export default function DriverApp({ slug }: { slug: string[] }) {
  const [page, id] = slug;
  switch (page) {
    case undefined: return <Dashboard />;
    case "pickups": return <List title="Assigned pickups" filter={(j) => j.kind === "PICKUP" && OPEN.includes(j.status)} empty="No pickups assigned." />;
    case "deliveries": return <List title="Assigned deliveries" filter={(j) => j.kind === "DELIVERY" && OPEN.includes(j.status)} empty="No deliveries assigned." />;
    case "navigation": return <List title="Navigation — open a job" filter={(j) => OPEN.includes(j.status)} empty="No open jobs to navigate to." />;
    case "history": return <List title="Delivery history" filter={(j) => !OPEN.includes(j.status)} empty="No completed jobs yet." />;
    case "jobs": return <Job id={id} />;
    case "location": return <Location />;
    case "earnings": return <Earnings />;
    case "notifications": return <NotificationsPage />;
    case "profile": return <ProfilePage />;
    default: return <p className="card">Page not found.</p>;
  }
}
