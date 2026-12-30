import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { getSettings } from "@/server/settings";
import { currentUser } from "@/server/session";
import { home } from "@/server/api/auth";
import { Newsletter, SiteHeader } from "@/components/site-client";
import { SessionTimeout } from "@/components/session-timeout";

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const [{ business: b }, user] = await Promise.all([getSettings(), currentUser()]);
  const social = (["facebook", "instagram", "x", "tiktok"] as const).filter((k) => b[k]);
  return (
    <>
      {user && <SessionTimeout />}
      <SiteHeader name={b.name} logo={b.logoFileId} portal={user ? home(user.roleCode) : null} />
      <main>{children}</main>
      <footer className="mt-16 bg-navy text-slate-300">
        <div className="container-x grid gap-8 py-12 md:grid-cols-4">
          <div><h3 className="font-bold !text-white">{b.name}</h3><p className="mt-2 text-sm">{b.slogan}</p><p className="mt-3 flex gap-3 text-sm capitalize">{social.map((k) => <a key={k} href={b[k]} target="_blank" rel="noopener noreferrer" className="underline">{k}</a>)}</p></div>
          <div className="text-sm"><h4 className="mb-2 font-semibold text-white">Explore</h4>{[["/laundry", "Laundry services"], ["/car-wash", "Car wash"], ["/pricing", "Pricing"], ["/track", "Track my order"], ["/about", "About us"]].map(([h, l]) => <Link key={h} href={h} className="block py-1 hover:text-white">{l}</Link>)}</div>
          <div className="text-sm"><h4 className="mb-2 font-semibold text-white">Contact</h4><p>{b.address}</p><p><a href={`tel:${b.phone.replace(/\s/g, "")}`}>{b.phone}</a></p><p><a href={`mailto:${b.email}`}>{b.email}</a></p></div>
          <div><h4 className="mb-2 text-sm font-semibold text-white">Offers in your inbox</h4><Newsletter /></div>
        </div>
        <p className="border-t border-white/10 py-4 text-center text-xs">© {new Date().getFullYear()} {b.name}. All rights reserved.</p>
      </footer>
      {b.whatsapp && <a href={`https://wa.me/${b.whatsapp}`} target="_blank" rel="noopener noreferrer" aria-label="Chat on WhatsApp" className="fixed bottom-5 right-5 z-[900] flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-xl transition hover:scale-110"><MessageCircle /></a>}
    </>
  );
}
