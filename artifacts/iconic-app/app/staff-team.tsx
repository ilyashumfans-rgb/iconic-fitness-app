import { ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { CrmScreen, crmStyles, EmptyState, ErrorText } from "@/components/staff-crm/ui";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";
import { initials, StatusChip } from "@/components/staff-dashboard/studio";

type Member = { id: number; name: string; category: string | null; checkedInToday: boolean };

const titleCase = (v: string) => v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default function StaffTeamScreen() {
  const team = useStaffJson<{ team: Member[] }>("/staff/self/team");
  const rows = team.data?.team ?? [];
  const inToday = rows.filter((r) => r.checkedInToday).length;
  return (
    <CrmScreen title="My Team" subtitle={rows.length ? `${inToday} of ${rows.length} checked in today` : "Your branch team"}>
      <ScrollView contentContainerStyle={crmStyles.list}>
        {team.error ? <ErrorText>{team.error}</ErrorText> : null}
        {!team.loading && rows.length === 0 ? <EmptyState icon="users" title="No team members found for your branch" /> : null}
        {rows.map((m) => (
          <View key={m.id} style={[crmStyles.rowCard, styles.row]}>
            <View style={styles.avatar}>
              <AppText weight="700" size={14} color={S.greenDeep}>
                {initials(m.name)}
              </AppText>
            </View>
            <View style={{ flex: 1 }}>
              <AppText weight="700" size={14} color={S.text} numberOfLines={1}>
                {m.name}
              </AppText>
              <AppText size={12} color={S.muted}>
                {m.category ? titleCase(m.category) : "Studio team"}
              </AppText>
            </View>
            <StatusChip label={m.checkedInToday ? "In today" : "Not in"} tone={m.checkedInToday ? "green" : "grey"} />
          </View>
        ))}
      </ScrollView>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
});
