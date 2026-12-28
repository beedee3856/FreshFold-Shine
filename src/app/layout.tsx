import "./globals.css";
import type { Metadata, Viewport } from "next";
import { getSettings } from "@/server/settings";
import { PwaRegister } from "@/components/site-client";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const { business: b } = await getSettings();
  return { title: { default: `${b.name} — ${b.slogan}`, template: `%s · ${b.name}` }, description: b.about, icons: { icon: b.faviconFileId || "/icon-192.png", apple: "/icon-192.png" }, manifest: "/manifest.webmanifest" };
}
export async function generateViewport(): Promise<Viewport> { return { themeColor: (await getSettings()).business.primary, width: "device-width", initialScale: 1 }; }
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

export default async function Root({ children }: { children: React.ReactNode }) {
  const { business: b } = await getSettings();
  // Brand colours are validated as #rrggbb before they are stored.
  const vars = { "--navy": rgb(b.primary), "--aqua": rgb(b.accent), "--ok": rgb(b.success) } as React.CSSProperties;
  return <html lang="en" style={vars}><body>{children}<PwaRegister /></body></html>;
}
