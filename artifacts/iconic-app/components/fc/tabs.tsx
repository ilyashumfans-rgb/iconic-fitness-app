import { Feather } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useMemo, useState } from "react";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { ChipRow, EmptyState, ErrorText, Field, PrimaryButton, SearchBox } from "@/components/staff-crm/ui";
import { formatInr, S } from "@/components/staff-dashboard/shared";
import { fcSend, type FcProfile } from "@/lib/fcSession";

import { LeadForm } from "./forms";
import { fmtDateKey, istDateKey, istTodayKey, sourceLabel, stageOf, STAGES, useFcJson, type Lead } from "./shared";

const openLead = (router: ReturnType<typeof useRouter>, id: number) =>
  router.push({ pathname: "/fc-lead", params: { id: String(id) } } as Href);

function TabHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <View style={styles.tabHeader}>
      <AppText weight="700" size={22} color={S.text} style={{ flex: 1 }}>
        {title}
      </AppText>
      {right}
    </View>
  );
}

export function LeadCard({ lead, onPress, extra }: { lead: Lead; onPress: () => void; extra?: React.ReactNode }) {
  const st = stageOf(lead.stage);
  const today = istTodayKey();
  const overdue = lead.nextFollowUp && lead.nextFollowUp <= today && lead.stage !== "won" && lead.stage !== "lost";
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, pressed && { opacity: 0.75 }]} testID={`fc-lead-${lead.id}`}>
      <View style={styles.rowTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText weight="700" size={15} color={S.text} numberOfLines={1}>
            {lead.name}
          </AppText>
          {lead.company ? (
            <AppText size={12.5} color={S.muted} numberOfLines={1}>
              {lead.company}
            </AppText>
          ) : null}
        </View>
        <View style={[styles.pill, { backgroundColor: `${st.color}1A` }]}>
          <AppText weight="700" size={11} color={st.color}>
            {st.label}
          </AppText>
        </View>
      </View>
      <View style={styles.metaRow}>
        {lead.proposedLocation || lead.city ? <Meta icon="map-pin" text={[lead.proposedLocation, lead.city].filter(Boolean).join(", ")} /> : null}
        {lead.mobile ? <Meta icon="phone" text={lead.mobile} /> : null}
        {lead.investmentBudget !== null ? <Meta icon="briefcase" text={formatInr(lead.investmentBudget)} /> : null}
      </View>
      {lead.nextFollowUp && lead.stage !== "won" && lead.stage !== "lost" ? (
        <AppText size={12} weight="600" color={overdue ? S.red : S.muted}>
          {overdue ? "Follow-up due: " : "Next follow-up: "}
          {fmtDateKey(lead.nextFollowUp)}
        </AppText>
      ) : null}
      {extra}
    </Pressable>
  );
}

function Meta({ icon, text }: { icon: React.ComponentProps<typeof Feather>["name"]; text: string }) {
  return (
    <View style={styles.meta}>
      <Feather name={icon} size={12} color={S.muted} />
      <AppText size={12} color={S.muted} numberOfLines={1}>
        {text}
      </AppText>
    </View>
  );
}

// ───────────────────────── Leads ─────────────────────────

export function LeadsTab() {
  const router = useRouter();
  const [stage, setStage] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const q = useFcJson<{ rows: Lead[] }>("/fc/leads");
  const rows = q.data?.rows ?? [];
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.stage, (m.get(r.stage) ?? 0) + 1);
    return m;
  }, [rows]);
  const filtered = rows.filter((r) => {
    if (stage !== "all" && r.stage !== stage) return false;
    const s = search.trim().toLowerCase();
    if (!s) return true;
    return [r.name, r.company, r.mobile, r.city, r.proposedLocation].join(" ").toLowerCase().includes(s);
  });

  return (
    <View style={{ flex: 1 }}>
      <TabHeader title="Lead Management" right={<PrimaryButton small label="Add lead" icon="plus" onPress={() => setAdding(true)} testID="fc-add-lead" />} />
      <View style={{ paddingHorizontal: 14, gap: 8 }}>
        <SearchBox value={search} onChange={setSearch} placeholder="Search name, company, mobile, city" />
        <ChipRow
          value={stage}
          onChange={setStage}
          options={[{ value: "all", label: "All", count: rows.length }, ...STAGES.map((s) => ({ value: s.value, label: s.label, count: counts.get(s.value) ?? 0 }))]}
          testIDPrefix="fc-stage"
        />
      </View>
      <ScrollView contentContainerStyle={styles.list} refreshControl={<RefreshControl refreshing={q.loading && !!q.data} onRefresh={() => void q.reload()} />}>
        <ErrorText>{q.error}</ErrorText>
        {!q.data && q.loading ? (
          <AppText color={S.muted}>Loading…</AppText>
        ) : filtered.length === 0 ? (
          <EmptyState icon="users" title={rows.length ? "No leads match" : "No leads yet"} body={rows.length ? "Try another stage or search." : "Tap “Add lead” to start your franchise pipeline."} />
        ) : (
          filtered.map((l) => <LeadCard key={l.id} lead={l} onPress={() => openLead(router, l.id)} />)
        )}
      </ScrollView>
      <LeadForm
        visible={adding}
        lead={null}
        onClose={() => setAdding(false)}
        onSaved={(l) => {
          setAdding(false);
          void q.reload();
          openLead(router, l.id);
        }}
      />
    </View>
  );
}

// ───────────────────────── Pipeline / Deal progress ─────────────────────────

const OPEN_STAGES = STAGES.filter((s) => s.value !== "won" && s.value !== "lost");

export function PipelineTab() {
  const router = useRouter();
  const q = useFcJson<{ rows: Lead[] }>("/fc/leads");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const rows = q.data?.rows ?? [];

  const advance = async (l: Lead) => {
    const idx = STAGES.findIndex((s) => s.value === l.stage);
    const next = STAGES[idx + 1];
    if (!next || next.value === "lost") return;
    setBusyId(l.id);
    setErr(null);
    try {
      await fcSend(`/fc/leads/${l.id}`, "PATCH", { stage: next.value });
      await q.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update.");
    } finally {
      setBusyId(null);
    }
  };

  const openValue = rows
    .filter((r) => r.stage !== "won" && r.stage !== "lost")
    .reduce((t, r) => t + (r.dealValue ?? r.investmentBudget ?? 0), 0);

  return (
    <ScrollView contentContainerStyle={[styles.list, { paddingTop: 0 }]} refreshControl={<RefreshControl refreshing={q.loading && !!q.data} onRefresh={() => void q.reload()} />}>
      <TabHeader title="Deal Progress" />
      <View style={[styles.card, styles.summary]}>
        <Summary label="Open deals" value={String(rows.filter((r) => r.stage !== "won" && r.stage !== "lost").length)} />
        <Summary label="Pipeline value" value={formatInr(openValue)} />
        <Summary label="Closed" value={String(rows.filter((r) => r.stage === "won").length)} />
      </View>
      <ErrorText>{q.error ?? err}</ErrorText>
      {!q.data && q.loading ? <AppText color={S.muted}>Loading…</AppText> : null}
      {q.data && rows.length === 0 ? <EmptyState icon="filter" title="Your pipeline is empty" body="Add leads from Lead Management." /> : null}
      {q.data && rows.length > 0
        ? OPEN_STAGES.map((s) => {
            const inStage = rows.filter((r) => r.stage === s.value);
            const next = STAGES[STAGES.findIndex((x) => x.value === s.value) + 1];
            return (
              <View key={s.value} style={{ gap: 8 }}>
                <View style={styles.stageHead}>
                  <View style={[styles.dot, { backgroundColor: s.color }]} />
                  <AppText weight="700" size={15} color={S.text} style={{ flex: 1 }}>
                    {s.label}
                  </AppText>
                  <AppText weight="700" size={13} color={S.muted}>
                    {inStage.length}
                  </AppText>
                </View>
                {inStage.length === 0 ? (
                  <AppText size={12.5} color={S.muted} style={{ paddingLeft: 18 }}>
                    No leads at this stage.
                  </AppText>
                ) : (
                  inStage.map((l) => (
                    <LeadCard
                      key={l.id}
                      lead={l}
                      onPress={() => openLead(router, l.id)}
                      extra={
                        next ? (
                          <PrimaryButton
                            small
                            tone="light"
                            icon="chevron-right"
                            label={`Move to ${next.label}`}
                            busy={busyId === l.id}
                            onPress={() => void advance(l)}
                            testID={`fc-advance-${l.id}`}
                          />
                        ) : null
                      }
                    />
                  ))
                )}
              </View>
            );
          })
        : null}
    </ScrollView>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, alignItems: "center", gap: 2 }}>
      <AppText weight="700" size={17} color={S.text}>
        {value}
      </AppText>
      <AppText size={11.5} color={S.muted}>
        {label}
      </AppText>
    </View>
  );
}

// ───────────────────────── Clients (closed deals) ─────────────────────────

export function ClientsTab() {
  const router = useRouter();
  const q = useFcJson<{ rows: Lead[] }>("/fc/leads?stage=won");
  const rows = q.data?.rows ?? [];
  const total = rows.reduce((t, r) => t + (r.dealValue ?? 0), 0);
  return (
    <ScrollView contentContainerStyle={[styles.list, { paddingTop: 0 }]} refreshControl={<RefreshControl refreshing={q.loading && !!q.data} onRefresh={() => void q.reload()} />}>
      <TabHeader title="Franchise Clients" />
      <View style={[styles.card, styles.summary]}>
        <Summary label="Clients signed" value={String(rows.length)} />
        <Summary label="Total deal value" value={formatInr(total)} />
      </View>
      <ErrorText>{q.error}</ErrorText>
      {!q.data && q.loading ? (
        <AppText color={S.muted}>Loading…</AppText>
      ) : rows.length === 0 ? (
        <EmptyState icon="briefcase" title="No franchise clients yet" body="Leads you mark as “Deal closed” appear here." />
      ) : (
        rows.map((l) => (
          <LeadCard
            key={l.id}
            lead={l}
            onPress={() => openLead(router, l.id)}
            extra={
              <AppText size={12.5} weight="600" color={S.success}>
                Signed {l.wonAt ? fmtDateKey(istDateKey(l.wonAt)) : "—"} · Deal value {formatInr(l.dealValue)}
              </AppText>
            }
          />
        ))
      )}
    </ScrollView>
  );
}

// ───────────────────────── Reports ─────────────────────────

type Reports = {
  monthly: { month: string; leads: number; visits: number; proposals: number; won: number; value: number }[];
  bySource: { source: string; leads: number; won: number }[];
  byStage: { stage: string; leads: number; value: number }[];
  totals: { leads: number; won: number; lost: number; wonValue: number; pipelineValue: number; conversionRate: number | null };
  monthlyTarget: number;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ReportsTab() {
  const q = useFcJson<Reports>("/fc/reports");
  const d = q.data;
  const maxLeads = d ? Math.max(1, ...d.monthly.map((m) => Math.max(m.leads, m.won))) : 1;
  return (
    <ScrollView contentContainerStyle={[styles.list, { paddingTop: 0 }]} refreshControl={<RefreshControl refreshing={q.loading && !!d} onRefresh={() => void q.reload()} />}>
      <TabHeader title="Reports & Pipeline" />
      <ErrorText>{q.error}</ErrorText>
      {!d ? (
        <AppText color={S.muted}>{q.loading ? "Loading…" : "—"}</AppText>
      ) : (
        <>
          <View style={styles.grid}>
            <Kpi label="Total leads" value={String(d.totals.leads)} />
            <Kpi label="Deals closed" value={String(d.totals.won)} />
            <Kpi label="Conversion" value={d.totals.conversionRate === null ? "—" : `${d.totals.conversionRate}%`} />
            <Kpi label="Closed value" value={formatInr(d.totals.wonValue)} />
            <Kpi label="Open pipeline" value={formatInr(d.totals.pipelineValue)} />
            <Kpi label="Lost" value={String(d.totals.lost)} />
          </View>

          <View style={styles.card}>
            <AppText weight="700" size={15} color={S.text}>
              Last 6 months
            </AppText>
            <View style={styles.legend}>
              <LegendDot color="#FDBA74" label="New leads" />
              <LegendDot color={S.success} label="Deals closed" />
            </View>
            <View style={styles.bars}>
              {d.monthly.map((m) => (
                <View key={m.month} style={styles.barCol}>
                  <View style={styles.barPair}>
                    <View style={[styles.bar, { height: `${(m.leads / maxLeads) * 100}%`, backgroundColor: "#FDBA74" }]} />
                    <View style={[styles.bar, { height: `${(m.won / maxLeads) * 100}%`, backgroundColor: S.success }]} />
                  </View>
                  <AppText size={11} color={S.muted}>
                    {MONTHS[Number(m.month.slice(5)) - 1]}
                  </AppText>
                </View>
              ))}
            </View>
            <View style={styles.tableHead}>
              {["Month", "Leads", "Visits", "Proposals", "Closed", "Value"].map((h) => (
                <AppText key={h} weight="700" size={11} color={S.muted} style={styles.cell}>
                  {h}
                </AppText>
              ))}
            </View>
            {d.monthly.map((m) => (
              <View key={m.month} style={styles.tableRow}>
                <AppText size={12} color={S.text} style={styles.cell}>
                  {MONTHS[Number(m.month.slice(5)) - 1]} {m.month.slice(2, 4)}
                </AppText>
                <AppText size={12} color={S.text} style={styles.cell}>{String(m.leads)}</AppText>
                <AppText size={12} color={S.text} style={styles.cell}>{String(m.visits)}</AppText>
                <AppText size={12} color={S.text} style={styles.cell}>{String(m.proposals)}</AppText>
                <AppText size={12} weight="700" color={m.won >= d.monthlyTarget ? S.success : S.text} style={styles.cell}>
                  {`${m.won}/${d.monthlyTarget}`}
                </AppText>
                <AppText size={12} color={S.text} style={styles.cell} numberOfLines={1}>
                  {m.value ? formatInr(m.value) : "—"}
                </AppText>
              </View>
            ))}
          </View>

          <View style={styles.card}>
            <AppText weight="700" size={15} color={S.text}>
              Pipeline by stage
            </AppText>
            {d.byStage.map((s) => {
              const st = stageOf(s.stage);
              const pct = d.totals.leads > 0 ? (s.leads / d.totals.leads) * 100 : 0;
              return (
                <View key={s.stage} style={{ gap: 4, marginTop: 8 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <AppText size={12.5} color={S.text}>
                      {st.label}
                    </AppText>
                    <AppText size={12.5} weight="700" color={S.text}>
                      {s.leads} · {formatInr(s.value)}
                    </AppText>
                  </View>
                  <View style={styles.track}>
                    <View style={{ width: `${pct}%`, height: 8, borderRadius: 4, backgroundColor: st.color }} />
                  </View>
                </View>
              );
            })}
          </View>

          <View style={styles.card}>
            <AppText weight="700" size={15} color={S.text}>
              Lead sources
            </AppText>
            {d.bySource.length === 0 ? (
              <AppText size={13} color={S.muted} style={{ marginTop: 6 }}>
                No leads yet.
              </AppText>
            ) : (
              d.bySource.map((s) => (
                <View key={s.source} style={styles.tableRow}>
                  <AppText size={13} color={S.text} style={{ flex: 1 }}>
                    {sourceLabel(s.source)}
                  </AppText>
                  <AppText size={13} color={S.text}>
                    {s.leads} leads · {s.won} closed
                  </AppText>
                </View>
              ))
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <View style={[styles.card, styles.kpi]}>
      <AppText weight="700" size={17} color={S.text} numberOfLines={1}>
        {value}
      </AppText>
      <AppText size={11.5} color={S.muted}>
        {label}
      </AppText>
    </View>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <AppText size={11.5} color={S.muted}>
        {label}
      </AppText>
    </View>
  );
}

// ───────────────────────── Profile ─────────────────────────

export function ProfileTab({ profile, onLogout }: { profile: FcProfile | null; onProfile: (p: FcProfile) => void; onLogout: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const change = async () => {
    setErr(null);
    setOk(false);
    if (next.length < 6) return setErr("New password must be at least 6 characters.");
    setBusy(true);
    try {
      await fcSend("/fc/me/password", "POST", { current, next });
      setCurrent("");
      setNext("");
      setOk(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not change password.");
    } finally {
      setBusy(false);
    }
  };

  const rows: [string, string][] = profile
    ? [
        ["Name", profile.name],
        ["Designation", profile.designation || "Franchise Consultant"],
        ["Username", profile.username],
        ["Mobile", profile.mobile || "—"],
        ["Email", profile.email || "—"],
        ["City / territory", profile.city || "—"],
        ["Monthly deal target", String(profile.monthlyTarget)],
      ]
    : [];

  return (
    <ScrollView contentContainerStyle={[styles.list, { paddingTop: 0 }]} keyboardShouldPersistTaps="handled">
      <TabHeader title="My Profile" />
      <View style={styles.card}>
        {rows.length === 0 ? (
          <AppText color={S.muted}>—</AppText>
        ) : (
          rows.map(([k, v], i) => (
            <View key={k} style={[styles.tableRow, i === 0 && { borderTopWidth: 0 }]}>
              <AppText size={13} color={S.muted} style={{ width: 140 }}>
                {k}
              </AppText>
              <AppText size={13.5} weight="600" color={S.text} style={{ flex: 1 }}>
                {v}
              </AppText>
            </View>
          ))
        )}
        <AppText size={11.5} color={S.muted} style={{ marginTop: 8 }}>
          To change these details, contact the Iconic Fitness admin team.
        </AppText>
      </View>
      <View style={[styles.card, { gap: 4 }]}>
        <AppText weight="700" size={15} color={S.text}>
          Change password
        </AppText>
        <Field label="Current password" value={current} onChange={setCurrent} testID="fc-pw-current" />
        <Field label="New password" value={next} onChange={setNext} testID="fc-pw-next" />
        <ErrorText>{err}</ErrorText>
        {ok ? (
          <AppText size={13} color={S.success}>
            Password changed.
          </AppText>
        ) : null}
        <PrimaryButton label="Update password" icon="lock" busy={busy} onPress={() => void change()} testID="fc-pw-save" />
      </View>
      <PrimaryButton label="Log out" icon="log-out" tone="red" onPress={onLogout} testID="fc-logout" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  tabHeader: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 8 },
  list: { padding: 14, gap: 10, paddingBottom: 30 + (Platform.OS === "web" ? 10 : 0) },
  card: { backgroundColor: S.card, borderRadius: 16, borderWidth: 1, borderColor: S.border, padding: 13, gap: 6 },
  rowTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 3 },
  meta: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "100%" },
  summary: { flexDirection: "row", paddingVertical: 14 },
  stageHead: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kpi: { width: "31%", flexGrow: 1, alignItems: "center", gap: 2 },
  legend: { flexDirection: "row", gap: 14, marginTop: 2 },
  bars: { flexDirection: "row", height: 120, alignItems: "flex-end", gap: 6, marginTop: 8 },
  barCol: { flex: 1, alignItems: "center", gap: 4, height: "100%", justifyContent: "flex-end" },
  barPair: { flexDirection: "row", alignItems: "flex-end", gap: 3, flex: 1 },
  bar: { width: 10, borderTopLeftRadius: 4, borderTopRightRadius: 4, minHeight: 2 },
  tableHead: { flexDirection: "row", marginTop: 12, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: S.border },
  tableRow: { flexDirection: "row", alignItems: "center", paddingVertical: 8, borderTopWidth: 1, borderTopColor: S.border, gap: 6 },
  cell: { flex: 1 },
  track: { height: 8, borderRadius: 4, backgroundColor: "#F3F4F6", overflow: "hidden" },
});

