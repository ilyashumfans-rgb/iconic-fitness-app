import type { YoactivBranchOption, YoactivMemberDetail, YoactivMemberRow } from "@/lib/adminApi";
import type { SavedSalesMemberProfile } from "@/lib/staffApi";
import { Field, Group, MemberPhoto, MembershipTable } from "./ProfileParts";

export function PersonalInfoTab({
  member,
  branch,
  memberships,
  profile,
  canEdit = false,
  onEdit,
}: {
  member: YoactivMemberRow;
  branch: Pick<YoactivBranchOption, "branchId" | "gymId" | "branchName" | "gymLabel">;
  memberships: YoactivMemberDetail["memberships"];
  profile?: SavedSalesMemberProfile | null;
  canEdit?: boolean;
  onEdit?: () => void;
}) {
  const branchLabel = branch.branchName ?? branch.gymLabel ?? `Branch ${branch.branchId}`;
  const consent = (value: boolean | undefined) => value === undefined ? "" : value ? "Yes" : "No";
  return (
    <>
      <div className="mp-grid">
        <div>
          <h3 className="mp-h">Personal Details</h3>
          <div className="mp-left">
            <div className="mp-side">
              <MemberPhoto url={member.photoUrl} name={member.name} />
              <p className="mp-noprint" style={{ color: "var(--mp-muted)" }}>Photo is view-only in this portal.</p>
              <div className="mp-side-facts">
              <p className="mp-side-fact-edit" data-testid="text-membership-number">
                <strong>Membership number</strong><br />
                {member.memberId > 0 ? member.memberId : profile?.membershipNumber || (canEdit ? "Not set" : "Not available")}
                {canEdit && member.memberId <= 0 && <><br /><button type="button" className="mp-field-edit mp-noprint" onClick={onEdit}>{profile?.membershipNumber ? "Edit" : "Add"}</button></>}
              </p>
              <p className="mp-side-fact-edit">
                <strong>Attendance card</strong><br />
                <span style={{ color: "var(--mp-muted)" }}>{profile?.attendanceId || (canEdit ? "Not set" : "Not available")}</span>
                {canEdit && <><br /><button type="button" className="mp-field-edit mp-noprint" onClick={onEdit}>{profile?.attendanceId ? "Edit" : "Add"}</button></>}
              </p>
                <p><strong>Status</strong><br /><span data-testid="text-member-status">{member.status || "Unknown"}</span></p>
                <p><strong>Branch</strong><br />{branchLabel}</p>
              </div>
            </div>
            <div>
              <Field label="Full Name" value={profile?.name || member.name} required onEdit={canEdit ? onEdit : undefined} />
              <Field label="Country Code" value={profile?.countryCode} onEdit={canEdit ? onEdit : undefined} />
              <Field label="Contact Number" value={member.mobile} required />
              <Field label="Email" value={profile?.email || member.email} required onEdit={canEdit ? onEdit : undefined} />
              <Field label="Gender" value={profile?.gender} required onEdit={canEdit ? onEdit : undefined} />
              <Field label="Date of Birth" value={profile?.dateOfBirth} onEdit={canEdit ? onEdit : undefined} />
              <Field label="Age" value={profile?.age} onEdit={canEdit ? onEdit : undefined} />
              <Field label="Address" value={profile?.address} onEdit={canEdit ? onEdit : undefined} />
              <Field label="Locality" value={profile?.locality} onEdit={canEdit ? onEdit : undefined} />
              <Group title="Emergency Contact">
                <Field label="Name" value={profile?.emergencyName} onEdit={canEdit ? onEdit : undefined} />
                <Field label="Country Code" value={profile?.emergencyCountryCode} onEdit={canEdit ? onEdit : undefined} />
                <Field label="Number" value={profile?.emergencyNumber} onEdit={canEdit ? onEdit : undefined} />
                <Field label="Relationship" value={profile?.emergencyRelationship} onEdit={canEdit ? onEdit : undefined} />
              </Group>
            </div>
          </div>
        </div>
        <div>
          <h3 className="mp-h">Professional Details</h3>
          <Field label="Lead source" value={profile?.leadSource} required onEdit={canEdit ? onEdit : undefined} />
          <Group title="Member Manager">
            <Field label="Sales Rep" value={profile?.salesRep} onEdit={canEdit ? onEdit : undefined} />
            <Field label="Member Manager" value={profile?.memberManager} onEdit={canEdit ? onEdit : undefined} />
            <Field label="General Trainer" value={profile?.generalTrainer} onEdit={canEdit ? onEdit : undefined} />
            <Field label="Personal Trainer" value={profile?.personalTrainer} onEdit={canEdit ? onEdit : undefined} />
          </Group>
          <Group title="IDs">
            <Field label="Membership number" value={member.memberId > 0 ? String(member.memberId) : profile?.membershipNumber} onEdit={canEdit && member.memberId <= 0 ? onEdit : undefined} />
            <Field label="Attendance ID" value={profile?.attendanceId} onEdit={canEdit ? onEdit : undefined} />
            <Field label="RF ID Card" value={profile?.rfIdCard} onEdit={canEdit ? onEdit : undefined} />
            <Field label="Club ID" value={profile?.clubId} onEdit={canEdit ? onEdit : undefined} />
            <Field label="GST No" value={profile?.gstNo} onEdit={canEdit ? onEdit : undefined} />
            <Field label="Country" value={profile?.country} required onEdit={canEdit ? onEdit : undefined} />
            <Field label="State (Place of supply)" value={profile?.state} required onEdit={canEdit ? onEdit : undefined} />
          </Group>
          <Group title="Communication Preference Settings">
            <Field label="SMS" value={consent(profile?.sms)} onEdit={canEdit ? onEdit : undefined} />
            <Field label="Mail" value={consent(profile?.mail)} onEdit={canEdit ? onEdit : undefined} />
            <Field label="Push Notification" value={consent(profile?.pushNotification)} onEdit={canEdit ? onEdit : undefined} />
            <Field label="WhatsApp" value={consent(profile?.whatsapp)} onEdit={canEdit ? onEdit : undefined} />
            <p style={{ fontSize: 11.5, color: "var(--mp-muted)", marginTop: 8 }}>
              {profile ? "Communication preferences are shown from the saved branch profile." : "Communication consent is not recorded in the member directory, so it is shown as unknown."}
            </p>
          </Group>
        </div>
      </div>
      <Group title="Membership history">
        <MembershipTable rows={memberships} />
      </Group>
    </>
  );
}
