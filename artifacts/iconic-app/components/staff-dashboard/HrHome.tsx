import { Feather } from "@expo/vector-icons";
import type { Href } from "expo-router";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { AppText } from "@/components/AppText";

import { Badge, formatInr, istPrettyDate, S, useStaffJson, type FeatherName } from "./shared";
import { greeting, initials, istTime, type StaffMe } from "./studio";

const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

export type HrHomeData = {
  today: string;
  month: string;
  companyWide: boolean;
  permissions: string[];
  salaryAccess: boolean;
  team: number;
  attendance: { present: number; pct: number | null; changePct: number | null };
  onLeave: number;
  newJoinees: number;
  exits: number;
  leaveStatus: { present: number; onLeave: number; other: number };
  payroll: { totalInr: number | null; employees: number; records: number; processedOn: string | null } | null;
  pending: { leaves: number; selfService: number; candidates: number };
  recent: { kind: string; title: string; detail: string; at: string }[];
};

const RECENT: Record<string, { label: string; icon: FeatherName }> = {
  joined: { label: "New Employee Added", icon: "user-plus" },
  leave_requested: { label: "Leave Requested", icon: "calendar" },
  leave_approved: { label: "Leave Request Approved", icon: "check-circle" },
  leave_rejected: { label: "Leave Request Rejected", icon: "x-circle" },
  record_payroll: { label: "Payroll Updated", icon: "dollar-sign" },
  record_salary: { label: "Salary Updated", icon: "credit-card" },
  record_self_service: { label: "Employee Request", icon: "inbox" },
  record_exit: { label: "Employee Exit", icon: "log-out" },
};

function recentMeta(kind: string) {
  return RECENT[kind] ?? { label: kind.replace(/^record_/, "").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) + " Updated", icon: "file-text" as FeatherName };
}

function prettyDay(ymd: string | null): string {
  if (!ymd) return "";
  const d = new Date(`${ymd}T12:00:00Z`);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d.getUTCDate()).padStart(2, "0")} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function recentWhen(at: string, today: string): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(at));
  return day === today ? istTime(at) : prettyDay(day).slice(0, 6);
}

type Tile = { key: string; label: string; icon: FeatherName; href: Href; badge?: number };

/** One-page home for HR Manager staff. Every figure is live, scoped to the HR user's branch (or company-wide when granted). */
export function HrHome({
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
  const q = useStaffJson<HrHomeData>("/hrms/mobile-home");
  const d = q.data;
  const approvals = d ? d.pending.leaves + d.pending.selfService + d.pending.candidates : 0;
  const hr = (tab: string): Href => ({ pathname: "/staff-hr", params: { tab } });

  const tiles: Tile[] = [
    { key: "leave", label: "Leave Request", icon: "calendar", href: hr("leave"), badge: d?.pending.leaves },
    { key: "salary", label: "Salary Management", icon: "database", href: hr("payroll") },
    { key: "attendance", label: "Attendance", icon: "clock", href: hr("attendance") },
    { key: "employees", label: "Employees", icon: "users", href: hr("employees") },
    { key: "directory", label: "Employee Directory", icon: "book", href: hr("directory") },
    { key: "reports", label: "HR Reports", icon: "bar-chart-2", href: hr("reports") },
    { key: "approvals", label: "Approvals", icon: "check-square", href: hr("approvals"), badge: approvals },
    { key: "settings", label: "HR Settings", icon: "settings", href: hr("settings") },
  ];

  const total = d ? d.leaveStatus.present + d.leaveStatus.onLeave + d.leaveStatus.other : 0;
  const share = (n: number) => (total > 0 ? Math.round((n / total) * 100) : null);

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
        {/* Greeting */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <AppText size={17} color={S.text}>
              {greeting()},
            </AppText>
            <AppText weight="700" size={26} color={S.green} numberOfLines={1}>
              {profile.name}!
            </AppText>
            <AppText weight="600" size={15} color={S.text}>
              HR Manager
            </AppText>
            <AppText size={12.5} color={S.muted}>
              People • Process • Performance 💪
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
              <Feather name="users" size={13} color="#FFFFFF" />
              <AppText weight="700" size={11.5} color="#FFFFFF">
                HR Manager
              </AppText>
            </View>
          </View>
        </View>

        {/* Branch + date */}
        <View style={[styles.card, styles.branchRow]}>
          <Feather name="home" size={20} color={S.green} />
          <AppText weight="700" size={13.5} color={S.text} numberOfLines={1} style={{ flex: 1 }}>
            {d?.companyWide ? "Iconic Fitness – All branches" : profile.gymName ? `Iconic Fitness – ${profile.gymName}` : "No branch assigned"}
          </AppText>
          <View style={styles.divider} />
          <Feather name="calendar" size={16} color={S.green} />
          <AppText weight="600" size={12.5} color={S.text}>
            {istPrettyDate()}
          </AppText>
        </View>

        {/* Tiles */}
        <View style={styles.tiles}>
          {tiles.map((t) => (
            <Pressable key={t.key} onPress={() => go(t.href)} style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.7 : 1 }]} testID={`hr-tile-${t.key}`}>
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
            HR access is not switched on for your account. Ask your admin to enable the HR dashboard in Staff Management.
          </AppText>
        ) : q.error ? (
          <AppText size={12.5} color={S.red}>
            {q.error}
          </AppText>
        ) : null}

        {/* Overview */}
        <View style={[styles.card, styles.overview]}>
          <Feather name="users" size={26} color={S.green} />
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={16} color={S.text}>
              HR Overview{" "}
              <AppText size={11.5} color={S.muted}>
                (This Month)
              </AppText>
            </AppText>
            <AppText size={11} color={S.muted}>
              People • Attendance • Leave • Payroll
            </AppText>
          </View>
          <View style={styles.strength}>
            <AppText weight="700" size={10.5} color={S.text}>
              Team Strength
            </AppText>
            <AppText weight="700" size={20} color={S.text}>
              {d ? d.team : "—"}
            </AppText>
          </View>
        </View>

        <View style={styles.row4}>
          <Stat
            icon="calendar"
            label="Attendance"
            value={d?.attendance.pct != null ? `${d.attendance.pct}%` : "—"}
            foot={d?.attendance.changePct != null ? `${d.attendance.changePct >= 0 ? "▲ +" : "▼ "}${d.attendance.changePct}%` : ""}
            down={(d?.attendance.changePct ?? 0) < 0}
            onPress={() => go(hr("attendance"))}
          />
          <Stat icon="send" label="On Leave" value={d ? String(d.onLeave) : "—"} onPress={() => go(hr("leave"))} />
          <Stat icon="user-plus" label="New Joinees" value={d ? String(d.newJoinees) : "—"} onPress={() => go(hr("employees"))} />
          <Stat icon="log-out" label="Exits" value={d ? String(d.exits) : "—"} onPress={() => go(hr("reports"))} />
        </View>

        {/* Leave status + payroll */}
        <View style={styles.row2}>
          <Pressable onPress={() => go(hr("attendance"))} style={[styles.card, { flex: 1.15, gap: 8 }]} testID="hr-leave-status">
            <View style={styles.inline}>
              <Feather name="clipboard" size={16} color={S.green} />
              <AppText weight="700" size={13} color={S.text}>
                Leave Status <AppText size={10} color={S.muted}>(Today)</AppText>
              </AppText>
            </View>
            <View style={styles.inline}>
              <Donut
                size={84}
                parts={[
                  { value: d?.leaveStatus.present ?? 0, color: "#65A30D" },
                  { value: d?.leaveStatus.onLeave ?? 0, color: S.green },
                  { value: d?.leaveStatus.other ?? 0, color: "#D1D5DB" },
                ]}
                center={d ? String(d.team) : "—"}
              />
              <View style={{ flex: 1, gap: 6 }}>
                <Legend color="#65A30D" label="Present" pct={share(d?.leaveStatus.present ?? 0)} />
                <Legend color={S.green} label="On Leave" pct={share(d?.leaveStatus.onLeave ?? 0)} />
                <Legend color="#D1D5DB" label="Other" pct={share(d?.leaveStatus.other ?? 0)} />
              </View>
            </View>
          </Pressable>
          <Pressable onPress={() => go(hr("payroll"))} style={[styles.card, { flex: 1, gap: 6, alignItems: "center" }]} testID="hr-payroll">
            <View style={styles.inline}>
              <Feather name="database" size={16} color={S.green} />
              <AppText weight="700" size={13} color={S.text}>
                Payroll Overview
              </AppText>
            </View>
            <AppText weight="700" size={20} color={S.text}>
              {!d?.payroll ? "—" : d.payroll.totalInr === null ? "Hidden" : formatInr(d.payroll.totalInr)}
            </AppText>
            <AppText size={10.5} color={S.muted}>
              {d?.payroll ? `This Month · ${d.payroll.employees} employee${d.payroll.employees === 1 ? "" : "s"}` : "This Month's Payroll"}
            </AppText>
            <View style={[styles.processed, { backgroundColor: d?.payroll?.processedOn ? "#DCFCE7" : S.greenSoft }]}>
              <Feather name={d?.payroll?.processedOn ? "check-circle" : "clock"} size={16} color={d?.payroll?.processedOn ? S.success : S.greenDeep} />
              <View>
                <AppText size={10} color={S.text}>
                  {d?.payroll?.processedOn ? "Processed On" : "Status"}
                </AppText>
                <AppText weight="700" size={12} color={S.text}>
                  {d?.payroll?.processedOn ? prettyDay(d.payroll.processedOn) : d?.payroll?.records ? "In progress" : "Not started"}
                </AppText>
              </View>
            </View>
          </Pressable>
        </View>

        {/* Recent */}
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.inline}>
              <Feather name="zap" size={16} color={S.green} />
              <AppText weight="700" size={14} color={S.text}>
                Recent HR Activity
              </AppText>
            </View>
            <Pressable onPress={() => go(hr("reports"))} hitSlop={8} testID="hr-recent-all">
              <AppText weight="700" size={11.5} color={S.text}>
                View All →
              </AppText>
            </Pressable>
          </View>
          {!d || d.recent.length === 0 ? (
            <AppText size={11.5} color={S.muted}>
              {q.loading ? "Loading…" : "No HR activity yet."}
            </AppText>
          ) : (
            d.recent.map((r, i) => {
              const m = recentMeta(r.kind);
              return (
                <View key={`${r.kind}-${i}`} style={styles.recentRow}>
                  <View style={styles.recentIcon}>
                    <Feather name={m.icon} size={15} color={S.green} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" size={12.5} color={S.text} numberOfLines={1}>
                      {m.label}
                    </AppText>
                    <AppText size={11} color={S.muted} numberOfLines={1}>
                      {r.title}
                      {r.detail ? ` – ${r.detail.replace(/_/g, " ")}` : ""}
                    </AppText>
                  </View>
                  <AppText size={11} color={S.muted}>
                    {recentWhen(r.at, d.today)}
                  </AppText>
                </View>
              );
            })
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

      {/* Bottom nav */}
      <View style={[styles.nav, { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 6 }]}>
        <NavItem icon="home" label="Home" active onPress={() => undefined} />
        <NavItem icon="calendar" label="Leave" onPress={() => go(hr("leave"))} />
        <NavItem icon="database" label="Payroll" onPress={() => go(hr("payroll"))} />
        <NavItem icon="clock" label="Attendance" onPress={() => go(hr("attendance"))} />
        <NavItem icon="users" label="Employees" onPress={() => go(hr("employees"))} />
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
        Employees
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

function Stat({ icon, label, value, foot, down, onPress }: { icon: FeatherName; label: string; value: string; foot?: string; down?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.card, styles.stat]} testID={`hr-stat-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <Feather name={icon} size={20} color={S.green} />
      <AppText weight="600" size={10.5} color={S.text} numberOfLines={1}>
        {label}
      </AppText>
      <AppText weight="700" size={19} color={S.text}>
        {value}
      </AppText>
      {foot ? (
        <AppText weight="700" size={10} color={down ? S.red : S.success}>
          {foot}
        </AppText>
      ) : null}
    </Pressable>
  );
}

function NavItem({ icon, label, active, onPress }: { icon: FeatherName; label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.navItem} testID={`hr-nav-${label.toLowerCase()}`}>
      <View style={[styles.navIcon, active && { backgroundColor: S.green }]}>
        <Feather name={icon} size={18} color={active ? "#FFFFFF" : S.text} />
      </View>
      <AppText weight={active ? "700" : "600"} size={10.5} color={active ? S.green : S.text}>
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
  overview: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#FFF8F2" },
  strength: { backgroundColor: "#ECFCCB", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, alignItems: "center" },
  row4: { flexDirection: "row", gap: 8 },
  row2: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, alignItems: "center", gap: 3, paddingHorizontal: 4 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  processed: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, alignSelf: "stretch" },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  recentRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7, borderTopWidth: 1, borderTopColor: S.border },
  recentIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  moreBtn: { flexDirection: "row", alignItems: "center", gap: 10 },
  nav: { flexDirection: "row", borderTopWidth: 1, borderTopColor: S.border, backgroundColor: "#FFFFFF", paddingTop: 6 },
  navItem: { flex: 1, alignItems: "center", gap: 2 },
  navIcon: { width: 44, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
