import { PartnerLayout } from "@/components/partner/PartnerLayout";
import { ClientsDirectory } from "@/components/clients/ClientsDirectory";

export default function PartnerClients() {
  return <PartnerLayout title="Clients"><ClientsDirectory portal="partner" appointmentsHref="/partner/bookings" trainingHref="/partner/trainer-bookings" /></PartnerLayout>;
}
