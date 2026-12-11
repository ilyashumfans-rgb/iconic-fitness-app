import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MemberServicesDialog, memberServicesApi, SERVICE_META, type MemberServicesOverview } from "./MemberServicesDialog";
import { StaffAvailabilityDialog } from "./StaffAvailabilityDialog";
import { STATUS_STYLE, isOpen } from "./memberServicesShared";
import { Link } from "wouter";
import {
  useAssignNewJoinerGt, useApproveNewJoinerGt,
  type NewJoinerGtMember, type NewJoinerGtOverview,
} from "@workspace/api-client-react";
import { Panel, Failed, Skel, inr, istDateTime, tableHead } from "@/components/dashboard/Sales360";

const trainerType = (category: string | null) =>
  category === "general_trainer" ? "GT" : category === "pt_trainer" ? "PT" : "GT/PT";

/**
 * Assigned-services and onboarding controls for new joiners, shared by the
 * New member joining panel and the Sales 360 payment collections table.
 */
export function useNewJoinerActions({ portal, refresh, onUpdated, enabled = true }: {
  portal: "partner" | "staff";
  refresh: () => void;
  onUpdated: (data: NewJoinerGtOverview) => void;
  enabled?: boolean;
}) {
  const [error, setError] = useState("");
  const assign = useAssignNewJoinerGt();
  const approve = useApproveNewJoinerGt();
  const busy = assign.isPending || approve.isPending;
  const queryClient = useQueryClient();
  const servicesKey = ["member-services", portal];
  const servicesQuery = useQuery({
    queryKey: servicesKey,
    queryFn: () => memberServicesApi(portal).list(),
    enabled,
    retry: false,
  });
  const [servicesFor, setServicesFor] = useState<NewJoinerGtMember | null>(null);
  const [availabilityOpen, setAvailabilityOpen] = useState(false);
  const change = async (member: NewJoinerGtMember, trainerId?: number) => {
    setError("");
    try {
      const data = trainerId
        ? await assign.mutateAsync({ portal, data: { source: member.source, sourceId: member.sourceId, version: member.version, trainerId } })
        : await approve.mutateAsync({ portal, data: { source: member.source, sourceId: member.sourceId, version: member.version } });
      onUpdated(data);
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to update the trainer assignment."); refresh(); }
  };
  const servicesCell = (member: NewJoinerGtMember) => {
    const key = `${member.source}:${member.sourceId}`;
    if (member.startedAt) return <>
      <span>{member.trainerName} · {trainerType(member.trainerCategory)}</span>
      {member.assignedAt && <p className="mt-1 text-[11px] text-zinc-500">Assigned {istDateTime(member.assignedAt)}</p>}
    </>;
    const active = (servicesQuery.data?.assignments ?? []).filter(a => a.source === member.source && a.sourceId === member.sourceId && isOpen(a.status));
    return <>
      <p className="mb-1">{member.trainerName ? <>{member.trainerName} · {trainerType(member.trainerCategory)}</> : <span className="text-zinc-500">No GT/PT yet</span>}</p>
      {active.length > 0 && <div className="mb-2 flex flex-wrap gap-1">
        {active.map(a => <span key={a.id} title={`${a.service === "gx" ? a.className : a.staffName ?? ""} · ${new Date(a.scheduledAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata",day:"numeric",month:"short",hour:"numeric",minute:"2-digit"})}`}
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${STATUS_STYLE[a.status]}`}>{SERVICE_META[a.service]?.short ?? a.service} · {a.status}</span>)}
      </div>}
      {servicesQuery.isError ? <p className="text-[11px] text-red-600">Services unavailable</p> :
        <button type="button" data-testid={`button-assign-services-${key}`} disabled={busy}
          onClick={()=>setServicesFor(member)}
          className="rounded bg-[#ff6933] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Assign services</button>}
      {member.assignedAt && <p className="mt-1 text-[11px] text-zinc-500">Assigned {istDateTime(member.assignedAt)}</p>}
    </>;
  };
  const onboardingCell = (member: NewJoinerGtMember) =>
    member.startedAt ? <><span className="font-semibold text-emerald-700">Started</span><p className="text-xs text-zinc-500">{istDateTime(member.startedAt)}</p></> :
      member.trainerId ? <button type="button" disabled={busy}
        onClick={()=>void change(member)}
        className="rounded border border-orange-300 px-3 py-2 text-xs font-semibold text-orange-700 disabled:opacity-50">Approve GT/PT &amp; start</button> :
        <span className="text-zinc-500">Awaiting GT assignment</span>;
  const dialogs = (members: NewJoinerGtMember[]) => {
    const current = servicesFor
      ? members.find(m => m.source === servicesFor.source && m.sourceId === servicesFor.sourceId) ?? servicesFor
      : null;
    return <>
      <MemberServicesDialog
        member={current}
        portal={portal}
        overview={servicesQuery.data}
        onClose={() => setServicesFor(null)}
        onSaved={(data: MemberServicesOverview, trainerChanged) => {
          queryClient.setQueryData(servicesKey, data);
          if (trainerChanged) refresh();
        }}
      />
      <StaffAvailabilityDialog
        open={availabilityOpen}
        portal={portal}
        overview={servicesQuery.data}
        onClose={() => setAvailabilityOpen(false)}
        onSaved={data => queryClient.setQueryData(servicesKey, data)}
      />
    </>;
  };
  return { error, setError, busy, change, servicesQuery, servicesCell, onboardingCell, dialogs, openAvailability: () => setAvailabilityOpen(true) };
}

export function NewJoinerGtPanel({ members, trainers, loading, failed, refresh, onUpdated, portal = "partner", title = "New member joining", canOpenMemberProfile = false, canHandoff = false }: {
  members: NewJoinerGtMember[];
  trainers: NewJoinerGtOverview["trainers"];
  loading: boolean;
  failed: boolean;
  refresh: () => void;
  onUpdated: (data: NewJoinerGtOverview) => void;
  portal?: "partner" | "staff";
  title?: string;
  canOpenMemberProfile?: boolean;
  canHandoff?: boolean;
}) {
  const [selected, setSelected] = useState<Record<string,string>>({});
  const [showAll, setShowAll] = useState(false);
  const actions = useNewJoinerActions({ portal, refresh, onUpdated, enabled: !canHandoff });
  const { error, busy, change, servicesQuery } = actions;
  return <Panel title={title}>
    <p className="px-4 pb-3 text-xs text-zinc-500">{canHandoff
      ? "Members whose onboarding is active and assigned to you · Hand off to another active GT or PT in this branch"
      : "Recently added branch members and every new membership purchase (including renewals) · Assign one active branch GT or PT, then approve onboarding"}
      {!canHandoff && servicesQuery.data && <button type="button" onClick={actions.openAvailability} data-testid="button-staff-availability"
        className="ml-2 rounded border border-zinc-300 px-2 py-0.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50">Staff availability</button>}</p>
    {error && <p role="alert" className="p-3 text-sm text-red-600">{error}</p>}
    {loading ? <div className="p-4"><Skel /></div> : failed ? <div className="p-4"><Failed onRetry={refresh} /></div> :
       !members.length ? <p className="p-5 text-sm text-zinc-500">{canHandoff ? "No active member onboarding is assigned to you." : "No recently added members or membership purchases in this period."}</p> :
      <div className="overflow-x-auto"><table className="w-full text-left text-[13px]">
        <thead className={tableHead}><tr>
          {["Member Name","Branch","Package / service",...(canHandoff ? [] : ["Amount"]),"Joined (IST)",canHandoff ? "Assigned GT/PT" : "Assigned services","Onboarding"].map(title=><th key={title} className="px-4 py-3">{title}</th>)}
        </tr></thead>
        <tbody>{(showAll ? members : members.slice(0,8)).map(member => {
          const key = `${member.source}:${member.sourceId}`;
          const options = trainers.filter(trainer=>trainer.gymId===member.gymId &&
            (!canHandoff || trainer.category==="general_trainer" || trainer.category==="self_experts"));
          const choice = selected[key] ?? String(member.trainerId ?? "");
          const profileHref = portal === "staff" && canOpenMemberProfile && member.mobile
            ? `/staff/clients/gym-${member.gymId}/mobile-${encodeURIComponent(member.mobile)}`
            : portal === "partner" && member.gymName.toLowerCase().includes("electronic city")
              ? `/partner/members/gym-${member.gymId}/mobile-${member.mobile}?${member.source === "bill" ? "billId" : "bookingId"}=${member.sourceId}`
              : null;
          return <tr key={key} className="border-t border-zinc-100" data-testid={`new-joiner-${key}`}>
            <td className="px-4 py-3 font-semibold">{portal === "partner" && member.gymName.toLowerCase().includes("electronic city")
              ? <Link className="text-sky-700 underline" href={profileHref!}>{member.memberName}</Link>
              : portal === "staff" && profileHref
                ? <Link className="text-sky-700 underline" href={profileHref}>{member.memberName}</Link>
              : member.memberName}
              {!member.memberLinked && <p className="mt-1 text-[11px] font-normal text-zinc-500">Member notification waits for verified app linking</p>}
            </td>
            <td className="px-4 py-3">{member.gymName}</td>
            <td className="px-4 py-3">{member.packageName}</td>
            {!canHandoff && <td className="px-4 py-3 font-bold">{member.source === "profile" ? "—" : inr(member.amountInr)}</td>}
            <td className="whitespace-nowrap px-4 py-3">{istDateTime(member.joinedAt)}</td>
            <td className="min-w-[210px] px-4 py-3">
              {member.startedAt ? canHandoff ? <>
                <p className="mb-2">{member.trainerName} · {trainerType(member.trainerCategory)}</p>
                <select data-testid={`select-joiner-handoff-${key}`} aria-label={`Hand off ${member.memberName} to GT or GT/PT`} value={choice} disabled={busy}
                  onChange={event=>setSelected(previous=>({...previous,[key]:event.target.value}))}
                  className="mb-2 w-full rounded border border-zinc-200 bg-white p-2 text-xs">
                  <option value="">Choose branch GT or GT/PT</option>
                  {member.trainerId && !options.some(t=>t.id===member.trainerId) && <option value={member.trainerId} disabled>{member.trainerName} · no longer available</option>}
                  {options.map(trainer=><option key={trainer.id} value={trainer.id}>{trainer.name} · {trainerType(trainer.category)}</option>)}
                </select>
                {!options.length ? <p className="text-xs text-amber-700">No active GT or GT/PT in this branch</p> :
                  <button data-testid={`button-joiner-handoff-${key}`} disabled={busy || !choice || Number(choice)===member.trainerId}
                    onClick={()=>void change(member,Number(choice))}
                    className="rounded bg-[#ff6933] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Hand off to GT/PT</button>}
              </> : actions.servicesCell(member) : actions.servicesCell(member)}
              {member.startedAt && canHandoff && member.assignedAt && <p className="mt-1 text-[11px] text-zinc-500">Assigned {istDateTime(member.assignedAt)}</p>}
            </td>
            <td className="min-w-[165px] px-4 py-3">{actions.onboardingCell(member)}</td>
          </tr>;
        })}</tbody>
      </table>{members.length>8 && <button onClick={()=>setShowAll(value=>!value)} className="m-3 text-sm font-semibold text-orange-700">{showAll?"Show fewer":`Show all ${members.length} new joiners`}</button>}</div>}
    {!canHandoff && actions.dialogs(members)}
  </Panel>;
}
