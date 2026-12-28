"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { money } from "@/lib/format";
import { STATUS_LABELS } from "@/lib/constants";

export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { method, headers: { "x-app": "1", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  } catch { throw new Error("You appear to be offline. Check your connection and try again."); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith("auth/")) location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
    throw new Error(data.error || "Request failed");
  }
  return data as T;
}

/* One shared live connection per tab. */
type Listener = (topic: string) => void;
const listeners = new Set<Listener>();
const statusListeners = new Set<(ok: boolean) => void>();
let source: EventSource | null = null;
let connected = false;
const setConnected = (v: boolean) => { connected = v; statusListeners.forEach((f) => f(v)); };
function connect() {
  if (source || typeof EventSource === "undefined") return;
  source = new EventSource("/api/events");
  source.onopen = () => setConnected(true);
  source.onerror = () => { setConnected(false); if (source?.readyState === 2) { source = null; setTimeout(() => listeners.size && connect(), 5000); } };
  source.onmessage = (e) => { const { topic } = JSON.parse(e.data); listeners.forEach((f) => f(topic)); };
}
export function useLive(topics: string[], onChange: () => void) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const key = topics.join();
  useEffect(() => {
    if (!key) return;
    let t: ReturnType<typeof setTimeout>;
    // "connected" also fires after a network interruption, so missed updates are re-fetched.
    const fn: Listener = (topic) => { if (topic === "connected" || key.split(",").includes(topic)) { clearTimeout(t); t = setTimeout(() => cb.current(), 150); } };
    listeners.add(fn); connect();
    return () => { listeners.delete(fn); clearTimeout(t); if (!listeners.size) { source?.close(); source = null; setConnected(false); } };
  }, [key]);
}
export function LiveDot() {
  const [ok, setOk] = useState(connected);
  useEffect(() => { statusListeners.add(setOk); setOk(connected); return () => { statusListeners.delete(setOk); }; }, []);
  return <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500" role="status"><span className={`h-2 w-2 rounded-full ${ok ? "bg-ok animate-pulse" : "bg-amber-500"}`} />{ok ? "Live" : "Reconnecting"}</span>;
}

export function useApi<T = any>(path: string | null, topics: string[] = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!path);
  const current = useRef(path);
  current.current = path;
  const reload = useCallback(async () => {
    if (!path) return;
    try { const d = await api<T>(path); if (current.current === path) { setData(d); setError(""); } }
    catch (e) { if (current.current === path) setError((e as Error).message); }
    finally { setLoading(false); }
  }, [path]);
  useEffect(() => { setLoading(!!path); void reload(); }, [reload, path]);
  useLive(topics, reload);
  return { data, error, loading, reload, setData };
}

/** Wraps an async action with busy / success / error state. */
export function useAction(done?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const run = async (fn: () => Promise<unknown>, success = "Saved") => {
    setBusy(true); setError(""); setOk("");
    try { await fn(); setOk(success); done?.(); return true; }
    catch (e) { setError((e as Error).message); return false; }
    finally { setBusy(false); }
  };
  return { busy, error, ok, run, setError };
}
export const Msg = ({ a }: { a: { error?: string; ok?: string } }) => (
  <>{a.error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{a.error}</p>}{a.ok && <p role="status" className="rounded-xl bg-green-50 px-3 py-2 text-sm text-green-700">{a.ok}</p>}</>
);
export const Spinner = () => <div className="flex justify-center p-10" role="status" aria-label="Loading"><div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-aqua" /></div>;
export function Load({ q, children }: { q: { data?: any; error: string; loading: boolean; reload: () => void }; children: (d: any) => React.ReactNode }) {
  if (q.data !== undefined) return <>{q.error && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{q.error} Showing the last loaded data.</p>}{children(q.data)}</>;
  if (q.error) return <div className="card text-center"><p className="text-red-700">{q.error}</p><button className="btn-ghost mt-3" onClick={q.reload}>Try again</button></div>;
  return <Spinner />;
}

export function Badge({ s }: { s: string }) {
  const tone = /COMPLETED|DELIVERED|SUCCESS|PAID$|RESOLVED|ACTIVE|OPERATIONAL|COLLECTED/.test(s) && s !== "UNPAID" ? "bg-green-100 text-green-800"
    : /CANCEL|FAIL|NO_SHOW|SUSPEND|OUT_OF|UNPAID/.test(s) ? "bg-red-100 text-red-800"
    : /HOLD|AWAITING|PENDING|PARTIAL|NEEDS/.test(s) ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800";
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{STATUS_LABELS[s] ?? s.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</span>;
}

export type Col = { h: string; c: (row: any) => React.ReactNode };
export function Table({ cols, rows, empty = "Nothing here yet.", onRow }: { cols: Col[]; rows: any[]; empty?: string; onRow?: (r: any) => void }) {
  if (!rows?.length) return <div className="card text-center text-sm text-slate-500">{empty}</div>;
  return (
    <div className="overflow-x-auto rounded-2xl md:border md:border-slate-200 md:bg-white">
      <table className="rt w-full text-sm">
        <thead><tr className="border-b bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">{cols.map((c) => <th key={c.h} className="px-4 py-3">{c.h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.id ?? i} onClick={onRow ? () => onRow(r) : undefined} className={`border-b border-slate-100 last:border-0 ${onRow ? "cursor-pointer hover:bg-sky-50" : ""}`}>{cols.map((c) => <td key={c.h} data-label={c.h} className="px-4 py-3 align-top">{c.c(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => { const f = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, [onClose]);
  return (
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="fade-in max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold">{title}</h2><button className="btn-ghost btn-sm" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

export type FormField = { name: string; label: string; type?: string; options?: (string | [string, string])[]; required?: boolean; full?: boolean; help?: string };
const toLocal = (v: any) => (v ? new Date(new Date(v).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
/** Small declarative form. money fields are edited in shillings and submitted in cents when cents=true. */
export function Form({ fields, initial = {}, submit, onSubmit, success, cents, children }: { fields: FormField[]; initial?: any; submit: string; onSubmit: (v: any) => Promise<unknown>; success?: string; cents?: boolean; children?: React.ReactNode }) {
  const init = () => Object.fromEntries(fields.map((f) => {
    let v = initial[f.name];
    if (f.type === "money" && v != null && cents) v = v / 100;
    if (f.type === "date" && v) v = String(v).slice(0, 10);
    if (f.type === "datetime-local") v = toLocal(v);
    if (f.type === "list") v = (v ?? []).join(", ");
    return [f.name, v ?? (f.type === "checkbox" ? f.name === "active" || f.name === "available" : f.type === "multi" || f.type === "days" ? [] : "")];
  }));
  const [v, setV] = useState<any>(init);
  const a = useAction();
  const set = (k: string, val: any) => setV((s: any) => ({ ...s, [k]: val }));
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const out: any = { ...v };
    for (const f of fields) {
      if (f.type === "money" && cents && out[f.name] !== "") out[f.name] = Math.round(Number(out[f.name]) * 100);
      if (f.type === "number" && out[f.name] !== "") out[f.name] = Number(out[f.name]);
      if (f.type === "list") out[f.name] = String(out[f.name]).split(",").map((x) => x.trim()).filter(Boolean);
      if (f.type === "datetime-local") out[f.name] = out[f.name] ? new Date(out[f.name]).toISOString() : undefined;
    }
    void a.run(() => onSubmit(out), success ?? "Saved");
  };
  return (
    <form onSubmit={send} className="grid gap-3 sm:grid-cols-2">
      {fields.map((f) => (
        <div key={f.name} className={f.full || ["textarea", "multi", "days", "image"].includes(f.type!) ? "sm:col-span-2" : ""}>
          {f.type === "checkbox" ? (
            <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-[rgb(var(--aqua))]" checked={!!v[f.name]} onChange={(e) => set(f.name, e.target.checked)} />{f.label}</label>
          ) : f.type === "multi" || f.type === "days" ? (
            <fieldset><legend className="label">{f.label}</legend><div className="flex flex-wrap gap-2">{f.options!.map((o, i) => { const [val, text] = Array.isArray(o) ? o : [o, o]; const value = f.type === "days" ? i : val; const on = v[f.name].includes(value); return <button type="button" key={val} aria-pressed={on} className={`btn-sm btn ${on ? "bg-navy text-white" : "border border-slate-300"}`} onClick={() => set(f.name, on ? v[f.name].filter((x: any) => x !== value) : [...v[f.name], value])}>{text}</button>; })}</div></fieldset>
          ) : f.type === "image" ? (
            <ImageInput label={f.label} value={v[f.name]} onChange={(url) => set(f.name, url)} />
          ) : (
            <label className="block"><span className="label">{f.label}{f.required && " *"}</span>
              {f.type === "select" ? (
                <select className="input" required={f.required} value={v[f.name] ?? ""} onChange={(e) => set(f.name, e.target.value)}><option value="">{f.required ? "Choose…" : "—"}</option>{f.options!.map((o) => { const [val, text] = Array.isArray(o) ? o : [o, o.replaceAll("_", " ")]; return <option key={val} value={val}>{text}</option>; })}</select>
              ) : f.type === "textarea" ? (
                <textarea className="input" rows={3} required={f.required} value={v[f.name]} onChange={(e) => set(f.name, e.target.value)} />
              ) : (
                <input className="input" type={f.type === "money" ? "number" : f.type === "list" ? "text" : f.type ?? "text"} step={f.type === "money" || f.type === "number" ? "any" : undefined} required={f.required} value={v[f.name]} onChange={(e) => set(f.name, e.target.value)} />
              )}
              {f.help && <span className="mt-1 block text-xs text-slate-500">{f.help}</span>}
            </label>
          )}
        </div>
      ))}
      <div className="space-y-2 sm:col-span-2">{children}<Msg a={a} /><button className="btn-primary w-full sm:w-auto" disabled={a.busy}>{a.busy ? "Please wait…" : submit}</button></div>
    </form>
  );
}

export function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    // Downscale in the browser so phone photos upload quickly.
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = img.width * k; c.height = img.height * k;
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.85));
    };
    img.onerror = () => reject(new Error("That file is not a readable image"));
    img.src = url;
  });
}
export function ImageInput({ label, value, onChange }: { label: string; value?: string; onChange: (url: string) => void }) {
  const a = useAction();
  return (
    <div>
      <span className="label">{label}</span>
      <div className="flex flex-wrap items-center gap-3">
        {value && <img src={value} alt="" className="h-16 w-16 rounded-xl border object-cover" />}
        <input type="file" accept="image/png,image/jpeg,image/webp" capture={undefined} className="text-sm" onChange={(e) => { const f = e.target.files?.[0]; if (f) void a.run(async () => onChange((await api("files", "POST", { data: await readImage(f), public: true })).url), "Uploaded"); }} />
        {value && <button type="button" className="btn-danger btn-sm" onClick={() => onChange("")}>Remove</button>}
      </div>
      <Msg a={a} />
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: "ok" | "warn" }) {
  return <div className="card fade-in !p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className={`mt-1 text-2xl font-bold ${tone === "ok" ? "text-ok" : tone === "warn" ? "text-amber-600" : "text-navy"}`}>{value}</p>{sub && <p className="text-xs text-slate-500">{sub}</p>}</div>;
}
export function BarChart({ data, isMoney, currency }: { data: { label: string; value: number }[]; isMoney?: boolean; currency?: string }) {
  if (!data?.length) return <p className="py-8 text-center text-sm text-slate-500">No data for this period yet.</p>;
  const max = Math.max(...data.map((d) => d.value), 1);
  const fmt = (v: number) => (isMoney ? money(v * 100, currency) : String(v));
  return (
    <div className="flex h-52 items-end gap-1.5" role="img" aria-label={data.map((d) => `${d.label}: ${fmt(d.value)}`).join(", ")}>
      {data.map((d, i) => (
        <div key={i} className="group mx-auto flex h-full min-w-0 max-w-[72px] flex-1 flex-col justify-end" title={`${d.label}: ${fmt(d.value)}`}>
          <span className="truncate text-center text-[10px] font-semibold text-navy opacity-0 group-hover:opacity-100">{d.value}</span>
          <div className="rounded-t-md bg-gradient-to-t from-navy to-aqua transition-all duration-500" style={{ height: `${Math.max(2, (Math.max(0, d.value) / max) * 75)}%` }} />
          <span className="mt-1 truncate text-center text-[10px] text-slate-500">{d.label.length > 8 ? d.label.slice(5) : d.label}</span>
        </div>
      ))}
    </div>
  );
}
export function RankList({ data }: { data: { label: string; value: number }[] }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return data.length ? <ul className="space-y-2">{data.map((d) => <li key={d.label}><div className="flex justify-between gap-2 text-sm"><span className="truncate">{d.label}</span><b>{d.value}</b></div><div className="h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-aqua" style={{ width: `${(d.value / max) * 100}%` }} /></div></li>)}</ul> : <p className="text-sm text-slate-500">No activity yet.</p>;
}

export function Timeline({ workflow, status, history, collection }: { workflow: string[]; status: string; history: { status: string; createdAt: string; note?: string; by?: string }[]; collection?: boolean }) {
  const at = (s: string) => [...history].reverse().find((h) => h.status === s);
  const holding = !workflow.includes(status);
  const lastReached = holding ? [...history].reverse().find((h) => workflow.includes(h.status))?.status : status;
  const idx = workflow.indexOf(lastReached ?? "");
  return (
    <ol className="relative">
      {holding && <li className="mb-4 rounded-xl bg-amber-50 p-3 text-sm"><Badge s={status} /> <span className="ml-1 text-amber-900">{at(status)?.note}</span></li>}
      {workflow.map((s, i) => {
        const done = i < idx || (i === idx && s === "COMPLETED"), now = i === idx && !done, h = at(s);
        return (
          <li key={s} className="relative flex gap-3 pb-4 last:pb-0" aria-current={now ? "step" : undefined}>
            {i < workflow.length - 1 && <span className={`absolute left-[11px] top-6 h-full w-0.5 ${i < idx ? "bg-ok" : "bg-slate-200"}`} />}
            <span className={`z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-ok text-white" : now ? "bg-aqua text-white ring-4 ring-aqua/25" : "bg-slate-200 text-slate-500"}`}>{done ? "✓" : i + 1}</span>
            <div className="min-w-0">
              <p className={`text-sm ${now ? "font-bold text-navy" : done ? "font-medium" : "text-slate-400"}`}>{s === "READY" && collection ? "Ready for Collection" : STATUS_LABELS[s]}</p>
              {h && i <= idx && <p className="text-xs text-slate-500">{new Date(h.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}{h.by ? ` · ${h.by}` : ""}{h.note ? ` · ${h.note}` : ""}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
