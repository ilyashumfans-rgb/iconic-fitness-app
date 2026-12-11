import { ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { CrmScreen, crmStyles, EmptyState, ErrorText } from "@/components/staff-crm/ui";
import { Stars } from "@/components/staff-dashboard/GtChips";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";

type Review = {
  id: number;
  reviewerName: string | null;
  rating: number;
  text: string | null;
  createdAt: string;
};
type Data = {
  summary: { total: number; avg: number | null; dist: { star: number; count: number }[] };
  rows: Review[];
};

/** Published member reviews that name the signed-in PT trainer. */
export default function StaffPtFeedbackScreen() {
  const q = useStaffJson<Data>("/staff/pt/feedback");
  const s = q.data?.summary;
  const max = Math.max(1, ...(s?.dist.map((d) => d.count) ?? [1]));
  return (
    <CrmScreen title="Member Feedback" subtitle="What your clients say about your training">
      <ScrollView contentContainerStyle={crmStyles.list}>
        {q.error ? <ErrorText>{q.error}</ErrorText> : null}
        {q.forbidden ? <ErrorText>Personal training access is not switched on for your account.</ErrorText> : null}
        <View style={[crmStyles.rowCard, styles.summary]}>
          <View style={{ alignItems: "center", gap: 4, width: 100 }}>
            <AppText weight="700" size={34} color={S.text}>
              {s?.avg ?? "—"}
            </AppText>
            <Stars rating={s?.avg ?? 0} size={15} />
            <AppText size={11.5} color={S.muted}>
              {s ? `${s.total} review${s.total === 1 ? "" : "s"}` : "Loading…"}
            </AppText>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            {(s?.dist ?? []).map((d) => (
              <View key={d.star} style={styles.distRow}>
                <AppText size={11.5} color={S.text} style={{ width: 22 }}>
                  {d.star}★
                </AppText>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${(d.count / max) * 100}%` }]} />
                </View>
                <AppText size={11.5} color={S.muted} style={{ width: 24, textAlign: "right" }}>
                  {d.count}
                </AppText>
              </View>
            ))}
          </View>
        </View>
        {!q.loading && q.data && q.data.rows.length === 0 ? (
          <EmptyState icon="star" title="No reviews yet" body="Member reviews that pick you as their trainer appear here." />
        ) : null}
        {(q.data?.rows ?? []).map((r) => (
          <View key={r.id} style={crmStyles.rowCard}>
            <View style={styles.distRow}>
              <AppText weight="700" size={13.5} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
                {r.reviewerName || "Member"}
              </AppText>
              <Stars rating={r.rating} size={13} />
            </View>
            {r.text ? (
              <AppText size={13} color={S.text}>
                {r.text}
              </AppText>
            ) : null}
            <AppText size={11} color={S.muted}>
              {new Date(r.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}
            </AppText>
          </View>
        ))}
      </ScrollView>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: "row", alignItems: "center", gap: 14 },
  distRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  track: { flex: 1, height: 7, borderRadius: 4, backgroundColor: "#E5E7EB", overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4, backgroundColor: "#F5B301" },
});
