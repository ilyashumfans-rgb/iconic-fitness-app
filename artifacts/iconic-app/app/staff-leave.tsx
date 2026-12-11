import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { CrmScreen, crmStyles, EmptyState, ErrorText, Field, PrimaryButton, SectionTitle } from "@/components/staff-crm/ui";
import { istToday, S, useStaffJson } from "@/components/staff-dashboard/shared";
import { dayLabel, StatusChip } from "@/components/staff-dashboard/studio";
import { staffFetch } from "@/lib/staffSession";

type LeaveRequest = {
  id: number;
  leaveDate: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  reviewerNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

const DAYS_AHEAD = 45;

function nextDates(): string[] {
  const start = new Date(`${istToday()}T12:00:00Z`);
  return Array.from({ length: DAYS_AHEAD }, (_, i) => new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10));
}

export default function StaffLeaveScreen() {
  const list = useStaffJson<{ requests: LeaveRequest[] }>("/staff/leaves/mine");
  const dates = useMemo(nextDates, []);
  const [date, setDate] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const taken = useMemo(
    () => new Set((list.data?.requests ?? []).filter((r) => r.status !== "rejected").map((r) => r.leaveDate.slice(0, 10))),
    [list.data],
  );

  const submit = async () => {
    setError("");
    setDone("");
    if (!date) return setError("Choose the leave date.");
    if (reason.trim().length < 3) return setError("Write a short reason (at least 3 characters).");
    setBusy(true);
    try {
      const res = await staffFetch("/staff/leaves", { method: "POST", body: JSON.stringify({ leaveDate: date, reason: reason.trim() }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "Leave request could not be submitted.");
        return;
      }
      setDone(`Leave request for ${dayLabel(date)} sent to HR for approval. You'll get a notification once it's reviewed.`);
      setDate(null);
      setReason("");
      void list.reload();
    } catch {
      setError("Network problem — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const requests = list.data?.requests ?? [];

  return (
    <CrmScreen title="Apply Leave" subtitle="Leave is confirmed only after HR / Admin approval">
      <ScrollView contentContainerStyle={crmStyles.list} keyboardShouldPersistTaps="handled">
        <View style={crmStyles.rowCard}>
          <SectionTitle>Select date</SectionTitle>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {dates.map((d) => {
              const active = d === date;
              const blocked = taken.has(d);
              const dt = new Date(`${d}T12:00:00Z`);
              return (
                <Pressable
                  key={d}
                  disabled={blocked}
                  onPress={() => setDate(d)}
                  style={[styles.dateChip, active && styles.dateActive, blocked && { opacity: 0.35 }]}
                  testID={`leave-date-${d}`}
                >
                  <AppText size={11} color={active ? "#FFFFFF" : S.muted}>
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()]}
                  </AppText>
                  <AppText weight="700" size={18} color={active ? "#FFFFFF" : S.text}>
                    {dt.getUTCDate()}
                  </AppText>
                  <AppText size={10.5} color={active ? "#FFFFFF" : S.muted}>
                    {["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][dt.getUTCMonth()]}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
          <Field label="Reason" value={reason} onChange={setReason} placeholder="e.g. Family function, medical appointment" multiline maxLength={500} required testID="leave-reason" />
          {error ? <ErrorText>{error}</ErrorText> : null}
          {done ? (
            <AppText size={13} color={S.success} weight="600">
              {done}
            </AppText>
          ) : null}
          <PrimaryButton label="Submit for approval" icon="send" onPress={submit} busy={busy} testID="leave-submit" />
        </View>

        <SectionTitle>My leave requests</SectionTitle>
        {list.error ? <ErrorText>{list.error}</ErrorText> : null}
        {!list.loading && requests.length === 0 ? <EmptyState icon="calendar" title="No leave requests yet" /> : null}
        {requests.map((r) => (
          <View key={r.id} style={crmStyles.rowCard}>
            <View style={styles.rowHead}>
              <AppText weight="700" size={14.5} color={S.text}>
                {dayLabel(r.leaveDate.slice(0, 10))}
              </AppText>
              <StatusChip
                label={r.status === "pending" ? "Waiting for approval" : r.status === "approved" ? "Approved" : "Rejected"}
                tone={r.status === "pending" ? "orange" : r.status === "approved" ? "green" : "red"}
              />
            </View>
            <AppText size={13} color={S.text}>
              {r.reason}
            </AppText>
            {r.reviewerNote ? (
              <AppText size={12} color={S.muted}>
                HR note: {r.reviewerNote}
              </AppText>
            ) : null}
          </View>
        ))}
      </ScrollView>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  dateChip: {
    width: 58,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: S.border,
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  dateActive: { backgroundColor: S.green, borderColor: S.green },
  rowHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
});
