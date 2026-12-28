import Link from "next/link";
import { Car, CalendarCheck, Shirt, Truck, PackageSearch } from "lucide-react";
import { getSettings } from "@/server/settings";
import { catalog as getCatalog } from "@/server/services/catalog";
import { db } from "@/server/db";
import { approvedReviews, Offers, Section, ServiceCard } from "@/components/site";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export default async function Home() {
  const [s, catalog, reviews, faqs] = await Promise.all([getSettings(), getCatalog(), approvedReviews(), db.faq.findMany({ orderBy: { sort: "asc" } })]);
  const b = s.business, avg = reviews.length ? reviews.reduce((n, r) => n + r.rating, 0) / reviews.length : 0;
  const top = (kind: string, names: string[]) => catalog.services.filter((x) => x.kind === kind && names.includes(x.name));
  return (
    <>
      <section className="relative overflow-hidden bg-navy">
        <img src="/images/hero.jpg" alt="Fresh laundry and a freshly washed car" className="absolute inset-0 h-full w-full object-cover opacity-50" />
        <div className="absolute inset-0 bg-gradient-to-r from-navy via-navy/80 to-transparent" />
        <div className="container-x fade-in relative py-20 md:py-28">
          <p className="text-sm font-semibold uppercase tracking-widest text-aqua">Laundry · Dry cleaning · Car wash · Delivery</p>
          <h1 className="mt-3 max-w-2xl text-4xl font-extrabold leading-tight !text-white md:text-5xl">{b.slogan}</h1>
          <p className="mt-4 max-w-xl text-slate-200">{b.about}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/account/order" className="btn-primary"><Shirt size={18} />Order Laundry</Link>
            <Link href="/account/book" className="btn bg-white text-navy hover:-translate-y-0.5"><Car size={18} />Book a Car Wash</Link>
            <Link href="/account/order?pickup=1" className="btn border border-white/50 text-white hover:bg-white/10"><Truck size={18} />Schedule Pickup</Link>
            <Link href="/track" className="btn border border-white/50 text-white hover:bg-white/10"><PackageSearch size={18} />Track My Order</Link>
            <Link href="/contact" className="btn text-white underline">Contact Us</Link>
          </div>
        </div>
      </section>
      <Section title="How it works" sub="From your door and back again, with updates at every step.">
        <ol className="grid gap-4 md:grid-cols-4">{[["1", "Order or book", "Pick services, a time and how you want to pay."], ["2", "We collect", "A driver picks up, or you drop off or drive in."], ["3", "We care for it", "Watch each stage update on your tracking page."], ["4", "Delivered fresh", "Confirm handover with your one-time code."]].map(([n, t, d]) => <li key={n} className="card"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-aqua font-bold text-white">{n}</span><h3 className="mt-3 font-bold">{t}</h3><p className="text-sm text-slate-600">{d}</p></li>)}</ol>
      </Section>
      <Section title="Laundry services" sub="Everyday washing to delicate garment care."><div className="grid gap-5 md:grid-cols-3">{top("LAUNDRY", ["Regular washing", "Washing and ironing", "Dry cleaning"]).map((x) => <ServiceCard key={x.id} s={x} catalog={catalog} />)}</div><Link href="/laundry" className="btn-ghost mt-5">See all laundry services</Link></Section>
      <Section title="Car wash and detailing" sub="Book a bay so you never queue."><div className="grid gap-5 md:grid-cols-3">{top("CARWASH", ["Full car wash", "Premium wash", "Interior detailing"]).map((x) => <ServiceCard key={x.id} s={x} catalog={catalog} />)}</div><Link href="/car-wash" className="btn-ghost mt-5">See all car wash services</Link></Section>
      <Section title="Special offers"><Offers catalog={catalog} /></Section>
      <section className="bg-white"><div className="container-x grid items-center gap-8 py-12 md:grid-cols-2">
        <img src="/images/laundry.jpg" alt="Garments being pressed" loading="lazy" className="rounded-3xl shadow-lg" />
        <div><h2 className="text-2xl font-bold md:text-3xl">Book online, we handle the rest</h2><p className="mt-3 text-slate-600">Save your addresses and vehicles, order in a minute and follow your driver on the map during collection and delivery.</p>
          <ul className="mt-4 space-y-2 text-sm"><li className="flex gap-2"><Truck className="text-aqua" size={18} />Pickup {s.pricing.pickupFee ? `KES ${s.pricing.pickupFee / 100}` : "free"}, delivery {s.pricing.deliveryFee ? `KES ${s.pricing.deliveryFee / 100}` : "free"}{s.pricing.freeDeliveryThreshold ? `; both free above KES ${s.pricing.freeDeliveryThreshold / 100}` : ""}.</li><li className="flex gap-2"><CalendarCheck className="text-aqua" size={18} />Car wash slots are reserved in real time.</li></ul>
          <div className="mt-6 flex gap-3"><Link href="/account/order" className="btn-primary">Start an order</Link><Link href="/pricing" className="btn-ghost">Estimate cost</Link></div></div>
      </div></section>
      <Section title="Customer reviews" sub={reviews.length ? `${avg.toFixed(1)} out of 5 from ${reviews.length} verified review${reviews.length > 1 ? "s" : ""}` : "Reviews from completed orders appear here."}>
        {reviews.length ? <div className="grid gap-4 md:grid-cols-3">{reviews.slice(0, 6).map((r) => <figure key={r.id} className="card"><p className="text-amber-500" aria-label={`${r.rating} out of 5`}>{"★".repeat(r.rating)}<span className="text-slate-300">{"★".repeat(5 - r.rating)}</span></p><blockquote className="mt-2 text-sm">“{r.comment}”</blockquote><figcaption className="mt-2 text-xs font-semibold text-slate-500">{r.user.fullName.split(" ")[0]}</figcaption></figure>)}</div> : <p className="card text-sm text-slate-500">We only publish real reviews. Complete an order and be the first.</p>}
      </Section>
      <Section title="Frequently asked questions" id="faq"><div className="mx-auto max-w-3xl space-y-2">{faqs.map((f) => <details key={f.id} className="card !p-4"><summary className="cursor-pointer font-semibold text-navy">{f.question}</summary><p className="mt-2 text-sm text-slate-600">{f.answer}</p></details>)}</div></Section>
      <Section title="Visit or contact us">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="card space-y-3 text-sm">{catalog.branches.map((br) => <div key={br.id}><h3 className="font-bold">{br.name}</h3><p>{br.address} · {br.phone}</p><p className="text-slate-500">{br.openDays.length === 7 ? "Every day" : br.openDays.map((d) => DAYS[d]).join(", ")}, {br.openTime}–{br.closeTime}</p></div>)}<p>{b.email}</p><Link href="/contact" className="btn-primary">Contact Us</Link></div>
          <iframe title="Map" loading="lazy" className="h-72 w-full rounded-2xl border" src={`https://maps.google.com/maps?q=${encodeURIComponent(b.mapQuery)}&z=13&output=embed`} />
        </div>
      </Section>
    </>
  );
}
