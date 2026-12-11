import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  ChipRow,
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  Field,
  FormModal,
  PrimaryButton,
  StatTile,
} from "@/components/staff-crm/ui";
import { categoryShort, errorOf, type FmTrainer } from "@/components/staff-dashboard/fm";
import { formatInr, S, useStaffJson } from "@/components/staff-dashboard/shared";
import { initials, StatusChip } from "@/components/staff-dashboard/studio";
import { staffFetch } from "@/lib/staffSession";

type View_ = "trainers" | "targets" | "performance";

/** Fitness Manager's trainer team: roster, monthly PT targets and performance. */
export default function StaffFmTrainersScreen() {
  const params = useLocalSearchParams<{ view?: string }>();
  const initial: View_ = params.view === "targets" || params.view === "performance" ? params.view : "trainers";
  const [view, setView] = useState<View_>(initial);
  const list = useStaffJson<{ month: string; rows: FmTrainer[] }>("/staff/fm/trainers");
  const [editing, setEditing] = useState<FmTrainer | null>(null);
  const [amount, setAmount] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const rows = list.data?.rows ?? [];
  const sorted =
    view === "performance"
      ? [...rows].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.salesInr - a.salesInr)
      : rows;
  const targetSum = rows.reduce((s, r) => s + (r.targetInr ?? 0), 0);
  const salesSum = rows.reduce((s, r) => s + r.salesInr, 0);
  const inToday = rows.filter((r) => r.checkedInToday).length;

  const save = async () => {
    if (!editing) return;
    setFormError("");
    const n = Number(amount.replace(/[^\d]/g, ""));
    if (!amount.trim() || !Number.isFinite(n)) return setFormError("Enter the monthly PT target in rupees.");
    setSaving(true);
    try {
      const res = await staffFetch(`/staff/fm/trainers/${editing.id}/target`, {
        method: "PUT",
        body: JSON.stringify({ targetInr: n }),
      });
      if (!res.ok) return setFormError(await errorOf(res, "Could not save the target."));
      setEditing(null);
      void list.reload();
    } catch {
      setFormError("Network problem — please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <CrmScreen
      title={view === "targets" ? "Team Targets" : view === "performance" ? "Team Performance" : "Trainers"}
      subtitle={list.data ? `${rows.length} trainers · ${list.data.month}` : "Your branch trainer team"}
    >
      <ScrollView contentContainerStyle={crmStyles.list}>
        <ChipRow<View_>
          value={view}
          onChange={setView}
          options={[
            { value: "trainers", label: "Trainers", count: rows.length },
            { value: "targets", label: "Targets" },
            { value: "performance", label: "Performance" },
          ]}
          testIDPrefix="fm-trainers-view"
        />
        <View style={styles.stats}>
          {view === "trainers" ? (
            <>
              <StatTile label="Trainers" value={rows.length} />
              <StatTile label="In today" value={inToday} tone="green" />
              <StatTile label="Active PT clients" value={rows.reduce((s, r) => s + r.activeClients, 0)} />
            </>
          ) : (
            <>
              <StatTile label="Team target" value={targetSum ? formatInr(targetSum) : "Not set"} />
              <StatTile label="Achieved" value={formatInr(salesSum)} tone="green" />
              <StatTile label="Progress" value={targetSum ? `${Math.round((salesSum / targetSum) * 100)}%` : "—"} tone="amber" />
            </>
          )}
        </View>
        {list.error ? <ErrorText>{list.error}</ErrorText> : null}
        {!list.loading && rows.length === 0 ? (
          <EmptyState icon="users" title="No trainers in your branch" body="PT, GT and GT/PT staff assigned to your branch appear here." />
        ) : null}
        {sorted.map((t, i) => (
          <View key={t.id} style={crmStyles.rowCard} testID={`fm-trainer-${t.id}`}>
            <View style={styles.head}>
              {view === "performance" ? (
                <AppText weight="700" size={14} color={S.muted} style={{ width: 20 }}>
                  {i + 1}
                </AppText>
              ) : null}
              <View style={styles.avatar}>
                <AppText weight="700" size={13} color={S.greenDeep}>
                  {initials(t.name)}
                </AppText>
              </View>
              <View style={{ flex: 1 }}>
                <AppText weight="700" size={14} color={S.text} numberOfLines={1}>
                  {t.name}
                </AppText>
                <AppText size={11.5} color={S.muted}>
                  {categoryShort(t.category)} trainer
                </AppText>
              </View>
              {view === "trainers" ? (
                <StatusChip label={t.checkedInToday ? "In today" : "Not in"} tone={t.checkedInToday ? "green" : "grey"} />
              ) : (
                <AppText weight="700" size={16} color={t.pct === null ? S.muted : t.pct >= 100 ? S.success : t.pct >= 70 ? S.amber : S.red}>
                  {t.pct === null ? "—" : `${t.pct}%`}
                </AppText>
              )}
            </View>

            {view !== "trainers" ? (
              <>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${Math.min(100, t.pct ?? 0)}%` }]} />
                </View>
                <AppText size={12} color={S.text}>
                  {formatInr(t.salesInr)} of {t.targetInr === null ? "no target" : formatInr(t.targetInr)}
                </AppText>
              </>
            ) : null}

            {view !== "targets" ? (
              <View style={styles.metrics}>
                <Metric label="Active clients" value={t.activeClients} />
                <Metric label="New this month" value={t.newClients} />
                <Metric label="PT sessions" value={t.sessions} />
                <Metric label="Assessments" value={t.assessments} />
                <Metric label="Member interactions" value={t.interactions} />
              </View>
            ) : (
              <PrimaryButton
                label={t.targetInr === null ? "Set target" : "Change target"}
                icon="target"
                small
                tone={t.targetInr === null ? "green" : "light"}
                onPress={() => { setAmount(t.targetInr ? String(t.targetInr) : ""); setFormError(""); setEditing(t); }}
                testID={`fm-set-target-${t.id}`}
              />
            )}

            {view === "trainers" && t.mobile ? (
              <Pressable onPress={() => void Linking.openURL(`tel:${t.mobile}`)} style={styles.call} testID={`fm-call-${t.id}`}>
                <Feather name="phone" size={13} color={S.green} />
                <AppText weight="700" size={12} color={S.green}>
                  Call {t.mobile}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        ))}
      </ScrollView>

      <FormModal
        visible={!!editing}
        title={editing ? `PT target · ${editing.name}` : "PT target"}
        onClose={() => setEditing(null)}
        footer={<PrimaryButton label="Save target" icon="check" busy={saving} onPress={() => void save()} testID="button-save-target" />}
      >
        <Field
          label={`Monthly PT revenue target (${list.data?.month ?? "this month"})`}
          required
          value={amount}
          onChange={setAmount}
          keyboardType="number-pad"
          placeholder="e.g. 100000"
          hint="Paid PT packages starting this month count toward it. The trainer is notified."
          testID="input-target"
        />
        {formError ? <ErrorText>{formError}</ErrorText> : null}
      </FormModal>
    </CrmScreen>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.metric}>
      <AppText weight="700" size={15} color={S.text}>
        {value}
      </AppText>
      <AppText size={10.5} color={S.muted} numberOfLines={2} style={{ textAlign: "center" }}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: "row", gap: 8 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  track: { height: 8, borderRadius: 4, backgroundColor: "#E5E7EB", overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4, backgroundColor: S.green },
  metrics: { flexDirection: "row", gap: 4 },
  metric: { flex: 1, alignItems: "center", gap: 2, backgroundColor: S.bg, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 2 },
  call: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
});
