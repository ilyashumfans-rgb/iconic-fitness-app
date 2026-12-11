import { Feather } from "@expo/vector-icons";
import type { Href } from "expo-router";
import {
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Polyline } from "react-native-svg";

import { AppText } from "@/components/AppText";

import {
  changeLabel,
  GT_KIND,
  istClock,
  istShortDate,
  type GtOverview,
} from "./gt";
import {
  Badge,
  istPrettyDate,
  istToday,
  S,
  useStaffJson,
  type FeatherName,
} from "./shared";
import {
  greeting,
  hoursLabel,
  initials,
  istTime,
  MiniBars,
  Ring,
  StatusChip,
  type SelfOverview,
  type StaffMe,
} from "./studio";

const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

type Tile = {
  key: string;
  label: string;
  icon: FeatherName;
  badge?: number;
  dot?: boolean;
  href: Href;
};

/** One-page home for General Trainer (GT) staff, matching the GT mockup. */
export function GtHome({
  profile,
  self,
  unread,
  onBell,
  onMore,
  canMembers,
  go,
}: {
  profile: StaffMe;
  self: ReturnType<typeof useStaffJson<SelfOverview>>;
  unread: number;
  onBell: () => void;
  onMore: () => void;
  canMembers: boolean;
  go: (href: Href) => void;
}) {
  const insets = useSafeAreaInsets();
  const gt = useStaffJson<GtOverview>("/staff/gt/overview");
  const o = gt.data;
  const att = self.data?.attendance ?? null;

  const tiles: Tile[] = [
    {
      key: "tasks",
      label: "My Tasks",
      icon: "check-square",
      badge: o ? o.appointments.open + o.openReviewTasks : 0,
      href: "/staff-my-tasks",
    },
    {
      key: "attendance",
      label: "Attendance",
      icon: "calendar",
      href: "/staff-attendance",
    },
    {
      key: "assist",
      label: "Member Assistance",
      icon: "users",
      href: "/staff-gt-assist",
    },
    {
      key: "workouts",
      label: "Workout Plans",
      icon: "file-text",
      href: "/staff-gt-workouts",
    },
    {
      key: "assessments",
      label: "Fitness Assessments",
      icon: "clipboard",
      badge: o?.appointments.assessment,
      href: { pathname: "/staff-my-tasks", params: { service: "assessment" } },
    },
    {
      key: "bca",
      label: "BCA / Body Analysis",
      icon: "percent",
      badge: o?.appointments.bca,
      href: { pathname: "/staff-my-tasks", params: { service: "bca" } },
    },
    {
      key: "followups",
      label: "Member Follow-ups",
      icon: "phone-call",
      badge: o?.followUpsDue,
      href: "/staff-gt-followups",
    },
    {
      key: "targets",
      label: "My Targets",
      icon: "target",
      href: "/staff-gt-target",
    },
    {
      key: "performance",
      label: "My Performance",
      icon: "bar-chart-2",
      href: "/staff-my-performance",
    },
    {
      key: "floor",
      label: "Floor & Equipment Check",
      icon: "tool",
      dot: !!o && !o.floorCheck.done,
      href: "/staff-gt-floor",
    },
  ];

  const assistedChange = o
    ? changeLabel(o.assisted.today, o.assisted.yesterday)
    : null;
  const plansChange = o
    ? changeLabel(o.plans.thisWeek, o.plans.lastWeek)
    : null;
  const refreshing = (gt.loading && !!gt.data) || (self.loading && !!self.data);

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: Math.max(insets.top, Platform.OS === "web" ? 67 : 0) + 8,
          paddingHorizontal: 16,
          paddingBottom: 24,
          gap: 14,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              void gt.reload();
              void self.reload();
            }}
            tintColor={S.green}
          />
        }
      >
        {/* Greeting */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <AppText size={17} color={S.text}>
              {greeting()}
            </AppText>
            <AppText weight="700" size={26} color={S.green} numberOfLines={1}>
              {profile.name}!
            </AppText>
            <AppText weight="600" size={14} color={S.text}>
              General Trainer
            </AppText>
            <AppText size={12.5} color={S.muted}>
              Let's help more members get fitter today! 💪
            </AppText>
          </View>
          <View style={{ alignItems: "flex-end", gap: 10 }}>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable
                onPress={onBell}
                hitSlop={8}
                style={styles.bell}
                accessibilityLabel="Notifications"
                testID="staff-bell"
              >
                <Feather name="bell" size={21} color={S.text} />
                <Badge count={unread} />
              </Pressable>
              <Pressable
                onPress={() => go("/staff-my-profile")}
                style={styles.avatar}
                accessibilityLabel="My profile"
                testID="staff-avatar"
              >
                <AppText weight="700" size={16} color={S.greenDeep}>
                  {initials(profile.name)}
                </AppText>
              </Pressable>
            </View>
            <View style={styles.rolePill}>
              <Feather name="users" size={13} color="#FFFFFF" />
              <AppText weight="700" size={11.5} color="#FFFFFF">
                General Trainer
              </AppText>
            </View>
          </View>
        </View>

        {/* Branch + date */}
        <View style={[styles.card, styles.branchRow]}>
          <Feather name="home" size={20} color={S.green} />
          <View style={{ flex: 1 }}>
            <AppText size={11} color={S.muted}>
              Your Branch
            </AppText>
            <AppText weight="700" size={13.5} color={S.text} numberOfLines={1}>
              {profile.gymName
                ? `Iconic Fitness – ${profile.gymName}`
                : "No branch assigned"}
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
              style={({ pressed }) => [
                styles.tile,
                { opacity: pressed ? 0.7 : 1 },
              ]}
              testID={`gt-tile-${t.key}`}
            >
              <View style={styles.tileIcon}>
                <Feather name={t.icon} size={22} color={S.green} />
                <Badge count={t.badge ?? 0} />
                {t.dot && !t.badge ? <View style={styles.dot} /> : null}
              </View>
              <AppText
                weight="600"
                size={10.5}
                color={S.text}
                style={{ textAlign: "center" }}
                numberOfLines={2}
              >
                {t.label}
              </AppText>
            </Pressable>
          ))}
        </View>

        {/* Member feedback banner */}
        <Pressable
          onPress={() => go("/staff-gt-reviews")}
          style={styles.feedback}
          testID="gt-feedback"
        >
          <View style={styles.feedbackIcon}>
            <Feather name="star" size={22} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={14.5} color={S.text}>
              Member Feedback & Ratings
            </AppText>
            <AppText size={11.5} color={S.muted} numberOfLines={2}>
              {o && o.reviews.total
                ? `${o.reviews.avg ?? "—"}★ from ${o.reviews.total} review${o.reviews.total === 1 ? "" : "s"}${o.reviews.untaken ? ` · ${o.reviews.untaken} new to take` : ""}`
                : "See what members say about your support and training"}
            </AppText>
          </View>
          <View style={styles.feedbackBtn}>
            <AppText weight="700" size={12} color="#FFFFFF">
              View Feedback
            </AppText>
            <Feather name="chevron-right" size={14} color="#FFFFFF" />
          </View>
        </Pressable>

        {/* Monthly trainer target */}
        <Pressable
          onPress={() => go("/staff-gt-target")}
          style={[styles.card, styles.targetCard]}
          testID="gt-target"
        >
          <View style={styles.bigIcon}>
            <Feather name="bar-chart" size={22} color={S.green} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <AppText weight="600" size={13} color={S.text}>
              Monthly Trainer Target
            </AppText>
            <AppText weight="700" size={18} color={S.text}>
              {o?.target.goal ?? 100}{" "}
              <AppText size={13} color={S.text}>
                Member Interactions
              </AppText>
            </AppText>
            <View style={styles.track}>
              <View
                style={[
                  styles.fill,
                  { width: `${Math.min(100, o?.target.pct ?? 0)}%` },
                ]}
              />
            </View>
            <AppText size={11} color={S.muted}>
              {o ? `${o.target.done} done this month` : "Loading…"}
            </AppText>
          </View>
          <Ring pct={o ? o.target.pct : null} size={78} />
        </Pressable>

        {/* Assisted + plans */}
        <View style={styles.row2}>
          <Pressable
            onPress={() => go("/staff-gt-assist")}
            style={[styles.card, styles.half]}
            testID="gt-assisted"
          >
            <View style={styles.inline}>
              <Feather name="users" size={15} color={S.green} />
              <AppText
                weight="700"
                size={12.5}
                color={S.text}
                numberOfLines={1}
              >
                Members Assisted Today
              </AppText>
            </View>
            <AppText weight="700" size={24} color={S.text}>
              {o?.assisted.today ?? 0}
            </AppText>
            <Change change={assistedChange} fallback="vs yesterday" />
            <Sparkline values={o?.assisted.last7 ?? []} />
          </Pressable>
          <Pressable
            onPress={() => go("/staff-gt-workouts")}
            style={[styles.card, styles.half]}
            testID="gt-plans"
          >
            <View style={styles.inline}>
              <Feather name="file-text" size={15} color={S.green} />
              <AppText
                weight="700"
                size={12.5}
                color={S.text}
                numberOfLines={1}
              >
                Workout Plans Updated
              </AppText>
            </View>
            <AppText weight="700" size={24} color={S.text}>
              {o?.plans.thisWeek ?? 0}
            </AppText>
            <Change change={plansChange} fallback="last 7 days" />
            <MiniBars values={o?.plans.last7 ?? []} height={34} />
          </Pressable>
        </View>

        {/* Attendance */}
        <Pressable
          onPress={() => go("/staff-attendance")}
          style={styles.card}
          testID="gt-attendance"
        >
          <View style={styles.cardHead}>
            <View style={styles.inline}>
              <Feather name="calendar" size={16} color={S.green} />
              <AppText weight="700" size={14} color={S.text}>
                Attendance Today
              </AppText>
            </View>
            <StatusChip
              label={
                !att
                  ? "Not checked in"
                  : att.checkOut
                    ? "Checked Out"
                    : "Checked In"
              }
              tone={!att ? "grey" : att.checkOut ? "blue" : "orange"}
            />
          </View>
          <View style={styles.attRow}>
            <AttCell label="Check-In" value={istTime(att?.checkIn ?? null)} />
            <View style={styles.vline} />
            <AttCell label="Check-Out" value={istTime(att?.checkOut ?? null)} />
            <View style={styles.vline} />
            <AttCell
              label="Working Hours"
              value={hoursLabel(att?.workingMinutes ?? 0)}
            />
          </View>
        </Pressable>

        {/* Recent activity */}
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.inline}>
              <Feather name="zap" size={16} color={S.green} />
              <AppText weight="700" size={15} color={S.text}>
                Recent Activity
              </AppText>
            </View>
            <Pressable
              onPress={() => go("/staff-gt-assist")}
              hitSlop={8}
              testID="gt-activity-all"
              style={styles.inline}
            >
              <AppText weight="700" size={12.5} color={S.text}>
                View All
              </AppText>
              <Feather name="arrow-right" size={14} color={S.text} />
            </Pressable>
          </View>
          {!o || o.recent.length === 0 ? (
            <AppText size={13} color={S.muted}>
              {gt.loading
                ? "Loading…"
                : gt.error
                  ? gt.error
                  : "Nothing logged yet today. Tap Member Assistance to record your first member."}
            </AppText>
          ) : (
            o.recent.map((r) => (
              <View key={r.id} style={styles.activityRow}>
                <View style={styles.actIcon}>
                  <Feather
                    name={GT_KIND[r.kind]?.icon ?? "activity"}
                    size={15}
                    color={S.green}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <AppText
                    weight="700"
                    size={13}
                    color={S.text}
                    numberOfLines={1}
                  >
                    {GT_KIND[r.kind]?.label ?? "Activity"}
                  </AppText>
                  <AppText size={11.5} color={S.muted} numberOfLines={1}>
                    {r.title}
                    {r.memberName ? ` • ${r.memberName}` : ""}
                  </AppText>
                </View>
                <AppText size={11.5} color={S.text}>
                  {istToday(new Date(r.createdAt)) === o.today
                    ? istClock(r.createdAt)
                    : istShortDate(r.createdAt)}
                </AppText>
              </View>
            ))
          )}
        </View>

        <Pressable
          onPress={onMore}
          style={[styles.card, styles.moreBtn]}
          testID="more-tools"
        >
          <Feather name="grid" size={16} color={S.green} />
          <AppText weight="700" size={13.5} color={S.text} style={{ flex: 1 }}>
            Apply leave & more tools
          </AppText>
          <Feather name="chevron-right" size={16} color={S.muted} />
        </Pressable>
      </ScrollView>

      <View
        style={[
          styles.tabBar,
          { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 6 },
        ]}
      >
        <TabItem icon="home" label="Home" active onPress={() => {}} />
        <TabItem
          icon="users"
          label="Members"
          onPress={() => go(canMembers ? "/staff-members" : "/staff-gt-assist")}
        />
        <TabItem
          icon="file-text"
          label="Workouts"
          onPress={() => go("/staff-gt-workouts")}
        />
        <TabItem
          icon="bar-chart-2"
          label="Reports"
          onPress={() => go("/staff-my-performance")}
        />
        <TabItem
          icon="user"
          label="Profile"
          onPress={() => go("/staff-my-profile")}
        />
      </View>
    </View>
  );
}

function Change({
  change,
  fallback,
}: {
  change: { text: string; up: boolean } | null;
  fallback: string;
}) {
  if (!change) {
    return (
      <AppText size={11} color={S.muted}>
        {fallback}
      </AppText>
    );
  }
  return (
    <View style={styles.inline}>
      <Feather
        name={change.up ? "trending-up" : "trending-down"}
        size={13}
        color={change.up ? S.success : "#B91C1C"}
      />
      <AppText weight="700" size={12} color={change.up ? S.success : "#B91C1C"}>
        {change.text}
      </AppText>
    </View>
  );
}

function Sparkline({
  values,
  width = 140,
  height = 34,
}: {
  values: number[];
  width?: number;
  height?: number;
}) {
  if (values.length < 2) return <View style={{ height }} />;
  const max = Math.max(1, ...values);
  const pts = values.map(
    (v, i) =>
      [
        (i / (values.length - 1)) * (width - 4) + 2,
        height - 3 - (v / max) * (height - 6),
      ] as const,
  );
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `M2,${height} L${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" L")} L${width - 2},${height} Z`;
  return (
    <Svg
      width="100%"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
    >
      <Path d={area} fill={S.greenSoft} />
      <Polyline points={line} fill="none" stroke={S.green} strokeWidth={2} />
    </Svg>
  );
}

function AttCell({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.attCell}>
      <AppText weight="700" size={15} color={S.text}>
        {value}
      </AppText>
      <AppText size={11.5} color={S.muted}>
        {label}
      </AppText>
    </View>
  );
}

function TabItem({
  icon,
  label,
  active,
  onPress,
}: {
  icon: FeatherName;
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.tabItem}
      testID={`tab-${label.toLowerCase()}`}
    >
      <View style={[styles.tabIcon, active && { backgroundColor: S.green }]}>
        <Feather name={icon} size={20} color={active ? "#FFFFFF" : S.text} />
      </View>
      <AppText
        weight={active ? "700" : "500"}
        size={11}
        color={active ? S.green : S.text}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: "#FFFFFF" },
  header: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  bell: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: S.border,
    alignItems: "center",
    justifyContent: "center",
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: S.greenSoft,
    borderWidth: 2,
    borderColor: S.green,
    alignItems: "center",
    justifyContent: "center",
  },
  rolePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: S.green,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  card: {
    backgroundColor: S.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: S.border,
    padding: 14,
    gap: 10,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  branchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
  },
  divider: { width: 1, alignSelf: "stretch", backgroundColor: S.border },
  tiles: { flexDirection: "row", flexWrap: "wrap", rowGap: 10 },
  tile: { width: "20%", alignItems: "center", gap: 5, paddingHorizontal: 2 },
  tileIcon: {
    width: 56,
    height: 56,
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: S.border,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  dot: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: "#EF4444",
  },
  feedback: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: S.greenSoft,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#FDD7B5",
    padding: 12,
  },
  feedbackIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: S.green,
    alignItems: "center",
    justifyContent: "center",
  },
  feedbackBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: S.green,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  targetCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  bigIcon: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: "#E5E7EB",
    overflow: "hidden",
  },
  fill: { height: "100%", borderRadius: 4, backgroundColor: S.green },
  row2: { flexDirection: "row", gap: 12 },
  half: { flex: 1, gap: 4 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  attRow: { flexDirection: "row", alignItems: "center" },
  attCell: { flex: 1, alignItems: "center", gap: 2 },
  vline: { width: 1, height: 34, backgroundColor: S.border },
  activityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 3,
  },
  actIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  moreBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
  },
  tabBar: {
    flexDirection: "row",
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: S.border,
    paddingTop: 8,
  },
  tabItem: { flex: 1, alignItems: "center", gap: 2 },
  tabIcon: {
    width: 52,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
});
