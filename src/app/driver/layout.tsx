import { Shell } from "@/components/shell";
import { requireUser } from "@/server/session";
import { getSettings } from "@/server/settings";

const NAV = [["", "Dashboard"], ["/pickups", "Assigned Pickups"], ["/deliveries", "Assigned Deliveries"], ["/location", "Live Location"], ["/navigation", "Navigation"], ["/history", "Delivery History"], ["/earnings", "Earnings & Allowances"], ["/notifications", "Notifications"], ["/profile", "Profile"]];
export default async function Layout({ children }: { children: React.ReactNode }) {
  const [u, s] = await Promise.all([requireUser("driver"), getSettings()]);
  return <Shell title="Driver portal" brand={s.business.name} logo={s.business.logoFileId} base="/driver" name={u.fullName} perms={u.perms} nav={NAV.map(([h, label]) => ({ href: "/driver" + h, label }))}>{children}</Shell>;
}
