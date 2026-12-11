import type { SavedSalesMemberProfile } from "@/lib/staffApi";
import { Group } from "./ProfileParts";

type Tab = "personal" | "professional" | "fitness";

type Props = {
  tab: Tab;
  profile: SavedSalesMemberProfile;
  onChange: (key: keyof SavedSalesMemberProfile, value: string | boolean | string[]) => void;
};

const controlClass =
  "mp-edit-input w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-[#ff6933] focus:ring-2 focus:ring-[#ff6933]/20";

function TextInput({
  label,
  value,
  onChange,
  type = "text",
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  multiline?: boolean;
}) {
  return (
    <label className="mp-edit-field">
      <span>{label}</span>
      {multiline ? (
        <textarea className={controlClass} value={value} onChange={(event) => onChange(event.target.value)} rows={3} />
      ) : (
        <input className={controlClass} type={type} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
    </label>
  );
}

function ProfileField({
  profile,
  field,
  label,
  onChange,
  type,
  multiline,
}: {
  profile: SavedSalesMemberProfile;
  field: keyof SavedSalesMemberProfile;
  label: string;
  onChange: Props["onChange"];
  type?: string;
  multiline?: boolean;
}) {
  const value = profile[field];
  if (typeof value !== "string") return null;
  return (
    <TextInput
      label={label}
      value={value}
      type={type}
      multiline={multiline}
      onChange={(next) => onChange(field, next)}
    />
  );
}

function Preference({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="mp-edit-preference">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function ProfileEditor({ tab, profile, onChange }: Props) {
  if (tab === "fitness") {
    return (
      <div className="space-y-2">
        <Group title="Fitness Profile">
          <div className="mp-edit-grid">
            <ProfileField profile={profile} field="heightCm" label="Height (cm)" onChange={onChange} type="number" />
            <ProfileField profile={profile} field="weightKg" label="Weight (kg)" onChange={onChange} type="number" />
            <ProfileField profile={profile} field="fitnessGoal" label="Fitness goal" onChange={onChange} />
            <ProfileField profile={profile} field="experienceLevel" label="Experience level" onChange={onChange} />
            <ProfileField profile={profile} field="activityLevel" label="Activity level" onChange={onChange} />
            <TextInput
              label="Injuries"
              value={profile.injuries.join("\n")}
              multiline
              onChange={(value) => onChange("injuries", value.split(/\n|,/).map((item) => item.trim()).filter(Boolean))}
            />
          </div>
        </Group>
        <Group title="Health Information">
          <div className="mp-edit-grid">
            <ProfileField profile={profile} field="medicalConditions" label="Medical conditions" onChange={onChange} multiline />
            <ProfileField profile={profile} field="movementLimitations" label="Movement limitations" onChange={onChange} multiline />
            <ProfileField profile={profile} field="fitnessNotes" label="Fitness notes" onChange={onChange} multiline />
          </div>
        </Group>
      </div>
    );
  }

  if (tab === "professional") {
    return (
      <div className="space-y-2">
        <Group title="Lead and member management">
          <div className="mp-edit-grid">
            <ProfileField profile={profile} field="leadSource" label="Lead source" onChange={onChange} />
            <ProfileField profile={profile} field="salesRep" label="Sales Rep" onChange={onChange} />
            <ProfileField profile={profile} field="memberManager" label="Member Manager" onChange={onChange} />
            <ProfileField profile={profile} field="generalTrainer" label="General Trainer" onChange={onChange} />
            <ProfileField profile={profile} field="personalTrainer" label="Personal Trainer" onChange={onChange} />
          </div>
        </Group>
        <Group title="Professional Information">
          <div className="mp-edit-grid">
            <ProfileField profile={profile} field="occupation" label="Occupation" onChange={onChange} />
            <ProfileField profile={profile} field="employer" label="Employer" onChange={onChange} />
            <ProfileField profile={profile} field="industry" label="Industry" onChange={onChange} />
            <ProfileField profile={profile} field="designation" label="Designation" onChange={onChange} />
            <ProfileField profile={profile} field="workEmail" label="Work email" onChange={onChange} type="email" />
            <ProfileField profile={profile} field="workPhone" label="Work phone" onChange={onChange} type="tel" />
            <ProfileField profile={profile} field="workAddress" label="Work address" onChange={onChange} multiline />
          </div>
        </Group>
        <Group title="IDs and billing">
          <div className="mp-edit-grid">
            <ProfileField profile={profile} field="membershipNumber" label="Membership number" onChange={onChange} />
            <ProfileField profile={profile} field="attendanceId" label="Attendance ID" onChange={onChange} />
            <ProfileField profile={profile} field="rfIdCard" label="RF ID card" onChange={onChange} />
            <ProfileField profile={profile} field="clubId" label="Club ID" onChange={onChange} />
            <ProfileField profile={profile} field="gstNo" label="GST No" onChange={onChange} />
            <ProfileField profile={profile} field="country" label="Country" onChange={onChange} />
            <ProfileField profile={profile} field="state" label="State" onChange={onChange} />
          </div>
        </Group>
      </div>
    );
  }

  return (
    <div className="mp-grid">
      <Group title="Personal Details">
        <div className="mp-edit-grid">
          <ProfileField profile={profile} field="name" label="Full name" onChange={onChange} />
          <ProfileField profile={profile} field="email" label="Email" onChange={onChange} type="email" />
          <ProfileField profile={profile} field="membershipNumber" label="Membership number" onChange={onChange} />
          <ProfileField profile={profile} field="countryCode" label="Country code" onChange={onChange} />
          <ProfileField profile={profile} field="gender" label="Gender" onChange={onChange} />
          <ProfileField profile={profile} field="dateOfBirth" label="Date of birth" onChange={onChange} type="date" />
          <ProfileField profile={profile} field="age" label="Age" onChange={onChange} type="number" />
          <ProfileField profile={profile} field="address" label="Address" onChange={onChange} multiline />
          <ProfileField profile={profile} field="locality" label="Locality" onChange={onChange} />
        </div>
        <div className="mp-edit-grid mp-edit-emergency">
          <ProfileField profile={profile} field="emergencyName" label="Emergency contact name" onChange={onChange} />
          <ProfileField profile={profile} field="emergencyCountryCode" label="Emergency country code" onChange={onChange} />
          <ProfileField profile={profile} field="emergencyNumber" label="Emergency contact number" onChange={onChange} type="tel" />
          <ProfileField profile={profile} field="emergencyRelationship" label="Relationship" onChange={onChange} />
        </div>
      </Group>
      <div className="space-y-2">
        <Group title="Professional Details">
          <div className="mp-edit-grid">
            <ProfileField profile={profile} field="leadSource" label="Lead source" onChange={onChange} />
            <ProfileField profile={profile} field="salesRep" label="Sales Rep" onChange={onChange} />
            <ProfileField profile={profile} field="memberManager" label="Member Manager" onChange={onChange} />
            <ProfileField profile={profile} field="generalTrainer" label="General Trainer" onChange={onChange} />
            <ProfileField profile={profile} field="personalTrainer" label="Personal Trainer" onChange={onChange} />
            <ProfileField profile={profile} field="attendanceId" label="Attendance ID" onChange={onChange} />
            <ProfileField profile={profile} field="rfIdCard" label="RF ID card" onChange={onChange} />
            <ProfileField profile={profile} field="clubId" label="Club ID" onChange={onChange} />
            <ProfileField profile={profile} field="gstNo" label="GST No" onChange={onChange} />
            <ProfileField profile={profile} field="country" label="Country" onChange={onChange} />
            <ProfileField profile={profile} field="state" label="State" onChange={onChange} />
          </div>
        </Group>
        <Group title="Communication Preferences">
          <div className="mp-edit-preferences">
            <Preference label="SMS" checked={profile.sms} onChange={(value) => onChange("sms", value)} />
            <Preference label="Email" checked={profile.mail} onChange={(value) => onChange("mail", value)} />
            <Preference label="Push notifications" checked={profile.pushNotification} onChange={(value) => onChange("pushNotification", value)} />
            <Preference label="WhatsApp" checked={profile.whatsapp} onChange={(value) => onChange("whatsapp", value)} />
          </div>
        </Group>
      </div>
    </div>
  );
}
