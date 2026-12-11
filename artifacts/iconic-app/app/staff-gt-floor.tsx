import { Feather } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";

import { AppText } from "@/components/AppText";
import {
  CrmScreen,
  crmStyles,
  ErrorText,
  Field,
  PrimaryButton,
  SectionTitle,
} from "@/components/staff-crm/ui";
import { istClock } from "@/components/staff-dashboard/gt";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";
import { dayLabel, StatusChip } from "@/components/staff-dashboard/studio";
import { staffFetch } from "@/lib/staffSession";

type Item = { label: string; ok: boolean; issue: string };
type Check = {
  date: string;
  items: Item[];
  issues: number;
  notes: string;
  updatedAt: string;
};

/** Daily floor & equipment checklist — one per trainer per day (re-saving updates it). */
export default function StaffGtFloorScreen() {
  const data = useStaffJson<{
    today: string;
    items: string[];
    todayCheck: Check | null;
    history: Check[];
  }>("/staff/gt/floor-check");
  const [items, setItems] = useState<Item[]>([]);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => {
    if (!data.data) return;
    const prev = data.data.todayCheck?.items ?? [];
    setItems(
      data.data.items.map(
        (label) =>
          prev.find((p) => p.label === label) ?? { label, ok: true, issue: "" },
      ),
    );
    setNotes(data.data.todayCheck?.notes ?? "");
  }, [data.data]);

  const update = (i: number, patch: Partial<Item>) =>
    setItems((all) => all.map((it, k) => (k === i ? { ...it, ...patch } : it)));

  const save = async () => {
    setError("");
    setSaved("");
    const missing = items.find((i) => !i.ok && !i.issue.trim());
    if (missing)
      return setError(`Describe the problem with "${missing.label}".`);
    setBusy(true);
    try {
      const res = await staffFetch("/staff/gt/floor-check", {
        method: "PUT",
        body: JSON.stringify({
          items: items.map((i) => ({
            label: i.label,
            ok: i.ok,
            issue: i.ok ? "" : i.issue.trim(),
          })),
          notes: notes.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        issues?: number;
      };
      if (!res.ok) return setError(body.error ?? "Could not save the check.");
      setSaved(
        body.issues
          ? `Saved — ${body.issues} issue${body.issues === 1 ? "" : "s"} recorded.`
          : "Saved — everything OK today.",
      );
      void data.reload();
    } catch {
      setError("Network problem — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const tc = data.data?.todayCheck;
  const history = (data.data?.history ?? []).filter(
    (h) => h.date !== data.data?.today,
  );

  return (
    <CrmScreen
      title="Floor & Equipment Check"
      subtitle={
        tc ? `Done today at ${istClock(tc.updatedAt)}` : "Not done yet today"
      }
    >
      <ScrollView
        contentContainerStyle={crmStyles.list}
        keyboardShouldPersistTaps="handled"
      >
        {data.error ? <ErrorText>{data.error}</ErrorText> : null}
        <View style={crmStyles.rowCard}>
          <AppText size={12.5} color={S.muted}>
            Tap OK or Issue for each item. Describe any issue so it can be
            fixed.
          </AppText>
          {items.map((it, i) => (
            <View key={it.label} style={styles.item}>
              <View style={styles.itemRow}>
                <AppText
                  weight="600"
                  size={13.5}
                  color={S.text}
                  style={{ flex: 1 }}
                >
                  {it.label}
                </AppText>
                <Pressable
                  onPress={() => update(i, { ok: true })}
                  style={[styles.toggle, it.ok && styles.okOn]}
                  testID={`floor-ok-${i}`}
                >
                  <Feather
                    name="check"
                    size={13}
                    color={it.ok ? "#FFFFFF" : S.muted}
                  />
                  <AppText
                    weight="700"
                    size={12}
                    color={it.ok ? "#FFFFFF" : S.muted}
                  >
                    OK
                  </AppText>
                </Pressable>
                <Pressable
                  onPress={() => update(i, { ok: false })}
                  style={[styles.toggle, !it.ok && styles.issueOn]}
                  testID={`floor-issue-${i}`}
                >
                  <Feather
                    name="alert-triangle"
                    size={13}
                    color={!it.ok ? "#FFFFFF" : S.muted}
                  />
                  <AppText
                    weight="700"
                    size={12}
                    color={!it.ok ? "#FFFFFF" : S.muted}
                  >
                    Issue
                  </AppText>
                </Pressable>
              </View>
              {!it.ok ? (
                <TextInput
                  value={it.issue}
                  onChangeText={(v) => update(i, { issue: v })}
                  placeholder="What's wrong? e.g. Treadmill 2 belt slipping"
                  placeholderTextColor={S.muted}
                  maxLength={300}
                  style={styles.issueInput}
                  testID={`floor-issue-text-${i}`}
                />
              ) : null}
            </View>
          ))}
          <Field
            label="Other notes (optional)"
            value={notes}
            onChange={setNotes}
            multiline
            maxLength={1000}
          />
          {error ? <ErrorText>{error}</ErrorText> : null}
          {saved ? (
            <AppText weight="600" size={13} color={S.success}>
              {saved}
            </AppText>
          ) : null}
          <PrimaryButton
            label={tc ? "Update today's check" : "Submit today's check"}
            icon="check-circle"
            onPress={save}
            busy={busy}
            disabled={!items.length}
            testID="floor-save"
          />
        </View>

        {history.length ? <SectionTitle>Previous checks</SectionTitle> : null}
        {history.map((h) => (
          <View key={h.date} style={crmStyles.rowCard}>
            <View style={styles.itemRow}>
              <AppText
                weight="700"
                size={13.5}
                color={S.text}
                style={{ flex: 1 }}
              >
                {dayLabel(h.date)}
              </AppText>
              <StatusChip
                label={
                  h.issues
                    ? `${h.issues} issue${h.issues === 1 ? "" : "s"}`
                    : "All OK"
                }
                tone={h.issues ? "red" : "green"}
              />
            </View>
            {h.items
              .filter((i) => !i.ok)
              .map((i) => (
                <AppText key={i.label} size={12} color={S.muted}>
                  • {i.label}: {i.issue}
                </AppText>
              ))}
          </View>
        ))}
      </ScrollView>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  item: {
    gap: 6,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: S.border,
  },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: S.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  okOn: { backgroundColor: S.success, borderColor: S.success },
  issueOn: { backgroundColor: "#DC2626", borderColor: "#DC2626" },
  issueInput: {
    borderWidth: 1,
    borderColor: "#FCA5A5",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: S.text,
    backgroundColor: "#FFF7F7",
  },
});
