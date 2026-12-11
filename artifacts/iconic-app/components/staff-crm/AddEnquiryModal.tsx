import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { AppText } from "@/components/AppText";
import { S } from "@/components/staff-dashboard/shared";
import {
  enquiriesApi,
  istDay,
  istLocalToIso,
  randomId,
  shiftDay,
  type EnquiryDuplicate,
  type EnquiryInput,
  type EnquiryOptions,
} from "@/lib/staffCrm";

import { ChipRow, confirmAsk, crmStyles, ErrorText, Field, FormModal, PrimaryButton, SectionTitle, SelectField } from "./ui";

const SERVICES = ["Membership", "Personal Training", "Group Classes", "Other"];
const SOURCES = ["Walk-in", "Website", "Referral", "Social Media", "Other"];
const TYPES = ["Walk-in", "Phone", "Online", "Referral"];
const TRIALS = [
  { value: "none", label: "No Trial" },
  { value: "appointment", label: "Trial Appointment" },
  { value: "class", label: "Trial Class" },
  { value: "session", label: "Trial Session" },
];

type Draft = {
  gymId: string;
  name: string;
  countryCode: string;
  phone: string;
  email: string;
  gender: "" | "male" | "female";
  locality: string;
  trialType: EnquiryInput["trialType"];
  enquiryDate: string;
  serviceName: string;
  source: string;
  enquiryType: string;
  assignee: string;
  followUpDay: string;
  followUpTime: string;
  callTag: "" | "cold" | "warm" | "hot";
  message: string;
};

function defaultFollowUpTime(): string {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const nextHour = ist.getUTCHours() + 1;
  if (nextHour >= 9 && nextHour <= 21) return `${String(nextHour).padStart(2, "0")}:00`;
  return "10:00";
}

function autoFormatDate(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}

function autoFormatTime(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

const blank = (): Draft => ({
  gymId: "",
  name: "",
  countryCode: "+91",
  phone: "",
  email: "",
  gender: "",
  locality: "",
  trialType: "none",
  enquiryDate: istDay(),
  serviceName: "",
  source: "",
  enquiryType: "",
  assignee: "",
  followUpDay: istDay(),
  followUpTime: defaultFollowUpTime(),
  callTag: "",
  message: "",
});

function validate(d: Draft, multiBranch: boolean): string | null {
  const name = d.name.trim();
  if (name.length < 2 || name.length > 120) return "Name: enter 2–120 characters.";
  if (!/^\+\d{1,4}$/.test(d.countryCode)) return "Country code is invalid.";
  const digits = d.phone.replace(/\D/g, "");
  if (d.countryCode === "+91" ? digits.length !== 10 : digits.length < 7 || digits.length > 15)
    return d.countryCode === "+91" ? "Enter a 10-digit mobile number." : "Mobile: enter 7–15 digits.";
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) return "Enter a valid email.";
  if (!d.gender) return "Select gender.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.enquiryDate)) return "Enquiry date must be YYYY-MM-DD.";
  if (!d.serviceName) return "Select a service.";
  if (!d.source) return "Select a source.";
  if (!d.enquiryType) return "Select the enquiry type.";
  if (multiBranch && !d.gymId) return "Select a branch.";
  const hasFollowUp = !!(d.followUpDay.trim() || d.followUpTime.trim());
  if (hasFollowUp && !istLocalToIso(`${d.followUpDay} ${d.followUpTime}`)) return "Follow-up needs a valid date (YYYY-MM-DD) and time (HH:MM).";
  if (hasFollowUp && !d.assignee) return "Select staff for the follow-up.";
  if (d.message.length > 250) return "Message: max 250 characters.";
  return null;
}

export function AddEnquiryModal({
  visible,
  onClose,
  onSaved,
  options,
}: {
  visible: boolean;
  onClose: () => void;
  onSaved: (id: number) => void;
  options: EnquiryOptions | null;
}) {
  const [d, setD] = useState<Draft>(blank);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dupes, setDupes] = useState<EnquiryDuplicate[]>([]);
  const requestId = useRef(randomId());

  useEffect(() => {
    if (!visible) return;
    const b = blank();
    if (options?.staff.length === 1) b.assignee = options.staff[0]!.value;
    setD(b);
    setError(null);
    setDupes([]);
    requestId.current = randomId();
  }, [visible, options]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((cur) => ({ ...cur, [k]: v }));
  const branches = options?.branches ?? [];
  const multi = branches.length > 1;

  const buildInput = (): EnquiryInput | null => {
    const gymId = Number(d.gymId || branches[0]?.id);
    if (!gymId) {
      setError("No branch is assigned to your account.");
      return null;
    }
    const hasFollowUp = !!(d.followUpDay.trim() || d.followUpTime.trim());
    return {
      requestId: requestId.current,
      gymId,
      name: d.name.trim(),
      countryCode: d.countryCode,
      phone: d.phone.replace(/\D/g, ""),
      email: d.email.trim(),
      gender: d.gender as "male" | "female",
      locality: d.locality.trim(),
      enquiryDate: d.enquiryDate,
      serviceName: d.serviceName,
      source: d.source,
      enquiryType: d.enquiryType,
      trialType: d.trialType,
      assignee: d.assignee || null,
      followUpAt: hasFollowUp ? istLocalToIso(`${d.followUpDay} ${d.followUpTime}`) : null,
      callTag: d.callTag || null,
      message: d.message.trim(),
    };
  };

  const save = async (duplicateConfirmed = false) => {
    if (saving) return;
    const problem = validate(d, multi);
    if (problem) return setError(problem);
    const input = buildInput();
    if (!input) return;
    setError(null);
    setSaving(true);
    try {
      if (!duplicateConfirmed) {
        const matches = await enquiriesApi.duplicates({
          gymId: input.gymId,
          countryCode: input.countryCode,
          phone: input.phone,
          email: input.email,
        });
        if (matches.length > 0) {
          setDupes(matches);
          setSaving(false);
          const list = matches
            .slice(0, 3)
            .map((m) => `#${m.id} ${m.name} · ${m.phone} · ${m.status}`)
            .join("\n");
          const ok = await confirmAsk("Possible duplicate enquiry", `${list}\n\nSave this enquiry anyway?`, "Save anyway");
          if (ok) await save(true);
          return;
        }
      }
      const res = await enquiriesApi.create({ ...input, ...(duplicateConfirmed ? { duplicateConfirmed: true } : {}) });
      if (!res || typeof res.id !== "number") throw new Error("The server did not confirm the enquiry. Retry to check.");
      onSaved(res.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the enquiry.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      visible={visible}
      title="Add enquiry"
      onClose={onClose}
      footer={
        <>
          <View style={crmStyles.col}>
            <PrimaryButton tone="light" label="Cancel" onPress={onClose} />
          </View>
          <View style={crmStyles.col}>
            <PrimaryButton label="Save enquiry" icon="check" busy={saving} onPress={() => void save()} testID="button-save-enquiry" />
          </View>
        </>
      }
    >
      <SectionTitle>Contact</SectionTitle>
      {multi ? (
        <SelectField
          label="Branch"
          required
          value={d.gymId}
          onChange={(v) => set("gymId", v)}
          options={branches.map((b) => ({ value: String(b.id), label: b.name.trim() }))}
        />
      ) : branches[0] ? (
        <AppText size={13} color={S.muted}>
          Branch: {branches[0].name.trim()}
        </AppText>
      ) : null}
      <Field label="Full name" required value={d.name} onChange={(v) => set("name", v)} maxLength={120} testID="input-enquiry-name" />
      <View style={crmStyles.twoCol}>
        <View style={{ width: 84 }}>
          <Field label="Code" required value={d.countryCode} onChange={(v) => set("countryCode", v)} maxLength={5} keyboardType="phone-pad" />
        </View>
        <View style={crmStyles.col}>
          <Field label="Mobile" required value={d.phone} onChange={(v) => set("phone", v.replace(/[^\d]/g, ""))} keyboardType="number-pad" maxLength={15} testID="input-enquiry-phone" />
        </View>
      </View>
      <Field label="Email" value={d.email} onChange={(v) => set("email", v)} keyboardType="email-address" maxLength={254} />
      <View style={{ gap: 6 }}>
        <AppText weight="600" size={12} color={S.muted}>
          Gender <AppText size={12} color={S.red}>*</AppText>
        </AppText>
        <ChipRow
          value={d.gender || ("none" as const)}
          onChange={(v) => set("gender", v === "none" ? "" : (v as "male" | "female"))}
          options={[
            { value: "male", label: "Male" },
            { value: "female", label: "Female" },
          ]}
        />
      </View>
      <Field label="Locality" value={d.locality} onChange={(v) => set("locality", v)} maxLength={200} />

      <SectionTitle>Enquiry</SectionTitle>
      <Field label="Enquiry date (YYYY-MM-DD)" required value={d.enquiryDate} onChange={(v) => set("enquiryDate", v)} maxLength={10} />
      <SelectField label="Service" required value={d.serviceName} onChange={(v) => set("serviceName", v)} options={SERVICES.map((s) => ({ value: s, label: s }))} />
      <SelectField label="Source" required value={d.source} onChange={(v) => set("source", v)} options={SOURCES.map((s) => ({ value: s, label: s }))} />
      <SelectField label="Enquiry type" required value={d.enquiryType} onChange={(v) => set("enquiryType", v)} options={TYPES.map((s) => ({ value: s, label: s }))} />
      <SelectField label="Trial" value={d.trialType} onChange={(v) => set("trialType", v as Draft["trialType"])} options={TRIALS} />
      <View style={{ gap: 6 }}>
        <AppText weight="600" size={12} color={S.muted}>
          Call tag
        </AppText>
        <ChipRow
          value={d.callTag || ("none" as const)}
          onChange={(v) => set("callTag", v === "none" ? "" : (v as Draft["callTag"]))}
          testIDPrefix="call-tag"
          options={[
            { value: "none", label: "None", color: "#475569", tint: "#FFFFFF", borderColor: "#CBD5E1" },
            { value: "cold", label: "Cold", color: "#2563EB", tint: "#EFF6FF", borderColor: "#93C5FD" },
            { value: "warm", label: "Warm", color: "#EA580C", tint: "#FFF7ED", borderColor: "#FDBA74" },
            { value: "hot", label: "Hot", color: "#DC2626", tint: "#FEF2F2", borderColor: "#FCA5A5" },
          ]}
        />
      </View>

      <SectionTitle>Follow-up</SectionTitle>
      <SelectField
        label="Staff name"
        value={d.assignee}
        onChange={(v) => set("assignee", v)}
        options={[{ value: "", label: "Not assigned" }, ...(options?.staff ?? []).map((s) => ({ value: s.value, label: s.name }))]}
      />
      <ChipRow
        value={
          !d.followUpDay
            ? "clear"
            : d.followUpDay === istDay()
              ? "today"
              : d.followUpDay === shiftDay(istDay(), 1)
                ? "tomorrow"
                : d.followUpDay === shiftDay(istDay(), 3)
                  ? "plus3"
                  : d.followUpDay === shiftDay(istDay(), 7)
                    ? "plus7"
                    : "custom"
        }
        onChange={(v) => {
          if (v === "clear") {
            setD((cur) => ({ ...cur, followUpDay: "", followUpTime: "" }));
            return;
          }
          const offset = v === "today" ? 0 : v === "tomorrow" ? 1 : v === "plus3" ? 3 : 7;
          setD((cur) => ({
            ...cur,
            followUpDay: shiftDay(istDay(), offset),
            followUpTime: cur.followUpTime || defaultFollowUpTime(),
          }));
        }}
        testIDPrefix="followup-quick"
        options={[
          { value: "today", label: "Today" },
          { value: "tomorrow", label: "Tomorrow" },
          { value: "plus3", label: "+3 days" },
          { value: "plus7", label: "+7 days" },
          { value: "clear", label: "No follow-up", color: "#64748B", tint: "#F8FAFC", borderColor: "#CBD5E1" },
        ]}
      />
      <View style={crmStyles.twoCol}>
        <View style={crmStyles.col}>
          <Field
            label="Follow-up date"
            placeholder="YYYY-MM-DD"
            value={d.followUpDay}
            onChange={(v) => set("followUpDay", autoFormatDate(v))}
            keyboardType="number-pad"
            maxLength={10}
          />
        </View>
        <View style={crmStyles.col}>
          <Field
            label="Time"
            placeholder="HH:MM"
            value={d.followUpTime}
            onChange={(v) => set("followUpTime", autoFormatTime(v))}
            keyboardType="number-pad"
            maxLength={5}
          />
        </View>
      </View>
      <Field label="Message" value={d.message} onChange={(v) => set("message", v)} multiline maxLength={250} hint={`${d.message.length}/250`} />
      {dupes.length > 0 ? (
        <AppText size={12} color={S.amber}>
          {dupes.length} possible duplicate{dupes.length === 1 ? "" : "s"} found for this number.
        </AppText>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </FormModal>
  );
}
