import { Feather } from "@expo/vector-icons";
import type { Href } from "expo-router";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";

import { Badge, formatInr, istPrettyDate, S, useStaffJson, type FeatherName } from "./shared";
import { greeting, hoursLabel, initials, istTime, Ring, type SelfOverview, type StaffMe } from "./studio";

const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

export type PtHomeData = {
  today: string;
  month: string;
  linkedForReviews: boolean;
  target: { targetInr: number | null; achievedInr: number; pct: number | null; remainingInr: number | null };
  clients: { active: number; newThisMonth: number };
  sessionsToday: { done: number; planned: number };
  packages: { month: number; lastMonth: number; changePct: number | null };
  incentive: { netInr: number; pct: number; approvalStatus: string; changePct: number | null };
  ptOfMonth: { rank: number | null; of: number; standing: string };
  rating: { avg: number | null; total: number; change: number | null };
  openTasks: number;
  renewalsDue: number;
  recent: { kind: "session" | "package" | "assessment"; title: string; at: string }[];
};

type Tile = { key: string; label: string; icon: FeatherName; badge?: number; href: Href };

const RECENT: Record<PtHomeData["recent"][number]["kind"], { label: string; icon: FeatherName }> = {
  session: { label: "PT Session Completed", icon: "users" },
  package: { label: "PT Package Sold", icon: "package" },
  assessment: { label: "Fitness Assessment Done", icon: "clipboard" },
};

/** One-page home for Personal Trainer (PT) staff. Every figure is the trainer's own live data. */
export function PtHome({
  profile,
  self,
  unread,
  onBell,
  onMore,
  go,
}: {
  profile: StaffMe;
  self: { data: SelfOverview | null; reload: () => Promise<void> };
  unread: number;
  onBell: () => void;
  onMore: () => void;
  go: (href: Href) => void;
}) {
  const insets = useSafeAreaInsets();
  const q = useStaffJson<PtHomeData>("/staff/pt/home");
  const d = q.data;
  const att = self.data?.attendance ?? null;

  const tiles: Tile[] = [
    { key: "tasks", label: "My Tasks", icon: "check-square", badge: d?.openTasks, href: "/staff-my-tasks" },
    { key: "attendance", label: "Attendance", icon: "calendar", href: "/staff-attendance" },
    { key: "clients", label: "My PT Clients", icon: "users", href: "/staff-pt/members" },
    { key: "sessions", label: "PT Sessions", icon: "activity", href: "/staff-pt/members" },
    { key: "packages", label: "PT Packages", icon: "layers", badge: d?.renewalsDue, href: "/staff-pt/requests" },
    { key: "sales", label: "PT Sales", icon: "trending-up", href: "/staff-pt/dashboard" },
    { key: "bca", label: "BCA / Body Analysis", icon: "sliders", href: "/staff-pt/assessments" },
    { key: "assessments", label: "Assessments", icon: "clipboard", href: "/staff-pt/assessments" },
    { key: "progress", label: "Client Progress", icon: "bar-chart-2", href: "/staff-pt/engagement" },
    { key: "targets", label: "My Targets", icon: "target", href: "/staff-pt/dashboard" },
  ];

  const pct = d?.target.pct ?? null;
  const sessPct = d && d.sessionsToday.planned > 0 ? Math.round((d.sessionsToday.done / d.sessionsToday.planned) * 100) : null;
  const refresh = () => {
    void q.reload();
    void self.reload();
  };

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
        refreshControl={<RefreshControl refreshing={q.loading && !!d} onRefresh={refresh} tintColor={S.green} />}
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
              Personal Trainer (PT)
            </AppText>
            <AppText size={12.5} color={S.muted}>
              Transforming lives, one client at a time! 💪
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
              <Feather name="user-check" size={13} color="#FFFFFF" />
              <AppText weight="700" size={11.5} color="#FFFFFF">
                Personal Trainer (PT)
              </AppText>
            </View>
          </View>
        </View>

        {/* Branch + date */}
        <View style={[styles.card, styles.branchRow]}>
          <Feather name="home" size={20} color={S.green} />
          <View style={{ flex: 1 }}>
            <AppText size={10.5} color={S.muted}>
              Your Branch
            </AppText>
            <AppText weight="700" size={13.5} color={S.text} numberOfLines={1}>
              {profile.gymName ? `Iconic Fitness – ${profile.gymName}` : "No branch assigned"}
            </AppText>
          </View>
          <View style={styles.divider} />
          <Feather name="calendar" size={16} color={S.green} />
          <AppText weight="600" size={12.5} color={S.text}>
            {istPrettyDate()}
          </AppText>
        </View>

        {/* Tiles */}
        <View style={styles.tiles}>
          {tiles.map((t) => (
            <Pressable
              key={t.key}
              onPress={() => go(t.href)}
              style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.7 : 1 }]}
              testID={`pt-tile-${t.key}`}
            >
              <View>
                <Feather name={t.icon} size={22} color={S.green} />
                <Badge count={t.badge ?? 0} />
              </View>
              <AppText weight="700" size={10.5} color={S.text} style={{ textAlign: "center" }} numberOfLines={2}>
                {t.label}
              </AppText>
            </Pressable>
          ))}
        </View>

        {q.forbidden ? (
          <AppText size={12.5} color={S.red}>
            Personal training access is not switched on for your account. Ask your admin to enable it in Staff Management.
          </AppText>
        ) : q.error ? (
          <AppText size={12.5} color={S.red}>
            {q.error}
          </AppText>
        ) : null}

        {/* PT journey */}
        <Pressable onPress={() => go("/staff-pt/dashboard")} style={[styles.card, styles.journey]} testID="pt-journey">
          <Feather name="award" size={26} color={S.green} />
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={16} color={S.text}>
              My PT Journey
            </AppText>
            <AppText size={11} color={S.muted}>
              Track • Achieve • Earn • Grow
            </AppText>
          </View>
          <View style={styles.vDivider} />
          <View style={{ alignItems: "center" }}>
            <AppText weight="700" size={11} color={S.text}>
              PT of the Month
            </AppText>
            <AppText weight="700" size={13} color={S.green}>
              {d ? d.ptOfMonth.standing : "—"}
            </AppText>
          </View>
        </Pressable>

        {/* Revenue target */}
        <Pressable onPress={() => go("/staff-pt/dashboard")} style={[styles.card, styles.targetCard]} testID="pt-target">
          <View style={{ flex: 1.2, gap: 5 }}>
            <AppText weight="600" size={12.5} color={S.text}>
              Monthly PT Revenue Target
            </AppText>
            <AppText weight="700" size={20} color={S.text}>
              {d ? (d.target.targetInr === null ? "Not set" : formatInr(d.target.targetInr)) : "—"}
            </AppText>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${Math.min(100, pct ?? 0)}%` }]} />
            </View>
          </View>
          <View style={styles.vDivider} />
          <View style={{ flex: 1, gap: 2 }}>
            <AppText size={12} color={S.muted}>
              Achieved
            </AppText>
            <AppText weight="700" size={17} color={S.text}>
              {d ? formatInr(d.target.achievedInr) : "—"}
            </AppText>
            <AppText weight="700" size={20} color={S.success}>
              {pct === null ? "—" : `${pct}%`}
            </AppText>
          </View>
          <Ring pct={pct} size={64} label="" />
        </Pressable>

        {/* Stats */}
        <View style={styles.row3}>
          <Stat
            icon="users"
            label="PT Clients (Active)"
            value={d ? String(d.clients.active) : "—"}
            foot={d ? `+${d.clients.newThisMonth} this month` : ""}
            onPress={() => go("/staff-pt/members")}
          />
          <Pressable onPress={() => go("/staff-pt/members")} style={[styles.card, styles.stat]} testID="pt-stat-sessions">
            <Feather name="activity" size={18} color={S.green} />
            <AppText weight="600" size={10.5} color={S.text} numberOfLines={1}>
              PT Sessions Today
            </AppText>
            <AppText weight="700" size={19} color={S.text}>
              {d ? `${d.sessionsToday.done} / ${d.sessionsToday.planned}` : "—"}
            </AppText>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${sessPct ?? 0}%`, backgroundColor: S.success }]} />
            </View>
            <AppText weight="700" size={10.5} color={S.success}>
              {sessPct === null ? "" : `${sessPct}%`}
            </AppText>
          </Pressable>
          <Stat
            icon="package"
            label="PT Packages Sold"
            value={d ? String(d.packages.month) : "—"}
            foot={d?.packages.changePct != null ? `${d.packages.changePct >= 0 ? "▲ +" : "▼ "}${d.packages.changePct}%` : "This month"}
            down={(d?.packages.changePct ?? 0) < 0}
            onPress={() => go("/staff-pt/dashboard")}
          />
        </View>

        {/* Incentive */}
        <Pressable onPress={() => go("/staff-pt/dashboard")} style={[styles.card, styles.incentive]} testID="pt-incentive">
          <Feather name="dollar-sign" size={24} color={S.green} />
          <View style={{ flex: 1 }}>
            <AppText weight="600" size={12} color={S.text}>
              My Incentive (Est.)
            </AppText>
            <View style={styles.inline}>
              <AppText weight="700" size={19} color={S.text}>
                {d ? formatInr(d.incentive.netInr) : "—"}
              </AppText>
              {d?.incentive.changePct != null ? (
                <AppText weight="700" size={11} color={d.incentive.changePct >= 0 ? S.success : S.red}>
                  {d.incentive.changePct >= 0 ? "▲ +" : "▼ "}
                  {d.incentive.changePct}%
                </AppText>
              ) : null}
            </View>
            <AppText size={10.5} color={S.muted}>
              {d ? `${d.incentive.pct}% slab · ${d.incentive.approvalStatus}` : ""}
            </AppText>
          </View>
          <View style={styles.keepGoing}>
            <AppText weight="700" size={13} color={S.greenDeep}>
              {pct !== null && pct >= 100 ? "Target hit! 🎉" : "Keep Going!"}
            </AppText>
            <AppText size={10.5} color={S.text}>
              {pct === null ? "Ask your manager to set a target" : `You're ${pct}% to your target!`}
            </AppText>
          </View>
        </Pressable>

        {/* Feedback */}
        <Pressable onPress={() => go("/staff-pt/feedback")} style={[styles.card, styles.feedback]} testID="pt-feedback">
          <Feather name="star" size={24} color="#F5B301" />
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={14} color={S.text}>
              Member Feedback & Ratings
            </AppText>
            <AppText size={10.5} color={S.muted}>
              {d && !d.linkedForReviews
                ? "Your profile isn't linked to the roster yet"
                : `See what your clients say${d ? ` · ${d.rating.total} review${d.rating.total === 1 ? "" : "s"}` : ""}`}
            </AppText>
          </View>
          <AppText weight="700" size={22} color={S.text}>
            {d?.rating.avg ?? "—"}
            <AppText size={13} color={S.muted}>
              /5
            </AppText>
          </AppText>
          <Feather name="chevron-right" size={18} color={S.green} />
        </Pressable>

        {/* Attendance */}
        <Pressable onPress={() => go("/staff-attendance")} style={[styles.card, styles.attendance]} testID="pt-attendance">
          <AttCell label="Check-In" value={istTime(att?.checkIn ?? null)} />
          <View style={styles.vDivider} />
          <AttCell label="Check-Out" value={istTime(att?.checkOut ?? null)} />
          <View style={styles.vDivider} />
          <View style={{ flex: 1, alignItems: "center", gap: 4 }}>
            <View style={[styles.statusChip, { backgroundColor: att?.checkIn ? "#DCFCE7" : S.greenSoft }]}>
              <AppText weight="700" size={10.5} color={att?.checkIn ? S.success : S.greenDeep}>
                {att?.checkIn ? (att.checkOut ? "Checked Out" : "Checked In") : "Not checked in"}
              </AppText>
            </View>
            <AppText size={10.5} color={S.muted}>
              Working Hours
            </AppText>
            <AppText weight="700" size={14} color={S.text}>
              {hoursLabel(att?.workingMinutes ?? 0)}
            </AppText>
          </View>
        </Pressable>

        {/* Recent + milestone */}
        <View style={styles.row2}>
          <View style={[styles.card, { flex: 1.1 }]}>
            <View style={styles.cardHead}>
              <AppText weight="700" size={13.5} color={S.text}>
                Recent Activity
              </AppText>
              <Pressable onPress={() => go("/staff-pt/members")} hitSlop={8} testID="pt-recent-all">
                <AppText weight="700" size={11.5} color={S.text}>
                  View All →
                </AppText>
              </Pressable>
            </View>
            {!d || d.recent.length === 0 ? (
              <AppText size={11.5} color={S.muted}>
                {q.loading ? "Loading…" : "No activity yet."}
              </AppText>
            ) : (
              d.recent.map((r, i) => (
                <View key={`${r.kind}-${i}`} style={styles.recentRow}>
                  <Feather name={RECENT[r.kind].icon} size={13} color={S.green} />
                  <View style={{ flex: 1 }}>
                    <AppText weight="600" size={11} color={S.text} numberOfLines={1}>
                      {RECENT[r.kind].label}
                    </AppText>
                    <AppText size={10} color={S.muted} numberOfLines={1}>
                      {r.title}
                    </AppText>
                  </View>
                  <AppText size={10} color={S.muted}>
                    {istTime(r.at)}
                  </AppText>
                </View>
              ))
            )}
          </View>
          <Pressable onPress={() => go("/staff-pt/dashboard")} style={[styles.card, styles.milestone, { flex: 1 }]} testID="pt-milestone">
            <AppText weight="700" size={13} color="#FFFFFF">
              My Next Milestone
            </AppText>
            {d?.target.targetInr != null ? (
              <>
                <AppText weight="700" size={15} color="#FFFFFF">
                  Reach {formatInr(d.target.targetInr)}
                </AppText>
                <AppText size={10.5} color="#D1D5DB">
                  PT Revenue
                </AppText>
                <View style={[styles.track, { backgroundColor: "#374151" }]}>
                  <View style={[styles.fill, { width: `${Math.min(100, pct ?? 0)}%`, backgroundColor: "#84CC16" }]} />
                </View>
                <AppText weight="700" size={12} color="#A3E635">
                  {(d.target.remainingInr ?? 0) > 0 ? `Just ${formatInr(d.target.remainingInr)} to go!` : "Milestone reached!"}
                </AppText>
              </>
            ) : (
              <AppText size={11.5} color="#D1D5DB">
                {d ? "Your monthly target hasn't been set yet." : "Loading…"}
              </AppText>
            )}
          </Pressable>
        </View>

        <Pressable onPress={onMore} style={[styles.card, styles.moreBtn]} testID="more-tools">
          <Feather name="grid" size={16} color={S.green} />
          <AppText weight="700" size={13.5} color={S.text} style={{ flex: 1 }}>
            More tools
          </AppText>
          <Feather name="chevron-right" size={16} color={S.muted} />
        </Pressable>
      </ScrollView>

      <View style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 6 }]}>
        <TabItem icon="home" label="Home" active onPress={() => {}} />
        <TabItem icon="users" label="Clients" onPress={() => go("/staff-pt/members")} />
        <TabItem icon="activity" label="Sessions" onPress={() => go("/staff-pt/requests")} />
        <TabItem icon="bar-chart-2" label="Earnings" onPress={() => go("/staff-earnings")} />
        <TabItem icon="award" label="Incentives" onPress={() => go("/staff-pt/dashboard")} />
        <TabItem icon="user" label="Profile" onPress={() => go("/staff-my-profile")} />
      </View>
    </View>
  );
}

function Stat({
  icon,
  label,
  value,
  foot,
  down,
  onPress,
}: {
  icon: FeatherName;
  label: string;
  value: string;
  foot: string;
  down?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={[styles.card, styles.stat]} testID={`pt-stat-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
      <Feather name={icon} size={18} color={S.green} />
      <AppText weight="600" size={10.5} color={S.text} numberOfLines={2}>
        {label}
      </AppText>
      <AppText weight="700" size={19} color={S.text}>
        {value}
      </AppText>
      <AppText weight="700" size={10.5} color={down ? S.red : S.success}>
        {foot}
      </AppText>
    </Pressable>
  );
}

function AttCell({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, alignItems: "center", gap: 2 }}>
      <AppText weight="700" size={15} color={S.text}>
        {value}
      </AppText>
      <AppText size={10.5} color={S.muted}>
        {label}
      </AppText>
    </View>
  );
}

function TabItem({ icon, label, active, onPress }: { icon: FeatherName; label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.tabItem} testID={`tab-${label.toLowerCase()}`}>
      <Feather name={icon} size={20} color={active ? S.green : S.text} />
      <AppText weight={active ? "700" : "500"} size={10.5} color={active ? S.green : S.text}>
        {label}
      </AppText>
      {active ? <View style={styles.tabLine} /> : null}
    </Pressable>
  );
}

const shadow = {
  shadowColor: "#000",
  shadowOpacity: 0.05,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 3 },
  elevation: 2,
} as const;

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: "#FFFFFF" },
  header: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  bell: { width: 42, height: 42, borderRadius: 21, borderWidth: 1, borderColor: S.border, alignItems: "center", justifyContent: "center" },
  avatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: S.greenSoft, borderWidth: 2, borderColor: S.green, alignItems: "center", justifyContent: "center" },
  rolePill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: S.green, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7 },
  card: { backgroundColor: S.card, borderRadius: 16, borderWidth: 1, borderColor: S.border, padding: 14, gap: 8, ...shadow },
  branchRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  divider: { width: 1, alignSelf: "stretch", backgroundColor: S.border },
  vDivider: { width: 1, alignSelf: "stretch", backgroundColor: S.border },
  tiles: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 8 },
  tile: {
    width: "19%",
    minHeight: 78,
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 2,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: S.border,
    backgroundColor: "#FFFFFF",
    ...shadow,
  },
  journey: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#FFF7ED", borderColor: "#FDD7B5" },
  targetCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  track: { height: 8, borderRadius: 4, backgroundColor: "#E5E7EB", overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4, backgroundColor: S.green },
  row3: { flexDirection: "row", gap: 8 },
  stat: { flex: 1, gap: 3, padding: 10 },
  incentive: { flexDirection: "row", alignItems: "center", gap: 10 },
  keepGoing: { backgroundColor: S.greenSoft, borderRadius: 12, padding: 10, maxWidth: 150, gap: 2 },
  feedback: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#FFF7ED", borderColor: "#FDD7B5" },
  attendance: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusChip: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  row2: { flexDirection: "row", gap: 10 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  recentRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  milestone: { backgroundColor: "#111827", borderColor: "#111827" },
  moreBtn: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
  tabBar: { flexDirection: "row", backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: S.border, paddingTop: 8 },
  tabItem: { flex: 1, alignItems: "center", gap: 3 },
  tabLine: { width: 30, height: 3, borderRadius: 2, backgroundColor: S.green, marginTop: 1 },
});
