import { useRouter } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  CrmScreen,
  crmStyles,
  PrimaryButton,
  SectionTitle,
} from "@/components/staff-crm/ui";
import { ProgressBar } from "@/components/staff-dashboard/PerformanceCard";
import {
  formatInr,
  istToday,
  S,
  useStaffJson,
} from "@/components/staff-dashboard/shared";
import type { GtOverview } from "@/components/staff-dashboard/gt";
import {
  hoursLabel,
  Ring,
  useStaffMe,
  type AttendanceDay,
  type SelfOverview,
} from "@/components/staff-dashboard/studio";

type Appointment = {
  id: number;
  status: string;
  scheduledAt: string;
  completedAt: string | null;
};

/** One-page monthly scorecard built from the employee's own live data. */
export default function StaffMyPerformanceScreen() {
  const router = useRouter();
  const o = useStaffJson<SelfOverview>("/staff/self/overview");
  const att = useStaffJson<{ days: AttendanceDay[]; approvedLeaves: string[] }>(
    "/staff/self/attendance?days=31",
  );
  const tasks = useStaffJson<Appointment[]>("/staff/my-appointments");
  const { me } = useStaffMe();
  const isGt = me?.staffCategory === "general_trainer";
  const gt = useStaffJson<GtOverview>(isGt ? "/staff/gt/overview" : null);

  const month = istToday().slice(0, 7);
  const days = (att.data?.days ?? []).filter((d) => d.date.startsWith(month));
  const minutes = days.reduce((t, d) => t + d.workingMinutes, 0);
  const avg = days.length ? Math.round(minutes / days.length) : 0;
  const done = (tasks.data ?? []).filter(
    (t) =>
      t.status === "completed" && (t.completedAt ?? "").slice(0, 7) === month,
  ).length;
  const open = (tasks.data ?? []).filter(
    (t) => t.status === "pending" || t.status === "confirmed",
  ).length;
  const target = o.data?.target ?? null;

  return (
    <CrmScreen title="My Performance" subtitle="This month at a glance">
      <ScrollView contentContainerStyle={crmStyles.list}>
        {isGt ? (
          <View style={[crmStyles.rowCard, styles.hero]}>
            <View style={{ flex: 1, gap: 6 }}>
              <AppText size={12} color={S.muted}>
                Member interactions
              </AppText>
              <AppText weight="700" size={22} color={S.text}>
                {gt.data?.target.done ?? 0} / {gt.data?.target.goal ?? 100}
              </AppText>
              <AppText size={12} color={S.muted}>
                {gt.data
                  ? `${gt.data.reviews.avg ?? "—"}★ branch rating · ${gt.data.plans.thisWeek} plans this week`
                  : "Loading…"}
              </AppText>
              <ProgressBar pct={gt.data?.target.pct ?? 0} />
            </View>
            <Ring pct={gt.data ? gt.data.target.pct : null} />
          </View>
        ) : (
          <View style={[crmStyles.rowCard, styles.hero]}>
            <View style={{ flex: 1, gap: 6 }}>
              <AppText size={12} color={S.muted}>
                Sales achieved
              </AppText>
              <AppText weight="700" size={22} color={S.text}>
                {formatInr(
                  target?.achievedInr ?? o.data?.earnings.monthInr ?? 0,
                )}
              </AppText>
              <AppText size={12} color={S.muted}>
                {target?.targetInr
                  ? `Target ${formatInr(target.targetInr)}`
                  : "No target set this month"}
              </AppText>
              <ProgressBar pct={target?.achievementPct ?? 0} />
            </View>
            <Ring pct={target?.targetInr ? target.achievementPct : null} />
          </View>
        )}

        <SectionTitle>Scorecard</SectionTitle>
        <View style={styles.grid}>
          <Metric label="Days present" value={String(days.length)} />
          <Metric label="Avg. hours / day" value={hoursLabel(avg)} />
          <Metric label="Tasks completed" value={String(done)} />
          <Metric label="Tasks open" value={String(open)} />
          {isGt ? (
            <Metric
              label="Members assisted today"
              value={String(gt.data?.assisted.today ?? 0)}
            />
          ) : (
            <Metric
              label="Incentive earned"
              value={formatInr(o.data?.earnings.incentiveInr ?? null)}
            />
          )}
          <Metric
            label="Approved leave"
            value={String(
              (att.data?.approvedLeaves ?? []).filter((d) =>
                d.startsWith(month),
              ).length,
            )}
          />
        </View>
        <PrimaryButton
          label={isGt ? "Trainer target details" : "Target & incentive details"}
          icon="target"
          tone="light"
          onPress={() =>
            router.push(isGt ? "/staff-gt-target" : "/staff-performance")
          }
        />
      </ScrollView>
    </CrmScreen>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metric}>
      <AppText weight="700" size={18} color={S.greenDeep}>
        {value}
      </AppText>
      <AppText size={11.5} color={S.muted}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: "row", alignItems: "center", gap: 14 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  metric: {
    width: "48%",
    flexGrow: 1,
    backgroundColor: S.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: S.border,
    padding: 14,
    gap: 2,
  },
});
