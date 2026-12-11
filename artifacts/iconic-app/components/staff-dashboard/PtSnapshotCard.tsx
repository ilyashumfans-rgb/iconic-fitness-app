import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import type { PtSummary } from "@/lib/staffPt";

import { ProgressBar } from "./PerformanceCard";
import { Card, CardHeader, formatInr, Pill, S } from "./shared";

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.cell}>
      <AppText weight="700" size={18} color={S.text}>
        {value}
      </AppText>
      <AppText size={11} color={S.muted} style={{ textAlign: "center" }}>
        {label}
      </AppText>
    </View>
  );
}

export function PtSnapshotCard({ data, onOpen }: { data: PtSummary; onOpen: () => void }) {
  const s = data.summary;
  const t = data.target;
  return (
    <Card>
      <CardHeader icon="activity" title="Personal training" right={<Pill label="PT dashboard" onPress={onOpen} testID="pt-snapshot-open" />} />
      <View style={styles.row}>
        <Cell label="Active PT members" value={String(s.activeMembers)} />
        <Cell label="Sessions today" value={String(s.todaysSessions)} />
        <Cell label="Renewals in 7 days" value={String(s.pendingRenewals)} />
      </View>
      <View style={{ gap: 6 }}>
        <View style={styles.between}>
          <AppText size={12} color={S.muted}>
            PT target {formatInr(t.targetInr)}
          </AppText>
          <AppText weight="700" size={12} color={S.greenDeep}>
            {t.achievementPct}%
          </AppText>
        </View>
        <ProgressBar pct={t.achievementPct} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row" },
  cell: { flex: 1, alignItems: "center", gap: 2 },
  between: { flexDirection: "row", justifyContent: "space-between" },
});
