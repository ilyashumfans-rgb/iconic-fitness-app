import { useEffect, useState } from "react";
import { PermissionGate, StaffLayout } from "@/components/staff/StaffLayout";
import { ClientRenewals } from "@/components/renewals/ClientRenewals";
import { isSalesWorkspaceStaff, staffApi, type StaffUser } from "@/lib/staffApi";

export default function StaffClientRenewals() {
  const [staff, setStaff] = useState<StaffUser | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    staffApi.me().then((user) => { if (alive) setStaff(user); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);
  return <PermissionGate perm="client_renewals.manage">
    <StaffLayout title="Client Renewals" layoutVariant={isSalesWorkspaceStaff(staff) ? "branch" : "standard"} branchLabel={staff?.gymName ?? undefined}>
      {failed ? <div className="renewal-scope-error" role="alert" data-testid="status-renewal-scope-error">Your assigned branch could not be confirmed. Reload the page or contact an administrator.</div> : staff ? <ClientRenewals portal="staff" fixedBranchName={staff.gymName} /> : <div className="renewal-scope-loading" role="status" data-testid="status-renewal-scope-loading"><i /><i /><i /></div>}
    </StaffLayout>
  </PermissionGate>;
}
