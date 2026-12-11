import { ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { CrmScreen, crmStyles, EmptyState, ErrorText, SectionTitle } from "@/components/staff-crm/ui";
import { formatInr, istToday, S, useStaffJson } from "@/components/staff-dashboard/shared";
import { dayLabel, hoursLabel, istTime, StatusChip, type AttendanceDay, type SalaryRecord } from "@/components/staff-dashboard/studio";

export default function StaffAttendanceScreen() {
  const att = useStaffJson<{ days: AttendanceDay[]; approvedLeaves: string[] }>("/staff/self/attendance?days=31");
  const salary = useStaffJson<{ records: SalaryRecord[] }>("/staff/self/salary");
  const days = att.data?.days ?? [];
  const month = istToday().slice(0, 7);
  const monthDays = days.filter((d) => d.date.startsWith(month));
  const totalMin = monthDays.reduce((t, d) => t + d.workingMinutes, 0);
  const leaves = (att.data?.approvedLeaves ?? []).filter((d) => d.startsWith(month)).length;
  const records = salary.data?.records ?? [];

  return (
    <CrmScreen title="Attendance" subtitle="Your check-ins, hours and salary">
      <ScrollView contentContainerStyle={crmStyles.list}>
        <View style={styles.stats}>
          <Stat label="Days present" value={String(monthDays.length)} />
          <Stat label="Hours this month" value={hoursLabel(totalMin)} />
          <Stat label="Approved leave" value={String(leaves)} />
        </View>

        <SectionTitle>Daily log (last 31 days)</SectionTitle>
        {att.error ? <ErrorText>{att.error}</ErrorText> : null}
        {!att.loading && days.length === 0 ? (
          <EmptyState icon="clock" title="No check-ins recorded yet" body="Punches from the biometric device or the QR kiosk appear here." />
        ) : null}
        {days.map((d) => (
          <View key={d.date} style={crmStyles.rowCard}>
            <View style={styles.head}>
              <AppText weight="700" size={14} color={S.text}>
                {dayLabel(d.date)}
              </AppText>
              <StatusChip label={d.checkOut ? "Completed" : d.date === istToday() ? "Checked In" : "No check-out"} tone={d.checkOut ? "green" : d.date === istToday() ? "orange" : "grey"} />
            </View>
            <View style={styles.cells}>
              <Cell label="Check In" value={istTime(d.checkIn)} />
              <Cell label="Check Out" value={istTime(d.checkOut)} />
              <Cell label="Hours" value={hoursLabel(d.workingMinutes)} />
            </View>
            <AppText size={11} color={S.muted}>
              {d.punches} punch{d.punches === 1 ? "" : "es"} · {d.source}
            </AppText>
          </View>
        ))}

        <SectionTitle>My salary</SectionTitle>
        {salary.error ? <ErrorText>{salary.error}</ErrorText> : null}
        {!salary.loading && records.length === 0 ? (
          <EmptyState icon="credit-card" title="No salary records yet" body="Payroll entries added by HR will show here." />
        ) : null}
        {records.map((r) => (
          <View key={r.id} style={crmStyles.rowCard}>
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <AppText weight="700" size={14} color={S.text}>
                  {r.title}
                </AppText>
                <AppText size={11.5} color={S.muted}>
                  {r.entryDate ? dayLabel(r.entryDate) : new Date(r.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} · {r.module === "payroll" ? "Payroll" : "Salary"}
                </AppText>
              </View>
              <AppText weight="700" size={16} color={S.greenDeep}>
                {formatInr(r.amount)}
              </AppText>
            </View>
            {r.description ? (
              <AppText size={12.5} color={S.text}>
                {r.description}
              </AppText>
            ) : null}
            <StatusChip label={r.status.replace(/_/g, " ")} tone={/paid|closed|done|approved/i.test(r.status) ? "green" : "orange"} />
          </View>
        ))}
      </ScrollView>
    </CrmScreen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <AppText weight="700" size={17} color={S.greenDeep}>
        {value}
      </AppText>
      <AppText size={11} color={S.muted}>
        {label}
      </AppText>
    </View>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.cell}>
      <AppText size={11} color={S.muted}>
        {label}
      </AppText>
      <AppText weight="700" size={13.5} color={S.text}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: "row", gap: 8 },
  stat: { flex: 1, backgroundColor: S.card, borderRadius: 14, borderWidth: 1, borderColor: S.border, padding: 12, gap: 2 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cells: { flexDirection: "row", gap: 8 },
  cell: { flex: 1, backgroundColor: "#FFF8F2", borderRadius: 10, padding: 8, gap: 2 },
});
