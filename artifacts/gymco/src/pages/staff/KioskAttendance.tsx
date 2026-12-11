import { PermissionGate, StaffCard, StaffLayout } from "@/components/staff/StaffLayout";
import { KioskAttendanceDashboard } from "@/components/kiosk/KioskAttendanceDashboard";

export default function StaffKioskAttendance() {
  return (
    <PermissionGate perm="kiosk.dashboard">
      <StaffLayout title="Kiosk attendance">
        <StaffCard className="p-4">
          <KioskAttendanceDashboard scope="staff" />
        </StaffCard>
      </StaffLayout>
    </PermissionGate>
  );
}
