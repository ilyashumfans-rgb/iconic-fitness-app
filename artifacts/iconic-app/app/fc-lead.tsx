import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";
import { ActivityCard } from "@/components/fc/ActivityCard";
import { ActivityForm, LeadForm } from "@/components/fc/forms";
import { fmtDateKey, KINDS, sourceLabel, stageOf, STAGES, useFcJson, type Activity, type Lead } from "@/components/fc/shared";
import { ChipRow, EmptyState, ErrorText, FORCE_LIGHT, PrimaryButton } from "@/components/staff-crm/ui";
import { formatInr, S } from "@/components/staff-dashboard/shared";
import { ThemeContext } from "@/hooks/useTheme";
import { fcSend } from "@/lib/fcSession";

const WEB_TOP = Platform.OS === "web" ? 52 : 0;
const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

export default function FcLeadScreen() {
  return (
    <ThemeContext.Provider value={FORCE_LIGHT}>
      <FcLead />
    </ThemeContext.Provider>
  );
}

const confirm = (title: string, body: string): Promise<boolean> =>
  Platform.OS === "web"
    ? Promise.resolve(typeof window !== "undefined" && window.confirm(`${title}\n\n${body}`))
    : new Promise((resolve) =>
        Alert.alert(title, body, [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Delete", style: "destructive", onPress: () => resolve(true) },
        ]),
      );

function FcLead() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useFcJson<{ lead: Lead; activities: Activity[] }>(id ? `/fc/leads/${id}` : null);
  const [editing, setEditing] = useState(false);
  const [newKind, setNewKind] = useState<string | null>(null);
  const [editAct, setEditAct] = useState<Activity | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lead = q.data?.lead;
  const acts = q.data?.activities ?? [];

  const setStage = async (stage: string) => {
    if (!lead || stage === lead.stage) return;
    setBusy(true);
    setErr(null);
    try {
      await fcSend(`/fc/leads/${lead.id}`, "PATCH", { stage });
      await q.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!lead || !(await confirm("Delete lead?", `${lead.name} and all logged activity will be deleted.`))) return;
    try {
      await fcSend(`/fc/leads/${lead.id}`, "DELETE");
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not delete.");
    }
  };

  const removeAct = async (a: Activity) => {
    if (!(await confirm("Delete activity?", a.title))) return;
    try {
      await fcSend(`/fc/activities/${a.id}`, "DELETE");
      await q.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not delete.");
    }
  };

  const markDone = async (a: Activity) => {
    try {
      await fcSend(`/fc/activities/${a.id}`, "PATCH", { status: a.kind === "proposal" ? "sent" : "completed" });
      await q.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update.");
    }
  };

  const st = lead ? stageOf(lead.stage) : null;
  return (
    <View style={{ flex: 1, backgroundColor: S.bg }}>
      <View style={[styles.top, { paddingTop: Math.max(insets.top, WEB_TOP) + 6 }]}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/fc-home"))} hitSlop={10} style={styles.iconBtn} testID="fc-lead-back">
          <Feather name="arrow-left" size={20} color={S.text} />
        </Pressable>
        <AppText weight="700" size={18} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
          {lead?.name ?? "Lead"}
        </AppText>
        {lead ? (
          <>
            <Pressable onPress={() => setEditing(true)} hitSlop={8} style={styles.iconBtn} testID="fc-lead-edit">
              <Feather name="edit-2" size={18} color={S.text} />
            </Pressable>
            <Pressable onPress={() => void remove()} hitSlop={8} style={styles.iconBtn} testID="fc-lead-delete">
              <Feather name="trash-2" size={18} color={S.red} />
            </Pressable>
          </>
        ) : null}
      </View>
      <ScrollView
        contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 30 }}
        refreshControl={<RefreshControl refreshing={q.loading && !!q.data} onRefresh={() => void q.reload()} />}
      >
        <ErrorText>{q.error ?? err}</ErrorText>
        {!lead ? (
          <AppText color={S.muted}>{q.loading ? "Loading…" : "—"}</AppText>
        ) : (
          <>
            <View style={styles.card}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <AppText weight="700" size={16} color={S.text} style={{ flex: 1 }}>
                  {lead.company || lead.name}
                </AppText>
                {st ? (
                  <View style={[styles.pill, { backgroundColor: `${st.color}1A` }]}>
                    <AppText weight="700" size={11} color={st.color}>
                      {st.label}
                    </AppText>
                  </View>
                ) : null}
              </View>
              <Info label="Contact" value={lead.name} />
              <Info label="Mobile" value={lead.mobile || "—"} />
              <Info label="Email" value={lead.email || "—"} />
              <Info label="City" value={lead.city || "—"} />
              <Info label="Proposed location" value={lead.proposedLocation || "—"} />
              <Info label="Investment budget" value={formatInr(lead.investmentBudget)} />
              <Info label="Deal value" value={formatInr(lead.dealValue)} />
              <Info label="Source" value={sourceLabel(lead.source)} />
              <Info label="Next follow-up" value={fmtDateKey(lead.nextFollowUp)} />
              {lead.stage === "lost" && lead.lostReason ? <Info label="Reason lost" value={lead.lostReason} /> : null}
              {lead.notes ? <Info label="Notes" value={lead.notes} /> : null}
              {lead.mobile ? (
                <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
                  <View style={{ flex: 1 }}>
                    <PrimaryButton small tone="light" icon="phone" label="Call" onPress={() => void Linking.openURL(`tel:${lead.mobile.replace(/[^\d+]/g, "")}`)} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <PrimaryButton
                      small
                      tone="light"
                      icon="message-circle"
                      label="WhatsApp"
                      onPress={() => {
                        const d = lead.mobile.replace(/\D/g, "");
                        void Linking.openURL(`https://wa.me/${d.length === 10 ? `91${d}` : d}`);
                      }}
                    />
                  </View>
                </View>
              ) : null}
            </View>

            <View style={styles.card}>
              <AppText weight="700" size={14} color={S.text}>
                Pipeline stage
              </AppText>
              <ChipRow
                value={lead.stage}
                onChange={(v) => (busy ? undefined : void setStage(v))}
                options={STAGES.map((s) => ({ value: s.value, label: s.label, color: s.color }))}
                testIDPrefix="fc-lead-stage"
              />
            </View>

            <View style={styles.card}>
              <AppText weight="700" size={14} color={S.text}>
                Log activity
              </AppText>
              <View style={styles.quick}>
                {(["meeting", "call", "presentation", "proposal", "site_visit", "business_case", "message", "note"] as const).map((k) => (
                  <Pressable key={k} onPress={() => setNewKind(k)} style={styles.quickBtn} testID={`fc-log-${k}`}>
                    <Feather name={KINDS[k].icon} size={18} color={S.green} />
                    <AppText size={11} weight="600" color={S.text} style={{ textAlign: "center" }}>
                      {KINDS[k].label.replace(" / assessment", "").replace(" / offer", "").replace(" / email", "")}
                    </AppText>
                  </Pressable>
                ))}
              </View>
            </View>

            <AppText weight="700" size={15} color={S.text}>
              Timeline ({acts.length})
            </AppText>
            {acts.length === 0 ? (
              <EmptyState icon="clock" title="No activity yet" body="Log the first meeting, call or presentation above." />
            ) : (
              acts.map((a) => <ActivityCard key={a.id} a={a} onEdit={() => setEditAct(a)} onDelete={() => void removeAct(a)} onDone={() => void markDone(a)} />)
            )}
          </>
        )}
      </ScrollView>
      {lead ? (
        <>
          <LeadForm visible={editing} lead={lead} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void q.reload(); }} />
          <ActivityForm
            visible={!!newKind || !!editAct}
            kind={newKind ?? undefined}
            leadId={lead.id}
            activity={editAct}
            onClose={() => { setNewKind(null); setEditAct(null); }}
            onSaved={() => { setNewKind(null); setEditAct(null); void q.reload(); }}
          />
        </>
      ) : null}
    </View>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: "row", gap: 10 }}>
      <AppText size={12.5} color={S.muted} style={{ width: 128 }}>
        {label}
      </AppText>
      <AppText size={13} weight="600" color={S.text} style={{ flex: 1 }}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 8, backgroundColor: S.card, borderBottomWidth: 1, borderBottomColor: S.border },
  iconBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: S.bg },
  card: { backgroundColor: S.card, borderRadius: 16, borderWidth: 1, borderColor: S.border, padding: 13, gap: 6 },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
  quick: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quickBtn: { width: "23%", flexGrow: 1, alignItems: "center", gap: 4, paddingVertical: 10, borderRadius: 12, backgroundColor: S.greenSoft },
  actIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  dataBox: { backgroundColor: S.bg, borderRadius: 10, padding: 9, gap: 3 },
  link: { flexDirection: "row", alignItems: "center", gap: 4 },
});
