import { AdminLayout } from "@/components/admin/AdminLayout";
import { ClientsDirectory } from "@/components/clients/ClientsDirectory";

export default function AdminClients() {
  return <AdminLayout title="Clients"><ClientsDirectory portal="admin" appointmentsHref="/admin/trainer-bookings" trainingHref="/admin/pt" /></AdminLayout>;
}
