import { PermissionGate, StaffCard, StaffLayout } from "@/components/staff/StaffLayout";
import { FaceEnrolment } from "@/components/kiosk/FaceEnrolment";

export default function StaffKioskFace() {
  return (
    <PermissionGate perm="kiosk.face_enrol">
      <StaffLayout title="Kiosk face enrolment">
        <StaffCard className="p-4">
          <FaceEnrolment scope="staff" />
        </StaffCard>
      </StaffLayout>
    </PermissionGate>
  );
}
