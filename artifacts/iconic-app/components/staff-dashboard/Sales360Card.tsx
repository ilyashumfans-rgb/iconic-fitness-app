import { Feather } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";

import { Card, CardHeader, formatInr, istToday, istWeekStart, S, useStaffJson, type FeatherName } from "./shared";

export type SalesSummary = {
  collectionsInr: number;
  paidMemberships: number;
  pendingPaymentsInr: number;
  pendingPayments: number;
  targetInr: number | null;
  enquiries: number;
  followUpsDue: number;
  callTasksDue: number;
  callTasksMissed: number;
};
export type SalesDashboard = { branchName: string; month: string; summary: SalesSummary };

type RangeCollections = {
  collections: { amountInr: number }[];
  deskBills: { amountInr: number }[];
};

type Period = "daily" | "weekly" | "monthly";

function Tile({ icon, label, value, note }: { icon: FeatherName; label: string; value: string; note?: string }) {
  return (
    <View style={styles.tile}>
      <Feather name={icon} size={18} color={S.green} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText size={11.5} color={S.muted} numberOfLines={2}>
          {label}
        </AppText>
        <AppText weight="700" size={16} color={S.text} numberOfLines={1}>
          {value}
        </AppText>
        {note ? (
          <AppText size={10} color={S.muted}>
            {note}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

export function Sales360Card({ dashboard }: { dashboard: SalesDashboard }) {
  const [period, setPeriod] = useState<Period>("monthly");
  const today = istToday();
  const from = period === "daily" ? today : istWeekStart();
  const range = useStaffJson<RangeCollections>(
    period === "monthly" ? null : `/staff/dashboard/sales/collections?from=${from}&to=${today}`,
  );
  const s = dashboard.summary;

  let collections = s.collectionsInr;
  let newMemberships = s.paidMemberships;
  if (period !== "monthly" && range.data) {
    collections =
      range.data.collections.reduce((t, r) => t + r.amountInr, 0) +
      range.data.deskBills.reduce((t, r) => t + Number(r.amountInr), 0);
    newMemberships = range.data.collections.length;
  }
  const rangeLoading = period !== "monthly" && range.loading;
  const monthNote = period === "monthly" ? undefined : "This month";

  return (
    <Card>
      <CardHeader
        icon="bar-chart-2"
        title="Sales 360"
        right={
          <View style={styles.seg}>
            {(["daily", "weekly", "monthly"] as const).map((p) => (
              <Pressable
                key={p}
                onPress={() => setPeriod(p)}
                testID={`sales360-${p}`}
                style={[styles.segBtn, period === p && styles.segOn]}
              >
                <AppText weight="600" size={11.5} color={period === p ? "#FFFFFF" : S.text}>
                  {p === "daily" ? "Daily" : p === "weekly" ? "Weekly" : "Monthly"}
                </AppText>
              </Pressable>
            ))}
          </View>
        }
      />
      {rangeLoading ? (
        <ActivityIndicator color={S.green} />
      ) : range.error && period !== "monthly" ? (
        <AppText size={12} color={S.red}>
          {range.error}
        </AppText>
      ) : null}
      <View style={styles.grid}>
        <Tile icon="layers" label="Total collections" value={formatInr(collections)} />
        <Tile icon="user-plus" label="New memberships" value={String(newMemberships)} />
        <Tile icon="target" label="Membership target" value={formatInr(s.targetInr)} note={monthNote} />
        <Tile
          icon="credit-card"
          label="Pending payments"
          value={formatInr(s.pendingPaymentsInr)}
          note={`${s.pendingPayments} pending`}
        />
        <Tile icon="inbox" label="Enquiries" value={String(s.enquiries)} note={monthNote} />
        <Tile icon="phone-call" label="Follow-ups due" value={String(s.followUpsDue)} note="Today" />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  seg: { flexDirection: "row", backgroundColor: "#F1F3F0", borderRadius: 999, padding: 2 },
  segBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  segOn: { backgroundColor: S.green },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: {
    flexBasis: "47%",
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    borderWidth: 1,
    borderColor: S.border,
    borderRadius: 12,
    padding: 10,
  },
});
