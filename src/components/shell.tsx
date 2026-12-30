"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Bell, LogOut, Menu, X } from "lucide-react";
import { api, LiveDot, useApi } from "./client";
import { clearSessionActivity, SessionTimeout } from "./session-timeout";

export type NavItem = { href: string; label: string; perm?: string | string[] };
export function Shell({ title, brand, logo, nav, perms, name, base, children }: { title: string; brand: string; logo?: string; nav: NavItem[]; perms: string[]; name: string; base: string; children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const items = nav.filter((n) => !n.perm || [n.perm].flat().some((p) => perms.includes(p)));
  const notes = useApi<{ unread: number }>("notifications", ["notifications"]);
  const active = (h: string) => (h === base ? path === h : path === h || path.startsWith(h + "/"));
  const logout = async () => { clearSessionActivity(); await api("auth/logout", "POST"); location.href = "/"; };
  const links = (
    <nav className="flex-1 space-y-0.5 overflow-y-auto p-3" aria-label={title}>
      {items.map((n) => <Link key={n.href} href={n.href} className={`block rounded-xl px-3 py-2.5 text-sm font-medium ${active(n.href) ? "bg-aqua text-white" : "text-slate-200 hover:bg-white/10"}`}>{n.label}</Link>)}
      <button onClick={logout} className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-slate-300 hover:bg-white/10"><LogOut size={16} />Sign out</button>
    </nav>
  );
  const head = <Link href="/" className="flex items-center gap-2 px-5 py-4 text-white">{logo && <img src={logo} alt="" className="h-8 w-8 rounded bg-white object-contain" />}<span><b className="block leading-tight">{brand}</b><span className="text-xs text-aqua">{title}</span></span></Link>;
  return (
    <div className="min-h-screen lg:pl-60">
      <SessionTimeout />
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col bg-navy lg:flex">{head}{links}</aside>
      {open && <div className="fixed inset-0 z-[1500] flex lg:hidden"><div className="flex w-72 flex-col bg-navy"><div className="flex items-center justify-between">{head}<button aria-label="Close menu" className="p-4 text-white" onClick={() => setOpen(false)}><X /></button></div>{links}</div><button aria-label="Close menu" className="flex-1 bg-black/50" onClick={() => setOpen(false)} /></div>}
      <header className="sticky top-0 z-[1000] flex items-center gap-3 border-b bg-white/95 px-4 py-2 backdrop-blur">
        <button aria-label="Open menu" className="btn-ghost btn-sm lg:hidden" onClick={() => setOpen(true)}><Menu size={18} /></button>
        <span className="truncate text-sm font-semibold text-navy">{name}</span>
        <span className="ml-auto"><LiveDot /></span>
        <Link href={`${base}/notifications`} className="relative rounded-full p-2 hover:bg-slate-100" aria-label={`Notifications, ${notes.data?.unread ?? 0} unread`}><Bell size={20} />{!!notes.data?.unread && <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-bold text-white">{notes.data.unread > 99 ? "99+" : notes.data.unread}</span>}</Link>
      </header>
      <main className="mx-auto max-w-6xl p-4 pb-16 md:p-6">{children}</main>
    </div>
  );
}
export const PageHead = ({ title, children }: { title: string; children?: React.ReactNode }) => <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{title}</h1><div className="flex flex-wrap gap-2">{children}</div></div>;
