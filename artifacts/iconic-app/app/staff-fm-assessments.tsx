import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AppText } from "@/components/AppText";
import { ChipRow, CrmScreen, crmStyles, EmptyState, ErrorText } from "@/components/staff-crm/ui";
import { shortDate } from "@/components/staff-dashboard/fm";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";
import { StatusChip } from "@/components/staff-dashboard/studio";

type Done = { id: number; memberName: string; trainerName: string | null; packageName: string | null; assessedOn: string };
type Upcoming = { id: number; memberName: string; service: string; status: string; scheduledAt: string | null; trainerName: string | null };

/** Branch fitness assessments: upcoming bookings and completed records. */
export default function StaffFmAssessmentsScreen() {
  const q = useStaffJson<{ done: Done[]; upcoming: Upcoming[] }>("/staff/fm/assessments");
  const [tab, setTab] = useState<"upcoming" | "done">("upcoming");
  const upcoming = q.data?.upcoming ?? [];
  const done = q.data?.done ?? [];
  return (
    <CrmScreen title="Assessments" subtitle="Fitness assessments at your branch">
      <ScrollView contentContainerStyle={crmStyles.list}>
        <ChipRow
          value={tab}
          onChange={setTab}
          options={[
            { value: "upcoming", label: "Upcoming", count: upcoming.length },
            { value: "done", label: "Completed", count: done.length },
          ]}
          testIDPrefix="fm-assess-tab"
        />
        {q.error ? <ErrorText>{q.error}</ErrorText> : null}
        {!q.loading && (tab === "upcoming" ? upcoming : done).length === 0 ? (
          <EmptyState icon="clipboard" title="Nothing here yet" body={tab === "upcoming" ? "Booked assessments and BCA scans appear here." : "Recorded assessments appear here."} />
        ) : null}
        {tab === "upcoming"
          ? upcoming.map((a) => (
              <View key={a.id} style={crmStyles.rowCard}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <AppText weight="700" size={14} color={S.text} style={{ flex: 1 }}>
                    {a.memberName}
                  </AppText>
                  <StatusChip label={a.status === "confirmed" ? "Confirmed" : "Pending"} tone={a.status === "confirmed" ? "green" : "orange"} />
                </View>
                <AppText size={12} color={S.muted}>
                  {a.service === "bca" ? "BCA / Body analysis" : "Fitness assessment"}
                  {a.scheduledAt
                    ? ` · ${new Date(a.scheduledAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true })}`
                    : ""}
                  {` · ${a.trainerName ?? "Unassigned"}`}
                </AppText>
              </View>
            ))
          : done.map((a) => (
              <View key={a.id} style={crmStyles.rowCard}>
                <AppText weight="700" size={14} color={S.text}>
                  {a.memberName}
                </AppText>
                <AppText size={12} color={S.muted}>
                  {shortDate(a.assessedOn)}
                  {a.trainerName ? ` · by ${a.trainerName}` : ""}
                  {a.packageName ? ` · ${a.packageName}` : ""}
                </AppText>
              </View>
            ))}
      </ScrollView>
    </CrmScreen>
  );
}
