import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "@/components/AppText";
import { CrmScreen, crmStyles, EmptyState, ErrorText, SearchBox } from "@/components/staff-crm/ui";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";

type Plan = {
  id: number;
  memberName: string;
  title: string;
  goal: string;
  weeks: number;
  exercises: string;
  updatedAt: string;
  trainerName: string;
};

/** Every workout plan written by trainers at the FM's branch (read-only review). */
export default function StaffFmWorkoutsScreen() {
  const q = useStaffJson<{ rows: Plan[] }>("/staff/fm/workout-plans");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const needle = search.trim().toLowerCase();
  const rows = (q.data?.rows ?? []).filter(
    (p) => !needle || `${p.memberName} ${p.title} ${p.trainerName}`.toLowerCase().includes(needle),
  );
  return (
    <CrmScreen title="Workout Plans" subtitle={`${q.data?.rows.length ?? 0} plans from your trainers`}>
      <ScrollView contentContainerStyle={crmStyles.list}>
        <SearchBox value={search} onChange={setSearch} placeholder="Search member, plan or trainer" />
        {q.error ? <ErrorText>{q.error}</ErrorText> : null}
        {!q.loading && rows.length === 0 ? (
          <EmptyState icon="activity" title="No workout plans" body="Plans your trainers create for members appear here." />
        ) : null}
        {rows.map((p) => (
          <Pressable key={p.id} onPress={() => setOpenId(openId === p.id ? null : p.id)} style={crmStyles.rowCard} testID={`fm-plan-${p.id}`}>
            <AppText weight="700" size={14} color={S.text}>
              {p.title}
            </AppText>
            <AppText size={12} color={S.muted}>
              {p.memberName} · {p.weeks} weeks · by {p.trainerName}
            </AppText>
            {p.goal ? (
              <AppText size={12.5} color={S.text}>
                Goal: {p.goal}
              </AppText>
            ) : null}
            {openId === p.id && p.exercises ? (
              <View style={{ backgroundColor: S.bg, borderRadius: 10, padding: 10 }}>
                <AppText size={12.5} color={S.text}>
                  {p.exercises}
                </AppText>
              </View>
            ) : null}
            <AppText size={11} color={S.muted}>
              Updated {new Date(p.updatedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}
              {p.exercises ? (openId === p.id ? " · tap to hide" : " · tap for exercises") : ""}
            </AppText>
          </Pressable>
        ))}
      </ScrollView>
    </CrmScreen>
  );
}
