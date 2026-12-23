import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAi360OperationalPilotStatusQueryKey,
  useGetAi360OperationalPilotStatus,
  useSetAi360OperationalPilotControl,
  type Ai360OperationalPilotStatus,
} from "@workspace/api-client-react";
import { AlertTriangle, Clock3, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const agentLabels = [
  ["ai_head", "AI Head", "Read-only monitoring"],
  ["sales", "Sales enquiry", "New records only; blocked pending consent and template"],
  ["renewal", "Renewal", "Blocked pending consent and approved template"],
  ["dues", "Verified overdue", "Blocked; no verified bill due date"],
  ["telecaller", "Telecaller queue", "Human task observation; no automated calls"],
] as const;

function formatTime(value: string | null | undefined) {
  if (!value) return "Not yet reported";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

export default function Ai360OperationalPilotPanel() {
  const queryClient = useQueryClient();
  const queryKey = getGetAi360OperationalPilotStatusQueryKey();
  const statusQuery = useGetAi360OperationalPilotStatus({
    query: { queryKey, refetchInterval: 30_000 },
  });
  const controlMutation = useSetAi360OperationalPilotControl({
    mutation: {
      onSuccess: (status) => {
        queryClient.setQueryData<Ai360OperationalPilotStatus>(queryKey, status);
        toast.success("Pilot controls updated. Customer outreach remains disabled.");
      },
      onError: (error) => toast.error(error.message),
    },
  });
  const status = statusQuery.data;

  return (
    <div className="space-y-5" data-testid="panel-ai360-operational-pilot">
      <Card className="border-amber-300 bg-amber-50 p-5 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="space-y-1">
            <h2 className="font-extrabold">Operational pilot is monitoring-only</h2>
            <p className="text-sm leading-relaxed">
              This production monitor reads only new branch-scoped enquiry and callback-task IDs. It does not send WhatsApp messages, dial customers, reassign staff, or change financial records. The scheduler limits each run to 25 items; any future contact path must share a one-contact-per-person-per-day cap.
            </p>
          </div>
        </div>
      </Card>

      {statusQuery.isLoading ? (
        <Card className="p-6 text-sm text-muted-foreground" data-testid="status-ai360-operational-loading">
          Loading branch monitor status…
        </Card>
      ) : statusQuery.isError ? (
        <Card className="space-y-3 p-6" data-testid="status-ai360-operational-error">
          <p className="text-sm font-semibold text-destructive">
            {statusQuery.error instanceof Error ? statusQuery.error.message : "Could not load pilot status."}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void statusQuery.refetch()} data-testid="button-retry-ai360-operational">
            <RefreshCw className="mr-2 h-4 w-4" /> Retry
          </Button>
        </Card>
      ) : (
        <>
          <Card className="flex flex-col gap-2 p-4 text-xs sm:flex-row sm:items-center sm:justify-between" data-testid="status-ai360-operational-runtime">
            <p>
              Runtime: <strong>{status?.environment}</strong> · W4U credentials:{" "}
              <strong>{status?.providerCredentialsPresent ? "present" : "missing"}</strong>
              <span className="ml-1 text-muted-foreground">(presence only; no connectivity probe)</span>
            </p>
            <p className="font-bold">
              External sends: {status?.externalSendsEnabled ? "enabled" : "disabled"} · Max run: {status?.maxPerRun} · Daily contact cap: {status?.dailyContactCap}
            </p>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            {status?.branches.map((branch) => {
              const engaged = branch.emergencyStopped;
              const totalQueueItems = Object.values(branch.queueCounts).reduce((sum, count) => sum + count, 0);
              return (
                <Card key={branch.gymId} className="space-y-4 p-5" data-testid={`card-operational-branch-${branch.gymId}`}>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                        Branch {branch.gymId}
                      </p>
                      <h3 className="text-lg font-extrabold" data-testid={`text-operational-branch-name-${branch.gymId}`}>
                        {branch.branchName}
                      </h3>
                      <p className={`text-xs ${branch.identityVerified ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>
                        {branch.identityVerified ? "Branch identity verified" : `Identity mismatch: ${branch.actualBranchName ?? "not found"}`}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 self-start rounded-full px-3 py-1 text-xs font-extrabold ${
                        engaged ? "bg-red-600 text-white" : "bg-emerald-700 text-white"
                      }`}
                      data-testid={`status-emergency-stop-${branch.gymId}`}
                    >
                      {engaged ? <ShieldAlert className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                      {engaged ? "EMERGENCY STOP" : "OUTREACH DISABLED"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 rounded-xl bg-muted/50 p-3 text-xs">
                    <div>
                      <p className="font-semibold text-muted-foreground">Last heartbeat</p>
                      <p className="mt-1 font-bold" data-testid={`text-pilot-heartbeat-${branch.gymId}`}>{formatTime(branch.lastHeartbeatAt)}</p>
                    </div>
                    <div>
                      <p className="font-semibold text-muted-foreground">Last scan</p>
                      <p className="mt-1 font-bold" data-testid={`text-pilot-scan-${branch.gymId}`}>{formatTime(branch.lastScanAt)}</p>
                    </div>
                    <div>
                      <p className="font-semibold text-muted-foreground">Queue items, 7 days</p>
                      <p className="mt-1 font-bold">{totalQueueItems}</p>
                    </div>
                    <div>
                      <p className="font-semibold text-muted-foreground">Outreach state</p>
                      <p className="mt-1 font-bold">{branch.outreachEnabled ? "Blocked by server readiness" : "Disabled"}</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">Agent safeguards</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {agentLabels.map(([id, label, detail]) => (
                        <div key={id} className="rounded-lg border border-border p-2.5" data-testid={`status-agent-${id}-${branch.gymId}`}>
                          <p className="text-xs font-bold">{label}</p>
                          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{detail}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {branch.lastError && (
                    <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive" data-testid={`status-pilot-error-${branch.gymId}`}>
                      {branch.lastError}
                    </p>
                  )}

                  <div className="space-y-2 rounded-xl border border-amber-300/70 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/20">
                    <p className="text-xs font-extrabold">Live outreach blockers</p>
                    <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed">
                      {branch.readinessBlockers.map((blocker, index) => (
                        <li key={`${branch.gymId}-${index}`} data-testid={`text-pilot-blocker-${branch.gymId}-${index}`}>{blocker}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                    <Button
                      type="button"
                      size="sm"
                      variant={engaged ? "outline" : "destructive"}
                      disabled={controlMutation.isPending || !branch.identityVerified}
                      onClick={() => controlMutation.mutate({
                        gymId: branch.gymId,
                        data: {
                          outreachEnabled: false,
                          emergencyStopped: !engaged,
                        },
                      })}
                      data-testid={`button-emergency-stop-${branch.gymId}`}
                    >
                      {engaged ? "Clear emergency stop" : "Engage emergency stop"}
                    </Button>
                    <span className="inline-flex items-center gap-1.5 self-center text-[11px] text-muted-foreground">
                      <Clock3 className="h-3.5 w-3.5" />
                      Clearing the stop does not enable outreach.
                    </span>
                  </div>
                </Card>
              );
            })}
          </div>

          <Card className="space-y-3 p-5">
            <div>
              <h3 className="font-extrabold">Recent dry-run evidence</h3>
              <p className="text-xs text-muted-foreground">Only internal source IDs are shown; no customer names or phone numbers are stored in this queue.</p>
            </div>
            {!status?.recentQueue.length ? (
              <p className="py-5 text-center text-sm text-muted-foreground" data-testid="text-operational-queue-empty">
                No post-watermark events have been observed.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3">Time</th>
                      <th className="py-2 pr-3">Branch</th>
                      <th className="py-2 pr-3">Agent</th>
                      <th className="py-2 pr-3">Source</th>
                      <th className="py-2 pr-3">State</th>
                      <th className="py-2">Evidence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {status.recentQueue.map((item) => (
                      <tr key={item.id} data-testid={`row-operational-queue-${item.id}`}>
                        <td className="py-2 pr-3">{formatTime(item.createdAt)}</td>
                        <td className="py-2 pr-3">{item.gymId}</td>
                        <td className="py-2 pr-3">{item.agentId}</td>
                        <td className="py-2 pr-3">{item.sourceType} #{item.sourceId}</td>
                        <td className="py-2 pr-3 font-bold">{item.status}</td>
                        <td className="py-2">{item.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
