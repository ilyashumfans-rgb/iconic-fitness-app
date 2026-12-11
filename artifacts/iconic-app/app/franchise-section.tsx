import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";
import { FRANCHISE_SECTIONS, timeAgo, useFranchiseJson, type FranchiseSectionKey } from "@/components/franchise/shared";
import { FORCE_LIGHT } from "@/components/staff-crm/ui";
import { formatInr, S } from "@/components/staff-dashboard/shared";
import { StatusChip } from "@/components/staff-dashboard/studio";
import { ThemeContext } from "@/hooks/useTheme";

type Tone = "green" | "orange" | "red" | "grey" | "blue";
type Item = { id: string; title: string; lines: string[]; chip?: { label: string; tone: Tone }; search: string };
type Section = { gym: { id: number; name: string }; rows: Record<string, unknown>[] } & Record<string, unknown>;

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const fmtDate = (v: unknown) => {
  const s = str(v);
  if (!s) return "—";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};
const fmtDateTime = (v: unknown) => {
  const d = new Date(str(v));
  if (!str(v) || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
};
const titleCase = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const MEMBER_CHIP: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "green" },
  expiring: { label: "Expiring", tone: "orange" },
  on_hold: { label: "On Hold", tone: "blue" },
  expired: { label: "Expired", tone: "red" },
  renewed: { label: "Renewed", tone: "green" },
  missing_expiry: { label: "No expiry", tone: "grey" },
};
const APPT_CHIP: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Pending", tone: "orange" },
  confirmed: { label: "Confirmed", tone: "green" },
  completed: { label: "Completed", tone: "blue" },
  cancelled: { label: "Cancelled", tone: "grey" },
};
const JOB_TONE: Record<string, Tone> = { completed: "green", in_progress: "blue", on_hold: "grey", open: "red", assigned: "orange", accepted: "orange" };

function toItems(key: FranchiseSectionKey, rows: Record<string, unknown>[]): Item[] {
  return rows.map((r, i) => {
    const id = `${key}-${str(r.id) || i}`;
    switch (key) {
      case "members":
        return {
          id,
          title: str(r.name) || "—",
          lines: [str(r.planName) || "—", `${fmtDate(r.startDate)} → ${fmtDate(r.expiryDate)}`, str(r.mobile)],
          chip: MEMBER_CHIP[str(r.status)] ?? { label: titleCase(str(r.status)), tone: "grey" },
          search: `${str(r.name)} ${str(r.mobile)} ${str(r.planName)}`,
        };
      case "appointments":
      case "physio":
      case "diet":
        return {
          id,
          title: str(r.memberName) || "—",
          lines: [`${str(r.serviceLabel)}${r.className ? ` • ${str(r.className)}` : ""}`, fmtDateTime(r.scheduledAt), str(r.staffName) ? `With ${str(r.staffName)}` : "No staff assigned"],
          chip: APPT_CHIP[str(r.status)] ?? { label: titleCase(str(r.status)), tone: "grey" },
          search: `${str(r.memberName)} ${str(r.mobile)} ${str(r.staffName)} ${str(r.serviceLabel)}`,
        };
      case "team":
        return {
          id,
          title: str(r.name) || "—",
          lines: [titleCase(str(r.category)) || "—", str(r.employeeCode) ? `Code ${str(r.employeeCode)}` : ""].filter(Boolean),
          chip: !r.isActive ? { label: "Inactive", tone: "grey" } : r.presentToday ? { label: "Present today", tone: "green" } : { label: "Not checked in", tone: "orange" },
          search: `${str(r.name)} ${str(r.category)}`,
        };
      case "pt": {
        const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
        const active = str(r.endDate) >= today;
        return {
          id,
          title: str(r.memberName) || "—",
          lines: [`${str(r.packageName)} • Trainer ${str(r.trainerName) || "—"}`, `${fmtDate(r.startDate)} → ${fmtDate(r.endDate)}`, `${str(r.delivered)} of ${str(r.sessions)} sessions • ${formatInr(Number(r.amountInr))}`],
          chip: active ? { label: "Active", tone: "green" } : { label: "Ended", tone: "grey" },
          search: `${str(r.memberName)} ${str(r.mobile)} ${str(r.trainerName)}`,
        };
      }
      case "operations":
        return {
          id,
          title: str(r.title) || "—",
          lines: [`${titleCase(str(r.kind))} • ${titleCase(str(r.priority))} priority${r.zone ? ` • ${str(r.zone)}` : ""}`, `Raised ${fmtDate(r.createdAt)}${r.dueDate ? ` • Due ${fmtDate(r.dueDate)}` : ""}`, str(r.assignedTo) ? `Assigned to ${str(r.assignedTo)}` : "Not assigned"],
          chip: { label: titleCase(str(r.status)), tone: JOB_TONE[str(r.status)] ?? "grey" },
          search: `${str(r.title)} ${str(r.zone)} ${str(r.assignedTo)}`,
        };
      case "reports":
        return {
          id,
          title: str(r.memberName) || "—",
          lines: [str(r.packageName) || "—", `${fmtDateTime(r.paidAt)} • ${(r.paymentModes as string[] | undefined)?.join(", ") || "—"}`, `Sales: ${str(r.salesExecutive)}`],
          chip: { label: formatInr(Number(r.amountInr)), tone: r.financeStatus === "approved" ? "green" : "orange" },
          search: `${str(r.memberName)} ${str(r.packageName)} ${str(r.salesExecutive)}`,
        };
      case "activity":
      default:
        return { id: `${id}-${str(r.at)}`, title: str(r.title), lines: [str(r.detail), timeAgo(str(r.at))], search: `${str(r.title)} ${str(r.detail)}` };
    }
  });
}

const FILTERS: Partial<Record<FranchiseSectionKey, { value: string; label: string }[]>> = {
  members: [
    { value: "all", label: "All" },
    { value: "active", label: "Active" },
    { value: "expiring", label: "Expiring" },
    { value: "on_hold", label: "On Hold" },
    { value: "expired", label: "Expired" },
  ],
  appointments: [
    { value: "all", label: "All" },
    { value: "pending", label: "Pending" },
    { value: "confirmed", label: "Confirmed" },
    { value: "completed", label: "Completed" },
  ],
  operations: [
    { value: "all", label: "All" },
    { value: "open_jobs", label: "Open" },
    { value: "completed", label: "Completed" },
  ],
};

export default function FranchiseSectionScreen() {
  return (
    <ThemeContext.Provider value={FORCE_LIGHT}>
      <FranchiseSection />
    </ThemeContext.Provider>
  );
}

function FranchiseSection() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ key?: string; gymId?: string }>();
  const key = (params.key && params.key in FRANCHISE_SECTIONS ? params.key : "members") as FranchiseSectionKey;
  const gymId = Number(params.gymId) || null;
  const q = useFranchiseJson<Section>(gymId ? `/franchise/section/${key}?gymId=${gymId}` : null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const meta = FRANCHISE_SECTIONS[key];

  const items = useMemo(() => {
    const rows = (q.data?.rows ?? []).filter((r) => {
      if (filter === "all") return true;
      if (filter === "open_jobs") return r.status !== "completed";
      return r.status === filter;
    });
    const s = search.trim().toLowerCase();
    return toItems(key, rows).filter((it) => !s || it.search.toLowerCase().includes(s));
  }, [q.data, key, filter, search]);

  const summary = useMemo(() => buildSummary(key, q.data), [key, q.data]);

  return (
    <View style={[styles.flex, { backgroundColor: S.bg }]}>
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, Platform.OS === "web" ? 52 : 0) + 8 }]}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/franchise-home"))} hitSlop={10} style={styles.iconBtn} testID="franchise-section-back">
          <Feather name="arrow-left" size={20} color={S.text} />
        </Pressable>
        <View style={styles.flex}>
          <AppText weight="700" size={18} color={S.text} numberOfLines={1}>
            {meta.title}
          </AppText>
          <AppText size={12} color={S.muted} numberOfLines={1}>
            {q.data ? `Iconic Fitness – ${q.data.gym.name}` : "—"}
          </AppText>
        </View>
        <Feather name={meta.icon} size={20} color={S.green} />
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: Math.max(insets.bottom, 16) + 16 }}
        refreshControl={<RefreshControl refreshing={q.loading && !!q.data} onRefresh={() => void q.reload()} tintColor={S.green} />}
        keyboardShouldPersistTaps="handled"
      >
        {summary.length ? (
          <View style={styles.summary}>
            {summary.map((s) => (
              <View key={s.label} style={styles.sumTile}>
                <AppText weight="700" size={17} color={S.text}>
                  {s.value}
                </AppText>
                <AppText size={10.5} color={S.muted} style={{ textAlign: "center" }}>
                  {s.label}
                </AppText>
              </View>
            ))}
          </View>
        ) : null}

        {key === "reports" && q.data ? <MonthlyBars months={(q.data.monthly as { month: string; revenue: number }[]) ?? []} /> : null}
        {key === "pt" && q.data ? <TrainerList trainers={(q.data.trainers as { trainerName: string; activeClients: number; sessionsThisMonth: number }[]) ?? []} /> : null}
        {key === "team" && q.data ? <LeaveList leaves={(q.data.leaves as Record<string, unknown>[]) ?? []} /> : null}

        {key !== "activity" ? (
          <View style={styles.search}>
            <Feather name="search" size={16} color={S.muted} />
            <TextInput value={search} onChangeText={setSearch} placeholder="Search" placeholderTextColor={S.muted} style={styles.searchInput} testID="franchise-search" />
          </View>
        ) : null}

        {FILTERS[key] ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {FILTERS[key]!.map((f) => (
              <Pressable key={f.value} onPress={() => setFilter(f.value)} style={[styles.chip, filter === f.value && styles.chipOn]} testID={`franchise-filter-${f.value}`}>
                <AppText weight="700" size={12} color={filter === f.value ? "#FFFFFF" : S.text}>
                  {f.label}
                </AppText>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {key === "reports" || key === "diet" ? (
          <AppText weight="700" size={14} color={S.text} style={{ marginTop: 4 }}>
            {key === "reports" ? "Latest collections" : "Dietician appointments"}
          </AppText>
        ) : null}

        {q.error ? (
          <AppText size={13} color={S.red}>
            {q.error}
          </AppText>
        ) : !q.data ? (
          <AppText size={13} color={S.muted}>
            Loading…
          </AppText>
        ) : items.length === 0 ? (
          <View style={styles.empty}>
            <Feather name="inbox" size={26} color={S.muted} />
            <AppText size={13} color={S.muted}>
              Nothing recorded here yet.
            </AppText>
          </View>
        ) : (
          items.slice(0, 300).map((it) => (
            <View key={it.id} style={styles.card}>
              <View style={styles.cardHead}>
                <AppText weight="700" size={14} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
                  {it.title}
                </AppText>
                {it.chip ? <StatusChip label={it.chip.label} tone={it.chip.tone} /> : null}
              </View>
              {it.lines.filter(Boolean).map((l, i) => (
                <AppText key={i} size={12} color={i === 0 ? S.text : S.muted} numberOfLines={1}>
                  {l}
                </AppText>
              ))}
            </View>
          ))
        )}

        {key === "diet" && q.data ? <DietPlans plans={(q.data.plans as Record<string, unknown>[]) ?? []} /> : null}
      </ScrollView>
    </View>
  );
}

function buildSummary(key: FranchiseSectionKey, data: Section | null): { label: string; value: string }[] {
  if (!data) return [];
  const rows = data.rows;
  const count = (fn: (r: Record<string, unknown>) => boolean) => String(rows.filter(fn).length);
  switch (key) {
    case "members":
      return [
        { label: "Active", value: count((r) => r.status === "active" || r.status === "expiring") },
        { label: "Expiring", value: count((r) => r.status === "expiring") },
        { label: "On Hold", value: count((r) => r.status === "on_hold") },
        { label: "Expired", value: count((r) => r.status === "expired") },
      ];
    case "appointments":
    case "physio":
      return [
        { label: "Pending", value: count((r) => r.status === "pending") },
        { label: "Confirmed", value: count((r) => r.status === "confirmed") },
        { label: "Completed", value: count((r) => r.status === "completed") },
      ];
    case "team":
      return [
        { label: "Active staff", value: count((r) => !!r.isActive) },
        { label: "Present today", value: count((r) => !!r.presentToday) },
        { label: "Leave pending", value: String(((data.leaves as Record<string, unknown>[]) ?? []).filter((l) => l.status === "pending").length) },
      ];
    case "pt": {
      const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
      return [
        { label: "Active PT clients", value: count((r) => str(r.endDate) >= today) },
        { label: "Trainers", value: String(((data.trainers as unknown[]) ?? []).length) },
      ];
    }
    case "diet":
      return [
        { label: "Diet clients", value: String(data.clients ?? 0) },
        { label: "Plans issued", value: String(((data.plans as unknown[]) ?? []).length) },
        { label: "Appointments", value: String(rows.length) },
      ];
    case "operations":
      return [
        { label: "Open jobs", value: count((r) => r.status !== "completed") },
        { label: "Critical", value: count((r) => r.status !== "completed" && r.priority === "critical") },
        { label: "Completed", value: count((r) => r.status === "completed") },
      ];
    case "reports": {
      const months = (data.monthly as { revenue: number }[]) ?? [];
      return [
        { label: "This month", value: formatInr(months.at(-1)?.revenue ?? 0) },
        { label: "Finance pending", value: count((r) => r.financeStatus !== "approved") },
      ];
    }
    default:
      return [];
  }
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={[styles.card, { gap: 6 }]}>
      <AppText weight="700" size={14} color={S.text}>
        {title}
      </AppText>
      {children}
    </View>
  );
}

function MonthlyBars({ months }: { months: { month: string; revenue: number }[] }) {
  const max = Math.max(1, ...months.map((m) => m.revenue));
  return (
    <Panel title="Revenue – last 6 months">
      {months.length === 0 ? (
        <AppText size={12} color={S.muted}>
          No revenue recorded yet.
        </AppText>
      ) : (
        months.map((m) => (
          <View key={m.month} style={styles.barRow}>
            <AppText size={11} color={S.muted} style={{ width: 58 }}>
              {new Date(`${m.month}-01T12:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })}
            </AppText>
            <View style={styles.barTrack}>
              <View style={[styles.barFill, { width: `${Math.max(2, (m.revenue / max) * 100)}%` }]} />
            </View>
            <AppText weight="700" size={11} color={S.text} style={{ width: 82, textAlign: "right" }}>
              {formatInr(m.revenue)}
            </AppText>
          </View>
        ))
      )}
    </Panel>
  );
}

function TrainerList({ trainers }: { trainers: { trainerName: string; activeClients: number; sessionsThisMonth: number }[] }) {
  if (trainers.length === 0) return null;
  return (
    <Panel title="Trainers">
      {trainers.map((t) => (
        <View key={t.trainerName} style={styles.barRow}>
          <Feather name="user" size={14} color={S.green} />
          <AppText weight="600" size={12.5} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
            {t.trainerName || "—"}
          </AppText>
          <AppText size={11.5} color={S.muted}>
            {t.activeClients} clients • {t.sessionsThisMonth} sessions this month
          </AppText>
        </View>
      ))}
    </Panel>
  );
}

function LeaveList({ leaves }: { leaves: Record<string, unknown>[] }) {
  if (leaves.length === 0) return null;
  return (
    <Panel title="Leave requests">
      {leaves.slice(0, 10).map((l) => (
        <View key={str(l.id)} style={styles.barRow}>
          <AppText weight="600" size={12.5} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
            {str(l.staffName)} • {fmtDate(l.leaveDate)}
          </AppText>
          <StatusChip label={titleCase(str(l.status))} tone={l.status === "approved" ? "green" : l.status === "rejected" ? "red" : "orange"} />
        </View>
      ))}
    </Panel>
  );
}

function DietPlans({ plans }: { plans: Record<string, unknown>[] }) {
  return (
    <Panel title="Diet plans issued">
      {plans.length === 0 ? (
        <AppText size={12} color={S.muted}>
          No diet plans issued yet.
        </AppText>
      ) : (
        plans.slice(0, 30).map((p) => (
          <View key={str(p.id)} style={styles.barRow}>
            <AppText weight="600" size={12.5} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
              {str(p.title)}
            </AppText>
            <AppText size={11} color={S.muted}>
              {str(p.staffName)} • {fmtDate(p.createdAt)}
            </AppText>
          </View>
        ))
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  topBar: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: S.border },
  iconBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  summary: { flexDirection: "row", gap: 8 },
  sumTile: { flex: 1, backgroundColor: S.card, borderRadius: 14, borderWidth: 1, borderColor: S.border, paddingVertical: 10, alignItems: "center", gap: 2 },
  search: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: S.card, borderRadius: 12, borderWidth: 1, borderColor: S.border, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, color: S.text, fontSize: 14, height: "100%" },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, backgroundColor: S.card, borderWidth: 1, borderColor: S.border },
  chipOn: { backgroundColor: S.green, borderColor: S.green },
  card: { backgroundColor: S.card, borderRadius: 14, borderWidth: 1, borderColor: S.border, padding: 12, gap: 3 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 2 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 30 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  barTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: "#F1F2F4", overflow: "hidden" },
  barFill: { height: 10, borderRadius: 5, backgroundColor: S.green },
});
