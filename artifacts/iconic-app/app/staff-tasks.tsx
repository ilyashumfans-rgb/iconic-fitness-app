import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Linking, RefreshControl, View } from "react-native";

import { AppText } from "@/components/AppText";
import { ScheduleCallModal, TASK_CALL_TYPES } from "@/components/staff-crm/FollowUpModal";
import {
  ChipRow,
  confirmAsk,
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  Field,
  FormModal,
  notify,
  PrimaryButton,
  SearchBox,
  SelectField,
  StatTile,
  StatusPill,
} from "@/components/staff-crm/ui";
import { S } from "@/components/staff-dashboard/shared";
import {
  callTasksApi,
  enquiriesApi,
  fmtDateTime,
  istDay,
  istDayOf,
  istLocalToIso,
  shiftDay,
  type CallOutcome,
  type CallTask,
  type CrmLead,
} from "@/lib/staffCrm";

const OUTCOMES: { value: CallOutcome; label: string }[] = [
  { value: "connected", label: "Connected" },
  { value: "no_answer", label: "No answer" },
  { value: "callback_requested", label: "Callback requested" },
  { value: "not_interested", label: "Not interested" },
  { value: "converted", label: "Converted" },
];
const UNASSIGNED = "__unassigned__";
type CallStatus = "all" | "due" | "upcoming" | "missed" | "attempted";
type DatePreset = "today" | "tomorrow" | "week" | "all" | "custom";

const STATUS_COLOR: Record<string, string> = { upcoming: "#2563EB", missed: "#DC2626", attempted: "#16A34A", cancelled: "#6B7280" };
const statusLabel = (s: string) => (s === "missed" ? "Missed" : s === "attempted" ? "Attempted" : s === "cancelled" ? "Cancelled" : "Upcoming");

export default function StaffTasksScreen() {
  const [rows, setRows] = useState<CallTask[]>([]);
  const [assignees, setAssignees] = useState<string[]>([]);
  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const today = istDay();
  const [preset, setPreset] = useState<DatePreset>("today");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [callStatus, setCallStatus] = useState<CallStatus>("all");
  const [assignee, setAssignee] = useState("all");
  const [callType, setCallType] = useState("all");
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"upcoming" | "attempted">("upcoming");

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [action, setAction] = useState<{ kind: "attempt" | "reschedule"; task: CallTask } | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome>("connected");
  const [notes, setNotes] = useState("");
  const [rDay, setRDay] = useState("");
  const [rTime, setRTime] = useState("");
  const [rAssignee, setRAssignee] = useState("");
  const [rType, setRType] = useState("");
  const [actionErr, setActionErr] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoadErr(null);
    const [t, l] = await Promise.allSettled([callTasksApi.list(), enquiriesApi.list()]);
    if (t.status === "fulfilled") {
      setRows(t.value.rows);
      setAssignees(t.value.assignees);
    } else setLoadErr(t.reason instanceof Error ? t.reason.message : "Could not load call tasks.");
    if (l.status === "fulfilled") setLeads(l.value);
  }, []);
  useEffect(() => {
    void load().finally(() => setLoading(false));
  }, [load]);

  const applyPreset = (p: DatePreset) => {
    setPreset(p);
    if (p === "today") {
      setFrom(today);
      setTo(today);
    } else if (p === "tomorrow") {
      setFrom(shiftDay(today, 1));
      setTo(shiftDay(today, 1));
    } else if (p === "week") {
      setFrom(today);
      setTo(shiftDay(today, 6));
    } else if (p === "all") {
      setFrom("2000-01-01");
      setTo("2100-12-31");
    }
  };

  const allAssignees = useMemo(
    () => [...new Set([...assignees, ...rows.map((r) => r.assignedTo.trim()).filter(Boolean)])].sort(),
    [assignees, rows],
  );
  const callTypes = useMemo(() => [...new Set([...TASK_CALL_TYPES, ...rows.map((r) => r.callType)])], [rows]);

  const filtered = useMemo(() => {
    const ql = q.trim().toLowerCase();
    // Missed calls are always shown regardless of the start date, like the web "Missed" view.
    const effFrom = callStatus === "missed" ? "2000-01-01" : from;
    return rows.filter((r) => {
      const day = istDayOf(r.scheduledAt) ?? "";
      if (day < effFrom || day > to) return false;
      if (assignee === UNASSIGNED ? Boolean(r.assignedTo.trim()) : assignee !== "all" && r.assignedTo.trim() !== assignee) return false;
      if (callType !== "all" && r.callType !== callType) return false;
      if (callStatus === "due") {
        if (r.displayStatus !== "upcoming" || day !== today) return false;
      } else if (callStatus !== "all" && r.displayStatus !== callStatus) return false;
      return !ql || `${r.memberName} ${r.mobile} ${r.gymName} ${r.source} ${r.assignedTo}`.toLowerCase().includes(ql);
    });
  }, [rows, q, from, to, assignee, callType, callStatus, today]);

  const counts = useMemo(() => {
    const due = rows.filter((r) => r.displayStatus === "upcoming" && istDayOf(r.scheduledAt) === today).length;
    const missed = rows.filter((r) => r.displayStatus === "missed").length;
    const attemptedToday = rows.filter((r) => r.displayStatus === "attempted" && istDayOf(r.attemptedAt) === today).length;
    const upcoming = rows.filter((r) => r.displayStatus === "upcoming").length;
    return { due, missed, attemptedToday, upcoming };
  }, [rows, today]);

  const upcomingRows = filtered.filter((r) => r.displayStatus !== "attempted").sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const attemptedRows = filtered.filter((r) => r.displayStatus === "attempted").sort((a, b) => (b.attemptedAt ?? "").localeCompare(a.attemptedAt ?? ""));
  const shown = tab === "upcoming" ? upcomingRows : attemptedRows;

  const leadChoices = useMemo(
    () =>
      leads
        .filter((l) => ["new", "contacted", "qualified"].includes((l.status || "").toLowerCase()))
        .map((l) => ({ id: l.id, label: `${l.name || "Unnamed"} · ${l.phone}${l.gymName ? ` · ${l.gymName.trim()}` : ""}` })),
    [leads],
  );

  const openAction = (kind: "attempt" | "reschedule", task: CallTask) => {
    setAction({ kind, task });
    setOutcome("connected");
    setNotes(kind === "reschedule" ? task.notes : "");
    const ist = new Date(new Date(task.scheduledAt).getTime() + 330 * 60_000).toISOString();
    setRDay(kind === "reschedule" ? ist.slice(0, 10) : "");
    setRTime(kind === "reschedule" ? ist.slice(11, 16) : "");
    setRAssignee(task.assignedTo || "");
    setRType(task.callType);
    setActionErr("");
  };

  const replaceRow = (t: CallTask) => setRows((cur) => cur.map((r) => (r.id === t.id ? t : r)));

  const submitAction = async () => {
    if (!action) return;
    setSaving(true);
    setActionErr("");
    try {
      if (action.kind === "attempt") {
        const t = await callTasksApi.update(action.task.id, { action: "attempt", outcome, notes: notes.trim() });
        replaceRow(t);
      } else {
        const scheduledAt = istLocalToIso(`${rDay} ${rTime}`);
        if (!scheduledAt) {
          setActionErr("Enter a valid date (YYYY-MM-DD) and time (HH:MM).");
          setSaving(false);
          return;
        }
        const t = await callTasksApi.update(action.task.id, {
          action: "reschedule",
          scheduledAt,
          callType: rType.trim(),
          assignedTo: rAssignee.trim(),
          notes: notes.trim(),
        });
        replaceRow(t);
      }
      setAction(null);
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  const cancelTask = async (task: CallTask) => {
    const ok = await confirmAsk("Cancel call", `Cancel the ${task.callType} for ${task.memberName}?`, "Cancel call");
    if (!ok) return;
    try {
      const t = await callTasksApi.update(task.id, { action: "cancel" });
      replaceRow(t);
    } catch (e) {
      notify("Could not cancel", e instanceof Error ? e.message : "Please try again.");
    }
  };

  const header = (
    <View style={crmStyles.filters}>
      <View style={crmStyles.statsRow}>
        <StatTile label="Due today" value={counts.due} tone="amber" />
        <StatTile label="Missed" value={counts.missed} tone="red" />
        <StatTile label="Upcoming" value={counts.upcoming} />
        <StatTile label="Done today" value={counts.attemptedToday} tone="green" />
      </View>
      <SearchBox value={q} onChange={setQ} placeholder="Search name, mobile, branch" />
      <ChipRow<DatePreset>
        value={preset}
        onChange={applyPreset}
        testIDPrefix="date"
        options={[
          { value: "today", label: "Today" },
          { value: "tomorrow", label: "Tomorrow" },
          { value: "week", label: "Next 7 days" },
          { value: "all", label: "All dates" },
          { value: "custom", label: "Custom" },
        ]}
      />
      {preset === "custom" ? (
        <View style={[crmStyles.padX, crmStyles.twoCol]}>
          <View style={crmStyles.col}>
            <Field label="From (YYYY-MM-DD)" value={from} onChange={setFrom} maxLength={10} />
          </View>
          <View style={crmStyles.col}>
            <Field label="To (YYYY-MM-DD)" value={to} onChange={setTo} maxLength={10} />
          </View>
        </View>
      ) : null}
      <ChipRow<CallStatus>
        value={callStatus}
        onChange={setCallStatus}
        testIDPrefix="call-status"
        options={[
          { value: "all", label: "All calls" },
          { value: "due", label: "Due today" },
          { value: "upcoming", label: "Upcoming" },
          { value: "missed", label: "Missed" },
          { value: "attempted", label: "Attempted" },
        ]}
      />
      <View style={[crmStyles.padX, crmStyles.twoCol]}>
        <View style={crmStyles.col}>
          <SelectField
            label=""
            value={assignee}
            onChange={setAssignee}
            options={[{ value: "all", label: "All staff" }, { value: UNASSIGNED, label: "Unassigned" }, ...allAssignees.map((a) => ({ value: a, label: a }))]}
          />
        </View>
        <View style={crmStyles.col}>
          <SelectField
            label=""
            value={callType}
            onChange={setCallType}
            options={[{ value: "all", label: "All call types" }, ...callTypes.map((c) => ({ value: c, label: c }))]}
          />
        </View>
      </View>
      <ChipRow
        value={tab}
        onChange={(v) => setTab(v as "upcoming" | "attempted")}
        options={[
          { value: "upcoming", label: "To call", count: upcomingRows.length },
          { value: "attempted", label: "Attempted", count: attemptedRows.length },
        ]}
      />
      {loadErr ? (
        <View style={crmStyles.padX}>
          <ErrorText>{loadErr}</ErrorText>
        </View>
      ) : null}
    </View>
  );

  const renderTask = ({ item: t }: { item: CallTask }) => (
    <View style={crmStyles.rowCard} testID={`task-${t.id}`}>
      <View style={crmStyles.rowTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText weight="700" size={15} color={S.text}>
            {t.memberName}
          </AppText>
          <AppText size={12} color={S.muted}>
            {t.callType} · {fmtDateTime(t.scheduledAt)}
          </AppText>
          <AppText size={12} color={S.muted}>
            {t.mobile || "No number"} · {t.gymName?.trim() || t.source || "Enquiry"} · Enquiry #{t.leadId}
          </AppText>
        </View>
        <StatusPill label={statusLabel(t.displayStatus)} color={STATUS_COLOR[t.displayStatus] ?? S.muted} />
      </View>
      <AppText size={12} color={t.assignedTo ? S.text : S.amber}>
        Staff: {t.assignedTo || "Unassigned"}
        {t.outcome ? ` · Outcome: ${t.outcome.replace(/_/g, " ")}` : ""}
        {t.leadStatus ? ` · Lead: ${t.leadStatus}` : ""}
      </AppText>
      {t.notes ? (
        <AppText size={12} color={S.muted} numberOfLines={3}>
          {t.notes}
        </AppText>
      ) : null}
      <View style={crmStyles.rowActions}>
        <PrimaryButton small tone="light" icon="phone" label="Call" disabled={!t.mobile} onPress={() => void Linking.openURL(`tel:${t.mobile}`)} />
        {t.status === "scheduled" ? (
          <>
            <PrimaryButton small icon="check" label="Log attempt" onPress={() => openAction("attempt", t)} testID={`button-attempt-${t.id}`} />
            <PrimaryButton small tone="light" icon="clock" label="Reschedule" onPress={() => openAction("reschedule", t)} />
            <PrimaryButton small tone="red" icon="x" label="Cancel" onPress={() => void cancelTask(t)} />
          </>
        ) : null}
      </View>
    </View>
  );

  return (
    <CrmScreen
      title="Call tasks"
      subtitle="Enquiry call taskboard"
      right={<PrimaryButton small icon="plus" label="Schedule" onPress={() => setScheduleOpen(true)} testID="button-schedule-call" />}
    >
      {loading ? (
        <View style={{ paddingTop: 60 }}>
          <ActivityIndicator color={S.green} />
        </View>
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(t) => String(t.id)}
          renderItem={renderTask}
          ListHeaderComponent={header}
          ListHeaderComponentStyle={{ marginHorizontal: -14 }}
          ListEmptyComponent={<EmptyState icon="calendar" title="Nothing in this list" body="Adjust your filters or schedule a call for an enquiry." />}
          contentContainerStyle={crmStyles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
              tintColor={S.green}
            />
          }
          keyboardShouldPersistTaps="handled"
        />
      )}

      <ScheduleCallModal
        visible={scheduleOpen}
        leadChoices={leadChoices}
        assignees={allAssignees}
        callTypes={TASK_CALL_TYPES}
        requireAssignee={false}
        onClose={() => setScheduleOpen(false)}
        onSaved={(task) => {
          setScheduleOpen(false);
          setRows((cur) => [...cur, task]);
          notify("Call scheduled", `${task.memberName} · ${fmtDateTime(task.scheduledAt)}`);
        }}
      />

      <FormModal
        visible={!!action}
        title={action?.kind === "attempt" ? `Log attempt · ${action.task.memberName}` : `Reschedule · ${action?.task.memberName ?? ""}`}
        onClose={() => setAction(null)}
        footer={
          <>
            <View style={crmStyles.col}>
              <PrimaryButton tone="light" label="Close" onPress={() => setAction(null)} />
            </View>
            <View style={crmStyles.col}>
              <PrimaryButton label="Save" icon="check" busy={saving} onPress={() => void submitAction()} testID="button-save-task-action" />
            </View>
          </>
        }
      >
        {action?.kind === "attempt" ? (
          <SelectField label="Outcome" required value={outcome} onChange={(v) => setOutcome(v as CallOutcome)} options={OUTCOMES} />
        ) : (
          <>
            <View style={crmStyles.twoCol}>
              <View style={crmStyles.col}>
                <Field label="Date (YYYY-MM-DD)" required value={rDay} onChange={setRDay} maxLength={10} />
              </View>
              <View style={crmStyles.col}>
                <Field label="Time (HH:MM)" required value={rTime} onChange={setRTime} maxLength={5} />
              </View>
            </View>
            <SelectField label="Call type" value={rType} onChange={setRType} options={callTypes.map((c) => ({ value: c, label: c }))} />
            <SelectField
              label="Assign to"
              value={rAssignee}
              onChange={setRAssignee}
              options={[{ value: "", label: "Unassigned" }, ...allAssignees.map((a) => ({ value: a, label: a }))]}
            />
          </>
        )}
        <Field label="Notes" value={notes} onChange={setNotes} multiline maxLength={1000} />
        <ErrorText>{actionErr}</ErrorText>
      </FormModal>
    </CrmScreen>
  );
}
