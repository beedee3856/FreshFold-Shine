import { Shell } from "@/components/shell";
import { requireUser } from "@/server/session";
import { getSettings } from "@/server/settings";

const NAV: [string, string, (string | string[])?][] = [
  ["", "Dashboard"], ["/orders", "Order Management", "orders.view"], ["/laundry", "Laundry Operations", "orders.view"], ["/carwash", "Car Wash Management", "carwash.view"], ["/deliveries", "Delivery Management", "delivery.manage"],
  ["/customers", "Customer Management", "customers.view"], ["/employees", "Employee Management", "employees.manage"], ["/drivers", "Driver Management", "employees.manage"], ["/services", "Service Management", "services.manage"],
  ["/inventory", "Inventory", "inventory.manage"], ["/finance", "Finance", "finance.view"], ["/reports", "Reports", "reports.view"], ["/promotions", "Promotions", "promotions.manage"], ["/corporate", "Corporate Customers", "corporate.manage"],
  ["/branches", "Branch Management", "branches.manage"], ["/support", "Support Tickets", "support.manage"], ["/website", "Website Management", "content.manage"], ["/settings", "System Settings", "settings.manage"], ["/audit", "Audit Logs", "audit.view"], ["/profile", "My Profile"],
];
export default async function Layout({ children }: { children: React.ReactNode }) {
  const [u, s] = await Promise.all([requireUser("admin"), getSettings()]);
  return <Shell title="Administration" brand={s.business.name} logo={s.business.logoFileId} base="/admin" name={`${u.fullName} · ${u.role.name}`} perms={u.perms} nav={NAV.map(([h, label, perm]) => ({ href: "/admin" + h, label, perm }))}>{children}</Shell>;
}
