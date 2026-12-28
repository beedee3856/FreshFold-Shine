import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, userFromToken } from "./auth";

export async function currentUser() { return userFromToken((await cookies()).get(COOKIE)?.value ?? null); }
/** Server-side portal guard (the API enforces permissions independently). */
export async function requireUser(portal: "account" | "admin" | "staff" | "driver") {
  const u = await currentUser();
  if (!u) redirect(`/login?next=/${portal}`);
  const ok = portal === "account" ? u.type === "CUSTOMER" : portal === "admin" ? u.perms.includes("dashboard.view") : portal === "driver" ? u.perms.includes("delivery.drive") : u.perms.includes("tasks.view");
  if (!ok) redirect("/");
  return u;
}
