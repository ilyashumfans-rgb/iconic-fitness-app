import { Feather } from "@expo/vector-icons";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  Field,
  FormModal,
  PrimaryButton,
  SectionTitle,
} from "@/components/staff-crm/ui";
import { Chips } from "@/components/staff-dashboard/GtChips";
import {
  GT_KIND,
  istClock,
  istShortDate,
  type GtInteraction,
} from "@/components/staff-dashboard/gt";
import { istToday, S, useStaffJson } from "@/components/staff-dashboard/shared";
import { staffFetch } from "@/lib/staffSession";

const QUICK = [
  "Guided workout",
  "Machine demo",
  "Form correction",
  "Stretching & mobility",
  "Diet tip",
  "New member orientation",
];
const KINDS = [
  { value: "assist", label: "Member assisted" },
  { value: "assessment", label: "Fitness assessment" },
  { value: "bca", label: "BCA / body analysis" },
] as const;
const FOLLOW = [
  { days: 0, label: "No follow-up" },
  { days: 1, label: "Tomorrow" },
  { days: 3, label: "In 3 days" },
  { days: 7, label: "In 7 days" },
];

function addDays(days: number): string {
  const d = new Date(`${istToday()}T12:00:00Z`);
  return new Date(d.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** GT member-assistance log: record every member you help; optional follow-up date. */
export default function StaffGtAssistScreen() {
  const list = useStaffJson<{ rows: GtInteraction[] }>(
    "/staff/gt/interactions?days=30",
  );
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<(typeof KINDS)[number]["value"]>("assist");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [follow, setFollow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const reset = () => {
    setKind("assist");
    setName("");
    setMobile("");
    setTitle("");
    setNote("");
    setFollow(0);
    setError("");
  };

  const save = async () => {
    setError("");
    if (name.trim().length < 2) return setError("Enter the member's name.");
    if (mobile && mobile.replace(/\D/g, "").length !== 10)
      return setError("Mobile number must be 10 digits.");
    if (title.trim().length < 2)
      return setError("Pick or type what you helped with.");
    setBusy(true);
    try {
      const res = await staffFetch("/staff/gt/interactions", {
        method: "POST",
        body: JSON.stringify({
          kind,
          memberName: name.trim(),
          memberMobile: mobile,
          title: title.trim(),
          note: note.trim(),
          followUpDate: follow ? addDays(follow) : null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return setError(body.error ?? "Could not save.");
      setOpen(false);
      reset();
      void list.reload();
    } catch {
      setError("Network problem — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const rows = (list.data?.rows ?? []).filter((r) => r.kind !== "floor_check");
  const today = istToday();
  const todayCount = rows.filter(
    (r) =>
      istToday(new Date(r.createdAt)) === today && r.kind !== "workout_plan",
  ).length;

  return (
    <CrmScreen
      title="Member Assistance"
      subtitle={`${todayCount} member${todayCount === 1 ? "" : "s"} assisted today`}
    >
      <ScrollView contentContainerStyle={crmStyles.list}>
        <PrimaryButton
          label="Log a member I helped"
          icon="plus"
          onPress={() => setOpen(true)}
          testID="gt-assist-new"
        />
        <SectionTitle>Last 30 days</SectionTitle>
        {list.error ? <ErrorText>{list.error}</ErrorText> : null}
        {!list.loading && rows.length === 0 ? (
          <EmptyState
            icon="users"
            title="No members logged yet"
            body="Every member you help counts towards your monthly target."
          />
        ) : null}
        {rows.map((r) => (
          <View key={r.id} style={[crmStyles.rowCard, styles.row]}>
            <View style={styles.icon}>
              <Feather
                name={GT_KIND[r.kind]?.icon ?? "activity"}
                size={16}
                color={S.green}
              />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText
                weight="700"
                size={13.5}
                color={S.text}
                numberOfLines={1}
              >
                {r.memberName || GT_KIND[r.kind]?.label}
              </AppText>
              <AppText size={12} color={S.muted} numberOfLines={2}>
                {r.title}
                {r.note ? ` — ${r.note}` : ""}
              </AppText>
              {r.followUpDate && !r.followUpDoneAt ? (
                <AppText size={11.5} weight="600" color={S.greenDeep}>
                  Follow-up on {istShortDate(`${r.followUpDate}T12:00:00Z`)}
                </AppText>
              ) : null}
            </View>
            <AppText size={11} color={S.muted}>
              {istToday(new Date(r.createdAt)) === today
                ? istClock(r.createdAt)
                : istShortDate(r.createdAt)}
            </AppText>
          </View>
        ))}
      </ScrollView>

      <FormModal
        visible={open}
        title="Log member assistance"
        onClose={() => setOpen(false)}
        footer={
          <PrimaryButton
            label="Save"
            icon="check"
            onPress={save}
            busy={busy}
            testID="gt-assist-save"
          />
        }
      >
        <SectionTitle>Type</SectionTitle>
        <Chips
          options={KINDS.map((k) => ({ key: k.value, label: k.label }))}
          value={kind}
          onChange={(v) => setKind(v as typeof kind)}
        />
        <Field
          label="Member name"
          value={name}
          onChange={setName}
          required
          maxLength={120}
          testID="gt-assist-name"
        />
        <Field
          label="Mobile (optional)"
          value={mobile}
          onChange={setMobile}
          keyboardType="phone-pad"
          maxLength={10}
          testID="gt-assist-mobile"
        />
        <SectionTitle>What did you help with?</SectionTitle>
        <Chips
          options={QUICK.map((q) => ({ key: q, label: q }))}
          value={title}
          onChange={setTitle}
        />
        <Field
          label="Or type it"
          value={title}
          onChange={setTitle}
          maxLength={160}
          testID="gt-assist-title"
        />
        <Field
          label="Notes (optional)"
          value={note}
          onChange={setNote}
          multiline
          maxLength={1000}
        />
        <SectionTitle>Follow up with this member?</SectionTitle>
        <Chips
          options={FOLLOW.map((f) => ({ key: String(f.days), label: f.label }))}
          value={String(follow)}
          onChange={(v) => setFollow(Number(v))}
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
      </FormModal>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
