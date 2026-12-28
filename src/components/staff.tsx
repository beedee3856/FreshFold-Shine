"use client";
import Link from "next/link";
import { Badge, Load, Stat, Table, useApi } from "./client";
import { PageHead } from "./shell";
import { NotificationsPage, ProfilePage } from "./common";
import { BookingBoard, BookingManage, OrderList, OrderManage, Scanner, useMe } from "./manage";
import { dateTime, money } from "@/lib/format";

function Tasks({ only }: { only?: "tasks" }) {
  const me = useMe();
  const orders = useApi<any[]>("staff/orders?status=ACTIVE", ["orders"]);
  const bookings = useApi<any[]>("staff/bookings", ["bookings"]);
  if (!me) return null;
  const laundry = me.perms.includes("laundry.process") || me.perms.includes("orders.view");
  const wash = me.perms.includes("carwash.process") || me.perms.includes("carwash.view");
  const open = (bookings.data ?? []).filter((b) => !["COMPLETED", "CANCELLED", "NO_SHOW"].includes(b.status));
  return (
    <>
      <PageHead title={only ? "Assigned tasks" : `Hello, ${me.fullName.split(" ")[0]}`} />
      {!only && <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">{laundry && <Stat label="Open laundry orders" value={orders.data?.length ?? "…"} />}{wash && <Stat label="Open car wash jobs" value={open.length} />}{laundry && <Stat label="Past due" tone="warn" value={(orders.data ?? []).filter((o) => o.estimatedReadyAt && new Date(o.estimatedReadyAt) < new Date() && !["READY", "DELIVERED"].includes(o.status)).length} />}</div>}
      {laundry && <><h2 className="mb-2 font-bold">Laundry</h2><Load q={orders}>{(rows) => <Table rows={rows} empty="No laundry assigned to you." cols={[{ h: "Order", c: (o) => <Link className="font-semibold text-aqua" href={`/staff/orders/${o.id}`}>{o.number}</Link> }, { h: "Due", c: (o) => dateTime(o.estimatedReadyAt) }, { h: "Status", c: (o) => <Badge s={o.status} /> }, { h: "", c: (o) => <Link className="btn-primary btn-sm" href={`/staff/orders/${o.id}`}>Work on it</Link> }]} />}</Load></>}
      {wash && <><h2 className="mb-2 mt-4 font-bold">Car wash</h2><Table rows={open} empty="No car wash jobs assigned to you." cols={[{ h: "Booking", c: (b) => <Link className="font-semibold text-aqua" href={`/staff/carwash/${b.id}`}>{b.number}</Link> }, { h: "Time", c: (b) => dateTime(b.startsAt) }, { h: "Vehicle", c: (b) => `${b.registration} ${b.make}` }, { h: "Status", c: (b) => <Badge s={b.status} /> }, { h: "", c: (b) => <Link className="btn-primary btn-sm" href={`/staff/carwash/${b.id}`}>Open</Link> }]} /></>}
    </>
  );
}
function Cashier() {
  const q = useApi<any>("admin/payments", ["payments", "orders", "bookings"]);
  return (
    <><PageHead title="Cashier" />
      <Load q={q}>{(d) => <>
        <h2 className="mb-2 font-bold">Awaiting payment</h2>
        <Table rows={d.awaiting} empty="Nothing outstanding." cols={[{ h: "Reference", c: (r) => r.number }, { h: "Customer", c: (r) => `${r.customer.fullName} · ${r.customer.phone}` }, { h: "Status", c: (r) => <Badge s={r.status} /> }, { h: "Balance", c: (r) => money(r.balance) }, { h: "", c: (r) => <Link className="btn-primary btn-sm" href={r.orderId ? `/staff/orders/${r.orderId}` : `/staff/carwash/${r.bookingId}`}>Take payment</Link> }]} />
        <h2 className="mb-2 mt-4 font-bold">Transactions</h2>
        <Transactions rows={d.payments} reload={q.reload} />
      </>}</Load></>
  );
}
import { Transactions } from "./transactions";

export default function StaffApp({ slug }: { slug: string[] }) {
  const [page, id] = slug;
  switch (page) {
    case undefined: return <Tasks />;
    case "tasks": return <Tasks only="tasks" />;
    case "laundry": return <><Scanner base="/staff/orders" /><OrderList base="/staff/orders" title="Laundry processing" /></>;
    case "orders": return id ? <OrderManage id={id} /> : <><Scanner base="/staff/orders" /><OrderList base="/staff/orders" title="Order updates" preset="" /></>;
    case "carwash": return id ? <BookingManage id={id} /> : <BookingBoard base="/staff/carwash" title="Car wash jobs" />;
    case "cashier": return <Cashier />;
    case "notifications": return <NotificationsPage />;
    case "profile": return <ProfilePage />;
    default: return <p className="card">Page not found.</p>;
  }
}
