import AdminClient from "@/components/AdminClient";
import { loadAdminWorkspaceData } from "@/lib/live-data";

export const metadata = {
  title: "SIA Command Center — Principal Ops | Select Intelligence Analytics (SIA)",
};

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const data = await loadAdminWorkspaceData();
  return <AdminClient data={data} />;
}
