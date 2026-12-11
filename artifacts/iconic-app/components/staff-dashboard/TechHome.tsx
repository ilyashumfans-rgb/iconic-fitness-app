import { Feather } from "@expo/vector-icons";
import type { Href } from "expo-router";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { AppText } from "@/components/AppText";

import { Badge, istPrettyDate, S, useStaffJson, type FeatherName } from "./shared";
import { greeting, initials, istTime, type StaffMe } from "./studio";

const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

export type MaintRequest = {
  id: number;
  gymId: number;
  gymName: string | null;
  categoryId: number;
  categoryName: string;
  assetId: number | null;
  assetName: string | null;
  kind: "breakdown" | "service" | "preventive";
  title: string;
  description: string;
  zone: string;
  priority: "low" | "medium" | "high" | "critical";
  status: "open" | "assigned" | "accepted" | "in_progress" | "on_hold" | "completed" | "cancelled";
  assignedStaffId: number | null;
  assignedStaffName: string | null;
  raisedByKind: string;
  raisedByName: string;
  dueDate: string | null;
  assignedAt: string | null;
  acceptedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  declineNote: string | null;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
  partsUsed: { partId: number; name: string; quantity: number; unit: string }[];
};

export type TechHomeData = {
  today: string;
  month: string;
  gymName: string | null;
  requests: { total: number; completed: number; inProgress: number; pending: number };
  pm: { done: number; total: number };
  tiles: { myToday: number; awaiting: number; breakdowns: number; openTasks: number; lowStock: number; pmDue: number; assets: number };
  recent: MaintRequest[];
};

export const STATUS_LABEL: Record<MaintRequest["status"], string> = {
  open: "Unassigned",
  assigned: "Awaiting accept",
  accepted: "Accepted",
  in_progress: "In Progress",
  on_hold: "On Hold",
  completed: "Completed",
  cancelled: "Cancelled",
};
export const statusTone = (s: MaintRequest["status"]): "green" | "orange" | "red" | "grey" | "blue" =>
  s === "completed" ? "green" : s === "in_progress" ? "orange" : s === "on_hold" ? "red" : s === "accepted" ? "blue" : "grey";
export const PRIORITY: Record<MaintRequest["priority"], { label: string; bg: string; fg: string }> = {
  critical: { label: "Critical", bg: "#FEE2E2", fg: "#B91C1C" },
  high: { label: "High Priority", bg: "#FEE2E2", fg: "#DC2626" },
  medium: { label: "Medium", bg: "#FEF3C7", fg: "#B45309" },
  low: { label: "Low", bg: "#F1F2F4", fg: "#6B7280" },
};
export function categoryIcon(name: string): FeatherName {
  const n = name.toLowerCase();
  if (n.includes("cardio")) return "activity";
  if (n.includes("strength")) return "anchor";
  if (n.includes("electric")) return "zap";
  if (n.includes("plumb")) return "droplet";
  if (n.includes("ac") || n.includes("vent")) return "wind";
  if (n.includes("civil") || n.includes("carpent")) return "home";
  if (n.includes("audio") || n.includes("it")) return "speaker";
  if (n.includes("housekeep")) return "trash-2";
  return "tool";
}

type Tile = { key: string; label: string; icon: FeatherName; href: Href; badge?: number };

/** One-page home for maintenance technicians. Every figure is live and limited to the technician's own branch. */
export function TechHome({
  profile,
  unread,
  onBell,
  onMore,
  go,
}: {
  profile: StaffMe;
  unread: number;
  onBell: () => void;
  onMore: () => void;
  go: (href: Href) => void;
}) {
  const insets = useSafeAreaInsets();
  const q = useStaffJson<TechHomeData>("/maintenance/tech/home");
  const d = q.data;
  const m = (tab: string): Href => ({ pathname: "/staff-maintenance", params: { tab } });

  const tiles: Tile[] = [
    { key: "requests", label: "Service\nRequests", icon: "clipboard", href: m("requests"), badge: d?.tiles.awaiting },
    { key: "jobs", label: "My Jobs\n(Today)", icon: "calendar", href: m("jobs"), badge: d?.tiles.myToday },
    { key: "tasks", label: "Maintenance\nTasks", icon: "tool", href: m("tasks"), badge: d?.tiles.openTasks },
    { key: "assets", label: "Equipment\nAssets", icon: "activity", href: m("assets") },
    { key: "pm", label: "PM Schedule\n(Preventive)", icon: "check-square", href: m("pm"), badge: d?.tiles.pmDue },
    { key: "breakdowns", label: "Breakdowns\n& Repairs", icon: "alert-triangle", href: m("breakdowns"), badge: d?.tiles.breakdowns },
    { key: "parts", label: "Spare Parts\n& Inventory", icon: "box", href: m("parts"), badge: d?.tiles.lowStock },
    { key: "reports", label: "Reports\n& History", icon: "bar-chart-2", href: m("reports") },
  ];

  const total = d?.requests.total ?? 0;
  const share = (n: number) => (total > 0 ? Math.round((n / total) * 100) : null);
  const pmPct = d && d.pm.total > 0 ? Math.round((d.pm.done / d.pm.total) * 100) : null;

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: Math.max(insets.top, Platform.OS === "web" ? 67 : 0) + 8,
          paddingHorizontal: 16,
          paddingBottom: 24,
          gap: 12,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={q.loading && !!d} onRefresh={() => void q.reload()} tintColor={S.green} />}
      >
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <AppText size={17} color={S.text}>
              {greeting()},
            </AppText>
            <AppText weight="700" size={26} color={S.green} numberOfLines={1}>
              {profile.name}!
            </AppText>
            <AppText weight="600" size={15} color={S.text}>
              Maintenance Technician
            </AppText>
            <AppText size={12.5} color={S.muted}>
              Keep our fitness equipment running strong! 💪
            </AppText>
          </View>
          <View style={{ alignItems: "flex-end", gap: 10 }}>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable onPress={onBell} hitSlop={8} style={styles.bell} accessibilityLabel="Notifications" testID="staff-bell">
                <Feather name="bell" size={21} color={S.text} />
                <Badge count={unread} />
              </Pressable>
              <Pressable onPress={() => go("/staff-my-profile")} style={styles.avatar} accessibilityLabel="My profile" testID="staff-avatar">
                <AppText weight="700" size={16} color={S.greenDeep}>
                  {initials(profile.name)}
                </AppText>
              </Pressable>
            </View>
            <View style={styles.rolePill}>
              <Feather name="tool" size={13} color="#FFFFFF" />
              <AppText weight="700" size={11.5} color="#FFFFFF">
                Maintenance Tech
              </AppText>
            </View>
          </View>
        </View>

        <View style={[styles.card, styles.branchRow]}>
          <Feather name="home" size={20} color={S.green} />
          <AppText weight="700" size={13.5} color={S.text} numberOfLines={1} style={{ flex: 1 }}>
            {profile.gymName ? `Iconic Fitness – ${profile.gymName}` : "No branch assigned"}
          </AppText>
          <View style={styles.divider} />
          <Feather name="calendar" size={16} color={S.green} />
          <AppText weight="600" size={12.5} color={S.text}>
            {istPrettyDate()}
          </AppText>
        </View>

        <View style={styles.tiles}>
          {tiles.map((t) => (
            <Pressable key={t.key} onPress={() => go(t.href)} style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.7 : 1 }]} testID={`tech-tile-${t.key}`}>
              <View>
                <Feather name={t.icon} size={24} color={S.green} />
                <Badge count={t.badge ?? 0} />
              </View>
              <AppText weight="700" size={11} color={S.text} style={{ textAlign: "center" }} numberOfLines={2}>
                {t.label}
              </AppText>
            </Pressable>
          ))}
        </View>

        {q.forbidden ? (
          <AppText size={12.5} color={S.red}>
            The maintenance desk is only for technician accounts.
          </AppText>
        ) : q.error ? (
          <AppText size={12.5} color={S.red}>
            {q.error}
          </AppText>
        ) : null}

        <View style={styles.row3}>
          <Stat icon="clipboard" label="Total Requests" value={d ? String(d.requests.total) : "—"} onPress={() => go(m("requests"))} />
          <Stat icon="check-circle" label="Completed" value={d ? String(d.requests.completed) : "—"} highlight onPress={() => go(m("reports"))} />
          <Stat icon="alert-triangle" label="Pending" value={d ? String(d.requests.pending) : "—"} onPress={() => go(m("tasks"))} />
        </View>

        <View style={styles.row2}>
          <Pressable onPress={() => go(m("requests"))} style={[styles.card, { flex: 1.15, gap: 8 }]} testID="tech-request-status">
            <View style={styles.inline}>
              <Feather name="check-square" size={16} color={S.green} />
              <AppText weight="700" size={13} color={S.text}>
                Request Status
              </AppText>
            </View>
            <View style={styles.inline}>
              <Donut
                size={84}
                parts={[
                  { value: d?.requests.completed ?? 0, color: "#65A30D" },
                  { value: d?.requests.inProgress ?? 0, color: "#EAB308" },
                  { value: d?.requests.pending ?? 0, color: "#D1D5DB" },
                ]}
                center={d ? String(total) : "—"}
              />
              <View style={{ flex: 1, gap: 6 }}>
                <Legend color="#65A30D" label="Completed" pct={share(d?.requests.completed ?? 0)} />
                <Legend color="#EAB308" label="In Progress" pct={share(d?.requests.inProgress ?? 0)} />
                <Legend color="#D1D5DB" label="Pending" pct={share(d?.requests.pending ?? 0)} />
              </View>
            </View>
          </Pressable>
          <Pressable onPress={() => go(m("pm"))} style={[styles.card, { flex: 1, gap: 8 }]} testID="tech-pm-card">
            <View style={styles.inline}>
              <Feather name="calendar" size={16} color={S.green} />
              <AppText weight="700" size={13} color={S.text} numberOfLines={1} style={{ flex: 1 }}>
                Preventive Maintenance
              </AppText>
            </View>
            <AppText size={11} color={S.text}>
              PM Completed
            </AppText>
            <AppText weight="700" size={24} color={S.text}>
              {d ? `${d.pm.done} / ${d.pm.total}` : "—"}
            </AppText>
            <View style={styles.inline}>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${pmPct ?? 0}%` }]} />
              </View>
              <AppText weight="700" size={13} color="#65A30D">
                {pmPct === null ? "—" : `${pmPct}%`}
              </AppText>
            </View>
          </Pressable>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.inline}>
              <Feather name="zap" size={16} color={S.green} />
              <AppText weight="700" size={14} color={S.text}>
                Recent Service Requests
              </AppText>
            </View>
            <Pressable onPress={() => go(m("requests"))} hitSlop={8} testID="tech-recent-all">
              <AppText weight="700" size={11.5} color={S.text}>
                View All →
              </AppText>
            </Pressable>
          </View>
          {!d || d.recent.length === 0 ? (
            <AppText size={11.5} color={S.muted}>
              {q.loading ? "Loading…" : "No service requests yet."}
            </AppText>
          ) : (
            d.recent.map((r) => (
              <Pressable key={r.id} onPress={() => go({ pathname: "/staff-maintenance", params: { tab: "requests", open: String(r.id) } })} style={styles.recentRow} testID={`tech-recent-${r.id}`}>
                <View style={styles.recentIcon}>
                  <Feather name={categoryIcon(r.categoryName)} size={16} color={S.green} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText weight="700" size={12.5} color={S.text} numberOfLines={1}>
                    {r.title}
                  </AppText>
                  <View style={styles.inline}>
                    <AppText size={10.5} color={S.muted} numberOfLines={1}>
                      {r.zone || r.categoryName} ·
                    </AppText>
                    <View style={[styles.tag, { backgroundColor: PRIORITY[r.priority].bg }]}>
                      <AppText weight="700" size={9.5} color={PRIORITY[r.priority].fg}>
                        {PRIORITY[r.priority].label}
                      </AppText>
                    </View>
                  </View>
                </View>
                <View style={{ alignItems: "flex-end", gap: 3 }}>
                  <AppText weight="700" size={10.5} color={r.status === "completed" ? S.success : r.status === "in_progress" ? S.greenDeep : S.muted}>
                    {STATUS_LABEL[r.status]}
                  </AppText>
                  <AppText size={10.5} color={S.muted}>
                    {istTime(r.updatedAt)}
                  </AppText>
                </View>
              </Pressable>
            ))
          )}
        </View>

        <Pressable onPress={onMore} style={[styles.card, styles.moreBtn]} testID="more-tools">
          <Feather name="grid" size={16} color={S.green} />
          <AppText weight="700" size={13.5} color={S.text} style={{ flex: 1 }}>
            More tools
          </AppText>
          <Feather name="chevron-right" size={16} color={S.muted} />
        </Pressable>
      </ScrollView>

      <View style={[styles.nav, { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 6 }]}>
        <NavItem icon="home" label="Home" active onPress={() => undefined} />
        <NavItem icon="clipboard" label="Requests" onPress={() => go(m("requests"))} />
        <NavItem icon="tool" label="Tasks" onPress={() => go(m("tasks"))} />
        <NavItem icon="box" label="Inventory" onPress={() => go(m("parts"))} />
        <NavItem icon="bar-chart-2" label="Reports" onPress={() => go(m("reports"))} />
        <NavItem icon="user" label="Profile" onPress={() => go("/staff-my-profile")} />
      </View>
    </View>
  );
}

function Donut({ size, parts, center }: { size: number; parts: { value: number; color: string }[]; center: string }) {
  const stroke = 11;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const sum = parts.reduce((a, p) => a + p.value, 0);
  let offset = 0;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="#EEEEF0" strokeWidth={stroke} fill="none" />
        {sum > 0
          ? parts.map((p, i) => {
              const len = (p.value / sum) * c;
              const el = (
                <Circle
                  key={i}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  stroke={p.color}
                  strokeWidth={stroke}
                  fill="none"
                  strokeDasharray={`${len} ${c - len}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              );
              offset += len;
              return p.value > 0 ? el : null;
            })
          : null}
      </Svg>
      <AppText weight="700" size={18} color={S.text}>
        {center}
      </AppText>
      <AppText size={9} color={S.muted}>
        Requests
      </AppText>
    </View>
  );
}

function Legend({ color, label, pct }: { color: string; label: string; pct: number | null }) {
  return (
    <View style={styles.inline}>
      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: color }} />
      <AppText size={11} color={S.text} style={{ flex: 1 }}>
        {label}
      </AppText>
      <AppText weight="700" size={11} color={S.text}>
        {pct === null ? "—" : `${pct}%`}
      </AppText>
    </View>
  );
}

function Stat({ icon, label, value, highlight, onPress }: { icon: FeatherName; label: string; value: string; highlight?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.card, styles.stat, highlight && { backgroundColor: "#ECFCCB", borderColor: "#D9F99D" }]}
      testID={`tech-stat-${label.toLowerCase().replace(/\s+/g, "-")}`}
    >
      <Feather name={icon} size={20} color={highlight ? S.success : S.green} />
      <AppText weight="600" size={11} color={S.text} numberOfLines={1}>
        {label}
      </AppText>
      <AppText weight="700" size={22} color={S.text}>
        {value}
      </AppText>
    </Pressable>
  );
}

function NavItem({ icon, label, active, onPress }: { icon: FeatherName; label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.navItem} testID={`tech-nav-${label.toLowerCase()}`}>
      <View style={[styles.navIcon, active && { backgroundColor: S.green }]}>
        <Feather name={icon} size={18} color={active ? "#FFFFFF" : S.text} />
      </View>
      <AppText weight={active ? "700" : "600"} size={10} color={active ? S.green : S.text}>
        {label}
      </AppText>
    </Pressable>
  );
}

const shadow = Platform.select({
  web: { boxShadow: "0 2px 8px rgba(0,0,0,0.06)" } as object,
  default: { shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  bell: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  rolePill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: S.green, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20 },
  card: { backgroundColor: S.card, borderRadius: 16, borderWidth: 1, borderColor: S.border, padding: 12, ...shadow },
  branchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  divider: { width: 1, height: 22, backgroundColor: S.border },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: {
    width: "23.4%",
    flexGrow: 1,
    minHeight: 86,
    backgroundColor: S.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: S.border,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    padding: 6,
    ...shadow,
  },
  row3: { flexDirection: "row", gap: 8 },
  row2: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, alignItems: "center", gap: 3, paddingHorizontal: 4 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: "#EEEEF0", overflow: "hidden" },
  fill: { height: 8, borderRadius: 4, backgroundColor: "#65A30D" },
  tag: { borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  recentRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: S.border },
  recentIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  moreBtn: { flexDirection: "row", alignItems: "center", gap: 10 },
  nav: { flexDirection: "row", borderTopWidth: 1, borderTopColor: S.border, backgroundColor: "#FFFFFF", paddingTop: 6 },
  navItem: { flex: 1, alignItems: "center", gap: 2 },
  navIcon: { width: 40, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
