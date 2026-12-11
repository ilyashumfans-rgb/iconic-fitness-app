import { PartnerLayout, PartnerCard } from "@/components/partner/PartnerLayout";
import { PartnerTrainerBookingsPanel } from "@/components/partner/PartnerTrainerBookingsPanel";

export default function PartnerTrainerBookings() {
  return (
    <PartnerLayout title="PT Bookings">
      <PartnerCard>
        <PartnerTrainerBookingsPanel />
      </PartnerCard>
    </PartnerLayout>
  );
}
