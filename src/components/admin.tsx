"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import dynamic from "next/dynamic";
import { api, Badge, BarChart, Form, FormField, Load, Modal, Msg, RankList, Spinner, Stat, Table, useAction, useApi } from "./client";
import { PageHead } from "./shell";
import { NotificationsPage, ProfilePage, Tickets, TicketView, useCatalog } from "./common";
import { BookingBoard, BookingManage, OrderList, OrderManage, Scanner, useMe } from "./manage";
import { Transactions } from "./transactions";
import { BookWash, PlaceOrder } from "./customer";
import { Field, Resource, RESOURCES } from "@/lib/resources";
import { dateTime, localDate, money } from "@/lib/format";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS, PROCESSING_STAGES, STATUS_LABELS } from "@/lib/constants";

const MapView = dynamic(() => import("./map"), { ssr: false, loading: () => <Spinner /> });
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/* ---------- generic resource manager driven by lib/resources ---------- */
function ResourceView({ name }: { name: string }) {
  const r: Resource = RESOURCES[name];
  const me = useMe();
  const q = useApi<any[]>(`admin/r/${name}`);
  const refs = [...new Set(r.fields.filter((f) => f.type === "ref").map((f) => f.ref!))];
  // A fixed number of hooks: no resource references more than three others.
  const r0 = useApi<any[]>(refs[0] ? `admin/r/${refs[0]}` : null), r1 = useApi<any[]>(refs[1] ? `admin/r/${refs[1]}` : null), r2 = useApi<any[]>(refs[2] ? `admin/r/${refs[2]}` : null);
  const lookup = (ref: string): any[] => [r0, r1, r2][refs.indexOf(ref)]?.data ?? [];
  const refLabel = (ref: string, id: string) => { const row = lookup(ref).find((x) => x.id === id); return row ? row[RESOURCES[ref].label] : "—"; };
  const [edit, setEdit] = useState<any>(null);
  const [term, setTerm] = useState("");
  const a = useAction(q.reload);
  const canWrite = me?.perms.includes(r.perm);
  const show = (f: Field, row: any) => {
    const v = row[f.name];
    if (v === null || v === undefined || v === "") return "—";
    if (f.type === "money") return money(v);
    if (f.type === "bool") return v ? "Yes" : "No";
    if (f.type === "ref") return refLabel(f.ref!, v);
    if (f.type === "date") return localDate(new Date(v));
    if (f.type === "days") return v.map((d: number) => DAYS[d]).join(" ");
    if (f.type === "image") return <img src={v} alt="" className="h-10 w-10 rounded object-cover" />;
    return String(v).slice(0, 90);
  };
  const formFields: FormField[] = r.fields.map((f) => ({
    name: f.name, label: f.label, required: f.required,
    type: ({ int: "number", float: "number", bool: "checkbox", ref: "select", stages: "multi", list: "list" } as Record<string, string>)[f.type] ?? f.type,
    options: f.type === "ref" ? lookup(f.ref!).map((x) => [x.id, f.ref === "prices" ? `${refLabelPrice(x)}` : x[RESOURCES[f.ref!].label]] as [string, string]) : f.type === "stages" ? PROCESSING_STAGES.map((s) => [s, STATUS_LABELS[s]] as [string, string]) : f.type === "days" ? DAYS : f.options,
  }));
  function refLabelPrice(x: any) { return `${x.label} — ${money(x.priceCents)} / ${x.unit}`; }
  const rows = (q.data ?? []).filter((row) => !term || JSON.stringify(r.fields.map((f) => (f.type === "ref" ? refLabel(f.ref!, row[f.name]) : row[f.name]))).toLowerCase().includes(term.toLowerCase()));
  return (
    <section className="mb-8">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">{r.title}</h2><div className="flex gap-2"><input className="input !w-44" placeholder="Filter…" aria-label={`Filter ${r.title}`} value={term} onChange={(e) => setTerm(e.target.value)} />{canWrite && <button className="btn-primary" onClick={() => setEdit({})}>Add</button>}</div></div>
      <Msg a={a} />
      <Load q={q}>{() => <div className="max-h-[32rem] overflow-y-auto"><Table rows={rows} cols={[
        ...r.fields.filter((f) => !f.hide).map((f) => ({ h: f.label, c: (row: any) => show(f, row) })),
        ...(canWrite ? [{ h: "", c: (row: any) => <div className="flex justify-end gap-1"><button className="btn-ghost btn-sm" onClick={() => setEdit(row)}>Edit</button><button className="btn-danger btn-sm" onClick={() => confirm("Delete this record? Linked records should be deactivated instead.") && a.run(() => api(`admin/r/${name}/${row.id}`, "DELETE"), "Deleted")}>Delete</button></div> }] : []),
      ]} /></div>}</Load>
      {edit && <Modal title={`${edit.id ? "Edit" : "New"} — ${r.title}`} onClose={() => setEdit(null)}><Form submit="Save" cents initial={edit} fields={formFields} onSubmit={async (v) => { await api(edit.id ? `admin/r/${name}/${edit.id}` : `admin/r/${name}`, edit.id ? "PUT" : "POST", v); setEdit(null); await q.reload(); }} /></Modal>}
    </section>
  );
}
function Tabs({ tabs }: { tabs: [string, React.ReactNode][] }) {
  const [tab, setTab] = useState(0);
  return <><div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist">{tabs.map(([label], i) => <button key={label} role="tab" aria-selected={tab === i} className={`btn btn-sm shrink-0 ${tab === i ? "bg-navy text-white" : "border bg-white"}`} onClick={() => setTab(i)}>{label}</button>)}</div><div key={tab}>{tabs[tab][1]}</div></>;
}

/* ---------- dashboard ---------- */
function Dashboard() {
  const [period, setPeriod] = useState("daily");
  const q = useApi<any>(`admin/dashboard?period=${period}`, ["orders", "bookings", "payments", "deliveries"]);
  return (
    <><PageHead title="Business dashboard"><select aria-label="Reporting period" className="input !w-40" value={period} onChange={(e) => setPeriod(e.target.value)}>{["daily", "weekly", "monthly", "quarterly", "yearly"].map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}</select></PageHead>
      <Load q={q}>{(d) => { const s = d.stats; return <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          <Stat label="Total revenue" value={money(s.totalRevenue, d.currency)} tone="ok" /><Stat label="Today" value={money(s.todayRevenue, d.currency)} /><Stat label="This month" value={money(s.monthRevenue, d.currency)} />
          <Stat label="Total orders" value={s.orders} /><Stat label="Active laundry" value={s.active} /><Stat label="Completed laundry" value={s.completed} /><Stat label="Car wash bookings" value={s.bookings} />
          <Stat label="Pending deliveries" value={s.pendingDeliveries} tone="warn" /><Stat label="Completed deliveries" value={s.doneDeliveries} /><Stat label="Pending payments" value={s.pendingPay} tone="warn" /><Stat label="Customers" value={s.customers} sub={`${s.newCustomers} new this month`} /><Stat label="Low stock items" value={s.lowStock} tone={s.lowStock ? "warn" : undefined} />
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="card lg:col-span-3"><h2 className="mb-3 font-bold">Net revenue trend ({d.currency})</h2><BarChart data={d.trend} isMoney currency={d.currency} /></div>
          <div className="card"><h2 className="mb-3 font-bold">Popular services</h2><RankList data={d.popular} /></div>
          <div className="card"><h2 className="mb-3 font-bold">Employee activity this month</h2><RankList data={d.employees} /></div>
          <div className="card"><h2 className="mb-3 font-bold">Latest orders</h2>{d.recent.map((o: any) => <Link key={o.id} href={`/admin/orders/${o.id}`} className="flex justify-between gap-2 border-b py-1.5 text-sm last:border-0"><span>{o.number}<span className="block text-xs text-slate-500">{o.customer.fullName}</span></span><Badge s={o.status} /></Link>)}{!d.recent.length && <p className="text-sm text-slate-500">No orders yet.</p>}</div>
        </div>
      </>; }}</Load></>
  );
}

/* ---------- operations ---------- */
function NewForCustomer({ kind }: { kind: "order" | "booking" }) {
  const [term, setTerm] = useState("");
  const [customer, setCustomer] = useState<any>(null);
  const q = useApi<any[]>(`admin/customers?q=${encodeURIComponent(term)}`);
  const router = useRouter();
  if (!customer) return <><PageHead title={`New ${kind}: choose a customer`} /><input className="input mb-3" placeholder="Search name, phone or email" aria-label="Search customers" value={term} onChange={(e) => setTerm(e.target.value)} /><Load q={q}>{(rows) => <Table rows={rows.slice(0, 20)} onRow={setCustomer} empty="No customers found. Register them under Customers first." cols={[{ h: "Name", c: (c) => c.fullName }, { h: "Phone", c: (c) => c.phone }, { h: "", c: (c) => <button className="btn-ghost btn-sm" onClick={() => setCustomer(c)}>Select</button> }]} />}</Load></>;
  return <><p className="mb-2 rounded-xl bg-sky-50 p-3 text-sm">For <b>{customer.fullName}</b> ({customer.phone}) <button className="text-aqua underline" onClick={() => setCustomer(null)}>change</button></p>{kind === "order" ? <PlaceOrder customerId={customer.id} onCreated={(id) => router.push(`/admin/orders/${id}`)} /> : <BookWash customerId={customer.id} onCreated={(id) => router.push(`/admin/carwash/${id}`)} />}</>;
}

const QUEUES: [string, string[]][] = [["Intake", ["LAUNDRY_COLLECTED", "ORDER_CONFIRMED", "ORDER_PLACED"]], ["Weighing & inspection", ["RECEIVED", "WEIGHING", "AWAITING_CONFIRMATION"]], ["Washing", ["PROCESSING", "WASHING"]], ["Drying", ["DRYING"]], ["Ironing", ["IRONING"]], ["Folding & packaging", ["FOLDING"]], ["Quality control", ["QUALITY_CHECK"]], ["Ready", ["READY"]], ["Completed", ["COMPLETED", "DELIVERED"]], ["On hold", ["ON_HOLD"]]];
function LaundryOps() {
  const q = useApi<any[]>("staff/orders", ["orders"]);
  return (
    <><PageHead title="Laundry operations" /><Scanner base="/admin/orders" />
      <Load q={q}>{(rows) => <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{QUEUES.map(([title, statuses]) => { const list = rows.filter((o: any) => statuses.includes(o.status) && (title !== "Intake" || o.pickupType === "DROPOFF" || o.status === "LAUNDRY_COLLECTED")); return <div key={title} className="rounded-2xl bg-slate-100 p-3"><h2 className="mb-2 flex justify-between text-sm font-bold">{title}<span className="rounded-full bg-white px-2">{list.length}</span></h2><div className="max-h-64 space-y-2 overflow-y-auto">{list.map((o: any) => <Link key={o.id} href={`/admin/orders/${o.id}`} className="block rounded-xl bg-white p-2 text-sm shadow-sm"><b>{o.number}</b><span className="block text-xs text-slate-500">{o.customer.fullName} · due {dateTime(o.estimatedReadyAt)}</span></Link>)}</div></div>; })}</div>}</Load></>
  );
}

function Deliveries() {
  const q = useApi<any>("staff/deliveries", ["deliveries", "orders", "location"]);
  return (
    <><PageHead title="Delivery management" />
      <Load q={q}>{(d) => { const live = d.jobs.filter((j: any) => j.location); return <>
        <h2 className="mb-2 font-bold">Waiting for a driver</h2>
        <Table rows={d.waiting} empty="Nothing waiting." cols={[{ h: "Order", c: (o) => <Link className="font-semibold text-aqua" href={`/admin/orders/${o.id}`}>{o.number}</Link> }, { h: "Request", c: (o) => (o.status === "READY" ? "Delivery" : "Pickup") }, { h: "Customer", c: (o) => o.customer.fullName }, { h: "Address", c: (o) => (o.status === "READY" ? o.deliveryAddress : o.pickupAddress) }, { h: "Charge", c: (o) => money(o.status === "READY" ? o.deliveryFeeCents : o.pickupFeeCents) }, { h: "", c: (o) => <Link className="btn-primary btn-sm" href={`/admin/orders/${o.id}`}>Assign</Link> }]} />
        <h2 className="mb-2 mt-4 font-bold">Live monitoring</h2>
        {live.length ? <MapView height={340} markers={live.map((j: any) => ({ lat: j.location.lat, lng: j.location.lng, label: `${j.driver} · ${j.number}`, kind: "driver" as const }))} /> : <p className="card text-sm text-slate-500">No driver is currently sharing a location.</p>}
        <h2 className="mb-2 mt-4 font-bold">Jobs and history</h2>
        <Table rows={d.jobs} cols={[{ h: "Order", c: (j) => <Link className="text-aqua" href={`/admin/orders/${j.orderId}`}>{j.number}</Link> }, { h: "Type", c: (j) => j.kind.toLowerCase() }, { h: "Driver", c: (j) => j.driver }, { h: "Status", c: (j) => <><Badge s={j.status} />{j.failureReason && <span className="block text-xs text-red-600">{j.failureReason}</span>}</> }, { h: "Charge", c: (j) => money(j.feeCents) }, { h: "Confirmation", c: (j) => j.proofMethod ?? "—" }, { h: "Created", c: (j) => dateTime(j.createdAt) }, { h: "Completed", c: (j) => dateTime(j.completedAt) }]} />
      </>; }}</Load></>
  );
}

/* ---------- people ---------- */
function Customers() {
  const [term, setTerm] = useState("");
  const q = useApi<any[]>(`admin/customers?q=${encodeURIComponent(term)}`);
  const [add, setAdd] = useState(false);
  const router = useRouter();
  return (
    <><PageHead title="Customers"><button className="btn-primary" onClick={() => setAdd(true)}>Register customer</button></PageHead>
      <input className="input mb-3 !w-72" placeholder="Search" aria-label="Search customers" value={term} onChange={(e) => setTerm(e.target.value)} />
      <Load q={q}>{(rows) => <Table rows={rows} cols={[{ h: "Name", c: (c) => <Link className="font-semibold text-aqua" href={`/admin/customers/${c.id}`}>{c.fullName}</Link> }, { h: "Phone", c: (c) => c.phone }, { h: "Email", c: (c) => c.email }, { h: "Company", c: (c) => c.customerProfile?.corporateAccount?.name ?? "—" }, { h: "Orders", c: (c) => c._count.orders }, { h: "Washes", c: (c) => c._count.bookings }, { h: "Account", c: (c) => <Badge s={c.status} /> }, { h: "", c: (c) => <button className="btn-ghost btn-sm" onClick={() => router.push(`/admin/customers/${c.id}`)}>View</button> }]} />}</Load>
      {add && <Modal title="Register customer" onClose={() => setAdd(false)}><Form submit="Register" fields={[{ name: "fullName", label: "Full name", required: true }, { name: "phone", label: "Phone", required: true }, { name: "email", label: "Email", type: "email", required: true }, { name: "password", label: "Temporary password", type: "password", required: true }]} onSubmit={async (v) => { await api("admin/customers", "POST", v); setAdd(false); await q.reload(); }} /></Modal>}
    </>
  );
}
function Customer({ id }: { id: string }) {
  const q = useApi<any>(`admin/customers/${id}`);
  const me = useMe();
  const corp = useApi<any[]>(me?.perms.includes("corporate.manage") ? "admin/r/corporate" : null);
  return (
    <Load q={q}>{(c) => <>
      <PageHead title={c.fullName}><Badge s={c.status} /></PageHead>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card"><h2 className="mb-2 font-bold">Profile</h2><Form submit="Save" initial={{ ...c, notes: c.customerProfile?.notes ?? "", corporateAccountId: c.customerProfile?.corporateAccountId ?? "" }} fields={[{ name: "fullName", label: "Full name", required: true }, { name: "phone", label: "Phone", required: true }, { name: "email", label: "Email", required: true }, { name: "status", label: "Account status", type: "select", required: true, options: ["ACTIVE", "SUSPENDED"] }, ...(corp.data ? [{ name: "corporateAccountId", label: "Corporate account", type: "select", full: true, options: corp.data.map((x) => [x.id, x.name] as [string, string]) }] : []), { name: "notes", label: "Notes", type: "textarea" }]} onSubmit={async (v) => { await api(`admin/customers/${id}`, "PUT", v); await q.reload(); }} /></div>
        <div className="card text-sm"><h2 className="mb-2 font-bold">Saved details</h2><p>Loyalty points: <b>{c.loyalty?.points ?? 0}</b></p>{c.addresses.map((x: any) => <p key={x.id}>{x.label}: {x.line}</p>)}{c.vehicles.map((x: any) => <p key={x.id}>{x.registration} — {x.make} {x.model}</p>)}</div>
      </div>
      <h2 className="mb-2 mt-4 font-bold">Orders and bookings</h2>
      <Table rows={[...c.orders.map((o: any) => ({ ...o, url: `/admin/orders/${o.id}` })), ...c.bookings.map((o: any) => ({ ...o, url: `/admin/carwash/${o.id}` }))]} cols={[{ h: "Number", c: (o) => <Link className="text-aqua" href={o.url}>{o.number}</Link> }, { h: "Date", c: (o) => dateTime(o.createdAt) }, { h: "Total", c: (o) => money(o.totalCents) }, { h: "Payment", c: (o) => <Badge s={o.paymentStatus} /> }, { h: "Status", c: (o) => <Badge s={o.status} /> }]} />
      <h2 className="mb-2 mt-4 font-bold">Payments</h2>
      <Table rows={c.payments} cols={[{ h: "Date", c: (p) => dateTime(p.createdAt) }, { h: "Reference", c: (p) => p.reference }, { h: "Method", c: (p) => PAYMENT_METHODS[p.method] }, { h: "Amount", c: (p) => money(p.amountCents) }, { h: "Status", c: (p) => <Badge s={p.status} /> }]} />
      <h2 className="mb-2 mt-4 font-bold">Complaints and tickets</h2>
      <Table rows={c.tickets} cols={[{ h: "Ticket", c: (t) => <Link className="text-aqua" href={`/admin/support/${t.id}`}>{t.number}</Link> }, { h: "Category", c: (t) => t.category }, { h: "Subject", c: (t) => t.subject }, { h: "Status", c: (t) => <Badge s={t.status} /> }]} />
    </>}</Load>
  );
}
function Employees({ driversOnly }: { driversOnly?: boolean }) {
  const q = useApi<any>("admin/employees");
  const roles = useApi<any[]>("admin/roles");
  const branches = useApi<any[]>("admin/r/branches");
  const [edit, setEdit] = useState<any>(null);
  return (
    <><PageHead title={driversOnly ? "Driver management" : "Employees"}><button className="btn-primary" onClick={() => setEdit({})}>Add {driversOnly ? "driver" : "employee"}</button></PageHead>
      <Load q={q}>{(d) => { const rows = d.employees.filter((e: any) => !driversOnly || e.role.code === "DRIVER"); return <Table rows={rows} cols={[
        { h: "Name", c: (e) => <>{e.fullName}<span className="block text-xs text-slate-500">{e.employeeProfile?.employeeCode}</span></> }, { h: "Contact", c: (e) => <>{e.phone}<span className="block text-xs">{e.email}</span></> },
        ...(driversOnly ? [{ h: "Vehicle", c: (e: any) => e.driver?.vehiclePlate }, { h: "Allowance/job", c: (e: any) => money(e.driver?.allowanceCents) }, { h: "Duty", c: (e: any) => (e.driver?.available ? "Available" : "Off duty") }] : [{ h: "Position", c: (e: any) => `${e.employeeProfile?.position ?? ""} ${e.employeeProfile?.department ? "· " + e.employeeProfile.department : ""}` }, { h: "Role", c: (e: any) => e.role.name }, { h: "Branch", c: (e: any) => e.employeeProfile?.branch?.name ?? "All" }]),
        { h: "Employed", c: (e) => (e.employeeProfile ? localDate(new Date(e.employeeProfile.dateEmployed)) : "—") }, { h: "Status", c: (e) => <Badge s={e.status} /> },
        { h: "", c: (e) => <button className="btn-ghost btn-sm" onClick={() => setEdit(e)}>Edit</button> }]} />; }}</Load>
      {!driversOnly && roles.data && <details className="card mt-4"><summary className="cursor-pointer font-bold">Role permissions</summary>{roles.data.map((r) => <p key={r.code} className="mt-2 text-sm"><b>{r.name}:</b> <span className="text-slate-600">{r.permissions.join(", ") || "customer self-service only"}</span></p>)}</details>}
      {edit && q.data && <Modal title={edit.id ? "Edit employee" : "New employee"} onClose={() => setEdit(null)}><Form submit="Save" initial={edit.id ? { ...edit, ...edit.employeeProfile, roleId: edit.role.id, branchId: edit.employeeProfile?.branchId ?? "", status: edit.status, salary: (edit.employeeProfile?.salaryCents ?? 0) / 100, vehiclePlate: edit.driver?.vehiclePlate ?? "", allowance: (edit.driver?.allowanceCents ?? 0) / 100, password: "" } : { status: "ACTIVE", dateEmployed: localDate(), roleId: driversOnly ? q.data.roles.find((r: any) => r.code === "DRIVER")?.id : "" }} fields={[
        { name: "fullName", label: "Full name", required: true }, { name: "employeeCode", label: "Employee ID", required: true }, { name: "phone", label: "Phone", required: true }, { name: "email", label: "Email", type: "email", required: true },
        { name: "position", label: "Position" }, { name: "department", label: "Department" }, { name: "roleId", label: "Role", type: "select", required: true, options: q.data.roles.map((r: any) => [r.id, r.name]) }, { name: "branchId", label: "Branch", type: "select", options: (branches.data ?? []).map((b) => [b.id, b.name]) },
        { name: "status", label: "Account status", type: "select", required: true, options: ["ACTIVE", "SUSPENDED"] }, { name: "dateEmployed", label: "Date employed", type: "date", required: true }, { name: "salary", label: "Monthly salary (KES)", type: "number" }, { name: "password", label: edit.id ? "New password (optional)" : "Temporary password", type: "password" },
        { name: "vehiclePlate", label: "Driver: vehicle plate" }, { name: "allowance", label: "Driver: allowance per job (KES)", type: "number" }]} onSubmit={async (v) => { await api(edit.id ? `admin/employees/${edit.id}` : "admin/employees", edit.id ? "PUT" : "POST", { ...v, salary: v.salary || 0, allowance: v.allowance || 0 }); setEdit(null); await q.reload(); }} /></Modal>}
    </>
  );
}

/* ---------- inventory & finance ---------- */
function Inventory() {
  const q = useApi<any>("admin/inventory", ["inventory"]);
  const logs = useApi<any[]>("admin/equipment-logs");
  const branches = useApi<any[]>("admin/r/branches");
  const suppliers = useApi<any[]>("admin/r/suppliers");
  const equipment = useApi<any[]>("admin/r/equipment");
  const [edit, setEdit] = useState<any>(null);
  const [move, setMove] = useState<any>(null);
  const [term, setTerm] = useState("");
  const opts = (rows?: any[]) => (rows ?? []).map((x) => [x.id, x.name] as [string, string]);
  const stock = (
    <Load q={q}>{(d) => { const low = d.items.filter((i: any) => i.quantity <= i.reorderLevel); const items = d.items.filter((i: any) => [i.name, i.sku, i.barcode].join(" ").toLowerCase().includes(term.toLowerCase())); return <>
      <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-3"><Stat label="Stock value" value={money(d.items.reduce((n: number, i: any) => n + i.quantity * i.costCents, 0))} /><Stat label="Items" value={d.items.length} /><Stat label="Low stock" value={low.length} tone={low.length ? "warn" : "ok"} /></div>
      <div className="mb-2 flex flex-wrap justify-between gap-2"><input className="input !w-64" placeholder="Search name, SKU or scan barcode" aria-label="Search stock" value={term} onChange={(e) => setTerm(e.target.value)} /><button className="btn-primary" onClick={() => setEdit({})}>Register product</button></div>
      <Table rows={items} cols={[{ h: "SKU", c: (i) => i.sku }, { h: "Product", c: (i) => <>{i.name}<span className="block text-xs text-slate-500">{i.category}</span></> }, { h: "Branch", c: (i) => i.branch.name }, { h: "In stock", c: (i) => <span className={i.quantity <= i.reorderLevel ? "font-bold text-red-600" : ""}>{i.quantity} {i.unit}</span> }, { h: "Reorder at", c: (i) => i.reorderLevel }, { h: "Unit cost", c: (i) => money(i.costCents) }, { h: "Supplier", c: (i) => i.supplier?.name ?? "—" }, { h: "", c: (i) => <div className="flex justify-end gap-1"><button className="btn-primary btn-sm" onClick={() => setMove(i)}>Stock</button><button className="btn-ghost btn-sm" onClick={() => setEdit(i)}>Edit</button></div> }]} />
      <h2 className="mb-2 mt-4 font-bold">Movement history</h2>
      <Table rows={d.movements} cols={[{ h: "Date", c: (m) => dateTime(m.createdAt) }, { h: "Item", c: (m) => m.item.name }, { h: "Type", c: (m) => m.type.replace("_", " ") }, { h: "Qty", c: (m) => `${m.quantity} ${m.item.unit}` }, { h: "Order / ref", c: (m) => m.reference || "—" }, { h: "Note", c: (m) => m.note }]} />
    </>; }}</Load>
  );
  const equip = (
    <>
      <ResourceView name="equipment" />
      <div className="card mb-4"><h2 className="mb-2 font-bold">Log usage, fault or maintenance</h2><Form submit="Add log" success="Logged" fields={[{ name: "id", label: "Equipment", type: "select", required: true, options: opts(equipment.data) }, { name: "kind", label: "Type", type: "select", required: true, options: ["USAGE", "MAINTENANCE", "FAULT"] }, { name: "cycles", label: "Machine cycles", type: "number" }, { name: "cost", label: "Cost (KES)", type: "number" }, { name: "note", label: "Note", full: true }]} onSubmit={async ({ id, ...v }) => { await api(`admin/equipment/${id}/log`, "POST", { ...v, cycles: v.cycles || 0, cost: v.cost || 0 }); await logs.reload(); await equipment.reload(); }} /></div>
      <Table rows={logs.data ?? []} cols={[{ h: "Date", c: (l) => dateTime(l.createdAt) }, { h: "Equipment", c: (l) => l.equipment.name }, { h: "Type", c: (l) => l.kind }, { h: "Cycles", c: (l) => l.cycles }, { h: "Cost", c: (l) => money(l.costCents) }, { h: "Note", c: (l) => l.note }]} />
      <div className="mt-6"><ResourceView name="utilities" /></div>
    </>
  );
  return (
    <><PageHead title="Inventory and supplies" /><Tabs tabs={[["Stock", stock], ["Suppliers", <ResourceView key="s" name="suppliers" />], ["Equipment & utilities", equip]]} />
      {edit && <Modal title={edit.id ? "Edit product" : "Register product"} onClose={() => setEdit(null)}><Form submit="Save" initial={edit.id ? { ...edit, cost: edit.costCents / 100 } : {}} fields={[{ name: "branchId", label: "Branch", type: "select", required: true, options: opts(branches.data) }, { name: "sku", label: "SKU", required: true }, { name: "barcode", label: "Barcode" }, { name: "name", label: "Name", required: true }, { name: "category", label: "Category", type: "select", required: true, options: ["Detergents", "Washing powders", "Fabric softeners", "Stain removers", "Bleach", "Packaging materials", "Laundry bags", "Car shampoo", "Vehicle polish", "Wax", "Cleaning chemicals", "Microfiber towels", "Brushes", "Other consumables"].map((x) => [x, x]) }, { name: "unit", label: "Unit (L, kg, pcs)", required: true }, { name: "reorderLevel", label: "Reorder level", type: "number", required: true }, { name: "cost", label: "Purchase price per unit (KES)", type: "number", required: true }, { name: "supplierId", label: "Supplier", type: "select", options: opts(suppliers.data) }]} onSubmit={async (v) => { await api(edit.id ? `admin/inventory/${edit.id}` : "admin/inventory", edit.id ? "PUT" : "POST", v); setEdit(null); await q.reload(); }} /></Modal>}
      {move && <Modal title={`${move.name} — ${move.quantity} ${move.unit} in stock`} onClose={() => setMove(null)}><Form submit="Record movement" initial={{ type: "RECEIVE" }} fields={[{ name: "type", label: "Movement", type: "select", required: true, options: [["RECEIVE", "Receive stock"], ["USAGE", "Use on a service"], ["ADJUST", "Adjust (+/−)"], ["TRANSFER", "Transfer to branch"]] }, { name: "quantity", label: "Quantity", type: "number", required: true }, { name: "cost", label: "Unit cost if receiving (KES)", type: "number" }, { name: "reference", label: "Order / booking number" }, { name: "toBranchId", label: "Destination (transfers)", type: "select", options: opts(branches.data?.filter((b) => b.id !== move.branchId)) }, { name: "note", label: "Note", full: true }]} onSubmit={async (v) => { await api(`admin/inventory/${move.id}/move`, "POST", { ...v, cost: v.cost === "" ? undefined : v.cost, toBranchId: v.toBranchId || undefined }); setMove(null); await q.reload(); }} /></Modal>}
    </>
  );
}
function Finance() {
  const q = useApi<any>("admin/payments", ["payments", "orders", "bookings"]);
  const me = useMe();
  const match = useAction(q.reload);
  const payments = (
    <Load q={q}>{(d) => <>
      {d.unmatched.length > 0 && <div className="card mb-4 border-amber-300"><h2 className="mb-2 font-bold">Unmatched Paybill / Till payments</h2><Msg a={match} />{d.unmatched.map((t: any) => <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"><span>{t.payload.TransID} · KES {t.payload.TransAmount} · ref “{t.payload.BillRefNumber || "none"}”</span><button className="btn-primary btn-sm" onClick={() => { const number = prompt("Order or booking number to apply this to:"); if (number) void match.run(() => api(`admin/transactions/${t.id}/match`, "POST", { number }), "Matched"); }}>Match</button></div>)}</div>}
      <h2 className="mb-2 font-bold">Reconciliation — payments</h2><Transactions rows={d.payments} reload={q.reload} />
      <h2 className="mb-2 mt-4 font-bold">Outstanding balances</h2>
      <Table rows={d.awaiting} empty="Nothing outstanding." cols={[{ h: "Reference", c: (r) => <Link className="text-aqua" href={r.orderId ? `/admin/orders/${r.orderId}` : `/admin/carwash/${r.bookingId}`}>{r.number}</Link> }, { h: "Customer", c: (r) => r.customer.fullName }, { h: "Balance", c: (r) => money(r.balance) }, { h: "Status", c: (r) => <Badge s={r.status} /> }]} />
    </>}</Load>
  );
  return <><PageHead title="Finance"><Link className="btn-ghost" href="/admin/reports">Profit & loss, cash flow, daily closing</Link></PageHead><Tabs tabs={[["Sales & payments", payments], ...(me?.perms.includes("finance.manage") ? [["Expenses", <div key="e"><p className="mb-2 text-sm text-slate-500">Categories: {EXPENSE_CATEGORIES.join(", ")}. Record salaries and supplier payments here.</p><ResourceView name="expenses" /></div>] as [string, React.ReactNode]] : [])]} /></>;
}

/* ---------- reports ---------- */
function Reports() {
  const list = useApi<Record<string, string>>("admin/reports");
  const branches = useApi<any[]>("admin/r/branches");
  const services = useApi<any[]>("admin/r/services");
  const people = useApi<any>("admin/employees");
  const [f, setF] = useState({ name: "sales", from: localDate(new Date(Date.now() - 29 * 864e5)), to: localDate(), branchId: "", serviceId: "", method: "", staffId: "", group: "day" });
  const params = new URLSearchParams(Object.entries(f).filter(([k, v]) => k !== "name" && v)).toString();
  const q = useApi<any>(`admin/reports/${f.name}?${params}`);
  const select = (key: keyof typeof f, label: string, options: [string, string][], all = true) => <label><span className="label">{label}</span><select className="input" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })}>{all && <option value="">All</option>}{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
  return (
    <><PageHead title="Reports and analytics"><a className="btn-ghost" href={`/api/admin/reports/${f.name}?${params}&format=pdf`}>Download PDF</a><a className="btn-ghost" href={`/api/admin/reports/${f.name}?${params}&format=xlsx`}>Download Excel</a></PageHead>
      <div className="card mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {select("name", "Report", Object.entries(list.data ?? {}), false)}
        {(["from", "to"] as const).map((k) => <label key={k}><span className="label">{k}</span><input type="date" className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
        {select("group", "Group sales by", ["day", "week", "month", "quarter", "year"].map((x) => [x, x]), false)}
        {select("branchId", "Branch", (branches.data ?? []).map((b) => [b.id, b.name]))}
        {select("serviceId", "Service", (services.data ?? []).map((b) => [b.id, `${b.name} (${b.kind.toLowerCase()})`]))}
        {select("staffId", "Employee / driver", (people.data?.employees ?? []).map((b: any) => [b.id, b.fullName]))}
        {select("method", "Payment method", Object.entries(PAYMENT_METHODS))}
      </div>
      <Load q={q}>{(r) => <>
        <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">{r.summary.map(([k, v, isMoney]: any) => <Stat key={k} label={k} value={isMoney ? money(Number(v) * 100) : v} />)}</div>
        {["sales", "cash-flow"].includes(f.name) && <div className="card mb-3"><BarChart isMoney data={r.rows.map((x: any[]) => ({ label: String(x[0]).replace("Week of ", ""), value: Number(x[f.name === "sales" ? 4 : 3]) }))} /></div>}
        <Table rows={r.rows.map((row: any[], i: number) => ({ id: i, row }))} empty="No records for this period." cols={r.columns.map((h: string, i: number) => ({ h, c: ({ row }: any) => (r.money.includes(i) ? Number(row[i]).toLocaleString("en-KE", { minimumFractionDigits: 2 }) : row[i]) }))} />
      </>}</Load></>
  );
}

/* ---------- corporate, website, settings, audit ---------- */
function Corporate({ id }: { id?: string }) {
  const q = useApi<any>(id ? `admin/corporate/${id}` : null, ["payments", "orders"]);
  const accounts = useApi<any[]>(id ? null : "admin/r/corporate");
  const a = useAction(q.reload);
  const [pay, setPay] = useState<any>(null);
  if (!id) return <><PageHead title="Corporate customers" /><ResourceView name="corporate" /><div className="card mb-6"><h2 className="mb-2 font-bold">Accounts: users, statements and history</h2><div className="flex flex-wrap gap-2">{(accounts.data ?? []).map((c) => <Link key={c.id} href={`/admin/corporate/${c.id}`} className="btn-ghost btn-sm">{c.name} →</Link>)}{!accounts.data?.length && <p className="text-sm text-slate-500">Create an account above, then link users from each customer's profile.</p>}</div></div><ResourceView name="corporate-prices" /></>;
  return (
    <Load q={q}>{(d) => { const all = [...d.orders, ...d.bookings]; const owed = all.filter((o) => o.status !== "CANCELLED").reduce((n, o) => n + o.totalCents - o.paidCents, 0); return <>
      <PageHead title={d.account.name}><button className="btn-primary" disabled={a.busy} onClick={() => a.run(() => api(`admin/corporate/${id}/statement`, "POST"), "Statement created")}>Generate statement</button></PageHead>
      <Msg a={a} />
      <div className="my-3 grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Outstanding" value={money(owed)} tone={owed ? "warn" : "ok"} /><Stat label="Credit limit" value={money(d.account.creditLimitCents)} /><Stat label="Available" value={money(d.account.creditLimitCents - owed)} /><Stat label="Terms" value={`${d.account.paymentTermDays} days`} /></div>
      <h2 className="mb-2 font-bold">Authorised users</h2><Table rows={d.account.members.map((m: any) => m.user)} empty="Link users from their customer profile." cols={[{ h: "Name", c: (u) => <Link className="text-aqua" href={`/admin/customers/${u.id}`}>{u.fullName}</Link> }, { h: "Phone", c: (u) => u.phone }]} />
      <h2 className="mb-2 mt-4 font-bold">Statements</h2><Table rows={d.statements} empty="No statements yet." cols={[{ h: "Number", c: (s) => <a className="text-aqua underline" target="_blank" href={`/api/documents/invoice/${s.id}`}>{s.number}</a> }, { h: "Total", c: (s) => money(s.totalCents) }, { h: "Paid", c: (s) => money(s.paidCents) }, { h: "Due", c: (s) => dateTime(s.dueAt) }, { h: "", c: (s) => s.totalCents > s.paidCents && <button className="btn-ghost btn-sm" onClick={() => setPay(s)}>Record payment</button> }]} />
      <h2 className="mb-2 mt-4 font-bold">Orders and washes</h2><Table rows={all} cols={[{ h: "Number", c: (o) => o.number }, { h: "Date", c: (o) => dateTime(o.createdAt) }, { h: "Total", c: (o) => money(o.totalCents) }, { h: "Payment", c: (o) => <Badge s={o.paymentStatus} /> }, { h: "Status", c: (o) => <Badge s={o.status} /> }]} />
      {pay && <Modal title={`Payment for ${pay.number}`} onClose={() => setPay(null)}><Form submit="Record" initial={{ method: "BANK", amount: (pay.totalCents - pay.paidCents) / 100 }} fields={[{ name: "method", label: "Method", type: "select", required: true, options: [["BANK", "Bank transfer"], ["CASH", "Cash"], ["MPESA_PAYBILL", "M-Pesa Paybill"]] }, { name: "amount", label: "Amount (KES)", type: "number", required: true }, { name: "receipt", label: "Transaction code", full: true }]} onSubmit={async (v) => { await api("payments", "POST", { invoiceId: pay.id, ...v, receipt: v.receipt || undefined }); setPay(null); await q.reload(); }} /></Modal>}
    </>; }}</Load>
  );
}
function Website() {
  const q = useApi<any>("admin/content");
  const a = useAction(q.reload);
  const reviews = <Load q={q}>{(d) => <><Msg a={a} /><Table rows={d.reviews} empty="No reviews yet." cols={[{ h: "Customer", c: (r) => r.user.fullName }, { h: "Rating", c: (r) => "★".repeat(r.rating) }, { h: "Comment", c: (r) => r.comment }, { h: "Order", c: (r) => r.reference }, { h: "", c: (r) => <button className={r.approved ? "btn-danger btn-sm" : "btn-primary btn-sm"} onClick={() => a.run(() => api(`admin/reviews/${r.id}`, "PUT", { approved: !r.approved }), "Updated")}>{r.approved ? "Unpublish" : "Publish"}</button> }]} /></>}</Load>;
  const inbox = <Load q={q}>{(d) => <><Table rows={d.messages} empty="No messages." cols={[{ h: "Date", c: (m) => dateTime(m.createdAt) }, { h: "From", c: (m) => <>{m.name}<span className="block text-xs">{m.email} {m.phone}</span></> }, { h: "Message", c: (m) => m.message }, { h: "", c: (m) => <button className="btn-ghost btn-sm" onClick={() => a.run(() => api(`admin/messages/${m.id}`, "PUT", { handled: !m.handled }), "Updated")}>{m.handled ? "Handled ✓" : "Mark handled"}</button> }]} /><h2 className="mb-2 mt-4 font-bold">Newsletter subscribers ({d.subscribers.length})</h2><textarea readOnly aria-label="Subscriber emails" className="input" rows={4} value={d.subscribers.map((s: any) => s.email).join(", ")} /></>}</Load>;
  return <><PageHead title="Website management"><Link className="btn-ghost" href="/admin/settings">Branding and content</Link><Link className="btn-ghost" href="/" target="_blank">View site</Link></PageHead><Tabs tabs={[["Reviews", reviews], ["Messages & subscribers", inbox], ["FAQs", <ResourceView key="f" name="faqs" />], ["Team", <ResourceView key="t" name="team" />]]} /></>;
}

function Settings() {
  const q = useApi<any>("admin/settings");
  const me = useMe();
  if (me && !me.perms.includes("settings.manage")) return <p className="card">Only administrators can change settings.</p>;
  return (
    <><PageHead title="System settings" />
      <Load q={q}>{({ settings: s, integrations: i }) => {
        const save = async (key: string, value: object) => { await api("admin/settings", "PUT", { [key]: value }); await q.reload(); };
        const section = (key: string, fields: FormField[], initial = s[key], map: (v: any) => object = (v) => v, cents = false) => <div className="card"><Form submit="Save" cents={cents} initial={initial} fields={fields} onSubmit={(v) => save(key, map(v))} /></div>;
        const t = (name: string, label: string, type?: string, extra: Partial<FormField> = {}): FormField => ({ name, label, type, ...extra });
        return <Tabs tabs={[
          ["Business & brand", section("business", [t("name", "Business name", "text", { required: true }), t("slogan", "Slogan"), t("logoFileId", "Logo", "image"), t("faviconFileId", "Favicon", "image"), t("phone", "Phone"), t("whatsapp", "WhatsApp number (digits, with 254)"), t("email", "Email"), t("address", "Address"), t("mapQuery", "Google Maps search / coordinates", "text", { full: true }), t("primary", "Primary colour", "color"), t("accent", "Accent colour", "color"), t("success", "Success colour", "color"), t("facebook", "Facebook link"), t("instagram", "Instagram link"), t("x", "X link"), t("tiktok", "TikTok link"), t("about", "About text", "textarea"), t("mission", "Mission", "textarea"), t("vision", "Vision", "textarea"), t("values", "Values", "textarea")])],
          ["Charges & tax", section("pricing", [t("pickupFee", "Pickup charge", "money"), t("deliveryFee", "Delivery charge", "money"), t("minOrder", "Minimum order", "money"), t("freeDeliveryThreshold", "Free pickup & delivery above (0 = never)", "money"), t("taxRate", "Tax rate %", "number"), t("taxInclusive", "Prices already include tax", "checkbox")], s.pricing, (v) => v, true)],
          ["Booking & policies", <div key="b" className="space-y-4">{section("booking", [t("slotMinutes", "Slot interval (min)", "number"), t("minNoticeMinutes", "Minimum notice (min)", "number"), t("maxDaysAhead", "Book up to (days ahead)", "number"), t("cancelNoticeHours", "Change/cancel notice (hours)", "number"), t("holidays", "Holidays (YYYY-MM-DD, comma separated)", "list", { full: true })])}{section("policy", [t("cancellation", "Cancellation policy", "textarea"), t("refund", "Refund policy", "textarea"), t("requirePaymentBeforeDispatch", "Require payment before dispatch", "checkbox")])}<p className="text-sm text-slate-500">Operating hours are set per branch under Branch Management.</p></div>],
          ["Payments", <div key="p" className="space-y-4">{section("payments", [t("enabled", "Enabled payment methods", "multi", { options: Object.entries(PAYMENT_METHODS).filter(([k]) => k !== "CORPORATE_CREDIT") }), t("paybill", "Paybill number shown to customers"), t("till", "Till number shown to customers"), t("bankDetails", "Bank transfer details", "textarea")])}<Integrations i={i} /></div>],
          ["Loyalty", section("loyalty", [t("pointsPer100", "Points per KES 100", "number"), t("pointValueCents", "Value of one point", "money"), t("referralPoints", "Referral bonus points", "number")], s.loyalty, (v) => v, true)],
          ["Notifications", section("templates", Object.keys(s.templates).map((k) => t(k, k.replaceAll("_", " "), "textarea")))],
          ["Locale", section("locale", [t("currency", "Currency code", "text", { required: true }), t("timeZone", "Time zone", "text", { required: true }), t("country", "Country code", "text", { required: true })])],
        ]} />;
      }}</Load></>
  );
}
function Integrations({ i }: { i: any }) {
  return <div className="card text-sm"><h2 className="mb-2 font-bold">Integration status</h2><p className="mb-2 text-slate-500">Secrets are set as server environment variables and are never shown or stored here. See docs/SETUP.md.</p>
    {([["M-Pesa Daraja (STK Push)", i.mpesa], ["Card gateway (Paystack)", i.card], ["Email (SMTP)", i.email], ["SMS (Africa's Talking)", i.sms], ["WhatsApp Cloud API", i.whatsapp]] as const).map(([k, v]) => <p key={k} className="flex justify-between border-b py-1"><span>{k}</span><b className={v ? "text-ok" : "text-amber-600"}>{v ? "Configured" : "Not configured"}</b></p>)}
    <p className="mt-2 break-all text-xs text-slate-500">Paystack webhook: {i.paystackWebhook}<br />Routing / ETA service: {i.routing}</p></div>;
}
function Audit() {
  const [term, setTerm] = useState("");
  const q = useApi<any[]>(`admin/audit?q=${encodeURIComponent(term)}`);
  return <><PageHead title="Audit logs" /><input className="input mb-3 !w-72" placeholder="Filter by person or action" aria-label="Filter audit log" value={term} onChange={(e) => setTerm(e.target.value)} /><Load q={q}>{(rows) => <Table rows={rows} cols={[{ h: "When", c: (l) => dateTime(l.createdAt) }, { h: "Who", c: (l) => l.actor }, { h: "Action", c: (l) => l.action }, { h: "Record", c: (l) => `${l.entity} ${l.entityId.slice(-8)}` }, { h: "Details", c: (l) => <details><summary className="cursor-pointer text-aqua">View</summary><pre className="max-w-xs overflow-x-auto text-left text-xs">{JSON.stringify(l.data, null, 1)}</pre></details> }]} />}</Load></>;
}

export default function AdminApp({ slug }: { slug: string[] }) {
  const [page, id] = slug;
  const c = useCatalog();
  switch (page) {
    case undefined: return <Dashboard />;
    case "orders": return id === "new" ? <NewForCustomer kind="order" /> : id ? <OrderManage id={id} /> : <OrderList base="/admin/orders" title="Order management" preset=""><Link className="btn-primary" href="/admin/orders/new">Create order</Link></OrderList>;
    case "laundry": return <LaundryOps />;
    case "carwash": return id === "new" ? <NewForCustomer kind="booking" /> : id ? <BookingManage id={id} /> : <BookingBoard base="/admin/carwash" title="Car wash management"><Link className="btn-primary" href="/admin/carwash/new">New booking</Link></BookingBoard>;
    case "deliveries": return <Deliveries />;
    case "customers": return id ? <Customer id={id} /> : <Customers />;
    case "employees": return <Employees />;
    case "drivers": return <><Employees driversOnly /><div className="mt-6"><ResourceView name="fleet" /></div></>;
    case "services": return <><PageHead title="Service management" />{c.data && <Tabs tabs={[["Services", <ResourceView key="1" name="services" />], ["Prices", <ResourceView key="2" name="prices" />], ["Add-ons", <ResourceView key="3" name="addons" />], ["Categories", <ResourceView key="4" name="categories" />], ["Vehicle categories", <ResourceView key="5" name="vehicle-categories" />], ["Packages", <ResourceView key="6" name="packages" />]]} />}</>;
    case "inventory": return <Inventory />;
    case "finance": return <Finance />;
    case "reports": return <Reports />;
    case "promotions": return <><PageHead title="Promotions and loyalty" /><ResourceView name="promotions" /><ResourceView name="packages" /><p className="text-sm text-slate-500">Fixed discounts and minimum spend are entered in cents/KES as labelled. Loyalty and referral rules are under System Settings.</p></>;
    case "corporate": return <Corporate id={id} />;
    case "branches": return <><PageHead title="Branch management" /><ResourceView name="branches" /><ResourceView name="bays" /><ResourceView name="branch-services" /><p className="card text-sm">Compare branch performance in <Link className="text-aqua underline" href="/admin/reports">Reports → Revenue by branch</Link>. Transfer orders from the order page and stock from Inventory.</p></>;
    case "support": return id ? <TicketView id={id} staff /> : <Tickets base="/admin/support" staff />;
    case "website": return <Website />;
    case "settings": return <Settings />;
    case "audit": return <Audit />;
    case "notifications": return <NotificationsPage />;
    case "profile": return <ProfilePage />;
    default: return <p className="card">Page not found.</p>;
  }
}
