import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";
import { monthLabel, ProgressBar, SLAB_LABEL, type SalesTargetData } from "@/components/staff-dashboard/PerformanceCard";
import { Card, CardHeader, formatInr, Pill, S, useStaffJson } from "@/components/staff-dashboard/shared";
import { ThemeContext } from "@/hooks/useTheme";
import type { PtSummary } from "@/lib/staffPt";
import { clearStaffProfile, staffFetch, type StaffProfile } from "@/lib/staffSession";

const FORCE_LIGHT = { mode: "light" as const, scheme: "light" as const, setMode: () => {}, toggle: () => {} };

type Me = StaffProfile & { gymId?: number | null };

export default function StaffPerformanceScreen() {
  return (
    <ThemeContext.Provider value={FORCE_LIGHT}>
      <Content />
    </ThemeContext.Provider>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <AppText size={13.5} color={S.muted}>
        {label}
      </AppText>
      <AppText size={strong ? 16 : 14} weight={strong ? "700" : "600"} color={strong ? S.greenDeep : S.text}>
        {value}
      </AppText>
    </View>
  );
}

function Content() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await staffFetch("/staff/me");
        if (cancelled) return;
        if (res.status === 401 || res.status === 403) {
          await clearStaffProfile();
          router.replace("/staff-login");
          return;
        }
        if (res.ok) setMe((await res.json()) as Me);
      } catch {
        // Keep the spinner state; a retry happens on next visit.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const perms = me?.permissions ?? [];
  const sales = useStaffJson<SalesTargetData>(me && perms.includes("sales.target") && me.gymId != null ? "/staff/sales-target" : null);
  const pt = useStaffJson<PtSummary>(me && perms.includes("pt.manage") ? "/staff/pt/summary" : null);

  const loading = !me || sales.loading || pt.loading;
  const nothing = !!me && !sales.loading && !pt.loading && !sales.data && !pt.data;

  return (
    <View style={{ flex: 1, backgroundColor: S.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: Math.max(insets.top, 44) + 8,
          paddingBottom: Math.max(insets.bottom, 16) + 24,
          paddingHorizontal: 14,
          gap: 12,
        }}
      >
        <Pressable onPress={() => router.back()} style={styles.back} testID="performance-back">
          <Feather name="arrow-left" size={20} color={S.text} />
          <AppText weight="700" size={19} color={S.text}>
            Performance
          </AppText>
        </Pressable>

        {loading && !sales.data && !pt.data ? <ActivityIndicator color={S.green} /> : null}
        {nothing ? (
          <Card>
            <AppText size={14} color={S.muted}>
              No performance data is switched on for your account yet. Ask an admin to turn on Sales target & incentive or the Trainer workspace.
            </AppText>
          </Card>
        ) : null}

        {sales.data ? (
          <Card>
            <CardHeader icon="target" title={`Membership sales · ${monthLabel(sales.data.month)}`} />
            <ProgressBar pct={sales.data.mine.achievementPct} />
            <Row label="Sales" value={formatInr(sales.data.mine.paidSalesInr)} />
            <Row label="Target" value={sales.data.mine.targetInr === null ? "Not set" : formatInr(sales.data.mine.targetInr)} />
            <Row label="Achieved" value={sales.data.mine.achievementPct === null ? "—" : `${Math.floor(sales.data.mine.achievementPct)}%`} />
            <Row label="Remaining" value={formatInr(sales.data.mine.remainingTargetInr)} />
            {sales.data.breakdown ? (
              <>
                <View style={styles.sep} />
                <Row label="Incentive slab" value={SLAB_LABEL[sales.data.breakdown.slab] ?? sales.data.breakdown.slab} />
                <Row label="Slab rate" value={`${sales.data.breakdown.slabRatePct}%`} />
                <Row label={`Sales excl. GST (${sales.data.breakdown.gstPct}%)`} value={formatInr(sales.data.breakdown.basicSalesInr)} />
                <Row label="Target incentive" value={formatInr(sales.data.breakdown.targetIncentiveInr)} />
                <Row label="Above-target incentive" value={formatInr(sales.data.breakdown.excessIncentiveInr)} />
                <Row label="Total incentive" value={formatInr(sales.data.breakdown.totalIncentiveInr)} strong />
              </>
            ) : (
              <Row label="Incentive earned" value={formatInr(sales.data.mine.incentiveEarningsInr)} strong />
            )}
          </Card>
        ) : null}

        {pt.data ? (
          <Card>
            <CardHeader
              icon="activity"
              title={`Personal training · ${monthLabel(pt.data.month)}`}
              right={<Pill label="PT dashboard" onPress={() => router.push("/staff-pt/dashboard")} testID="performance-pt-dashboard" />}
            />
            <ProgressBar pct={pt.data.target.achievementPct} />
            <Row label="PT sales" value={formatInr(pt.data.target.salesInr)} />
            <Row label="Target" value={formatInr(pt.data.target.targetInr)} />
            <Row label="Achieved" value={`${pt.data.target.achievementPct}%`} />
            <Row label="Active PT members" value={String(pt.data.summary.activeMembers)} />
            <Row label="Today's PT sessions" value={String(pt.data.summary.todaysSessions)} />
            <Row label="Renewals due (7 days)" value={String(pt.data.summary.pendingRenewals)} />
            <Row label={`Incentive (${pt.data.target.incentivePct}%)`} value={formatInr(pt.data.target.netIncentiveInr)} strong />
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  back: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  sep: { height: 1, backgroundColor: S.border },
});
