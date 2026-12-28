import { Shell } from "@/components/shell";
import { requireUser } from "@/server/session";
import { getSettings } from "@/server/settings";

const NAV = [
  { href: "/staff", label: "Dashboard" }, { href: "/staff/tasks", label: "Assigned Tasks" },
  { href: "/staff/laundry", label: "Laundry Processing", perm: ["laundry.process", "orders.view"] }, { href: "/staff/carwash", label: "Car Wash Jobs", perm: ["carwash.process", "carwash.view"] },
  { href: "/staff/orders", label: "Order Updates", perm: ["laundry.process", "orders.view"] }, { href: "/staff/cashier", label: "Cashier", perm: "payments.record" },
  { href: "/staff/notifications", label: "Notifications" }, { href: "/staff/profile", label: "Profile" },
];
export default async function Layout({ children }: { children: React.ReactNode }) {
  const [u, s] = await Promise.all([requireUser("staff"), getSettings()]);
  return <Shell title="Employee portal" brand={s.business.name} logo={s.business.logoFileId} base="/staff" name={`${u.fullName} · ${u.role.name}`} perms={u.perms} nav={NAV}>{children}</Shell>;
}
