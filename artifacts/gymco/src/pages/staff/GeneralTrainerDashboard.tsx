import {
  getListNewJoinerGtAssignmentsQueryKey,
  useListNewJoinerGtAssignments,
  useListStaffEnrollments,
  useGetStaffTrainerDashboard,
} from "@workspace/api-client-react";
import type { StaffEnrollmentItem } from "@workspace/api-client-react";
import { AlertCircle, CalendarDays, Dumbbell, Phone, UsersRound } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { NewJoinerGtPanel } from "@/components/partner/NewJoinerGtPanel";
import { MyAppointmentsPanel } from "@/components/partner/MyAppointmentsPanel";
import { StaffCard, StaffLayout, PermissionGate } from "@/components/staff/StaffLayout";
import { staffCategoryLabel } from "@/components/admin/staffCategoryOptions";
import { staffApi } from "@/lib/staffApi";

const money = (value: number) => `₹${Math.round(value || 0).toLocaleString("en-IN")}`;
const formatDate = (value: string | null) => {
  if (!value) return "No end date";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00Z`)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
};

function Stat({ label, value, description, icon: Icon }: { label: string; value: string; description: string; icon: typeof UsersRound }) {
  return <StaffCard className="p-4 transition duration-200 hover:-translate-y-0.5 hover:border-[#a8c48f]">
    <div className="flex items-start justify-between"><div><p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#777d72]">{label}</p><p data-testid={`metric-${label.toLowerCase().replaceAll(" ", "-")}`} className="mt-2 text-[27px] font-extrabold leading-none tracking-tight text-[#242a22]">{value}</p></div><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#edf5e7] text-[#578b2d]"><Icon className="h-[18px] w-[18px]" /></span></div>
    <p className="mt-3 text-[11px] text-[#74796f]">{description}</p>
  </StaffCard>;
}

function EnrollmentRow({ record }: { record: StaffEnrollmentItem }) {
  return <tr data-testid={`row-enrollment-${record.kind}-${record.id}`} className="transition-colors hover:bg-[#f8faf6]">
    <td className="px-4 py-3"><p className="font-bold text-[#30362d]">{record.memberName}</p><p className="mt-0.5 text-[10px] text-[#81877b]">{record.mobile}</p></td>
    <td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold uppercase tracking-wide ${record.kind === "pt" ? "bg-[#fff0e4] text-[#b85b21]" : "bg-[#edf5e7] text-[#578b2d]"}`}>{record.kind}</span><p className="mt-1 text-[11px] text-[#72796d]">{record.packageName}</p></td>
    <td className="px-3 py-3"><p className="font-bold text-[#30362d]">{money(record.amountInr)}</p><span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[9px] font-bold capitalize ${record.paymentStatus === "paid" ? "border-[#d7e8ce] bg-[#f1f7ed] text-[#578b2d]" : "border-[#efe0c5] bg-[#fff8ea] text-[#97702f]"}`}>{record.paymentStatus}</span></td>
    <td className="whitespace-nowrap px-3 py-3 text-[11px] text-[#72796d]">{formatDate(record.startDate)}<p className="mt-1 text-[10px] text-[#969b91]">Until {formatDate(record.endDate)}</p></td>
    <td className="px-3 py-3"><a data-testid={`link-call-enrollment-${record.id}`} href={`tel:${record.mobile}`} aria-label={`Call ${record.memberName}`} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#e6eae1] text-[#5b6654] transition hover:border-[#9bb885] hover:bg-[#f3f7ef]"><Phone className="h-3.5 w-3.5" /></a></td>
  </tr>;
}

export default function GeneralTrainerDashboard() {
  return <PermissionGate perm="trainer.dashboard"><GeneralTrainerDashboardContent /></PermissionGate>;
}

function GeneralTrainerDashboardContent() {
  const queryClient = useQueryClient();
  const trainer = useGetStaffTrainerDashboard();
  const enrollments = useListStaffEnrollments();
  const joiners = useListNewJoinerGtAssignments("staff", {
    query: {
      queryKey: getListNewJoinerGtAssignmentsQueryKey("staff"),
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
    },
  });
  const [filter, setFilter] = useState<"all" | "gym" | "pt">("all");
  const [categoryLabel, setCategoryLabel] = useState<string | null>(null);
  const [staffId, setStaffId] = useState<number | null>(null);
  const visibleEnrollments = useMemo(() => (enrollments.data ?? []).filter((record) => filter === "all" || record.kind === filter), [enrollments.data, filter]);
  const assignedJoiners = useMemo(
    () => (joiners.data?.members ?? []).filter((member) => member.trainerId === staffId && member.startedAt !== null),
    [joiners.data?.members, staffId],
  );
  const branchName = trainer.data?.branchName ?? enrollments.data?.[0]?.gymName ?? null;
  const retry = () => { void trainer.refetch(); void enrollments.refetch(); void joiners.refetch(); };

  useEffect(() => {
    let active = true;
    staffApi.me().then((staff) => {
      if (active) setStaffId(staff.id);
      if (active && staff.staffCategory) {
        setCategoryLabel(staffCategoryLabel(staff.staffCategory));
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return <StaffLayout title={categoryLabel ? `${categoryLabel} Dashboard` : "Trainer Dashboard"}>
    <div className="mx-auto max-w-[1500px] space-y-5">
      <header className="relative overflow-hidden rounded-[20px] bg-[#222a20] px-5 py-6 text-white sm:px-7">
        <div className="absolute -right-8 -top-16 h-56 w-56 rounded-full border-[28px] border-white/[.035]" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div><div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[.06] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.14em] text-[#c4d9ae]"><span className="h-1.5 w-1.5 rounded-full bg-[#a6d477]" /> Personal workspace</div><h2 className="text-[28px] font-extrabold leading-tight tracking-[-.04em] sm:text-[34px]">Member <span className="text-[#a7d76f]">care</span></h2><p className="mt-1 text-sm text-white/60">Your assigned members and recorded training activity.</p></div>
          <div data-testid="text-trainer-branch" className="rounded-xl border border-white/10 bg-white/[.06] px-4 py-2.5"><p className="text-[9px] font-bold uppercase tracking-[.14em] text-white/45">Assigned branch</p>{trainer.isLoading ? <div className="mt-1 h-4 w-32 animate-pulse rounded bg-white/15" /> : <p className="mt-1 text-sm font-bold">{branchName ?? "Branch unavailable"}</p>}</div>
        </div>
      </header>

      {(trainer.isError || enrollments.isError) && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e8b8a5] bg-[#fff5f0] px-4 py-3 text-sm text-[#873e23]"><span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" /> Some trainer information could not be loaded.</span><button data-testid="button-retry-trainer" onClick={retry} className="rounded-lg border border-[#e4b29b] bg-white px-3 py-1.5 text-xs font-bold hover:bg-[#fff0e7]">Try again</button></div>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {trainer.isLoading ? [1, 2, 3].map((item) => <div key={item} className="h-[112px] animate-pulse rounded-2xl border border-[#e7e9e2] bg-white" />) : trainer.data ? <>
          <Stat label="PT enrollments" value={String(trainer.data.summary.ptMembers)} description="Assigned to your staff account" icon={UsersRound} />
          <Stat label="Sessions today" value={String(trainer.data.summary.ptSessionsToday)} description={`Recorded for ${formatDate(trainer.data.today)}`} icon={CalendarDays} />
          <Stat label="Sessions this month" value={String(trainer.data.summary.ptSessionsMonth)} description="Your recorded PT attendance" icon={Dumbbell} />
        </> : !trainer.isError ? <StaffCard className="col-span-full p-5 text-sm text-[#72796d]">Trainer activity is not available yet.</StaffCard> : null}
      </div>

      <MyAppointmentsPanel />

      <NewJoinerGtPanel
        portal="staff"
        title="Assigned member handoff"
        canHandoff
        members={assignedJoiners}
        trainers={joiners.data?.trainers ?? []}
        loading={joiners.isLoading}
        failed={joiners.isError}
        refresh={() => void joiners.refetch()}
        onUpdated={(data) => queryClient.setQueryData(getListNewJoinerGtAssignmentsQueryKey("staff"), data)}
      />

      <StaffCard className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e8ebe3] px-4 py-3.5">
          <div><p className="text-[9px] font-extrabold uppercase tracking-[.16em] text-[#7b8275]">Your records</p><h2 className="mt-0.5 text-sm font-extrabold tracking-tight text-[#252b23]">Members & enrollments</h2></div>
          <div className="flex items-center gap-1 rounded-lg bg-[#f3f5f0] p-1">
            {(["all", "gym", "pt"] as const).map((kind) => <button key={kind} data-testid={`button-filter-enrollment-${kind}`} aria-pressed={filter === kind} onClick={() => setFilter(kind)} className={`rounded-md px-3 py-1.5 text-[10px] font-bold capitalize transition ${filter === kind ? "bg-white text-[#35412e] shadow-sm" : "text-[#7b8275] hover:text-[#35412e]"}`}>{kind === "all" ? "All" : kind === "gym" ? "Gym" : "PT"}</button>)}
          </div>
        </div>
         {enrollments.isLoading ? <div className="space-y-3 p-4">{[1, 2, 3].map((item) => <div key={item} className="h-12 animate-pulse rounded-lg bg-[#f3f5f0]" />)}</div> : visibleEnrollments.length > 0 ? <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-xs"><thead className="bg-[#f7f8f5] text-[9px] font-bold uppercase tracking-[.12em] text-[#858b80]"><tr><th className="px-4 py-2.5">Member</th><th className="px-3 py-2.5">Enrollment</th><th className="px-3 py-2.5">Amount / payment</th><th className="px-3 py-2.5">Dates</th><th className="px-3 py-2.5">Contact</th></tr></thead><tbody className="divide-y divide-[#edf0e9]">{visibleEnrollments.map((record) => <EnrollmentRow key={`${record.kind}-${record.id}`} record={record} />)}</tbody></table></div> : <div className="px-5 py-12 text-center"><div className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-[#edf5e7] text-[#648a43]"><UsersRound className="h-5 w-5" /></div><p className="mt-3 text-sm font-bold text-[#394033]">{filter === "all" ? "No enrollments recorded yet" : `No ${filter === "pt" ? "PT" : "gym"} enrollments yet`}</p><p className="mt-1 text-xs text-[#81877b]">Your assigned-branch member records will appear here when available.</p></div>}
      </StaffCard>
      <p className="px-1 text-[10px] text-[#858b80]">Member records and activity are limited to your signed-in staff account and assigned branch.</p>
    </div>
  </StaffLayout>;
}
