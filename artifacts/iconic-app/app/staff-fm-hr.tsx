import { Feather } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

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
  SectionTitle,
  StatTile,
} from "@/components/staff-crm/ui";
import { categoryShort, errorOf, shortDate } from "@/components/staff-dashboard/fm";
import { istToday, S, useStaffJson, type FeatherName } from "@/components/staff-dashboard/shared";
import { istTime, StatusChip } from "@/components/staff-dashboard/studio";
import { staffFetch } from "@/lib/staffSession";

type Tab = "hub" | "leaves" | "attendance";
type Leave = {
  id: number;
  staffId: number;
  staffName: string;
  category: string;
  leaveDate: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  reviewerNote: string | null;
};
type AttRow = { id: number; name: string; category: string; checkIn: string | null; checkOut: string | null; onLeave: boolean };

const MY_HR: { key: string; icon: FeatherName; label: string; body: string; href: Href }[] = [
  { key: "leave", icon: "calendar", label: "Apply for leave", body: "Request a day off and track approval", href: "/staff-leave" },
  { key: "salary", icon: "credit-card", label: "Salary & incentives", body: "Your pay, incentives and earnings", href: "/staff-earnings" },
  { key: "attendance", icon: "clock", label: "My attendance", body: "Check-in, check-out and working hours", href: "/staff-attendance" },
  { key: "performance", icon: "bar-chart-2", label: "My performance", body: "Your scorecard and targets", href: "/staff-my-performance" },
  { key: "profile", icon: "user", label: "My profile & documents", body: "Personal details, bank and ID", href: "/staff-my-profile" },
];

/** HR hub for Fitness Managers: own HR self-service plus team leave approvals and attendance. */
export default function StaffFmHrScreen() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("hub");
  const [date, setDate] = useState(istToday());
  const leaves = useStaffJson<{ rows: Leave[] }>("/staff/fm/hr/leaves");
  const att = useStaffJson<{ date: string; rows: AttRow[] }>(`/staff/fm/hr/attendance?date=${date}`);
  const [leaveFilter, setLeaveFilter] = useState<"pending" | "reviewed">("pending");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [rejecting, setRejecting] = useState<Leave | null>(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");

  const allLeaves = leaves.data?.rows ?? [];
  const pending = allLeaves.filter((l) => l.status === "pending");
  const reviewed = allLeaves.filter((l) => l.status !== "pending");
  const attRows = att.data?.rows ?? [];
  const present = attRows.filter((r) => r.checkIn).length;
  const onLeave = attRows.filter((r) => r.onLeave).length;

  const review = async (l: Leave, status: "approved" | "rejected", reviewerNote = "") => {
    setBusyId(l.id);
    setError("");
    try {
      const res = await staffFetch(`/staff/fm/hr/leaves/${l.id}/review`, {
        method: "POST",
        body: JSON.stringify({ status, reviewerNote }),
      });
      if (!res.ok) {
        const msg = await errorOf(res, "Could not update this leave request.");
        if (status === "rejected") setNoteError(msg);
        else setError(msg);
        return false;
      }
      void leaves.reload();
      void att.reload();
      return true;
    } catch {
      setError("Network problem — please try again.");
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const shiftDate = (days: number) => {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    const next = d.toISOString().slice(0, 10);
    if (next <= istToday()) setDate(next);
  };

  return (
    <CrmScreen title="HR" subtitle="Your HR and your trainer team">
      <ScrollView contentContainerStyle={crmStyles.list}>
        <ChipRow<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: "hub", label: "HR home" },
            { value: "leaves", label: "Leave approvals", count: pending.length },
            { value: "attendance", label: "Team attendance" },
          ]}
          testIDPrefix="fm-hr-tab"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}

        {tab === "hub" ? (
          <>
            <SectionTitle>My HR</SectionTitle>
            {MY_HR.map((m) => (
              <Link key={m.key} icon={m.icon} label={m.label} body={m.body} onPress={() => router.push(m.href)} testID={`fm-hr-${m.key}`} />
            ))}
            <SectionTitle>Team HR</SectionTitle>
            <Link
              icon="check-circle"
              label="Leave approvals"
              body={pending.length ? `${pending.length} request${pending.length === 1 ? "" : "s"} waiting for you` : "No pending requests"}
              badge={pending.length}
              onPress={() => setTab("leaves")}
              testID="fm-hr-team-leaves"
            />
            <Link
              icon="users"
              label="Team attendance"
              body={att.data && date === istToday() ? `${present} of ${attRows.length} trainers in today` : "Who is in, late or on leave"}
              onPress={() => setTab("attendance")}
              testID="fm-hr-team-attendance"
            />
            <Link icon="clipboard" label="Team tasks" body="Assign, follow up and approve work" onPress={() => router.push("/staff-fm-tasks")} testID="fm-hr-team-tasks" />
            <Link icon="target" label="Targets & performance" body="Set PT targets and compare trainers" onPress={() => router.push({ pathname: "/staff-fm-trainers", params: { view: "targets" } })} testID="fm-hr-team-targets" />
            <Link icon="book" label="Staff directory" body="Contacts for your branch team" onPress={() => router.push("/staff-team")} testID="fm-hr-directory" />
            <AppText size={11.5} color={S.muted}>
              Team salaries stay with HR & Finance. You see only your own pay.
            </AppText>
          </>
        ) : null}

        {tab === "leaves" ? (
          <>
            <ChipRow
              value={leaveFilter}
              onChange={setLeaveFilter}
              options={[
                { value: "pending", label: "Pending", count: pending.length },
                { value: "reviewed", label: "Reviewed" },
              ]}
              testIDPrefix="fm-leave-filter"
            />
            {leaves.error ? <ErrorText>{leaves.error}</ErrorText> : null}
            {!leaves.loading && (leaveFilter === "pending" ? pending : reviewed).length === 0 ? (
              <EmptyState icon="calendar" title={leaveFilter === "pending" ? "No pending leave requests" : "No reviewed requests yet"} body="Leave requests from your trainer team appear here." />
            ) : null}
            {(leaveFilter === "pending" ? pending : reviewed).map((l) => (
              <View key={l.id} style={crmStyles.rowCard} testID={`fm-leave-${l.id}`}>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" size={14} color={S.text}>
                      {l.staffName}
                    </AppText>
                    <AppText size={11.5} color={S.muted}>
                      {categoryShort(l.category)} · {shortDate(l.leaveDate)}
                    </AppText>
                  </View>
                  <StatusChip
                    label={l.status === "pending" ? "Pending" : l.status === "approved" ? "Approved" : "Rejected"}
                    tone={l.status === "pending" ? "orange" : l.status === "approved" ? "green" : "red"}
                  />
                </View>
                {l.reason ? (
                  <AppText size={13} color={S.text}>
                    {l.reason}
                  </AppText>
                ) : null}
                {l.reviewerNote ? (
                  <AppText size={12} color={S.muted}>
                    Note: {l.reviewerNote}
                  </AppText>
                ) : null}
                {l.status === "pending" ? (
                  <View style={styles.row}>
                    <PrimaryButton label="Approve" icon="check" small busy={busyId === l.id} onPress={() => void review(l, "approved")} testID={`fm-leave-approve-${l.id}`} />
                    <PrimaryButton label="Reject" icon="x" small tone="red" onPress={() => { setNote(""); setNoteError(""); setRejecting(l); }} testID={`fm-leave-reject-${l.id}`} />
                  </View>
                ) : null}
              </View>
            ))}
          </>
        ) : null}

        {tab === "attendance" ? (
          <>
            <View style={[crmStyles.rowCard, styles.row]}>
              <Pressable onPress={() => shiftDate(-1)} hitSlop={10} testID="fm-att-prev">
                <Feather name="chevron-left" size={20} color={S.text} />
              </Pressable>
              <AppText weight="700" size={14} color={S.text} style={{ flex: 1, textAlign: "center" }}>
                {date === istToday() ? "Today" : shortDate(date)}
              </AppText>
              <Pressable onPress={() => shiftDate(1)} hitSlop={10} disabled={date >= istToday()} testID="fm-att-next">
                <Feather name="chevron-right" size={20} color={date >= istToday() ? S.border : S.text} />
              </Pressable>
            </View>
            <View style={styles.row}>
              <StatTile label="Present" value={present} tone="green" />
              <StatTile label="On leave" value={onLeave} tone="amber" />
              <StatTile label="Absent" value={attRows.filter((r) => !r.checkIn && !r.onLeave).length} tone="red" />
            </View>
            {att.error ? <ErrorText>{att.error}</ErrorText> : null}
            {!att.loading && attRows.length === 0 ? <EmptyState icon="users" title="No trainers in your branch" body="" /> : null}
            {attRows.map((r) => (
              <View key={r.id} style={[crmStyles.rowCard, styles.row]}>
                <View style={{ flex: 1 }}>
                  <AppText weight="700" size={13.5} color={S.text}>
                    {r.name}
                  </AppText>
                  <AppText size={11.5} color={S.muted}>
                    {categoryShort(r.category)}
                    {r.checkIn ? ` · In ${istTime(r.checkIn)}` : ""}
                    {r.checkOut ? ` · Out ${istTime(r.checkOut)}` : ""}
                  </AppText>
                </View>
                <StatusChip
                  label={r.checkIn ? (r.checkOut ? "Left" : "Present") : r.onLeave ? "On leave" : "Absent"}
                  tone={r.checkIn ? (r.checkOut ? "blue" : "green") : r.onLeave ? "orange" : "red"}
                />
              </View>
            ))}
          </>
        ) : null}
      </ScrollView>

      <FormModal
        visible={!!rejecting}
        title={rejecting ? `Reject leave · ${rejecting.staffName}` : "Reject leave"}
        onClose={() => setRejecting(null)}
        footer={
          <PrimaryButton
            label="Reject request"
            tone="red"
            icon="x"
            busy={!!rejecting && busyId === rejecting.id}
            onPress={async () => {
              if (!rejecting) return;
              setNoteError("");
              if (note.trim().length < 3) return setNoteError("Add a short reason for the trainer.");
              if (await review(rejecting, "rejected", note.trim())) setRejecting(null);
            }}
            testID="button-confirm-reject"
          />
        }
      >
        <Field label="Reason" required value={note} onChange={setNote} multiline maxLength={500} testID="input-reject-note" />
        {noteError ? <ErrorText>{noteError}</ErrorText> : null}
      </FormModal>
    </CrmScreen>
  );
}

function Link({
  icon,
  label,
  body,
  badge,
  onPress,
  testID,
}: {
  icon: FeatherName;
  label: string;
  body: string;
  badge?: number;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable onPress={onPress} style={[crmStyles.rowCard, styles.row]} testID={testID}>
      <View style={styles.icon}>
        <Feather name={icon} size={18} color={S.green} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText weight="700" size={14} color={S.text}>
          {label}
        </AppText>
        <AppText size={12} color={S.muted}>
          {body}
        </AppText>
      </View>
      {badge ? (
        <View style={styles.badge}>
          <AppText weight="700" size={11} color="#FFFFFF">
            {badge}
          </AppText>
        </View>
      ) : null}
      <Feather name="chevron-right" size={18} color={S.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  badge: { minWidth: 22, height: 22, borderRadius: 11, backgroundColor: S.red, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
});
