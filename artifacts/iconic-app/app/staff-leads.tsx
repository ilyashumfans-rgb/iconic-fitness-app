import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Linking, Pressable, RefreshControl, View } from "react-native";

import { AppText } from "@/components/AppText";
import { AddEnquiryModal } from "@/components/staff-crm/AddEnquiryModal";
import { ScheduleCallModal } from "@/components/staff-crm/FollowUpModal";
import {
  ChipRow,
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  Field,
  FormModal,
  notify,
  OptionSheet,
  Pager,
  PrimaryButton,
  SearchBox,
  StatTile,
  StatusPill,
} from "@/components/staff-crm/ui";
import { S } from "@/components/staff-dashboard/shared";
import {
  callTasksApi,
  enquiriesApi,
  fmtDateTime,
  fmtDay,
  istDay,
  istDayOf,
  shiftDay,
  type CallTask,
  type CrmLead,
  type EnquiryOptions,
} from "@/lib/staffCrm";

const PAGE_SIZE = 25;
const STATUSES = ["new", "contacted", "qualified", "converted", "lost"] as const;
const STATUS_LABEL: Record<string, string> = { new: "New", contacted: "Contacted", qualified: "Qualified", converted: "Converted", lost: "Lost" };
const STATUS_COLOR: Record<string, string> = { new: "#2563EB", contacted: "#0891B2", qualified: "#D97706", converted: "#16A34A", lost: "#DC2626" };
const CALL_TAG_COLOR: Record<string, string> = { cold: "#2563EB", warm: "#EA580C", hot: "#DC2626" };
const OPEN = new Set(["new", "contacted", "qualified"]);
type Range = "all" | "today" | "last7" | "last30";

function enquiryDay(r: CrmLead): string | null {
  const ed = r.partnerEnquiry?.enquiryDate;
  if (ed && /^\d{4}-\d{2}-\d{2}$/.test(ed)) return ed;
  return istDayOf(r.createdAt);
}
function inRange(day: string | null, range: Range): boolean {
  if (range === "all") return true;
  if (!day) return false;
  const today = istDay();
  if (range === "today") return day === today;
  return day >= shiftDay(today, range === "last7" ? -6 : -29) && day <= today;
}
const digitsOf = (p: string) => p.replace(/\D/g, "").slice(-10);

export default function StaffEnquiriesScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<CrmLead[]>([]);
  const [tasks, setTasks] = useState<CallTask[]>([]);
  const [options, setOptions] = useState<EnquiryOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const [range, setRange] = useState<Range>("all");
  const [branch, setBranch] = useState("all");
  const [status, setStatus] = useState<string>("all");
  const [lostOnly, setLostOnly] = useState(false);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const [addOpen, setAddOpen] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [picker, setPicker] = useState<{ kind: "status" | "owner"; lead: CrmLead } | null>(null);
  const [followUpLead, setFollowUpLead] = useState<CrmLead | null>(null);
  const [notesLead, setNotesLead] = useState<CrmLead | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [notesErr, setNotesErr] = useState("");

  const load = useCallback(async () => {
    setLoadErr(null);
    const [leadsR, tasksR, optsR] = await Promise.allSettled([enquiriesApi.list(), callTasksApi.list(), enquiriesApi.options()]);
    if (leadsR.status === "fulfilled") setRows(leadsR.value);
    else setLoadErr(leadsR.reason instanceof Error ? leadsR.reason.message : "Could not load enquiries.");
    if (tasksR.status === "fulfilled") setTasks(tasksR.value.rows);
    if (optsR.status === "fulfilled") setOptions(optsR.value);
  }, []);

  useEffect(() => {
    void load().finally(() => setLoading(false));
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const branches = useMemo(() => {
    const m = new Map<number, string>();
    for (const r of rows) if (r.gymId != null) m.set(r.gymId, (r.gymName || `Branch ${r.gymId}`).trim());
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);

  const scoped = useMemo(() => {
    const ql = q.toLowerCase().trim();
    return rows.filter((r) => {
      if (!inRange(enquiryDay(r), range)) return false;
      if (branch !== "all" && String(r.gymId) !== branch) return false;
      if (!ql) return true;
      return [r.name, r.phone, r.email, r.city, r.partnerEnquiry?.locality, String(r.id)].some((v) => (v ?? "").toLowerCase().includes(ql));
    });
  }, [rows, q, branch, range]);

  const summary = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of scoped) c[r.status] = (c[r.status] ?? 0) + 1;
    return { total: scoped.length, open: scoped.filter((r) => OPEN.has(r.status)).length, c };
  }, [scoped]);

  const visible = useMemo(
    () =>
      scoped
        .filter((r) => (lostOnly ? r.status === "lost" : status === "all" || r.status === status))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [scoped, status, lostOnly],
  );
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const curPage = Math.min(page, totalPages);
  const pageRows = visible.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE);
  useEffect(() => setPage(1), [q, branch, status, lostOnly, range]);

  const tasksByLead = useMemo(() => {
    const g = new Map<number, CallTask[]>();
    for (const t of tasks) g.set(t.leadId, [...(g.get(t.leadId) ?? []), t]);
    return g;
  }, [tasks]);

  const ownerName = (r: CrmLead) => {
    if (r.assignedStaffId) {
      const o = options?.staff.find((s) => s.value === `staff:${r.assignedStaffId}`);
      if (o) return o.name;
    }
    return r.assignedTo?.trim() || "";
  };

  const patch = async (lead: CrmLead, body: Record<string, unknown>) => {
    setBusyId(lead.id);
    try {
      const updated = await enquiriesApi.update(lead.id, body);
      setRows((cur) => cur.map((r) => (r.id === lead.id ? { ...r, ...updated } : r)));
      return true;
    } catch (e) {
      notify("Could not update", e instanceof Error ? e.message : "Please try again.");
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const openWhatsApp = (phone: string) => {
    const d = phone.replace(/\D/g, "");
    const full = d.length === 10 ? `91${d}` : d;
    void Linking.openURL(`https://wa.me/${full}`);
  };

  const convert = (r: CrmLead) =>
    router.push({ pathname: "/staff-members", params: { add: "1", mobile: digitsOf(r.phone), name: r.name, email: r.email ?? "" } });

  const header = (
    <View style={crmStyles.filters}>
      <View style={crmStyles.statsRow}>
        <StatTile label="Total" value={summary.total} />
        <StatTile label="Open" value={summary.open} tone="amber" />
        <StatTile label="Converted" value={summary.c.converted ?? 0} tone="green" />
        <StatTile label="Lost" value={summary.c.lost ?? 0} tone="red" />
      </View>
      <SearchBox value={q} onChange={setQ} placeholder="Search name, mobile, email, locality, ID" />
      <ChipRow<Range>
        value={range}
        onChange={setRange}
        testIDPrefix="range"
        options={[
          { value: "all", label: "All dates" },
          { value: "today", label: "Today" },
          { value: "last7", label: "Last 7 days" },
          { value: "last30", label: "Last 30 days" },
        ]}
      />
      {branches.length > 1 ? (
        <ChipRow
          value={branch}
          onChange={setBranch}
          options={[{ value: "all", label: "All branches" }, ...branches.map(([id, name]) => ({ value: String(id), label: name }))]}
        />
      ) : null}
      {!lostOnly ? (
        <ChipRow
          value={status}
          onChange={setStatus}
          testIDPrefix="status"
          options={[
            { value: "all", label: "All", count: summary.total },
            ...STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s]!, count: summary.c[s] ?? 0 })),
          ]}
        />
      ) : null}
      <View style={[crmStyles.padX, { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }]}>
        <AppText size={12} color={S.muted}>
          {visible.length} enquir{visible.length === 1 ? "y" : "ies"}
        </AppText>
        <PrimaryButton
          small
          tone={lostOnly ? "dark" : "light"}
          icon="archive"
          label={lostOnly ? "Show all enquiries" : "Enquiry archive"}
          onPress={() => setLostOnly((v) => !v)}
          testID="button-archive-toggle"
        />
      </View>
      {loadErr ? (
        <View style={crmStyles.padX}>
          <ErrorText>{loadErr}</ErrorText>
        </View>
      ) : null}
    </View>
  );

  const renderLead = ({ item: r }: { item: CrmLead }) => {
    const leadTasks = (tasksByLead.get(r.id) ?? []).slice().sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    const next = leadTasks.find((t) => t.status === "scheduled");
    const last = [...leadTasks].reverse().find((t) => t.status === "attempted");
    const pe = r.partnerEnquiry;
    const owner = ownerName(r);
    const busy = busyId === r.id;
    return (
      <View style={crmStyles.rowCard} testID={`enquiry-${r.id}`}>
        <View style={crmStyles.rowTop}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="700" size={15} color={S.text}>
              {r.name || "Unnamed enquiry"}
            </AppText>
            <AppText size={12} color={S.muted}>
              #{r.id} · {r.phone || "No mobile"}
              {r.gymName ? ` · ${r.gymName.trim()}` : ""}
            </AppText>
          </View>
          <Pressable onPress={() => setPicker({ kind: "status", lead: r })} disabled={busy}>
            <StatusPill label={`${STATUS_LABEL[r.status] ?? r.status} ▾`} color={STATUS_COLOR[r.status] ?? S.muted} />
          </Pressable>
        </View>
        <View style={crmStyles.meta}>
          <Meta icon="calendar" text={fmtDay(enquiryDay(r))} />
          {pe?.serviceName || r.planName || r.className ? <Meta icon="tag" text={pe?.serviceName || r.planName || r.className} /> : null}
          {r.source ? <Meta icon="compass" text={r.source} /> : null}
          {pe?.enquiryType ? <Meta icon="log-in" text={pe.enquiryType} /> : null}
          {pe?.callTag ? (
            <StatusPill
              label={pe.callTag.charAt(0).toUpperCase() + pe.callTag.slice(1)}
              color={CALL_TAG_COLOR[pe.callTag.toLowerCase()] ?? S.muted}
            />
          ) : null}
          {pe?.trialType && pe.trialType !== "none" ? <Meta icon="star" text={`Trial ${pe.trialType}`} /> : null}
          {pe?.locality ? <Meta icon="map-pin" text={pe.locality} /> : null}
        </View>
        <Pressable onPress={() => setPicker({ kind: "owner", lead: r })} disabled={busy} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Feather name="user" size={13} color={S.muted} />
          <AppText size={12} color={owner ? S.text : S.amber}>
            Owner: {owner || "Unassigned"} ▾
          </AppText>
        </Pressable>
        {next || last ? (
          <AppText size={12} color={next?.displayStatus === "missed" ? S.red : S.muted}>
            {next ? `Next: ${next.callType} · ${fmtDateTime(next.scheduledAt)}${next.displayStatus === "missed" ? " (missed)" : ""}` : ""}
            {next && last ? "\n" : ""}
            {last ? `Last call: ${last.outcome ? last.outcome.replace(/_/g, " ") : "attempted"} · ${fmtDateTime(last.attemptedAt)}` : ""}
          </AppText>
        ) : null}
        {r.message ? (
          <AppText size={12} color={S.muted} numberOfLines={2}>
            “{r.message}”
          </AppText>
        ) : null}
        <View style={crmStyles.rowActions}>
          <PrimaryButton small tone="light" icon="phone" label="Call" disabled={!r.phone} onPress={() => void Linking.openURL(`tel:${r.phone}`)} />
          <PrimaryButton small tone="light" icon="message-circle" label="WhatsApp" disabled={!r.phone} onPress={() => openWhatsApp(r.phone)} />
          <PrimaryButton small tone="light" icon="clock" label="Follow-up" onPress={() => setFollowUpLead(r)} testID={`button-followup-${r.id}`} />
          <PrimaryButton
            small
            tone="light"
            icon="edit-3"
            label="Notes"
            onPress={() => {
              setNotesLead(r);
              setNotesDraft(r.notes ?? "");
              setNotesErr("");
            }}
          />
          {r.status !== "converted" ? (
            <PrimaryButton small icon="user-plus" label="Add member" onPress={() => convert(r)} testID={`button-convert-${r.id}`} />
          ) : null}
          {busy ? <ActivityIndicator size="small" color={S.green} /> : null}
        </View>
      </View>
    );
  };

  return (
    <CrmScreen
      title="Enquiries"
      subtitle="Enquiry register"
      right={<PrimaryButton small icon="plus" label="Add" onPress={() => setAddOpen(true)} testID="button-add-enquiry" />}
    >
      {loading ? (
        <View style={{ paddingTop: 60 }}>
          <ActivityIndicator color={S.green} />
        </View>
      ) : (
        <FlatList
          data={pageRows}
          keyExtractor={(r) => String(r.id)}
          renderItem={renderLead}
          ListHeaderComponent={header}
          ListHeaderComponentStyle={{ marginHorizontal: -14 }}
          ListEmptyComponent={<EmptyState title="No enquiries" body="Adjust the filters or add a new enquiry." />}
          ListFooterComponent={<Pager page={curPage} totalPages={totalPages} onPage={setPage} />}
          contentContainerStyle={crmStyles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={S.green} />}
          keyboardShouldPersistTaps="handled"
        />
      )}

      <AddEnquiryModal
        visible={addOpen}
        options={options}
        onClose={() => setAddOpen(false)}
        onSaved={(id) => {
          setAddOpen(false);
          setRange("all");
          setStatus("all");
          setLostOnly(false);
          setQ("");
          void load();
          notify("Enquiry saved", `Enquiry #${id} was added.`);
        }}
      />

      <ScheduleCallModal
        visible={!!followUpLead}
        lead={followUpLead ? { id: followUpLead.id, name: followUpLead.name } : null}
        assignees={(options?.staff ?? []).map((s) => s.name)}
        onClose={() => setFollowUpLead(null)}
        onSaved={(task) => {
          setFollowUpLead(null);
          setTasks((cur) => [...cur, task]);
          notify("Follow-up scheduled", `${task.callType} · ${fmtDateTime(task.scheduledAt)}`);
        }}
      />

      <OptionSheet
        visible={picker?.kind === "status"}
        title="Change status"
        value={picker?.lead.status}
        options={STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s]! }))}
        onClose={() => setPicker(null)}
        onPick={(v) => {
          const lead = picker!.lead;
          setPicker(null);
          if (v !== lead.status) void patch(lead, { status: v });
        }}
      />
      <OptionSheet
        visible={picker?.kind === "owner"}
        title="Assign owner"
        value={picker?.lead.assignedStaffId ? `staff:${picker.lead.assignedStaffId}` : ""}
        options={(options?.staff ?? []).map((s) => ({ value: s.value, label: s.name }))}
        onClose={() => setPicker(null)}
        onPick={(v) => {
          const lead = picker!.lead;
          setPicker(null);
          const id = Number(v.replace(/^staff:/, ""));
          if (Number.isSafeInteger(id) && id > 0) void patch(lead, { assignedStaffId: id });
        }}
      />

      <FormModal
        visible={!!notesLead}
        title={notesLead ? `Notes · ${notesLead.name}` : "Notes"}
        onClose={() => setNotesLead(null)}
        footer={
          <View style={crmStyles.col}>
            <PrimaryButton
              label="Save notes"
              icon="check"
              busy={busyId === notesLead?.id}
              onPress={async () => {
                if (!notesLead) return;
                const ok = await patch(notesLead, { notes: notesDraft.trim() });
                if (ok) setNotesLead(null);
                else setNotesErr("Could not save notes.");
              }}
            />
          </View>
        }
      >
        <Field label="Internal notes" value={notesDraft} onChange={setNotesDraft} multiline maxLength={2000} />
        <ErrorText>{notesErr}</ErrorText>
      </FormModal>
    </CrmScreen>
  );
}

function Meta({ icon, text }: { icon: React.ComponentProps<typeof Feather>["name"]; text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Feather name={icon} size={11} color={S.muted} />
      <AppText size={11} color={S.muted} style={{ textTransform: "capitalize" }}>
        {text}
      </AppText>
    </View>
  );
}
