import { PartnerLayout } from "@/components/partner/PartnerLayout";
import { ClientRenewals } from "@/components/renewals/ClientRenewals";

export default function PartnerClientRenewals() {
  return <PartnerLayout title="Client Renewals"><ClientRenewals portal="partner" /></PartnerLayout>;
}
