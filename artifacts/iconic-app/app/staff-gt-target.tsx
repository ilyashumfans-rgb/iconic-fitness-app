import { useRouter } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  CrmScreen,
  crmStyles,
  PrimaryButton,
  SectionTitle,
} from "@/components/staff-crm/ui";
import type { GtOverview } from "@/components/staff-dashboard/gt";
import { ProgressBar } from "@/components/staff-dashboard/PerformanceCard";
import { istToday, S, useStaffJson } from "@/components/staff-dashboard/shared";
import { Ring } from "@/components/staff-dashboard/studio";

/** GT monthly target: member interactions (assistance, follow-ups, plans, completed appointments). */
export default function StaffGtTargetScreen() {
  const router = useRouter();
  const gt = useStaffJson<GtOverview>("/staff/gt/overview");
  const o = gt.data;
  const today = istToday();
  const [y, m, d] = today.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const daysLeft = daysInMonth - d + 1;
  const remaining = o ? Math.max(0, o.target.goal - o.target.done) : 0;
  const perDay = daysLeft > 0 ? Math.ceil(remaining / daysLeft) : remaining;

  return (
    <CrmScreen title="My Targets" subtitle="Monthly trainer target">
      <ScrollView contentContainerStyle={crmStyles.list}>
        <View style={[crmStyles.rowCard, styles.hero]}>
          <View style={{ flex: 1, gap: 6 }}>
            <AppText size={12.5} color={S.muted}>
              Member interactions this month
            </AppText>
            <AppText weight="700" size={26} color={S.text}>
              {o?.target.done ?? 0}
              <AppText size={15} color={S.muted}>
                {" "}
                / {o?.target.goal ?? 100}
              </AppText>
            </AppText>
            <ProgressBar pct={o?.target.pct ?? 0} />
            <AppText size={12} color={S.muted}>
              {!o
                ? "Loading…"
                : remaining === 0
                  ? "Target reached — great work!"
                  : `${remaining} to go · about ${perDay} a day for the next ${daysLeft} day${daysLeft === 1 ? "" : "s"}`}
            </AppText>
          </View>
          <Ring pct={o ? o.target.pct : null} />
        </View>

        <SectionTitle>What counts</SectionTitle>
        <View style={crmStyles.rowCard}>
          {[
            "Each member you log in Member Assistance",
            "Each follow-up you mark done",
            "Each workout plan you create or update",
            "Each assessment / BCA / GT appointment you complete",
            "Each member review you resolve",
          ].map((t) => (
            <AppText key={t} size={13} color={S.text}>
              • {t}
            </AppText>
          ))}
        </View>
        <PrimaryButton
          label="Log a member now"
          icon="plus"
          onPress={() => router.push("/staff-gt-assist")}
        />
      </ScrollView>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: "row", alignItems: "center", gap: 14 },
});
