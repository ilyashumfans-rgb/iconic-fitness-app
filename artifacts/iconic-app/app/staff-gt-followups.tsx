import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";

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
import { istShortDate } from "@/components/staff-dashboard/gt";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";
import { StatusChip } from "@/components/staff-dashboard/studio";
import { staffFetch } from "@/lib/staffSession";

type FollowUp = {
  id: number;
  memberName: string;
  memberMobile: string;
  title: string;
  note: string;
  followUpDate: string;
  followUpDoneAt: string | null;
  followUpNote: string;
};

/** Follow-ups the GT scheduled while logging member assistance. */
export default function StaffGtFollowUpsScreen() {
  const router = useRouter();
  const list = useStaffJson<{ rows: FollowUp[]; today: string }>(
    "/staff/gt/follow-ups",
  );
  const [closing, setClosing] = useState<FollowUp | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const today = list.data?.today ?? "";
  const rows = list.data?.rows ?? [];
  const open = rows.filter((r) => !r.followUpDoneAt);
  const due = open.filter((r) => r.followUpDate <= today);
  const later = open.filter((r) => r.followUpDate > today);
  const done = rows.filter((r) => r.followUpDoneAt);

  const markDone = async () => {
    if (!closing) return;
    setBusy(true);
    setError("");
    try {
      const res = await staffFetch(`/staff/gt/follow-ups/${closing.id}/done`, {
        method: "POST",
        body: JSON.stringify({ note: note.trim() }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return setError(body.error ?? "Could not update.");
      setClosing(null);
      setNote("");
      void list.reload();
    } catch {
      setError("Network problem — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const card = (r: FollowUp) => (
    <View key={r.id} style={crmStyles.rowCard}>
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <AppText weight="700" size={14.5} color={S.text}>
            {r.memberName}
          </AppText>
          <AppText size={12} color={S.muted} numberOfLines={2}>
            {r.title}
            {r.note ? ` — ${r.note}` : ""}
          </AppText>
        </View>
        {r.followUpDoneAt ? (
          <StatusChip label="Done" tone="green" />
        ) : (
          <StatusChip
            label={
              r.followUpDate < today
                ? `Overdue · ${istShortDate(`${r.followUpDate}T12:00:00Z`)}`
                : r.followUpDate === today
                  ? "Today"
                  : istShortDate(`${r.followUpDate}T12:00:00Z`)
            }
            tone={
              r.followUpDate < today
                ? "red"
                : r.followUpDate === today
                  ? "orange"
                  : "grey"
            }
          />
        )}
      </View>
      {r.followUpDoneAt && r.followUpNote ? (
        <AppText size={12} color={S.muted}>
          Outcome: {r.followUpNote}
        </AppText>
      ) : null}
      {!r.followUpDoneAt ? (
        <View style={styles.actions}>
          {r.memberMobile ? (
            <Pressable
              onPress={() => void Linking.openURL(`tel:${r.memberMobile}`)}
              style={styles.callBtn}
              testID={`fu-call-${r.id}`}
            >
              <Feather name="phone" size={14} color={S.greenDeep} />
              <AppText weight="700" size={12.5} color={S.greenDeep}>
                Call
              </AppText>
            </Pressable>
          ) : null}
          <View style={{ flex: 1 }}>
            <PrimaryButton
              label="Mark done"
              icon="check"
              small
              onPress={() => setClosing(r)}
              testID={`fu-done-${r.id}`}
            />
          </View>
        </View>
      ) : null}
    </View>
  );

  return (
    <CrmScreen
      title="Member Follow-ups"
      subtitle={`${due.length} due now · ${later.length} upcoming`}
    >
      <ScrollView contentContainerStyle={crmStyles.list}>
        <PrimaryButton
          label="Log member & set a follow-up"
          icon="plus"
          tone="light"
          onPress={() => router.push("/staff-gt-assist")}
        />
        {list.error ? <ErrorText>{list.error}</ErrorText> : null}
        {!list.loading && rows.length === 0 ? (
          <EmptyState
            icon="phone-call"
            title="No follow-ups yet"
            body="When you log a member, choose a follow-up day and it will show up here."
          />
        ) : null}
        {due.length ? <SectionTitle>Due now</SectionTitle> : null}
        {due.map(card)}
        {later.length ? <SectionTitle>Upcoming</SectionTitle> : null}
        {later.map(card)}
        {done.length ? <SectionTitle>Done (last 14 days)</SectionTitle> : null}
        {done.map(card)}
      </ScrollView>
      <FormModal
        visible={!!closing}
        title={closing ? `Follow-up: ${closing.memberName}` : "Follow-up"}
        onClose={() => setClosing(null)}
        footer={
          <PrimaryButton
            label="Mark done"
            icon="check"
            onPress={markDone}
            busy={busy}
            testID="fu-confirm"
          />
        }
      >
        <Field
          label="What happened? (optional)"
          value={note}
          onChange={setNote}
          multiline
          maxLength={1000}
          placeholder="e.g. Member is back to training 4x a week"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
      </FormModal>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  actions: { flexDirection: "row", alignItems: "center", gap: 10 },
  callBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#FDD7B5",
    backgroundColor: S.greenSoft,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
});
