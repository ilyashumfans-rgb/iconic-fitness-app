import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { MemberBillRow } from "@/components/staff/MemberBillsPanel";
import type { SavedSalesMemberProfile } from "@/lib/staffApi";

type Props = {
  row: MemberBillRow | null;
  profile: SavedSalesMemberProfile | null;
  onClose: () => void;
};

type Field = readonly [label: string, value: unknown];

function displayValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "—";
  if (typeof value === "string") return value.trim() || "—";
  if (value === null || value === undefined) return "—";
  return String(value);
}

function ProfileSection({ title, fields }: { title: string; fields: Field[] }) {
  return (
    <section className="space-y-2">
      <h3 className="border-b border-zinc-200 pb-1 text-sm font-semibold text-zinc-700">{title}</h3>
      <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-zinc-500">{label}</dt>
            <dd className="break-words text-sm text-zinc-900">{displayValue(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function BilledMemberProfileDialog({ row, profile, onClose }: Props) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto bg-white text-zinc-900">
        <DialogTitle>{profile?.name || row?.memberName || "Member profile"}</DialogTitle>
        <DialogDescription>
          {row?.gymName || "Branch"} · {profile?.mobile || row?.mobile}
        </DialogDescription>

        {row && profile ? (
          <div className="space-y-6">
            {profile.serviceCard && (
              <ProfileSection
                title="Membership"
                fields={[
                  ["Plan", profile.serviceCard.packageName],
                  ["Service", profile.serviceCard.serviceName],
                  ["Amount", `₹${profile.serviceCard.amountInr.toLocaleString("en-IN")}`],
                  ["Duration", profile.serviceCard.duration],
                  ["Start date", profile.serviceCard.startDate],
                ]}
              />
            )}
            <ProfileSection
              title="Personal information"
              fields={[
                ["Name", profile.name],
                ["Mobile", profile.mobile],
                ["Email", profile.email],
                ["Gender", profile.gender],
                ["Date of birth", profile.dateOfBirth],
                ["Age", profile.age],
                ["Address", profile.address],
                ["Locality", profile.locality],
                ["Country", profile.country],
                ["State", profile.state],
                ["Emergency contact", profile.emergencyName],
                ["Emergency number", `${profile.emergencyCountryCode} ${profile.emergencyNumber}`],
                ["Emergency relationship", profile.emergencyRelationship],
              ]}
            />
            <ProfileSection
              title="Professional information"
              fields={[
                ["Lead source", profile.leadSource],
                ["Sales representative", profile.salesRep],
                ["Member manager", profile.memberManager],
                ["General trainer", profile.generalTrainer],
                ["Personal trainer", profile.personalTrainer],
                ["Occupation", profile.occupation],
                ["Employer", profile.employer],
                ["Industry", profile.industry],
                ["Designation", profile.designation],
                ["Work email", profile.workEmail],
                ["Work phone", profile.workPhone],
                ["Work address", profile.workAddress],
                ["Attendance ID", profile.attendanceId],
                ["RF ID card", profile.rfIdCard],
                ["Club ID", profile.clubId],
                ["GST number", profile.gstNo],
              ]}
            />
            <ProfileSection
              title="Fitness information"
              fields={[
                ["Height", profile.heightCm ? `${profile.heightCm} cm` : ""],
                ["Weight", profile.weightKg ? `${profile.weightKg} kg` : ""],
                ["Fitness goal", profile.fitnessGoal],
                ["Experience", profile.experienceLevel],
                ["Activity level", profile.activityLevel],
                ["Medical conditions", profile.medicalConditions],
                ["Movement limitations", profile.movementLimitations],
                ["Injuries", profile.injuries],
                ["Fitness notes", profile.fitnessNotes],
              ]}
            />
            <ProfileSection
              title="Communication preferences"
              fields={[
                ["SMS", profile.sms],
                ["Email", profile.mail],
                ["Push notifications", profile.pushNotification],
                ["WhatsApp", profile.whatsapp],
              ]}
            />
          </div>
        ) : row ? (
          <ProfileSection
            title="Member and purchase details"
            fields={[
              ["Member", row.memberName],
              ["Mobile", row.mobile],
              ["Branch", row.gymName],
              ["Service", row.services],
              ["Purchase date", row.invoiceDate],
              ["Paid", `₹${row.paidInr.toLocaleString("en-IN")}`],
            ]}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
