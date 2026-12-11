import { AdminLayout } from "@/components/admin/AdminLayout";
import { ClientRenewals } from "@/components/renewals/ClientRenewals";

export default function AdminClientRenewals() {
  return <AdminLayout title="Client Renewals"><ClientRenewals portal="admin" /></AdminLayout>;
}
