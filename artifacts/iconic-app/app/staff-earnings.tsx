import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { CrmScreen, crmStyles, EmptyState, ErrorText, PrimaryButton, SectionTitle } from "@/components/staff-crm/ui";
import { formatInr, S, useStaffJson } from "@/components/staff-dashboard/shared";
import { dayLabel, MiniBars, type SalaryRecord, type SelfOverview } from "@/components/staff-dashboard/studio";

export default function StaffEarningsScreen() {
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const o = useStaffJson<SelfOverview>("/staff/self/overview");
  const salary = useStaffJson<{ records: SalaryRecord[] }>("/staff/self/salary");
  const e = o.data?.earnings;
  const daily = [...(e?.daily ?? [])].reverse();
  const latestSalary = salary.data?.records.find((r) => r.amount !== null) ?? null;

  return (
    <CrmScreen title={focus === "incentives" ? "Incentives" : "Daily Earnings"} subtitle="Your sales, incentive and salary">
      <ScrollView contentContainerStyle={crmStyles.list}>
        {o.error ? <ErrorText>{o.error}</ErrorText> : null}
        <View style={styles.row}>
          <Big label="Today" value={formatInr(e?.todayInr ?? 0)} />
          <Big label="This month" value={formatInr(e?.monthInr ?? 0)} />
        </View>
        <View style={styles.row}>
          <Big label="Incentive earned" value={formatInr(e?.incentiveInr ?? null)} tone />
          <Big label="Latest salary" value={formatInr(latestSalary?.amount ?? null)} />
        </View>
        <View style={crmStyles.rowCard}>
          <AppText weight="700" size={13} color={S.text}>
            Sales by day this month
          </AppText>
          <MiniBars values={(e?.daily ?? []).map((d) => d.amountInr)} height={70} />
        </View>
        {o.data?.target ? (
          <PrimaryButton label="See target & incentive slabs" icon="target" tone="light" onPress={() => router.push("/staff-performance")} />
        ) : null}

        <SectionTitle>Daily earnings</SectionTitle>
        {!o.loading && daily.length === 0 ? <EmptyState icon="credit-card" title="No sales credited this month yet" /> : null}
        {daily.map((d) => (
          <View key={d.date} style={[crmStyles.rowCard, styles.line]}>
            <AppText weight="600" size={14} color={S.text}>
              {dayLabel(d.date)}
            </AppText>
            <AppText weight="700" size={15} color={S.greenDeep}>
              {formatInr(d.amountInr)}
            </AppText>
          </View>
        ))}
        <AppText size={11.5} color={S.muted}>
          Earnings count paid memberships you billed at the desk and online purchases credited to you. Incentive follows the admin's slab rules on GST-exclusive sales.
        </AppText>
      </ScrollView>
    </CrmScreen>
  );
}

function Big({ label, value, tone }: { label: string; value: string; tone?: boolean }) {
  return (
    <View style={[styles.big, tone && { backgroundColor: S.greenSoft, borderColor: S.greenSoft }]}>
      <AppText size={12} color={S.muted}>
        {label}
      </AppText>
      <AppText weight="700" size={20} color={tone ? S.greenDeep : S.text}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 10 },
  big: { flex: 1, backgroundColor: S.card, borderRadius: 14, borderWidth: 1, borderColor: S.border, padding: 14, gap: 4 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
});
