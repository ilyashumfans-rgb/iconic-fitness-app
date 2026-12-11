import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Eye, Loader2, Play, Save } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import {
  aiBrainApi,
  type AiBrainModuleKey,
  type AutomationKey,
  type AutomationRun,
  type AutomationSettings,
} from "@/lib/aiBrainApi";

export const MODULE_AUTOMATION: Partial<Record<AiBrainModuleKey, AutomationKey>> = {
  lead_distribution: "lead_distribution",
  whatsapp_automation: "whatsapp_followups",
  retention_agent: "retention",
  membership_management: "renewal",
};

const AUTOMATION_INFO: Record<AutomationKey, { title: string; summary: string }> = {
  lead_distribution: {
    title: "Automatic lead assignment",
    summary: "Routes new, unassigned leads to their branch and assigns the Sales expert with the lightest workload and best recent conversion. The assignee is notified.",
  },
  whatsapp_followups: {
    title: "Automatic WhatsApp follow-ups",
    summary: "Follows up new enquiries that are still new after the delay, and enquiries whose scheduled call was missed.",
  },
  retention: {
    title: "Retention agent",
    summary: "Finds current members with no check-in for the set number of days, sends a nudge and creates a Follow-up Call task for a Sales expert at their branch. Branches that do not record check-ins are skipped.",
  },
  renewal: {
    title: "Renewal outreach",
    summary: "Sends a renewal reminder before expiry and creates a Renewal Call task for Sales. Upgrades are suggested in the task; nothing is ever charged automatically.",
  },
};

export const AUTOMATION_LABEL: Record<string, string> = {
  lead_distribution: "Lead assignment",
  whatsapp_followups: "WhatsApp follow-ups",
  retention: "Retention",
  renewal: "Renewal",
};

const ACTION_LABEL: Record<string, string> = { assign: "Assign lead", message: "Message", call_task: "Call task" };

const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";

const istDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function resultTone(result: string) {
  if (result === "done" || result === "sent") return "text-green-600 dark:text-[#4ade80]";
  if (result === "failed") return "text-red-600 dark:text-red-300";
  if (result.startsWith("deferred") || result === "skipped" || result === "already done") return "text-amber-600 dark:text-amber-400";
  return "text-foreground/80";
}

function NumberField({ label, value, onChange, min, max }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number }) {
  return (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className={`${field} mt-1`} />
    </label>
  );
}

function TemplateField({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId: string }) {
  return (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <textarea rows={3} maxLength={1000} value={value} onChange={(e) => onChange(e.target.value)} className={`${field} mt-1 font-normal`} data-testid={testId} />
    </label>
  );
}

function RunResult({ run }: { run: AutomationRun }) {
  const c = run.counts;
  return (
    <div className="rounded-xl border border-border bg-muted/50 p-3" data-testid="panel-automation-result">
      <p className="text-sm font-semibold text-foreground">
        {run.dryRun ? "Preview" : "Run complete"} · {run.branch}
      </p>
      <p className="mt-1 text-[12.5px] text-foreground/80">
        {run.dryRun
          ? `${c.planned} action${c.planned === 1 ? "" : "s"} would run${c.deferred ? `, ${c.deferred} message${c.deferred === 1 ? "" : "s"} deferred` : ""}. Nothing was changed.`
          : `Done ${c.done}, sent ${c.sent}, failed ${c.failed}, skipped ${c.skipped}, deferred ${c.deferred + c.capped}.`}
        {run.quietHours && " Quiet hours are on, so messages wait until they end."}
        {!run.messagingConfigured && " WhatsApp/SMS is not configured in Messaging settings, so messages are held."}
      </p>
      {run.actions.length > 0 && (
        <div className="mt-2 max-h-64 overflow-y-auto">
          <table className="w-full min-w-[480px] text-left text-[12.5px]">
            <tbody>
              {run.actions.map((a, i) => (
                <tr key={i} className="border-b border-border last:border-0">
                  <td className="py-1.5 pr-2 text-muted-foreground">{ACTION_LABEL[a.action] ?? a.action}</td>
                  <td className="py-1.5 pr-2 font-medium text-foreground">{a.target}</td>
                  <td className="py-1.5 pr-2 text-foreground/80">{a.branch}</td>
                  <td className="py-1.5 pr-2 text-foreground/80">{a.description}</td>
                  <td className={`py-1.5 font-semibold ${resultTone(a.status)}`}>{a.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ActionLog({ automation, gymId, title = "Action log" }: { automation?: AutomationKey | null; gymId?: number | null; title?: string }) {
  const q = useQuery({
    queryKey: ["ai-automation-log", automation ?? null, gymId ?? null],
    queryFn: () => aiBrainApi.automationLog({ automation, gymId, limit: 50 }),
    refetchInterval: 60_000,
  });
  const rows = q.data?.actions ?? [];
  return (
    <div className="rounded-2xl border border-border bg-card p-4" data-testid={`panel-action-log-${automation ?? "all"}`}>
      <h4 className="mb-3 text-sm font-bold text-foreground">{title}</h4>
      {q.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : q.isError ? (
        <p className="text-sm text-red-600 dark:text-red-300">{(q.error as Error).message}</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No automatic actions yet.</p>
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="w-full min-w-[640px] text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-border text-[11px] uppercase tracking-[0.06em] text-muted-foreground">
                <th className="py-2 pr-2 font-semibold">When</th>
                {!automation && <th className="py-2 pr-2 font-semibold">Automation</th>}
                <th className="py-2 pr-2 font-semibold">What</th>
                <th className="py-2 pr-2 font-semibold">Who</th>
                <th className="py-2 pr-2 font-semibold">Branch</th>
                <th className="py-2 pr-2 font-semibold">Result</th>
                <th className="py-2 font-semibold">By</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border text-foreground last:border-0">
                  <td className="whitespace-nowrap py-1.5 pr-2 text-foreground/80">{istDateTime(r.createdAt)}</td>
                  {!automation && <td className="py-1.5 pr-2">{AUTOMATION_LABEL[r.automation] ?? r.automation}</td>}
                  <td className="py-1.5 pr-2">{r.detail || ACTION_LABEL[r.action] || r.action}</td>
                  <td className="py-1.5 pr-2 font-medium">{r.target}</td>
                  <td className="py-1.5 pr-2 text-foreground/80">{r.branch}</td>
                  <td className={`py-1.5 pr-2 font-semibold ${resultTone(r.result)}`}>{r.result}</td>
                  <td className="py-1.5 text-foreground/80">{r.by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AutomationPanel({ automation, gymId, branchName }: { automation: AutomationKey; gymId: number | null; branchName: string }) {
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["ai-automations"], queryFn: aiBrainApi.automations });
  const [draft, setDraft] = useState<AutomationSettings | null>(null);
  const [lastRun, setLastRun] = useState<AutomationRun | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    if (settingsQ.data) setDraft(settingsQ.data.settings);
  }, [settingsQ.data]);
  useEffect(() => setLastRun(null), [gymId, automation]);

  const save = useMutation({
    mutationFn: (patch: Partial<AutomationSettings>) => aiBrainApi.saveAutomationSettings(patch),
    onSuccess: (data) => {
      qc.setQueryData(["ai-automations"], (old: { settings: AutomationSettings; messagingConfigured: boolean } | undefined) =>
        old ? { ...old, settings: data.settings } : old);
      setDraft(data.settings);
    },
  });
  const run = useMutation({
    mutationFn: (dryRun: boolean) => aiBrainApi.runAutomation(automation, { gymId, dryRun }),
    onSuccess: (data) => {
      setLastRun(data);
      if (!data.dryRun) {
        void qc.invalidateQueries({ queryKey: ["ai-automation-log"] });
        void qc.invalidateQueries({ queryKey: ["ai-brain-module"] });
      }
    },
  });

  const info = AUTOMATION_INFO[automation];
  const enabled = settingsQ.data?.settings.switches[automation] ?? false;
  const set = (patch: Partial<AutomationSettings>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const setTpl = (key: keyof AutomationSettings["templates"], value: string) =>
    setDraft((d) => (d ? { ...d, templates: { ...d.templates, [key]: value } } : d));
  const sendsMessages = automation !== "lead_distribution";

  return (
    <div className="space-y-3 rounded-2xl border border-[#22c55e]/30 bg-card p-4" data-testid={`panel-automation-${automation}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="flex items-center gap-2 text-sm font-bold text-foreground"><Bot className="h-4 w-4 text-green-600 dark:text-[#4ade80]" /> {info.title}</h4>
          <p className="mt-1 max-w-2xl text-[12.5px] text-muted-foreground">{info.summary}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold text-foreground">
          {enabled ? "On" : "Off"}
          <Switch
            checked={enabled}
            disabled={!settingsQ.data || save.isPending}
            onCheckedChange={(checked) => save.mutate({ switches: { ...settingsQ.data!.settings.switches, [automation]: checked } })}
            aria-label={`Turn ${info.title} ${enabled ? "off" : "on"}`}
            data-testid={`switch-automation-${automation}`}
          />
        </label>
      </div>
      <p className="text-[12px] text-muted-foreground">
        {enabled
          ? "Runs automatically about every 5 minutes while the CRM is in use, across all branches."
          : "Automatic runs are off. You can still preview or run it once for the selected branch."}
        {sendsMessages && settingsQ.data && !settingsQ.data.messagingConfigured && " WhatsApp/SMS is not configured in Messaging settings, so messages will be held."}
      </p>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => run.mutate(true)} disabled={run.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50" data-testid={`button-preview-${automation}`}>
          {run.isPending && run.variables === true ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />} Preview ({branchName})
        </button>
        <button type="button" disabled={run.isPending}
          onClick={() => { if (window.confirm(`Run ${info.title.toLowerCase()} now for ${branchName}? Actions are recorded in the log.`)) run.mutate(false); }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-50" data-testid={`button-run-${automation}`}>
          {run.isPending && run.variables === false ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Run now
        </button>
        <button type="button" onClick={() => setShowSettings((v) => !v)}
          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-foreground/80 hover:bg-muted" data-testid={`button-settings-${automation}`}>
          {showSettings ? "Hide settings" : "Settings"}
        </button>
      </div>
      {run.isError && <p className="text-sm text-red-600 dark:text-red-300">{(run.error as Error).message}</p>}
      {lastRun && <RunResult run={lastRun} />}

      {showSettings && draft && (
        <form
          className="space-y-3 rounded-xl border border-border p-3"
          onSubmit={(e) => { e.preventDefault(); const { switches: _s, updatedAt: _u, ...rest } = draft; save.mutate(rest); }}
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {automation === "whatsapp_followups" && (
              <>
                <NumberField label="New enquiry delay (hours)" min={0} max={72} value={draft.newEnquiryDelayHours} onChange={(n) => set({ newEnquiryDelayHours: n })} />
                <NumberField label="Missed call grace (hours)" min={0} max={48} value={draft.missedCallGraceHours} onChange={(n) => set({ missedCallGraceHours: n })} />
              </>
            )}
            {automation === "retention" && (
              <NumberField label="Inactive after (days)" min={3} max={90} value={draft.retentionDays} onChange={(n) => set({ retentionDays: n })} />
            )}
            {automation === "renewal" && (
              <NumberField label="Days before expiry" min={0} max={30} value={draft.renewalDays} onChange={(n) => set({ renewalDays: n })} />
            )}
            <NumberField label="Max targets per run" min={1} max={200} value={draft.maxActionsPerRun} onChange={(n) => set({ maxActionsPerRun: n })} />
            {sendsMessages && (
              <>
                <NumberField label="Messages per member per day" min={1} max={5} value={draft.dailyCapPerMember} onChange={(n) => set({ dailyCapPerMember: n })} />
                <NumberField label="Quiet hours start (IST, 0-23)" min={0} max={23} value={draft.quietHours.start} onChange={(n) => set({ quietHours: { ...draft.quietHours, start: n } })} />
                <NumberField label="Quiet hours end (IST, 0-23)" min={0} max={23} value={draft.quietHours.end} onChange={(n) => set({ quietHours: { ...draft.quietHours, end: n } })} />
              </>
            )}
          </div>
          {automation === "whatsapp_followups" && (
            <>
              <TemplateField label="New enquiry message" value={draft.templates.newEnquiry} onChange={(v) => setTpl("newEnquiry", v)} testId="input-template-new-enquiry" />
              <TemplateField label="Missed call message" value={draft.templates.missedCall} onChange={(v) => setTpl("missedCall", v)} testId="input-template-missed-call" />
            </>
          )}
          {automation === "retention" && (
            <TemplateField label="Inactive member message" value={draft.templates.inactive} onChange={(v) => setTpl("inactive", v)} testId="input-template-inactive" />
          )}
          {automation === "renewal" && (
            <TemplateField label="Renewal reminder message" value={draft.templates.renewal} onChange={(v) => setTpl("renewal", v)} testId="input-template-renewal" />
          )}
          {sendsMessages && (
            <p className="text-[12px] text-muted-foreground">
              Placeholders: {"{{name}}"} (first name), {"{{branch}}"}{automation === "renewal" && <>, {"{{plan}}"}, {"{{expiryDate}}"}, {"{{daysLeft}}"}</>}. Quiet hours, the daily cap and limits are shared by all automations.
            </p>
          )}
          <div className="flex items-center gap-3">
            <button type="submit" disabled={save.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-50" data-testid={`button-save-settings-${automation}`}>
              {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save settings
            </button>
            {save.isError && <span className="text-sm text-red-600 dark:text-red-300">{(save.error as Error).message}</span>}
            {save.isSuccess && <span className="text-sm text-green-600 dark:text-[#4ade80]">Saved</span>}
          </div>
        </form>
      )}

      <ActionLog automation={automation} gymId={gymId} title="Recent actions" />
    </div>
  );
}
