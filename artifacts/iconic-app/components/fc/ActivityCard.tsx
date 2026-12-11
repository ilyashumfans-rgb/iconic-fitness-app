import { Feather } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { formatInr, S } from "@/components/staff-dashboard/shared";

import { fmtWhen, KINDS, statusOf, type Activity } from "./shared";

const DATA_LABELS: Record<string, string> = {
  location: "Place",
  audience: "Presented to",
  deck: "Deck",
  franchiseFee: "Franchise fee",
  totalInvestment: "Total investment",
  royaltyPct: "Royalty %",
  validTill: "Valid till",
  address: "Address",
  areaSqft: "Area (sq ft)",
  monthlyRent: "Monthly rent",
  rating: "Rating",
  channel: "Channel",
  investment: "Investment",
  monthlyRevenue: "Monthly revenue",
  monthlyExpenses: "Monthly expenses",
  monthlyProfit: "Monthly profit",
  paybackMonths: "Payback (months)",
  roiPct: "Annual ROI %",
};
const MONEY = new Set(["franchiseFee", "totalInvestment", "monthlyRent", "investment", "monthlyRevenue", "monthlyExpenses", "monthlyProfit"]);

export function ActivityCard({ a, onEdit, onDelete, onDone, showLead }: { a: Activity; onEdit: () => void; onDelete: () => void; onDone: () => void; showLead?: boolean }) {
  const meta = KINDS[a.kind] ?? KINDS.note;
  const st = statusOf(a.status);
  const details = Object.entries(a.data ?? {}).filter(([, v]) => v !== null && v !== "");
  const open = a.status === "scheduled" || a.status === "in_progress";
  return (
    <View style={styles.card} testID={`fc-activity-${a.id}`}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
        <View style={styles.actIcon}>
          <Feather name={meta.icon} size={18} color={S.green} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText weight="700" size={14} color={S.text}>
            {a.title}
          </AppText>
          <AppText size={12} color={S.muted}>
            {meta.label}
            {showLead && (a.company || a.leadName) ? ` · ${a.company || a.leadName}` : ""}
          </AppText>
        </View>
        <View style={{ alignItems: "flex-end", gap: 4 }}>
          <View style={[styles.pill, { backgroundColor: st.bg }]}>
            <AppText weight="700" size={10.5} color={st.color}>
              {st.label}
            </AppText>
          </View>
          <AppText size={11.5} color={S.muted}>
            {fmtWhen(a.scheduledAt ?? a.createdAt)}
          </AppText>
        </View>
      </View>
      {details.length ? (
        <View style={styles.dataBox}>
          {details.map(([k, v]) => (
            <AppText key={k} size={12} color={S.text}>
              <AppText size={12} color={S.muted}>
                {DATA_LABELS[k] ?? k}:{" "}
              </AppText>
              {MONEY.has(k) && typeof v === "number" ? formatInr(v) : String(v)}
            </AppText>
          ))}
        </View>
      ) : null}
      {a.detail ? (
        <AppText size={12.5} color={S.text}>
          {a.detail}
        </AppText>
      ) : null}
      <View style={{ flexDirection: "row", gap: 14, justifyContent: "flex-end", marginTop: 2 }}>
        {open ? (
          <Pressable onPress={onDone} hitSlop={6} style={styles.link} testID={`fc-activity-done-${a.id}`}>
            <Feather name="check" size={14} color={S.success} />
            <AppText size={12.5} weight="700" color={S.success}>
              {a.kind === "proposal" ? "Mark sent" : "Mark done"}
            </AppText>
          </Pressable>
        ) : null}
        <Pressable onPress={onEdit} hitSlop={6} style={styles.link} testID={`fc-activity-edit-${a.id}`}>
          <Feather name="edit-2" size={13} color={S.text} />
          <AppText size={12.5} weight="600" color={S.text}>
            Edit
          </AppText>
        </Pressable>
        <Pressable onPress={onDelete} hitSlop={6} style={styles.link}>
          <Feather name="trash-2" size={13} color={S.red} />
          <AppText size={12.5} weight="600" color={S.red}>
            Delete
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: S.card, borderRadius: 16, borderWidth: 1, borderColor: S.border, padding: 13, gap: 6 },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
  actIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  dataBox: { backgroundColor: S.bg, borderRadius: 10, padding: 9, gap: 3 },
  link: { flexDirection: "row", alignItems: "center", gap: 4 },
});
