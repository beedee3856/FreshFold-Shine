import { getSettings } from "@/server/settings";
import { db } from "@/server/db";
import { Hero } from "@/components/site";
import { ContactForm } from "@/components/site-client";
export const metadata = { title: "Contact" };
export default async function Contact() {
  const [{ business: b }, branches] = await Promise.all([getSettings(), db.branch.findMany({ where: { active: true } })]);
  return (
    <>
      <Hero title="Contact us" sub="Questions, quotations or corporate accounts — we are happy to help." />
      <div className="container-x grid gap-6 py-10 md:grid-cols-2">
        <div className="card"><h2 className="mb-3 font-bold">Send a message</h2><ContactForm /></div>
        <div className="space-y-4">
          <div className="card space-y-1 text-sm">
            <p><b>Phone:</b> <a className="text-aqua" href={`tel:${b.phone.replace(/\s/g, "")}`}>{b.phone}</a></p>
            {b.whatsapp && <p><b>WhatsApp:</b> <a className="text-aqua" href={`https://wa.me/${b.whatsapp}`} target="_blank" rel="noopener noreferrer">Chat with us</a></p>}
            <p><b>Email:</b> <a className="text-aqua" href={`mailto:${b.email}`}>{b.email}</a></p>
            <p><b>Location:</b> {b.address}</p>
            {branches.map((x) => <p key={x.id}><b>{x.name}:</b> {x.address}, {x.openTime}–{x.closeTime}, {x.phone}</p>)}
            <p className="flex gap-3 capitalize">{(["facebook", "instagram", "x", "tiktok"] as const).filter((k) => b[k]).map((k) => <a key={k} className="text-aqua underline" href={b[k]} target="_blank" rel="noopener noreferrer">{k}</a>)}</p>
          </div>
          <iframe title="Map" loading="lazy" className="h-72 w-full rounded-2xl border" src={`https://maps.google.com/maps?q=${encodeURIComponent(b.mapQuery)}&z=14&output=embed`} />
        </div>
      </div>
    </>
  );
}
