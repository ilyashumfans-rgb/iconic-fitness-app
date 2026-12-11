import { PartnerLayout, PartnerCard } from "@/components/partner/PartnerLayout";
import { KioskAttendanceDashboard } from "@/components/kiosk/KioskAttendanceDashboard";

export default function PartnerKioskAttendance() {
  return (
    <PartnerLayout title="Kiosk attendance">
      <PartnerCard className="p-4">
        <KioskAttendanceDashboard scope="partner" />
      </PartnerCard>
    </PartnerLayout>
  );
}
