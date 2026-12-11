import { AdminLayout } from "@/components/admin/AdminLayout";
import HrmsWorkspace from "@/pages/hrms/HrmsWorkspace";

export default function AdminHrmsPage() {
  return (
    <AdminLayout title="Iconic People HRMS">
      <HrmsWorkspace />
    </AdminLayout>
  );
}
