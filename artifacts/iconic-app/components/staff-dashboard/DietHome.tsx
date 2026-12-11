import { Feather } from "@expo/vector-icons";
import type { Href } from "expo-router";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { AppText } from "@/components/AppText";

import { Badge, istPrettyDate, S, useStaffJson, type FeatherName } from "./shared";
import { greeting, initials, istTime, type StaffMe } from "./studio";

const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

export type DietGoal = "weight_management" | "muscle_gain" | "general_wellness" | "performance" | "medical";
export const GOAL_LABEL: Record<DietGoal, string> = {
  weight_management: "Weight Management",
  muscle_gain: "Muscle Gain",
  general_wellness: "General Wellness",
  performance: "Performance Nutrition",
  medical: "Medical / Clinical",
};
export const GOAL_ICON: Record<DietGoal, FeatherName> = {
  weight_management: "trending-down",
  muscle_gain: "trending-up",
  general_wellness: "heart",
  performance: "zap",
  medical: "plus-square",
};
export const PROGRESS_LABEL = { on_track: "On Track", improving: "Improving", needs_focus: "Needs Focus" } as const;
export type ProgressStatus = keyof typeof PROGRESS_LABEL;

export type DietAppointment = {
  origin: "desk" | "assigned";
  id: number;
  clientId: number | null;
  memberName: string;
  mobile: string;
  goal: DietGoal;
  program: string;
  scheduledAt: string;
  mode: "in_person" | "online" | "call";
  status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show";
  notes: string;
  outcomeNote: string;
  cancelReason: string;
  completedAt: string | null;
};
export const APPT_STATUS: Record<DietAppointment["status"], { label: string; tone: "green" | "orange" | "red" | "grey" | "blue" }> = {
  scheduled: { label: "Awaiting confirm", tone: "orange" },
  confirmed: { label: "Confirmed", tone: "green" },
  completed: { label: "Completed", tone: "blue" },
  cancelled: { label: "Cancelled", tone: "grey" },
  no_show: { label: "No-show", tone: "red" },
};

type Metric = { value: number; trend: number | null };
export type DietHomeData = {
  today: string;
  month: string;
  gymName: string | null;
  activeClients: Metric;
  consultations: Metric;
  plansIssued: Metric;
  goalAchievers: { value: number; sharePct: number | null };
  adherence: { value: number | null; prev: number | null };
  goalProgress: { onTrack: number; improving: number; needsFocus: number };
  focusAreas: { goal: DietGoal; count: number }[];
  todayAppointments: DietAppointment[];
  tiles: { upcoming: number; meals: number; checkInsDue: number };
};

type Tile = { key: string; label: string; icon: FeatherName; href: Href; badge?: number };

/** One-page home for dieticians. Every figure is live and limited to the dietician's own clients at their branch. */
export function DietHome({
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
  const q = useStaffJson<DietHomeData>("/diet/desk/home");
  const d = q.data;
  const t = (tab: string): Href => ({ pathname: "/staff-diet", params: { tab } });

  const tiles: Tile[] = [
    { key: "appointments", label: "My\nAppointments", icon: "calendar", href: t("appointments"), badge: d?.tiles.upcoming },
    { key: "plans", label: "Diet Plans", icon: "file-text", href: t("plans") },
    { key: "consultations", label: "Nutrition\nConsultations", icon: "message-circle", href: t("consultations") },
    { key: "clients", label: "My Clients", icon: "users", href: t("clients") },
    { key: "progress", label: "Progress\nTracking", icon: "trending-up", href: t("progress"), badge: d?.tiles.checkInsDue },
    { key: "goals", label: "Goals &\nTargets", icon: "target", href: t("goals") },
    { key: "meals", label: "Meal Library\n& Plans", icon: "book-open", href: t("meals") },
    { key: "reports", label: "Reports\n& Insights", icon: "bar-chart-2", href: t("reports") },
  ];

  const gp = d?.goalProgress;
  const totalClients = d?.activeClients.value ?? 0;
  const share = (n: number) => (totalClients > 0 ? Math.round((n / totalClients) * 100) : null);
  const adh = d?.adherence.value ?? null;
  const adhUp = adh !== null && d?.adherence.prev != null ? adh >= d.adherence.prev : null;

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
            <AppText weight="700" size={19} color={S.text}>
              {greeting()},
            </AppText>
            <AppText weight="700" size={26} color={S.green} numberOfLines={1}>
              {profile.name}!
            </AppText>
            <AppText weight="700" size={15} color={S.text}>
              Dietician
            </AppText>
            <AppText size={12.5} color={S.text}>
              Nutrition • Wellness • Performance 💪
            </AppText>
          </View>
          <View style={{ alignItems: "flex-end", gap: 12 }}>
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
              <Feather name="heart" size={15} color="#FFFFFF" />
              <AppText weight="700" size={14} color="#FFFFFF">
                Dietician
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
          {tiles.map((x) => (
            <Pressable key={x.key} onPress={() => go(x.href)} style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.7 : 1 }]} testID={`diet-tile-${x.key}`}>
              <View>
                <Feather name={x.icon} size={24} color={S.green} />
                <Badge count={x.badge ?? 0} />
              </View>
              <AppText weight="700" size={11} color={S.text} style={{ textAlign: "center" }} numberOfLines={2}>
                {x.label}
              </AppText>
            </Pressable>
          ))}
        </View>

        {q.forbidden ? (
          <AppText size={12.5} color={S.red}>
            The dietician desk is only for dietician accounts.
          </AppText>
        ) : q.error ? (
          <AppText size={12.5} color={S.red}>
            {q.error}
          </AppText>
        ) : null}

        <Pressable onPress={() => go(t("reports"))} style={styles.banner} testID="diet-overview">
          <View style={styles.bannerIcon}>
            <Feather name="pie-chart" size={22} color={S.green} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={17} color="#FFFFFF">
              Nutrition Overview
            </AppText>
            <AppText size={11} color="#D1D5DB">
              Clients • Plans • Progress • Adherence
            </AppText>
          </View>
          <View style={styles.bannerDivider} />
          <View style={{ alignItems: "center", gap: 4 }}>
            <AppText weight="600" size={11} color="#FFFFFF">
              Plan Adherence
            </AppText>
            <View style={styles.adhPill}>
              <AppText weight="700" size={16} color="#A3E635">
                {adh === null ? "—" : `${adh}%`}
              </AppText>
              {adhUp !== null ? <Feather name={adhUp ? "arrow-up" : "arrow-down"} size={14} color={adhUp ? "#A3E635" : "#FCA5A5"} /> : null}
            </View>
          </View>
        </Pressable>

        <View style={styles.row4}>
          <Stat icon="users" label="Active Clients" value={d?.activeClients.value} trend={d?.activeClients.trend} onPress={() => go(t("clients"))} />
          <Stat icon="check-square" label="Consultations" value={d?.consultations.value} trend={d?.consultations.trend} onPress={() => go(t("consultations"))} />
          <Stat icon="file-text" label="Diet Plans Issued" value={d?.plansIssued.value} trend={d?.plansIssued.trend} onPress={() => go(t("plans"))} />
          <Stat icon="target" label="Goal Achievers" value={d?.goalAchievers.value} trend={d?.goalAchievers.sharePct ?? null} share onPress={() => go(t("goals"))} />
        </View>

        <View style={styles.row2}>
          <Pressable onPress={() => go(t("goals"))} style={[styles.card, { flex: 1.1, gap: 8 }]} testID="diet-goal-progress">
            <View style={styles.inline}>
              <Feather name="bar-chart" size={16} color={S.green} />
              <AppText weight="700" size={13} color={S.text}>
                Client Goal Progress
              </AppText>
            </View>
            <View style={styles.inline}>
              <Donut
                size={88}
                parts={[
                  { value: gp?.onTrack ?? 0, color: "#65A30D" },
                  { value: gp?.improving ?? 0, color: "#EAB308" },
                  { value: gp?.needsFocus ?? 0, color: "#D1D5DB" },
                ]}
                center={d ? String(totalClients) : "—"}
              />
              <View style={{ flex: 1, gap: 6 }}>
                <Legend color="#65A30D" label="On Track" pct={share(gp?.onTrack ?? 0)} />
                <Legend color="#EAB308" label="Improving" pct={share(gp?.improving ?? 0)} />
                <Legend color="#D1D5DB" label="Needs Focus" pct={share(gp?.needsFocus ?? 0)} />
              </View>
            </View>
          </Pressable>
          <Pressable onPress={() => go(t("clients"))} style={[styles.card, { flex: 1, gap: 6 }]} testID="diet-focus-areas">
            <View style={styles.inline}>
              <Feather name="target" size={16} color={S.green} />
              <View style={{ flex: 1 }}>
                <AppText weight="700" size={13} color={S.text} numberOfLines={1}>
                  Key Focus Areas
                </AppText>
                <AppText size={10} color={S.muted}>
                  (Active clients)
                </AppText>
              </View>
            </View>
            {(d?.focusAreas ?? []).filter((f) => f.goal !== "medical" || f.count > 0).map((f) => (
              <View key={f.goal} style={styles.focusRow}>
                <Feather name={GOAL_ICON[f.goal]} size={13} color={S.green} />
                <AppText size={10.5} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
                  {GOAL_LABEL[f.goal]}
                </AppText>
                <AppText weight="700" size={12} color={S.success}>
                  {f.count}
                </AppText>
              </View>
            ))}
            {!d ? (
              <AppText size={11} color={S.muted}>
                —
              </AppText>
            ) : null}
          </Pressable>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.inline}>
              <Feather name="zap" size={16} color={S.green} />
              <AppText weight="700" size={14} color={S.text}>
                Today's Appointments
              </AppText>
            </View>
            <Pressable onPress={() => go(t("appointments"))} hitSlop={8} testID="diet-appts-all">
              <AppText weight="700" size={11.5} color={S.text}>
                View All →
              </AppText>
            </Pressable>
          </View>
          {!d || d.todayAppointments.length === 0 ? (
            <AppText size={11.5} color={S.muted}>
              {q.loading ? "Loading…" : "No appointments today."}
            </AppText>
          ) : (
            d.todayAppointments.map((a) => (
              <Pressable
                key={`${a.origin}-${a.id}`}
                onPress={() => go({ pathname: "/staff-diet", params: { tab: "appointments", open: `${a.origin}-${a.id}` } })}
                style={styles.apptRow}
                testID={`diet-appt-${a.origin}-${a.id}`}
              >
                <View style={styles.apptAvatar}>
                  <AppText weight="700" size={13} color={S.greenDeep}>
                    {initials(a.memberName)}
                  </AppText>
                </View>
                <View style={{ flex: 1 }}>
                  <AppText weight="700" size={12.5} color={S.text} numberOfLines={1}>
                    {a.memberName}
                  </AppText>
                  <AppText size={10.5} color={S.muted} numberOfLines={1}>
                    {a.program || GOAL_LABEL[a.goal]}
                  </AppText>
                </View>
                <View style={styles.timePill}>
                  <Feather name="clock" size={11} color={S.greenDeep} />
                  <AppText weight="600" size={10.5} color={S.text}>
                    {istTime(a.scheduledAt)}
                  </AppText>
                </View>
                <View style={[styles.statusPill, { backgroundColor: a.status === "confirmed" || a.status === "completed" ? "#DCFCE7" : a.status === "scheduled" ? "#FFEDD5" : "#F1F2F4" }]}>
                  <Feather
                    name={a.status === "confirmed" || a.status === "completed" ? "check-circle" : a.status === "scheduled" ? "clock" : "x-circle"}
                    size={11}
                    color={a.status === "confirmed" || a.status === "completed" ? S.success : a.status === "scheduled" ? S.greenDeep : S.muted}
                  />
                  <AppText weight="700" size={10} color={a.status === "confirmed" || a.status === "completed" ? S.success : a.status === "scheduled" ? S.greenDeep : S.muted}>
                    {a.status === "scheduled" ? "Pending" : APPT_STATUS[a.status].label}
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
        <NavItem icon="calendar" label="Appointments" onPress={() => go(t("appointments"))} />
        <NavItem icon="file-text" label="Diet Plans" onPress={() => go(t("plans"))} />
        <NavItem icon="users" label="Clients" onPress={() => go(t("clients"))} />
        <NavItem icon="bar-chart-2" label="Reports" onPress={() => go(t("reports"))} />
      </View>
    </View>
  );
}

function Donut({ size, parts, center }: { size: number; parts: { value: number; color: string }[]; center: string }) {
  const stroke = 12;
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
      <AppText weight="700" size={20} color={S.text}>
        {center}
      </AppText>
      <AppText size={9.5} color={S.muted}>
        Clients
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

function Stat({
  icon,
  label,
  value,
  trend,
  share,
  onPress,
}: {
  icon: FeatherName;
  label: string;
  value: number | undefined;
  trend: number | null | undefined;
  share?: boolean;
  onPress: () => void;
}) {
  const up = trend != null && trend >= 0;
  return (
    <Pressable onPress={onPress} style={[styles.card, styles.stat]} testID={`diet-stat-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <Feather name={icon} size={20} color={S.green} />
      <AppText weight="600" size={10} color={S.text} numberOfLines={1}>
        {label}
      </AppText>
      <AppText weight="700" size={20} color={S.text}>
        {value === undefined ? "—" : String(value)}
      </AppText>
      <View style={styles.inline}>
        {trend == null ? (
          <AppText size={10} color={S.muted}>
            —
          </AppText>
        ) : (
          <>
            <Feather name={share || up ? "triangle" : "chevron-down"} size={9} color={share || up ? S.success : S.red} />
            <AppText weight="700" size={10.5} color={share || up ? S.success : S.red}>
              {share ? `${trend}%` : `${up ? "+" : ""}${trend}%`}
            </AppText>
          </>
        )}
      </View>
    </Pressable>
  );
}

function NavItem({ icon, label, active, onPress }: { icon: FeatherName; label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.navItem} testID={`diet-nav-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <View style={[styles.navIcon, active && { backgroundColor: S.green }]}>
        <Feather name={icon} size={18} color={active ? "#FFFFFF" : S.text} />
      </View>
      <AppText weight={active ? "700" : "600"} size={10} color={active ? S.green : S.text} numberOfLines={1}>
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
  rolePill: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: S.green, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 24 },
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
  banner: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#111214", borderRadius: 16, padding: 12 },
  bannerIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#2A1A0E", alignItems: "center", justifyContent: "center" },
  bannerDivider: { width: 1, height: 40, backgroundColor: "#374151" },
  adhPill: { flexDirection: "row", alignItems: "center", gap: 3, borderWidth: 1.5, borderColor: "#65A30D", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 },
  row4: { flexDirection: "row", gap: 6 },
  row2: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, alignItems: "center", gap: 2, paddingHorizontal: 2, paddingVertical: 10 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  focusRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 3, borderTopWidth: 1, borderTopColor: S.border },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  apptRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: S.border },
  apptAvatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  timePill: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#FFF1E6", borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  statusPill: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  moreBtn: { flexDirection: "row", alignItems: "center", gap: 10 },
  nav: { flexDirection: "row", borderTopWidth: 1, borderTopColor: S.border, backgroundColor: "#FFFFFF", paddingTop: 6 },
  navItem: { flex: 1, alignItems: "center", gap: 2 },
  navIcon: { width: 40, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
