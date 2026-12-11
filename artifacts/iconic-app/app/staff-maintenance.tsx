import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  ChipRow,
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  Field,
  FormModal,
  PrimaryButton,
  SearchBox,
  SectionTitle,
  SelectField,
  StatTile,
} from "@/components/staff-crm/ui";
import { errorOf, shortDate } from "@/components/staff-dashboard/fm";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";
import { istTime, StatusChip, useStaffMe } from "@/components/staff-dashboard/studio";
import {
  categoryIcon,
  PRIORITY,
  STATUS_LABEL,
  statusTone,
  type MaintRequest,
  type TechHomeData,
} from "@/components/staff-dashboard/TechHome";
import { staffFetch } from "@/lib/staffSession";

type Tab = "requests" | "jobs" | "tasks" | "assets" | "pm" | "breakdowns" | "parts" | "reports";
const TABS: { value: Tab; label: string }[] = [
  { value: "jobs", label: "My Jobs" },
  { value: "tasks", label: "Open Tasks" },
  { value: "requests", label: "All Requests" },
  { value: "breakdowns", label: "Breakdowns" },
  { value: "pm", label: "PM Schedule" },
  { value: "assets", label: "Equipment" },
  { value: "parts", label: "Spare Parts" },
  { value: "reports", label: "Reports" },
];

type Category = { id: number; name: string };
type Asset = {
  id: number;
  categoryId: number;
  categoryName: string;
  name: string;
  assetCode: string;
  zone: string;
  brand: string;
  model: string;
  status: "working" | "under_repair" | "out_of_service" | "retired";
  pmIntervalDays: number;
  lastServiceDate: string | null;
  nextServiceDate: string | null;
  notes: string;
  openJobs: number;
};
type Part = { id: number; categoryName: string; name: string; partCode: string; unit: string; quantity: number; minQuantity: number; lowStock: boolean };

const ASSET_STATUS: Record<Asset["status"], { label: string; tone: "green" | "orange" | "red" | "grey" }> = {
  working: { label: "Working", tone: "green" },
  under_repair: { label: "Under repair", tone: "orange" },
  out_of_service: { label: "Out of service", tone: "red" },
  retired: { label: "Retired", tone: "grey" },
};
const PRIORITY_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "critical", label: "Critical" },
];
const KIND_OPTIONS = [
  { value: "breakdown", label: "Breakdown / repair" },
  { value: "service", label: "Service request" },
];
const istDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
const OPEN = ["open", "assigned", "accepted", "in_progress", "on_hold"];

/** Technician maintenance desk: jobs, categories, equipment, preventive schedule, spare parts and history. */
export default function StaffMaintenanceScreen() {
  const params = useLocalSearchParams<{ tab?: string; open?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.value === params.tab) ? (params.tab as Tab) : "jobs");
  const [category, setCategory] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const home = useStaffJson<TechHomeData>("/maintenance/tech/home");
  const categories = useStaffJson<Category[]>("/maintenance/categories");
  const requests = useStaffJson<MaintRequest[]>(["requests", "jobs", "tasks", "breakdowns", "pm", "reports"].includes(tab) ? "/maintenance/tech/requests" : null);
  const assets = useStaffJson<Asset[]>(tab === "assets" || tab === "pm" ? "/maintenance/tech/assets" : null);
  const parts = useStaffJson<Part[]>(tab === "parts" ? "/maintenance/tech/parts" : null);
  const allParts = useStaffJson<Part[]>("/maintenance/tech/parts");
  const allAssets = useStaffJson<Asset[]>("/maintenance/tech/assets");

  const [selected, setSelected] = useState<MaintRequest | null>(null);
  const [note, setNote] = useState("");
  const [used, setUsed] = useState<Record<number, string>>({});
  const [modalError, setModalError] = useState("");
  const [creating, setCreating] = useState<Record<string, string> | null>(null);
  const [adjusting, setAdjusting] = useState<{ part: Part; delta: string; note: string } | null>(null);
  const [assetEdit, setAssetEdit] = useState<Asset | null>(null);

  const { me } = useStaffMe();

  // Deep link from Home "Recent Service Requests".
  useEffect(() => {
    if (!params.open || !requests.data) return;
    const r = requests.data.find((x) => String(x.id) === params.open);
    if (r) openRequest(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.open, requests.data]);

  const openRequest = (r: MaintRequest) => {
    setNote("");
    setUsed({});
    setModalError("");
    setSelected(r);
  };

  const reloadAll = () => {
    void requests.reload();
    void home.reload();
    void assets.reload();
    void allAssets.reload();
    void parts.reload();
    void allParts.reload();
  };

  const act = async (r: MaintRequest, action: string) => {
    setBusy(`${action}-${r.id}`);
    setModalError("");
    setError("");
    try {
      const partsUsed = Object.entries(used)
        .map(([partId, qty]) => ({ partId: Number(partId), quantity: Number(qty) }))
        .filter((p) => Number.isInteger(p.quantity) && p.quantity > 0);
      const res = await staffFetch(`/maintenance/tech/requests/${r.id}/action`, {
        method: "POST",
        body: JSON.stringify({ action, note: note.trim(), parts: action === "complete" ? partsUsed : [] }),
      });
      if (!res.ok) {
        const msg = await errorOf(res, "Could not update this job.");
        setModalError(msg);
        setError(msg);
        return;
      }
      const updated = (await res.json()) as MaintRequest;
      setSelected(updated.status === "completed" || updated.status === "open" ? null : updated);
      setNote("");
      setUsed({});
      reloadAll();
    } catch {
      setModalError("Network problem — please try again.");
    } finally {
      setBusy(null);
    }
  };

  const createRequest = async () => {
    if (!creating) return;
    if (creating.title.trim().length < 3) return setModalError("Enter a short title, e.g. Treadmill – not starting.");
    if (!creating.categoryId) return setModalError("Choose a category.");
    setBusy("create");
    setModalError("");
    try {
      const res = await staffFetch("/maintenance/tech/requests", {
        method: "POST",
        body: JSON.stringify({
          categoryId: Number(creating.categoryId),
          assetId: creating.assetId ? Number(creating.assetId) : null,
          kind: creating.kind,
          title: creating.title.trim(),
          description: creating.description.trim(),
          zone: creating.zone.trim(),
          priority: creating.priority,
          assignToMe: creating.assignToMe === "yes",
        }),
      });
      if (!res.ok) return setModalError(await errorOf(res, "Could not raise this request."));
      setCreating(null);
      reloadAll();
    } catch {
      setModalError("Network problem — please try again.");
    } finally {
      setBusy(null);
    }
  };

  const adjustStock = async () => {
    if (!adjusting) return;
    const delta = Number(adjusting.delta);
    if (!Number.isInteger(delta) || delta === 0) return setModalError("Enter a whole number, e.g. 5 to add or -2 to remove.");
    setBusy("adjust");
    setModalError("");
    try {
      const res = await staffFetch(`/maintenance/tech/parts/${adjusting.part.id}/adjust`, { method: "POST", body: JSON.stringify({ delta, note: adjusting.note.trim() }) });
      if (!res.ok) return setModalError(await errorOf(res, "Could not update stock."));
      setAdjusting(null);
      reloadAll();
    } catch {
      setModalError("Network problem — please try again.");
    } finally {
      setBusy(null);
    }
  };

  const setAssetStatus = async (a: Asset, status: Asset["status"]) => {
    setBusy(`asset-${a.id}`);
    setModalError("");
    try {
      const res = await staffFetch(`/maintenance/tech/assets/${a.id}/status`, { method: "POST", body: JSON.stringify({ status }) });
      if (!res.ok) return setModalError(await errorOf(res, "Could not update equipment."));
      setAssetEdit(null);
      reloadAll();
    } finally {
      setBusy(null);
    }
  };

  const myId = me?.id ?? -1;
  const all = requests.data ?? [];
  const catFilter = (r: { categoryId: number }) => category === "all" || String(r.categoryId) === category;
  const q = search.trim().toLowerCase();
  const textFilter = (r: MaintRequest) => !q || [r.title, r.zone, r.assetName ?? "", r.categoryName, r.assignedStaffName ?? ""].some((v) => v.toLowerCase().includes(q));

  const list = useMemo(() => {
    const base = all.filter(catFilter).filter(textFilter);
    if (tab === "jobs") return base.filter((r) => r.assignedStaffId === myId && (OPEN.includes(r.status) || (!!r.completedAt && istDay(r.completedAt) === home.data?.today)));
    if (tab === "tasks") return base.filter((r) => r.status === "open");
    if (tab === "breakdowns") return base.filter((r) => r.kind === "breakdown");
    if (tab === "pm") return base.filter((r) => r.kind === "preventive");
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, tab, category, q, myId, home.data?.today]);

  const awaitingMine = list.filter((r) => r.status === "assigned" && r.assignedStaffId === myId);
  const catOptions = [{ value: "all", label: "All" }, ...(categories.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))];
  const month = home.data?.month ?? "";
  const monthDone = all.filter((r) => r.status === "completed" && r.completedAt && istDay(r.completedAt).slice(0, 7) === month);
  const myDone = monthDone.filter((r) => r.assignedStaffId === myId);
  const avgHours = (() => {
    const xs = myDone.filter((r) => r.startedAt && r.completedAt).map((r) => (new Date(r.completedAt!).getTime() - new Date(r.startedAt!).getTime()) / 3_600_000);
    return xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : null;
  })();
  const byCategory = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of monthDone) m.set(r.categoryName, (m.get(r.categoryName) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [monthDone]);

  const forbidden = home.forbidden;

  const requestCard = (r: MaintRequest) => {
    const mine = r.assignedStaffId === myId;
    return (
      <Pressable key={r.id} style={crmStyles.rowCard} onPress={() => openRequest(r)} testID={`maint-req-${r.id}`}>
        <View style={styles.row}>
          <View style={styles.icon}>
            <Feather name={categoryIcon(r.categoryName)} size={17} color={S.green} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={14} color={S.text} numberOfLines={1}>
              {r.title}
            </AppText>
            <AppText size={11.5} color={S.muted} numberOfLines={1}>
              {[r.categoryName, r.zone, r.assetName].filter(Boolean).join(" · ")}
            </AppText>
          </View>
          <StatusChip label={r.status === "assigned" && mine ? "Accept needed" : STATUS_LABEL[r.status]} tone={r.status === "assigned" && mine ? "orange" : statusTone(r.status)} />
        </View>
        <View style={styles.row}>
          <View style={[styles.tag, { backgroundColor: PRIORITY[r.priority].bg }]}>
            <AppText weight="700" size={10.5} color={PRIORITY[r.priority].fg}>
              {PRIORITY[r.priority].label}
            </AppText>
          </View>
          <AppText size={11} color={S.muted} style={{ flex: 1 }} numberOfLines={1}>
            {r.assignedStaffName ? (mine ? "You" : r.assignedStaffName) : "Unassigned"}
            {r.dueDate ? ` · due ${shortDate(r.dueDate)}` : ""}
          </AppText>
          <AppText size={11} color={S.muted}>
            {shortDate(r.updatedAt.slice(0, 10))} {istTime(r.updatedAt)}
          </AppText>
        </View>
      </Pressable>
    );
  };

  const sel = selected;
  const selMine = !!sel && sel.assignedStaffId === myId;

  return (
    <CrmScreen
      title="Maintenance"
      subtitle={home.data?.gymName ?? me?.gymName ?? "Your branch"}
      right={
        !forbidden ? (
          <Pressable
            onPress={() => {
              setModalError("");
              setCreating({ title: "", description: "", zone: "", categoryId: "", assetId: "", kind: "breakdown", priority: "medium", assignToMe: "yes" });
            }}
            hitSlop={8}
            testID="maint-new"
          >
            <Feather name="plus-circle" size={24} color={S.green} />
          </Pressable>
        ) : undefined
      }
    >
      <ScrollView contentContainerStyle={crmStyles.list}>
        {forbidden ? <EmptyState icon="lock" title="Technicians only" body="The maintenance desk opens for staff in the Technicians category." /> : null}
        <ChipRow<Tab>
          value={tab}
          onChange={(t) => {
            setTab(t);
            setSearch("");
            setError("");
          }}
          options={TABS.map((t) => ({
            ...t,
            count:
              t.value === "jobs" ? home.data?.tiles.myToday : t.value === "tasks" ? home.data?.tiles.openTasks : t.value === "parts" ? home.data?.tiles.lowStock || undefined : t.value === "pm" ? home.data?.tiles.pmDue : undefined,
          }))}
          testIDPrefix="maint-tab"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}

        {["requests", "jobs", "tasks", "breakdowns", "pm"].includes(tab) ? (
          <>
            <ChipRow value={category} onChange={setCategory} options={catOptions} testIDPrefix="maint-cat" />
            <SearchBox value={search} onChange={setSearch} placeholder="Search equipment, zone, title" />
            {tab === "jobs" && awaitingMine.length > 0 ? (
              <View style={[crmStyles.rowCard, { backgroundColor: S.greenSoft, borderColor: S.green }]}>
                <AppText weight="700" size={13} color={S.greenDeep}>
                  {awaitingMine.length} new job{awaitingMine.length === 1 ? "" : "s"} assigned to you. Accept to start work.
                </AppText>
              </View>
            ) : null}
            {tab === "pm" && (assets.data ?? []).some((a) => a.pmIntervalDays > 0) ? (
              <>
                <SectionTitle>Service schedule</SectionTitle>
                {(assets.data ?? [])
                  .filter((a) => a.pmIntervalDays > 0 && catFilter(a))
                  .sort((a, b) => (a.nextServiceDate ?? "").localeCompare(b.nextServiceDate ?? ""))
                  .map((a) => {
                    const overdue = !!a.nextServiceDate && !!home.data && a.nextServiceDate < home.data.today;
                    return (
                      <View key={a.id} style={[crmStyles.rowCard, styles.row]}>
                        <View style={{ flex: 1 }}>
                          <AppText weight="700" size={13.5} color={S.text}>
                            {a.name}
                          </AppText>
                          <AppText size={11.5} color={S.muted}>
                            Every {a.pmIntervalDays} days · last {a.lastServiceDate ? shortDate(a.lastServiceDate) : "never"}
                          </AppText>
                        </View>
                        <StatusChip label={a.nextServiceDate ? `${overdue ? "Overdue" : "Next"} ${shortDate(a.nextServiceDate)}` : "—"} tone={overdue ? "red" : "blue"} />
                      </View>
                    );
                  })}
                <SectionTitle>Preventive jobs</SectionTitle>
              </>
            ) : null}
            {requests.loading && !requests.data ? (
              <AppText size={12} color={S.muted}>
                Loading…
              </AppText>
            ) : null}
            {requests.error ? <ErrorText>{requests.error}</ErrorText> : null}
            {!requests.loading && !forbidden && list.length === 0 ? (
              <EmptyState
                icon="tool"
                title={tab === "jobs" ? "No jobs for you today" : tab === "tasks" ? "No unassigned tasks" : "No requests here"}
                body={tab === "tasks" ? "New requests waiting for a technician appear here. Tap one to take it." : "Pull down or switch category to see more."}
              />
            ) : null}
            {list.map(requestCard)}
          </>
        ) : null}

        {tab === "assets" ? (
          <>
            <ChipRow value={category} onChange={setCategory} options={catOptions} testIDPrefix="maint-cat" />
            <SearchBox value={search} onChange={setSearch} placeholder="Search equipment, code, zone" />
            {assets.loading && !assets.data ? <AppText size={12} color={S.muted}>Loading…</AppText> : null}
            {!assets.loading && (assets.data ?? []).length === 0 ? (
              <EmptyState icon="activity" title="No equipment registered" body="Your admin adds branch equipment in Admin → Maintenance." />
            ) : null}
            {(assets.data ?? [])
              .filter(catFilter)
              .filter((a) => !q || [a.name, a.assetCode, a.zone, a.brand, a.model].some((v) => v.toLowerCase().includes(q)))
              .map((a) => (
                <Pressable key={a.id} style={crmStyles.rowCard} onPress={() => { setModalError(""); setAssetEdit(a); }} testID={`maint-asset-${a.id}`}>
                  <View style={styles.row}>
                    <View style={styles.icon}>
                      <Feather name={categoryIcon(a.categoryName)} size={17} color={S.green} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <AppText weight="700" size={14} color={S.text}>
                        {a.name}
                      </AppText>
                      <AppText size={11.5} color={S.muted} numberOfLines={1}>
                        {[a.assetCode && `#${a.assetCode}`, a.zone, [a.brand, a.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || a.categoryName}
                      </AppText>
                    </View>
                    <StatusChip label={ASSET_STATUS[a.status].label} tone={ASSET_STATUS[a.status].tone} />
                  </View>
                  <AppText size={11} color={S.muted}>
                    {a.openJobs ? `${a.openJobs} open job${a.openJobs === 1 ? "" : "s"} · ` : ""}
                    {a.pmIntervalDays ? `Service every ${a.pmIntervalDays} days · next ${a.nextServiceDate ? shortDate(a.nextServiceDate) : "—"}` : "No preventive schedule"}
                  </AppText>
                </Pressable>
              ))}
          </>
        ) : null}

        {tab === "parts" ? (
          <>
            <SearchBox value={search} onChange={setSearch} placeholder="Search part name or code" />
            {parts.loading && !parts.data ? <AppText size={12} color={S.muted}>Loading…</AppText> : null}
            {!parts.loading && (parts.data ?? []).length === 0 ? (
              <EmptyState icon="box" title="No spare parts in stock" body="Your admin adds branch spare parts in Admin → Maintenance." />
            ) : null}
            {(parts.data ?? [])
              .filter((p) => !q || [p.name, p.partCode].some((v) => v.toLowerCase().includes(q)))
              .map((p) => (
                <View key={p.id} style={crmStyles.rowCard} testID={`maint-part-${p.id}`}>
                  <View style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <AppText weight="700" size={14} color={S.text}>
                        {p.name}
                      </AppText>
                      <AppText size={11.5} color={S.muted}>
                        {[p.partCode && `#${p.partCode}`, p.categoryName, `min ${p.minQuantity} ${p.unit}`].filter(Boolean).join(" · ")}
                      </AppText>
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 4 }}>
                      <AppText weight="700" size={16} color={p.lowStock ? S.red : S.text}>
                        {p.quantity} {p.unit}
                      </AppText>
                      {p.lowStock ? <StatusChip label="Low stock" tone="red" /> : null}
                    </View>
                  </View>
                  <View style={styles.row}>
                    <PrimaryButton label="Update stock" icon="edit-2" small tone="light" onPress={() => { setModalError(""); setAdjusting({ part: p, delta: "", note: "" }); }} testID={`maint-part-adjust-${p.id}`} />
                  </View>
                </View>
              ))}
          </>
        ) : null}

        {tab === "reports" ? (
          <>
            <SectionTitle>This month · branch</SectionTitle>
            <View style={styles.row}>
              <StatTile label="Requests" value={home.data?.requests.total ?? "—"} />
              <StatTile label="Completed" value={home.data?.requests.completed ?? "—"} tone="green" />
              <StatTile label="Pending" value={home.data?.requests.pending ?? "—"} tone="amber" />
            </View>
            <View style={styles.row}>
              <StatTile label="PM done" value={home.data ? `${home.data.pm.done}/${home.data.pm.total}` : "—"} tone="green" />
              <StatTile label="Open breakdowns" value={home.data?.tiles.breakdowns ?? "—"} tone="red" />
              <StatTile label="Low stock parts" value={home.data?.tiles.lowStock ?? "—"} tone="amber" />
            </View>
            <SectionTitle>My work this month</SectionTitle>
            <View style={styles.row}>
              <StatTile label="Jobs completed" value={myDone.length} tone="green" />
              <StatTile label="Avg hours / job" value={avgHours ?? "—"} />
            </View>
            <SectionTitle>Completed by category</SectionTitle>
            <View style={crmStyles.rowCard}>
              {byCategory.length === 0 ? (
                <AppText size={12} color={S.muted}>
                  No jobs completed this month yet.
                </AppText>
              ) : (
                byCategory.map(([label, n]) => (
                  <View key={label} style={{ gap: 4 }}>
                    <View style={styles.row}>
                      <AppText size={12} color={S.text} style={{ flex: 1 }}>
                        {label}
                      </AppText>
                      <AppText weight="700" size={12} color={S.text}>
                        {n}
                      </AppText>
                    </View>
                    <View style={styles.track}>
                      <View style={[styles.fill, { width: `${Math.round((n / byCategory[0][1]) * 100)}%` }]} />
                    </View>
                  </View>
                ))
              )}
            </View>
            <SectionTitle>History</SectionTitle>
            {all.filter((r) => r.status === "completed").slice(0, 30).map(requestCard)}
            {all.filter((r) => r.status === "completed").length === 0 ? (
              <AppText size={12} color={S.muted}>
                No completed jobs yet.
              </AppText>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {/* Request detail + workflow */}
      <FormModal
        visible={!!sel}
        title={sel ? `#${sel.id} · ${sel.title}` : "Request"}
        onClose={() => setSelected(null)}
        footer={
          sel ? (
            <View style={{ gap: 8 }}>
              {sel.status === "open" ? <PrimaryButton label="Take this job" icon="user-check" busy={busy === `claim-${sel.id}`} onPress={() => void act(sel, "claim")} testID="maint-claim" /> : null}
              {sel.status === "assigned" && selMine ? (
                <View style={styles.row}>
                  <PrimaryButton label="Accept job" icon="check" busy={busy === `accept-${sel.id}`} onPress={() => void act(sel, "accept")} testID="maint-accept" />
                  <PrimaryButton label="Decline" icon="x" tone="red" busy={busy === `decline-${sel.id}`} onPress={() => void act(sel, "decline")} testID="maint-decline" />
                </View>
              ) : null}
              {sel.status === "accepted" && selMine ? <PrimaryButton label="Start work" icon="play" busy={busy === `start-${sel.id}`} onPress={() => void act(sel, "start")} testID="maint-start" /> : null}
              {sel.status === "in_progress" && selMine ? (
                <View style={styles.row}>
                  <PrimaryButton label="Mark completed" icon="check-circle" busy={busy === `complete-${sel.id}`} onPress={() => void act(sel, "complete")} testID="maint-complete" />
                  <PrimaryButton label="Put on hold" icon="pause" tone="light" busy={busy === `hold-${sel.id}`} onPress={() => void act(sel, "hold")} testID="maint-hold" />
                </View>
              ) : null}
              {sel.status === "on_hold" && selMine ? (
                <View style={styles.row}>
                  <PrimaryButton label="Resume" icon="play" busy={busy === `resume-${sel.id}`} onPress={() => void act(sel, "resume")} testID="maint-resume" />
                  <PrimaryButton label="Mark completed" icon="check-circle" tone="light" busy={busy === `complete-${sel.id}`} onPress={() => void act(sel, "complete")} />
                </View>
              ) : null}
            </View>
          ) : null
        }
      >
        {sel ? (
          <>
            <View style={styles.row}>
              <StatusChip label={STATUS_LABEL[sel.status]} tone={statusTone(sel.status)} />
              <View style={[styles.tag, { backgroundColor: PRIORITY[sel.priority].bg }]}>
                <AppText weight="700" size={10.5} color={PRIORITY[sel.priority].fg}>
                  {PRIORITY[sel.priority].label}
                </AppText>
              </View>
              <AppText size={11.5} color={S.muted}>
                {sel.kind === "preventive" ? "Preventive" : sel.kind === "service" ? "Service" : "Breakdown"}
              </AppText>
            </View>
            <Detail label="Category" value={sel.categoryName} />
            {sel.assetName ? <Detail label="Equipment" value={sel.assetName} /> : null}
            {sel.zone ? <Detail label="Zone / area" value={sel.zone} /> : null}
            <Detail label="Assigned to" value={sel.assignedStaffName ? (selMine ? "You" : sel.assignedStaffName) : "Unassigned"} />
            <Detail label="Raised by" value={`${sel.raisedByName || sel.raisedByKind} · ${shortDate(sel.createdAt.slice(0, 10))} ${istTime(sel.createdAt)}`} />
            {sel.dueDate ? <Detail label="Due" value={shortDate(sel.dueDate)} /> : null}
            {sel.acceptedAt ? <Detail label="Accepted" value={`${shortDate(sel.acceptedAt.slice(0, 10))} ${istTime(sel.acceptedAt)}`} /> : null}
            {sel.startedAt ? <Detail label="Started" value={`${shortDate(sel.startedAt.slice(0, 10))} ${istTime(sel.startedAt)}`} /> : null}
            {sel.completedAt ? <Detail label="Completed" value={`${shortDate(sel.completedAt.slice(0, 10))} ${istTime(sel.completedAt)}`} /> : null}
            {sel.description ? (
              <AppText size={13} color={S.text}>
                {sel.description}
              </AppText>
            ) : null}
            {sel.declineNote && sel.status === "open" ? <Detail label="Last declined" value={sel.declineNote} /> : null}
            {sel.resolutionNote ? <Detail label="Work done" value={sel.resolutionNote} /> : null}
            {sel.partsUsed.length ? <Detail label="Parts used" value={sel.partsUsed.map((p) => `${p.name} × ${p.quantity} ${p.unit}`).join(", ")} /> : null}

            {selMine && sel.status === "assigned" ? (
              <Field label="Reason (needed only to decline)" value={note} onChange={setNote} multiline maxLength={500} testID="maint-note" />
            ) : null}
            {selMine && (sel.status === "in_progress" || sel.status === "on_hold") ? (
              <>
                <Field label="Work done (needed to complete)" value={note} onChange={setNote} multiline maxLength={2000} testID="maint-note" />
                {(allParts.data ?? []).length ? (
                  <>
                    <SectionTitle>Spare parts used</SectionTitle>
                    {(allParts.data ?? []).map((p) => (
                      <View key={p.id} style={styles.row}>
                        <AppText size={12.5} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
                          {p.name} ({p.quantity} {p.unit} left)
                        </AppText>
                        <View style={{ width: 80 }}>
                          <Field label="" value={used[p.id] ?? ""} onChange={(v) => setUsed({ ...used, [p.id]: v.replace(/\D/g, "") })} keyboardType="number-pad" maxLength={4} placeholder="0" />
                        </View>
                      </View>
                    ))}
                  </>
                ) : null}
              </>
            ) : null}
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* New request */}
      <FormModal
        visible={!!creating}
        title="Raise service request"
        onClose={() => setCreating(null)}
        footer={<PrimaryButton label="Raise request" icon="send" busy={busy === "create"} onPress={() => void createRequest()} testID="maint-create" />}
      >
        {creating ? (
          <>
            <SelectField label="Category" required value={creating.categoryId} options={(categories.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))} onChange={(v) => setCreating({ ...creating, categoryId: v, assetId: "" })} testID="maint-new-category" />
            <SelectField
              label="Equipment (optional)"
              value={creating.assetId}
              options={[{ value: "", label: "No specific equipment" }, ...(allAssets.data ?? []).filter((a) => !creating.categoryId || String(a.categoryId) === creating.categoryId).map((a) => ({ value: String(a.id), label: `${a.name}${a.zone ? ` · ${a.zone}` : ""}` }))]}
              onChange={(v) => {
                const a = (allAssets.data ?? []).find((x) => String(x.id) === v);
                setCreating({ ...creating, assetId: v, zone: a?.zone || creating.zone, categoryId: a ? String(a.categoryId) : creating.categoryId });
              }}
            />
            <Field label="Title" required value={creating.title} onChange={(v) => setCreating({ ...creating, title: v })} maxLength={160} placeholder="e.g. Treadmill – not starting" testID="maint-new-title" />
            <Field label="Zone / area" value={creating.zone} onChange={(v) => setCreating({ ...creating, zone: v })} maxLength={80} placeholder="e.g. Cardio Zone" />
            <SelectField label="Type" value={creating.kind} options={KIND_OPTIONS} onChange={(v) => setCreating({ ...creating, kind: v })} />
            <SelectField label="Priority" value={creating.priority} options={PRIORITY_OPTIONS} onChange={(v) => setCreating({ ...creating, priority: v })} />
            <Field label="Details" value={creating.description} onChange={(v) => setCreating({ ...creating, description: v })} multiline maxLength={2000} />
            <SelectField
              label="Who works on it"
              value={creating.assignToMe}
              options={[
                { value: "yes", label: "I'll take it (accepted by me)" },
                { value: "no", label: "Leave open for any technician" },
              ]}
              onChange={(v) => setCreating({ ...creating, assignToMe: v })}
            />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* Stock adjust */}
      <FormModal
        visible={!!adjusting}
        title={adjusting ? `Update stock · ${adjusting.part.name}` : "Update stock"}
        onClose={() => setAdjusting(null)}
        footer={<PrimaryButton label="Save" icon="check" busy={busy === "adjust"} onPress={() => void adjustStock()} testID="maint-adjust-save" />}
      >
        {adjusting ? (
          <>
            <AppText size={12.5} color={S.text}>
              In stock now: {adjusting.part.quantity} {adjusting.part.unit}
            </AppText>
            <Field
              label="Change"
              required
              value={adjusting.delta}
              onChange={(v) => setAdjusting({ ...adjusting, delta: v.replace(/[^\d-]/g, "") })}
              keyboardType="numbers-and-punctuation"
              hint="Use a positive number to add stock, negative to remove (e.g. -2)."
              maxLength={6}
              testID="maint-adjust-delta"
            />
            <Field label="Note" value={adjusting.note} onChange={(v) => setAdjusting({ ...adjusting, note: v })} maxLength={300} placeholder="e.g. Received from vendor" />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* Equipment status */}
      <FormModal visible={!!assetEdit} title={assetEdit ? assetEdit.name : "Equipment"} onClose={() => setAssetEdit(null)}>
        {assetEdit ? (
          <>
            <Detail label="Category" value={assetEdit.categoryName} />
            {assetEdit.assetCode ? <Detail label="Asset code" value={assetEdit.assetCode} /> : null}
            {assetEdit.zone ? <Detail label="Zone" value={assetEdit.zone} /> : null}
            {assetEdit.brand || assetEdit.model ? <Detail label="Make / model" value={[assetEdit.brand, assetEdit.model].filter(Boolean).join(" ")} /> : null}
            <Detail label="Last service" value={assetEdit.lastServiceDate ? shortDate(assetEdit.lastServiceDate) : "—"} />
            {assetEdit.notes ? <Detail label="Notes" value={assetEdit.notes} /> : null}
            <SectionTitle>Set status</SectionTitle>
            <View style={[styles.row, { flexWrap: "wrap" }]}>
              {(["working", "under_repair", "out_of_service"] as const).map((s) => (
                <PrimaryButton
                  key={s}
                  label={ASSET_STATUS[s].label}
                  small
                  tone={assetEdit.status === s ? "green" : "light"}
                  busy={busy === `asset-${assetEdit.id}`}
                  onPress={() => void setAssetStatus(assetEdit, s)}
                  testID={`maint-asset-status-${s}`}
                />
              ))}
            </View>
            <PrimaryButton
              label="Report a breakdown"
              icon="alert-triangle"
              tone="red"
              onPress={() => {
                setAssetEdit(null);
                setModalError("");
                setCreating({ title: `${assetEdit.name} – `, description: "", zone: assetEdit.zone, categoryId: String(assetEdit.categoryId), assetId: String(assetEdit.id), kind: "breakdown", priority: "high", assignToMe: "yes" });
              }}
            />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>
    </CrmScreen>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <AppText size={12} color={S.muted} style={{ width: 96 }}>
        {label}
      </AppText>
      <AppText weight="600" size={12.5} color={S.text} style={{ flex: 1 }}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  icon: { width: 36, height: 36, borderRadius: 10, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  tag: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  track: { height: 6, borderRadius: 3, backgroundColor: "#EEEEF0", overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: S.green },
});
