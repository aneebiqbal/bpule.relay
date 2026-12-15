import { redirect } from "next/navigation";
import { requireProductAdmin } from "@/lib/auth/admin-page";

export const dynamic = "force-dynamic";

/**
 * Admin landing. The operational command center is the first administrative
 * surface; Issues & Data is a secondary diagnostic view reached from the nav.
 * The Team command center lives at /team and is not an Admin page.
 */
export default async function AdminPage() {
  await requireProductAdmin();
  redirect("/admin/command");
}
