import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Panel, Failed, Skel } from "@/components/dashboard/Sales360";
import { AppointmentItem } from "./AppointmentParts";
import { errorText, isOpen, myAppointmentsApi, type AppointmentAction } from "./memberServicesShared";

/** The assigned employee's own member appointments: confirm, then mark completed. */
export function MyAppointmentsPanel() {
  const queryClient = useQueryClient();
  const key = ["my-member-appointments"];
  const query = useQuery({ queryKey: key, queryFn: myAppointmentsApi.list, refetchInterval: 120_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showPast, setShowPast] = useState(false);

  const act = async (id: number, action: AppointmentAction) => {
    setBusy(true); setError("");
    try { queryClient.setQueryData(key, await myAppointmentsApi.act(id, action)); return true; }
    catch (e) { setError(errorText(e, "Could not update the appointment.")); return false; }
    finally { setBusy(false); }
  };

  const rows = query.data ?? [];
  const open = rows.filter((r) => isOpen(r.status));
  const past = rows.filter((r) => !isOpen(r.status)).reverse();
  const pending = open.filter((r) => r.status === "pending").length;

  return (
    <Panel title={`My member appointments${pending ? ` · ${pending} to confirm` : ""}`}>
      <p className="px-4 pb-2 text-xs text-zinc-500">Appointments assigned to you. Confirm new ones, then mark them completed after the session. Ask the branch desk to reschedule or cancel.</p>
      {error && <p role="alert" className="px-4 pb-2 text-sm text-red-600">{error}</p>}
      <div className="px-4 pb-4">
        {query.isLoading ? <Skel /> : query.isError ? <Failed onRetry={() => void query.refetch()} /> : (
          <>
            {open.length === 0 ? <p className="text-sm text-zinc-500">No upcoming appointments.</p> : (
              <ul className="space-y-2">
                {open.map((a) => <AppointmentItem key={a.id} item={a} overview={undefined} busy={busy} allowManage={false} showMember onAct={(action) => act(a.id, action)} />)}
              </ul>
            )}
            {past.length > 0 && (
              <button type="button" onClick={() => setShowPast((v) => !v)} className="mt-3 text-xs font-semibold text-orange-700">
                {showPast ? "Hide" : "Show"} completed & cancelled ({past.length}, last 30 days)
              </button>
            )}
            {showPast && <ul className="mt-2 space-y-2">{past.map((a) => <AppointmentItem key={a.id} item={a} overview={undefined} busy={busy} allowManage={false} showMember onAct={(action) => act(a.id, action)} />)}</ul>}
          </>
        )}
      </div>
    </Panel>
  );
}
