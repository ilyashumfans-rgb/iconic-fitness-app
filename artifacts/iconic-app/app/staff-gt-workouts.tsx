import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  Field,
  FormModal,
  PrimaryButton,
  SearchBox,
  SectionTitle,
} from "@/components/staff-crm/ui";
import { Chips } from "@/components/staff-dashboard/GtChips";
import { istShortDate } from "@/components/staff-dashboard/gt";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";
import { staffFetch } from "@/lib/staffSession";

type Plan = {
  id: number;
  memberName: string;
  memberMobile: string;
  title: string;
  goal: string;
  weeks: number;
  exercises: string;
  updatedAt: string;
};

const GOALS = [
  "Fat loss",
  "Muscle gain",
  "Strength",
  "General fitness",
  "Mobility",
];
const TEMPLATES: Record<string, string> = {
  "Full body":
    "Squat 3x12\nPush-ups 3x12\nLat pulldown 3x12\nLunges 3x10 each leg\nPlank 3x40s",
  "Push / Pull / Legs":
    "Day 1 Push: Bench press 4x10, Shoulder press 3x12, Triceps pushdown 3x12\nDay 2 Pull: Lat pulldown 4x10, Seated row 3x12, Biceps curl 3x12\nDay 3 Legs: Squat 4x10, Leg press 3x12, Calf raise 3x15",
  "Cardio & core":
    "Treadmill brisk walk 20 min\nCycling 10 min\nCrunches 3x15\nLeg raises 3x12\nPlank 3x45s",
};
const EMPTY = {
  memberName: "",
  memberMobile: "",
  title: "",
  goal: "",
  weeks: "4",
  exercises: "",
};

/** Workout plans the GT writes for members; every save counts as a plan update. */
export default function StaffGtWorkoutsScreen() {
  const list = useStaffJson<{ rows: Plan[] }>("/staff/gt/workout-plans");
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = (k: keyof typeof EMPTY) => (v: string) =>
    setForm((f) => ({ ...f, [k]: v }));
  const openNew = () => {
    setForm(EMPTY);
    setError("");
    setEditing("new");
  };
  const openEdit = (p: Plan) => {
    setForm({
      memberName: p.memberName,
      memberMobile: p.memberMobile,
      title: p.title,
      goal: p.goal,
      weeks: String(p.weeks),
      exercises: p.exercises,
    });
    setError("");
    setEditing(p.id);
  };

  const save = async () => {
    setError("");
    const weeks = Number(form.weeks);
    if (form.memberName.trim().length < 2)
      return setError("Enter the member's name.");
    if (form.memberMobile && form.memberMobile.replace(/\D/g, "").length !== 10)
      return setError("Mobile number must be 10 digits.");
    if (form.title.trim().length < 2) return setError("Give the plan a name.");
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52)
      return setError("Weeks must be 1–52.");
    if (form.exercises.trim().length < 3)
      return setError("Add the exercises (one per line).");
    setBusy(true);
    try {
      const res = await staffFetch(
        editing === "new"
          ? "/staff/gt/workout-plans"
          : `/staff/gt/workout-plans/${editing}`,
        {
          method: editing === "new" ? "POST" : "PUT",
          body: JSON.stringify({
            ...form,
            weeks,
            memberName: form.memberName.trim(),
            title: form.title.trim(),
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return setError(body.error ?? "Could not save the plan.");
      setEditing(null);
      void list.reload();
    } catch {
      setError("Network problem — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const term = q.trim().toLowerCase();
  const rows = (list.data?.rows ?? []).filter(
    (p) =>
      !term ||
      `${p.memberName} ${p.memberMobile} ${p.title}`
        .toLowerCase()
        .includes(term),
  );

  return (
    <CrmScreen
      title="Workout Plans"
      subtitle={`${list.data?.rows.length ?? 0} plans written by you`}
    >
      <ScrollView
        contentContainerStyle={crmStyles.list}
        keyboardShouldPersistTaps="handled"
      >
        <PrimaryButton
          label="Create workout plan"
          icon="plus"
          onPress={openNew}
          testID="gt-plan-new"
        />
        <SearchBox
          value={q}
          onChange={setQ}
          placeholder="Search member or plan"
        />
        {list.error ? <ErrorText>{list.error}</ErrorText> : null}
        {!list.loading && rows.length === 0 ? (
          <EmptyState
            icon="file-text"
            title={term ? "No matching plans" : "No plans yet"}
            body={
              term
                ? undefined
                : "Create a plan for a member — tap it later to update it."
            }
          />
        ) : null}
        {rows.map((p) => (
          <Pressable
            key={p.id}
            onPress={() => openEdit(p)}
            style={crmStyles.rowCard}
            testID={`gt-plan-${p.id}`}
          >
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <AppText weight="700" size={14.5} color={S.text}>
                  {p.title}
                </AppText>
                <AppText size={12} color={S.muted}>
                  {p.memberName}
                  {p.goal ? ` · ${p.goal}` : ""} · {p.weeks} week
                  {p.weeks === 1 ? "" : "s"}
                </AppText>
              </View>
              <AppText size={11} color={S.muted}>
                Updated {istShortDate(p.updatedAt)}
              </AppText>
            </View>
            <AppText size={12.5} color={S.text} numberOfLines={3}>
              {p.exercises}
            </AppText>
            <AppText weight="700" size={12} color={S.green}>
              Tap to update
            </AppText>
          </Pressable>
        ))}
      </ScrollView>
      <FormModal
        visible={editing !== null}
        title={editing === "new" ? "New workout plan" : "Update workout plan"}
        onClose={() => setEditing(null)}
        footer={
          <PrimaryButton
            label="Save plan"
            icon="check"
            onPress={save}
            busy={busy}
            testID="gt-plan-save"
          />
        }
      >
        <Field
          label="Member name"
          value={form.memberName}
          onChange={set("memberName")}
          required
          maxLength={120}
          testID="gt-plan-member"
        />
        <Field
          label="Mobile (optional)"
          value={form.memberMobile}
          onChange={set("memberMobile")}
          keyboardType="phone-pad"
          maxLength={10}
        />
        <Field
          label="Plan name"
          value={form.title}
          onChange={set("title")}
          required
          maxLength={120}
          placeholder="e.g. Strength Plan"
          testID="gt-plan-title"
        />
        <SectionTitle>Goal</SectionTitle>
        <Chips
          options={GOALS.map((g) => ({ key: g, label: g }))}
          value={form.goal}
          onChange={set("goal")}
        />
        <Field
          label="Duration (weeks)"
          value={form.weeks}
          onChange={set("weeks")}
          keyboardType="number-pad"
          maxLength={2}
          required
        />
        <SectionTitle>Start from a template</SectionTitle>
        <Chips
          options={Object.keys(TEMPLATES).map((t) => ({ key: t, label: t }))}
          value=""
          onChange={(t) => set("exercises")(TEMPLATES[t] ?? "")}
        />
        <Field
          label="Exercises (one per line)"
          value={form.exercises}
          onChange={set("exercises")}
          multiline
          maxLength={4000}
          required
          testID="gt-plan-exercises"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
      </FormModal>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
});
