import { Shell } from "@/components/shell";
import { requireUser } from "@/server/session";
import { getSettings } from "@/server/settings";

const NAV = [["", "Dashboard"], ["/order", "Place Laundry Order"], ["/book", "Book Car Wash"], ["/orders", "My Orders"], ["/deliveries", "Track Delivery"], ["/bookings", "My Bookings"], ["/vehicles", "My Vehicles"], ["/addresses", "My Addresses"], ["/payments", "Payments"], ["/invoices", "Invoices"], ["/notifications", "Notifications"], ["/rewards", "Loyalty Rewards"], ["/support", "Support"], ["/profile", "Profile Settings"]];
export default async function Layout({ children }: { children: React.ReactNode }) {
  const [u, s] = await Promise.all([requireUser("account"), getSettings()]);
  return <Shell title="Customer portal" brand={s.business.name} logo={s.business.logoFileId} base="/account" name={u.fullName} perms={u.perms} nav={NAV.map(([h, label]) => ({ href: "/account" + h, label }))}>{children}</Shell>;
}
