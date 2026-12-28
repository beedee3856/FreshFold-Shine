import Link from "next/link";
import { money } from "@/lib/format";
import type { Catalog } from "@/server/services/catalog";
import { db } from "@/server/db";

export const Hero = ({ title, sub }: { title: string; sub?: string }) => <section className="bg-navy py-12 text-white"><div className="container-x fade-in"><h1 className="text-3xl font-bold !text-white md:text-4xl">{title}</h1>{sub && <p className="mt-2 max-w-2xl text-slate-300">{sub}</p>}</div></section>;
export const Section = ({ title, sub, children, id }: { title: string; sub?: string; children: React.ReactNode; id?: string }) => <section id={id} className="container-x py-12"><h2 className="text-2xl font-bold md:text-3xl">{title}</h2>{sub && <p className="mt-1 text-slate-500">{sub}</p>}<div className="mt-6">{children}</div></section>;

const HOURS = (h: number) => (h >= 48 ? `${Math.round(h / 24)} days` : `${h} hours`);
type S = Catalog["services"][number];
export function ServiceCard({ s, catalog, reviews = [] }: { s: S; catalog: Catalog; reviews?: { serviceId: string | null; rating: number; comment: string; user: { fullName: string } }[] }) {
  const laundry = s.kind === "LAUNDRY";
  const from = s.prices.length ? Math.min(...s.prices.map((p) => p.priceCents)) : null;
  const addons = catalog.addons.filter((a) => a.kind === s.kind && (!a.serviceId || a.serviceId === s.id));
  const review = reviews.find((r) => r.serviceId === s.id);
  return (
    <article className="card flex flex-col !p-0 transition duration-300 hover:-translate-y-1 hover:shadow-xl">
      {s.imageUrl && <img src={s.imageUrl} alt={s.name} loading="lazy" className="h-40 w-full rounded-t-2xl object-cover" />}
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-2"><h3 className="font-bold">{s.name}</h3><span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">Available</span></div>
        <p className="mt-1 text-sm text-slate-600">{s.description}</p>
        <dl className="mt-3 space-y-1 text-xs text-slate-500">
          <div><dt className="inline font-semibold">Pricing: </dt><dd className="inline">{{ KG: "Per kilogram", ITEM: "Per item", PACKAGE: "Per package", QUOTE: "Custom quotation", VEHICLE: "By vehicle category" }[s.pricingMethod]}</dd></div>
          <div><dt className="inline font-semibold">{laundry ? "Turnaround: " : "Duration: "}</dt><dd className="inline">{laundry ? HOURS(s.processingHours) : `about ${s.durationMinutes} min`}</dd></div>
          {!laundry && s.prices.length > 0 && <div><dt className="inline font-semibold">Vehicles: </dt><dd className="inline">{catalog.vehicleCategories.filter((v) => s.prices.some((p) => p.vehicleCategoryId === v.id)).map((v) => v.name).join(", ")}</dd></div>}
          {s.options.length > 0 && <div><dt className="inline font-semibold">Options: </dt><dd className="inline">{s.options.join(", ")}</dd></div>}
          {addons.length > 0 && <div><dt className="inline font-semibold">Add-ons: </dt><dd className="inline">{addons.map((a) => a.name).join(", ")}</dd></div>}
          {s.instructions && <div><dt className="inline font-semibold">Note: </dt><dd className="inline">{s.instructions}</dd></div>}
        </dl>
        <p className="mt-2 text-xs">{s.reviewCount ? <><span className="text-amber-500">★</span> {s.rating!.toFixed(1)} ({s.reviewCount} review{s.reviewCount > 1 ? "s" : ""})</> : <span className="text-slate-400">No reviews yet</span>}</p>
        {review && <blockquote className="mt-1 text-xs italic text-slate-500">“{review.comment}” — {review.user.fullName.split(" ")[0]}</blockquote>}
        <div className="mt-auto flex items-center justify-between gap-2 pt-4">
          <span className="font-bold text-navy">{from != null ? <>From {money(from, catalog.currency)}</> : "On quotation"}</span>
          {from == null ? <Link href="/contact" className="btn-ghost btn-sm">Request quote</Link> : <Link href={laundry ? `/account/order?service=${s.id}` : `/account/book?service=${s.id}`} className="btn-primary btn-sm">{laundry ? "Order" : "Book Now"}</Link>}
        </div>
      </div>
    </article>
  );
}
export const approvedReviews = () => db.review.findMany({ where: { approved: true }, orderBy: { createdAt: "desc" }, take: 60, include: { user: { select: { fullName: true } } } });
export function PriceTables({ catalog, kind }: { catalog: Catalog; kind: "LAUNDRY" | "CARWASH" }) {
  const list = catalog.services.filter((s) => s.kind === kind && s.prices.length);
  if (kind === "LAUNDRY") return <div className="grid gap-4 md:grid-cols-2">{list.map((s) => <div key={s.id} className="card"><h3 className="font-bold">{s.name}</h3><ul className="mt-2 divide-y text-sm">{s.prices.map((p) => <li key={p.id} className="flex justify-between py-1.5"><span>{p.label}</span><b>{money(p.priceCents, catalog.currency)} <span className="font-normal text-slate-500">/ {p.unit}</span></b></li>)}</ul></div>)}</div>;
  return <div className="overflow-x-auto rounded-2xl border bg-white"><table className="w-full text-sm"><thead><tr className="bg-slate-50 text-left text-xs uppercase text-slate-500"><th className="sticky left-0 bg-slate-50 p-3">Service</th>{catalog.vehicleCategories.map((v) => <th key={v.id} className="p-3 text-right">{v.name}</th>)}</tr></thead><tbody>{list.map((s) => <tr key={s.id} className="border-t"><th className="sticky left-0 bg-white p-3 text-left font-semibold">{s.name}</th>{catalog.vehicleCategories.map((v) => { const p = s.prices.find((x) => x.vehicleCategoryId === v.id); return <td key={v.id} className="whitespace-nowrap p-3 text-right">{p ? money(p.priceCents, catalog.currency) : "—"}</td>; })}</tr>)}</tbody></table></div>;
}
export function Offers({ catalog }: { catalog: Catalog }) {
  if (!catalog.promotions.length && !catalog.packages.length) return <p className="text-slate-500">No current offers. Subscribe to hear about the next one.</p>;
  return <div className="grid gap-4 md:grid-cols-3">
    {catalog.promotions.map((p) => <div key={p.code} className="card border-aqua bg-gradient-to-br from-white to-sky-50"><p className="text-2xl font-bold text-aqua">{p.type === "PERCENT" ? `${p.value}% off` : `${money(p.value, catalog.currency)} off`}</p><h3 className="font-bold">{p.name}</h3><p className="text-sm text-slate-600">{p.description}</p><p className="mt-3 text-sm">Code <b className="rounded bg-navy px-2 py-1 text-white">{p.code}</b></p>{p.endsAt && <p className="mt-2 text-xs text-slate-500">Ends {new Date(p.endsAt).toLocaleDateString("en-GB")}</p>}</div>)}
    {catalog.packages.map((p) => <div key={p.id} className="card"><p className="text-xs font-semibold uppercase text-aqua">Subscription</p><h3 className="font-bold">{p.name}</h3><p className="text-sm text-slate-600">{p.description}</p><p className="mt-2 text-xl font-bold text-navy">{money(p.priceCents, catalog.currency)}</p><Link href="/account/rewards" className="btn-primary btn-sm mt-3">Subscribe</Link></div>)}
  </div>;
}
