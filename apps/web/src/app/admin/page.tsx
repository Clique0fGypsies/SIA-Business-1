import AdminClient from "@/components/AdminClient";
import { loadAdminWorkspaceData } from "@/lib/live-data";
import { readOpsState } from "@/lib/workspace-store";

export const metadata = {
  title: "SIA Command Center — Principal Ops | Select Intelligence Analytics (SIA)",
};

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const [data, opsState] = await Promise.all([loadAdminWorkspaceData(), readOpsState()]);
  return <AdminClient data={data} initialOpsState={opsState} />;
}
