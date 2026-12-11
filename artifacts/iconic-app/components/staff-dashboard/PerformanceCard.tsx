import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";

import { Card, CardHeader, formatInr, Pill, S } from "./shared";

export type SalesTargetData = {
  gymName: string;
  month: string;
  mine: {
    paidSalesInr: number;
    targetInr: number | null;
    achievementPct: number | null;
    remainingTargetInr: number | null;
    incentiveRatePct: number | null;
    incentiveEarningsInr: number | null;
  };
  breakdown: {
    gstPct: number;
    basicSalesInr: number;
    basicTargetInr: number;
    slab: "up_to_70" | "below_100" | "at_100" | "above_100";
    slabRatePct: number;
    targetIncentiveInr: number;
    excessIncentiveInr: number;
    totalIncentiveInr: number;
  } | null;
};

export const SLAB_LABEL: Record<string, string> = {
  up_to_70: "Up to 70% of target",
  below_100: "70% to below 100%",
  at_100: "Target achieved",
  above_100: "Above target",
};

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${names[(m ?? 1) - 1]} ${y}`;
}

export function ProgressBar({ pct }: { pct: number | null }) {
  const width = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${width}%` }]} />
    </View>
  );
}

export function PerformanceCard({ data, onOpen }: { data: SalesTargetData; onOpen: () => void }) {
  const m = data.mine;
  const pct = m.achievementPct;
  return (
    <Card>
      <CardHeader icon="trending-up" title="Performance" right={<Pill label="View details" onPress={onOpen} testID="performance-open" />} />
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText size={12} color={S.muted}>
            Sales this month
          </AppText>
          <AppText weight="700" size={22} color={S.text}>
            {formatInr(m.paidSalesInr)}
          </AppText>
          <AppText size={12} color={S.muted}>
            {m.targetInr === null ? "No target set for this month" : `of ${formatInr(m.targetInr)} target`}
          </AppText>
        </View>
        <View style={styles.pctBox}>
          <AppText weight="700" size={20} color={S.greenDeep}>
            {pct === null ? "—" : `${Math.floor(pct)}%`}
          </AppText>
          <AppText size={10.5} color={S.muted}>
            achieved
          </AppText>
        </View>
      </View>
      <ProgressBar pct={pct} />
      <View style={styles.row}>
        <Stat label="Remaining" value={formatInr(m.remainingTargetInr)} />
        <Stat label="Incentive slab" value={data.breakdown ? `${data.breakdown.slabRatePct}%` : m.incentiveRatePct === null ? "—" : `${m.incentiveRatePct}%`} />
        <Stat label="Incentive earned" value={formatInr(m.incentiveEarningsInr)} />
      </View>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <AppText size={11} color={S.muted}>
        {label}
      </AppText>
      <AppText weight="700" size={14} color={S.text}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  pctBox: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 6,
    borderColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  track: { height: 8, borderRadius: 4, backgroundColor: "#EEF1ED", overflow: "hidden" },
  fill: { height: 8, borderRadius: 4, backgroundColor: S.green },
});
