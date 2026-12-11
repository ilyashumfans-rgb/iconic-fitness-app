import { useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import {
  useListNewJoinerGtAssignments, getListNewJoinerGtAssignmentsQueryKey,
  useApproveNewJoinerGt, useAssignNewJoinerGt, type NewJoinerGtMember,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { useColors } from "@/hooks/useColors";

export function StaffGtOnboarding({ staffId }: { staffId: number }) {
  const colors = useColors();
  const cache = useQueryClient();
  const key = [...getListNewJoinerGtAssignmentsQueryKey("staff"),staffId];
  const data = useListNewJoinerGtAssignments("staff", {
    query: { queryKey: key, refetchInterval: 60_000, refetchOnMount: "always" },
    request: { credentials: "include" },
  });
  const approve = useApproveNewJoinerGt({ request: { credentials: "include" } });
  const assign = useAssignNewJoinerGt({ request: { credentials: "include" } });
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState<string | null>(null);
  const [limit, setLimit] = useState(5);
  const busy = approve.isPending || assign.isPending;
  const update = async (member: NewJoinerGtMember, trainerId?: number) => {
    setError("");
    try {
      const result = trainerId
        ? await assign.mutateAsync({ portal: "staff", data: { source: member.source, sourceId: member.sourceId, version: member.version, trainerId } })
        : await approve.mutateAsync({ portal: "staff", data: { source: member.source, sourceId: member.sourceId, version: member.version } });
      cache.setQueryData(key,result);
      setChoosing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update GT onboarding.");
      void data.refetch();
    }
  };
  const members = data.data?.members ?? [];
  const dateLabel = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST";
  return <View style={{ gap: 12, padding: 16, borderRadius: 16, backgroundColor: colors.card }}>
    <AppText size={18} weight="700">New joiners · GT onboarding</AppText>
    <AppText size={12} color={colors.mutedForeground}>Assign a branch GT. Approve to start onboarding and notify the member.</AppText>
    {(error || data.isError) ? <AppText color={colors.destructive}>{error || "Unable to load your branch's new joiners."}</AppText> : null}
    {data.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
    {!data.isLoading && !data.isError && !members.length ? <AppText size={13}>No new membership joiners in your branch.</AppText> : null}
    {members.slice(0,limit).map(member => {
      const memberKey = `${member.source}:${member.sourceId}`;
      const trainers = (data.data?.trainers ?? []).filter(trainer=>trainer.gymId===member.gymId);
      return <View key={memberKey} style={{ paddingVertical: 14, gap: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
        <AppText weight="700">{member.memberName}</AppText>
        <AppText size={12} color={colors.mutedForeground}>{member.gymName} · {member.packageName}</AppText>
        <AppText size={13}>{member.trainerName ? `GT: ${member.trainerName}` : "GT not assigned"}</AppText>
        {!member.memberLinked ? <AppText size={11} color={colors.mutedForeground}>Member notification waits for verified app linking.</AppText> : null}
        {member.startedAt ? <AppText size={12}>Onboarding started {dateLabel(member.startedAt)}</AppText> : <>
          <Button disabled={busy} variant="secondary" label={member.trainerId ? "Change GT" : "Assign GT"} onPress={()=>setChoosing(choosing===memberKey ? null : memberKey)} />
          {choosing === memberKey ? <View style={{ gap: 8 }}>
            {!trainers.length ? <AppText size={12}>No active GT is registered in this branch.</AppText> : trainers.map(trainer=>
              <Pressable key={trainer.id} accessibilityRole="button" disabled={busy} onPress={()=>void update(member,trainer.id)}
                style={{ padding: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border }}>
                <AppText>{trainer.name}</AppText>
              </Pressable>)}
          </View> : null}
          {member.trainerId ? <Button disabled={busy} label="Approve GT & start" onPress={()=>void update(member)} /> : null}
        </>}
      </View>;
    })}
    {members.length>limit ? <Button variant="ghost" label="Show more new joiners" onPress={()=>setLimit(value=>value+10)} /> : null}
    <Button variant="ghost" label="Refresh onboarding" disabled={busy || data.isFetching} onPress={()=>void data.refetch()} />
  </View>;
}
