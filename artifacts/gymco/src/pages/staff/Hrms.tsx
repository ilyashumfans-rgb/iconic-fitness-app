import { StaffLayout } from "@/components/staff/StaffLayout";
import HrmsWorkspace from "@/pages/hrms/HrmsWorkspace";
import { PersonalAttendanceQr } from "@/components/kiosk/PersonalAttendanceQr";

export function StaffHrmsPage() {
  return (
    <StaffLayout title="Iconic People">
      <HrmsWorkspace />
    </StaffLayout>
  );
}

export function StaffMyHrPage() {
  return (
    <StaffLayout title="My HR profile">
      <div className="mb-4"><PersonalAttendanceQr kind="staff" /></div>
      <HrmsWorkspace />
    </StaffLayout>
  );
}
