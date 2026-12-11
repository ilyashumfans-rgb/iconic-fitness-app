import { Feather } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";

import { Card, CardHeader, S, type FeatherName } from "./shared";

export type BranchPulse = {
  checkinsToday: number;
  ongoingPtTrials: { count: number };
  expiringSoon: { count: number };
  irregular: { count: number; days: number };
};

function Cell({ icon, value, label, tone = S.text }: { icon: FeatherName; value: number; label: string; tone?: string }) {
  return (
    <View style={styles.cell}>
      <Feather name={icon} size={18} color={S.green} />
      <AppText weight="700" size={20} color={tone}>
        {value.toLocaleString("en-IN")}
      </AppText>
      <AppText size={11} color={S.muted} style={{ textAlign: "center" }} numberOfLines={2}>
        {label}
      </AppText>
    </View>
  );
}

export function BranchOverviewCard({ pulse, branchName }: { pulse: BranchPulse; branchName: string | null }) {
  return (
    <Card>
      <CardHeader icon="home" title={branchName ? `${branchName} overview` : "Branch overview"} />
      <View style={styles.row}>
        <Cell icon="log-in" value={pulse.checkinsToday} label="Check-ins today" />
        <View style={styles.divider} />
        <Cell icon="activity" value={pulse.ongoingPtTrials.count} label="PT trials open" />
        <View style={styles.divider} />
        <Cell icon="clock" value={pulse.expiringSoon.count} label="Expiring soon" tone={pulse.expiringSoon.count ? S.amber : S.text} />
        <View style={styles.divider} />
        <Cell icon="user-x" value={pulse.irregular.count} label={`Absent ${pulse.irregular.days}+ days`} tone={pulse.irregular.count ? S.red : S.text} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "stretch" },
  cell: { flex: 1, alignItems: "center", gap: 3, paddingHorizontal: 2 },
  divider: { width: 1, backgroundColor: S.border, marginVertical: 4 },
});
