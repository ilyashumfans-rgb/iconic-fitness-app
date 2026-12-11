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

import { AppText } from "@/components/AppText";

import { Stars } from "./GtChips";
import { categoryShort, type FmOverview } from "./fm";
import {
  Badge,
  formatInr,
  istPrettyDate,
  S,
  useStaffJson,
  type FeatherName,
} from "./shared";
import { greeting, initials, Ring, type StaffMe } from "./studio";

const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

type Tile = {
  key: string;
  label: string;
  icon: FeatherName;
  badge?: number;
  highlight?: boolean;
  href: Href;
};

/** One-page home for Fitness Manager (FM) staff, matching the FM mockup. All figures are live. */
export function FmHome({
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
  const fm = useStaffJson<FmOverview>("/staff/fm/overview");
  const o = fm.data;

  const tiles: Tile[] = [
    { key: "tasks", label: "Team Tasks", icon: "clipboard", badge: o?.tasks.awaitingApproval, href: "/staff-fm-tasks" },
    { key: "trainers", label: "Trainers", icon: "users", href: "/staff-fm-trainers" },
    { key: "targets", label: "Team Targets", icon: "target", href: { pathname: "/staff-fm-trainers", params: { view: "targets" } } },
    { key: "performance", label: "Team Performance", icon: "bar-chart-2", href: { pathname: "/staff-fm-trainers", params: { view: "performance" } } },
    { key: "ratings", label: "Trainer Ratings", icon: "star", href: "/staff-fm-ratings" },
    { key: "workouts", label: "Workout Plans", icon: "activity", href: "/staff-fm-workouts" },
    { key: "assessments", label: "Assessments", icon: "shield", href: "/staff-fm-assessments" },
    { key: "hr", label: "HR", icon: "layers", badge: o?.pendingLeaves, highlight: true, href: "/staff-fm-hr" },
  ];

  const refreshing = fm.loading && !!fm.data;
  const pct = o?.target.pct ?? null;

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
          <RefreshControl refreshing={refreshing} onRefresh={() => void fm.reload()} tintColor={S.green} />
        }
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
              Fitness Manager
            </AppText>
            <AppText size={12.5} color={S.muted}>
              Leading the trainer team to higher performance! 💪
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
                Fitness Manager
              </AppText>
            </View>
          </View>
        </View>

        {/* Branch + date */}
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

        {/* Tiles */}
        <View style={styles.tiles}>
          {tiles.map((t) => (
            <Pressable
              key={t.key}
              onPress={() => go(t.href)}
              style={({ pressed }) => [styles.tile, t.highlight && styles.tileHi, { opacity: pressed ? 0.7 : 1 }]}
              testID={`fm-tile-${t.key}`}
            >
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

        {fm.error ? (
          <AppText size={12.5} color={S.red}>
            {fm.error}
          </AppText>
        ) : null}

        {/* Team target */}
        <Pressable
          onPress={() => go({ pathname: "/staff-fm-trainers", params: { view: "targets" } })}
          style={[styles.card, styles.targetCard]}
          testID="fm-target"
        >
          <View style={styles.bigIcon}>
            <Feather name="target" size={24} color={S.green} />
          </View>
          <View style={{ flex: 1, gap: 5 }}>
            <AppText weight="600" size={13} color={S.text}>
              Team Target (PT Revenue)
            </AppText>
            <AppText weight="700" size={20} color={S.text}>
              {o ? (o.target.targetInr === null ? "Not set" : formatInr(o.target.targetInr)) : "—"}
            </AppText>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${Math.min(100, pct ?? 0)}%` }]} />
            </View>
            <AppText size={11} color={S.muted}>
              {o
                ? `${formatInr(o.target.achievedInr)} achieved this month${o.target.targetInr === null ? " · set trainer targets" : ""}`
                : "Loading…"}
            </AppText>
          </View>
          <Ring pct={pct} size={80} />
        </Pressable>

        {/* Stats */}
        <View style={styles.row3}>
          <Stat icon="users" label="Total Trainers" value={o ? String(o.team.total) : "—"} onPress={() => go("/staff-fm-trainers")} />
          <Stat
            icon="check-square"
            label="Active Today"
            value={o ? String(o.team.activeToday) : "—"}
            change={o?.team.activePct != null ? `${o.team.activePct}%` : null}
            up
            onPress={() => go("/staff-fm-hr")}
          />
          <Stat
            icon="user-plus"
            label="New PT Clients"
            value={o ? String(o.newClients.month) : "—"}
            change={o?.newClients.changePct != null ? `${Math.abs(o.newClients.changePct)}%` : null}
            up={(o?.newClients.changePct ?? 0) >= 0}
            onPress={() => go({ pathname: "/staff-fm-trainers", params: { view: "performance" } })}
          />
        </View>

        {/* Trainer performance */}
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.inline}>
              <Feather name="users" size={17} color={S.green} />
              <AppText weight="700" size={15} color={S.text}>
                Trainer Performance
              </AppText>
            </View>
            <Pressable
              onPress={() => go({ pathname: "/staff-fm-trainers", params: { view: "performance" } })}
              hitSlop={8}
              style={styles.inline}
              testID="fm-performance-all"
            >
              <AppText weight="700" size={12.5} color={S.text}>
                View All
              </AppText>
              <Feather name="arrow-right" size={14} color={S.text} />
            </Pressable>
          </View>
          {!o || o.trainers.length === 0 ? (
            <AppText size={13} color={S.muted}>
              {fm.loading ? "Loading…" : "No trainers are assigned to your branch yet."}
            </AppText>
          ) : (
            o.trainers.map((t) => (
              <View key={t.id} style={styles.perfRow}>
                <View style={styles.smallAvatar}>
                  <AppText weight="700" size={12} color={S.greenDeep}>
                    {initials(t.name)}
                  </AppText>
                </View>
                <AppText weight="600" size={13} color={S.text} numberOfLines={1} style={{ width: 82 }}>
                  {t.name}
                </AppText>
                <View style={styles.catChip}>
                  <AppText weight="600" size={10.5} color={S.greenDeep}>
                    {categoryShort(t.category)}
                  </AppText>
                </View>
                <AppText weight="700" size={13} color={t.pct === null ? S.muted : S.success} style={{ width: 44, textAlign: "right" }}>
                  {t.pct === null ? "—" : `${t.pct}%`}
                </AppText>
                <View style={[styles.track, { flex: 1 }]}>
                  <View style={[styles.fill, { width: `${Math.min(100, t.pct ?? 0)}%`, backgroundColor: S.success }]} />
                </View>
              </View>
            ))
          )}
        </View>

        {/* Highlights + rating */}
        <View style={styles.row2}>
          <View style={[styles.card, { flex: 1.15 }]}>
            <View style={styles.inline}>
              <Feather name="award" size={16} color={S.green} />
              <View>
                <AppText weight="700" size={13.5} color={S.text}>
                  Team Highlights
                </AppText>
                <AppText size={10.5} color={S.muted}>
                  (This Month)
                </AppText>
              </View>
            </View>
            <Highlight icon="layers" label="PT Packages Sold" value={o?.highlights.ptPackages} />
            <Highlight icon="activity" label="PT Sessions" value={o?.highlights.ptSessions} />
            <Highlight icon="clipboard" label="Assessments" value={o?.highlights.assessments} />
          </View>
          <Pressable onPress={() => go("/staff-fm-ratings")} style={[styles.card, { flex: 1 }]} testID="fm-rating">
            <View style={styles.inline}>
              <Feather name="star" size={16} color={S.green} />
              <View>
                <AppText weight="700" size={13.5} color={S.text}>
                  Team Rating
                </AppText>
                <AppText size={10.5} color={S.muted}>
                  (Member Feedback)
                </AppText>
              </View>
            </View>
            <AppText weight="700" size={28} color={S.text}>
              {o?.rating.avg ?? "—"}
              <AppText size={15} color={S.muted}>
                /5
              </AppText>
            </AppText>
            <Stars rating={o?.rating.avg ?? 0} size={17} />
            <AppText size={11} color={S.muted}>
              {o ? `${o.rating.total} review${o.rating.total === 1 ? "" : "s"}` : ""}
              {o?.rating.change != null ? ` · ${o.rating.change >= 0 ? "▲ +" : "▼ "}${o.rating.change} this month` : ""}
            </AppText>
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
        <TabItem icon="users" label="Team" onPress={() => go("/staff-fm-trainers")} />
        <TabItem icon="target" label="Targets" onPress={() => go({ pathname: "/staff-fm-trainers", params: { view: "targets" } })} />
        <TabItem icon="bar-chart-2" label="Reports" onPress={() => go({ pathname: "/staff-fm-trainers", params: { view: "performance" } })} />
        <TabItem icon="user" label="Profile" onPress={() => go("/staff-my-profile")} />
      </View>
    </View>
  );
}

function Stat({
  icon,
  label,
  value,
  change,
  up,
  onPress,
}: {
  icon: FeatherName;
  label: string;
  value: string;
  change?: string | null;
  up?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={[styles.card, styles.stat]} testID={`fm-stat-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <Feather name={icon} size={20} color={S.green} />
      <AppText weight="600" size={11} color={S.text} numberOfLines={1}>
        {label}
      </AppText>
      <View style={styles.inline}>
        <AppText weight="700" size={20} color={S.text}>
          {value}
        </AppText>
        {change ? (
          <AppText weight="700" size={11} color={up ? S.success : S.red}>
            {up ? "▲" : "▼"} {change}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

function Highlight({ icon, label, value }: { icon: FeatherName; label: string; value: number | undefined }) {
  return (
    <View style={styles.hlRow}>
      <Feather name={icon} size={14} color={S.green} />
      <AppText weight="600" size={12} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
        {label}
      </AppText>
      <AppText weight="700" size={14} color={S.success}>
        {value ?? "—"}
      </AppText>
    </View>
  );
}

function TabItem({ icon, label, active, onPress }: { icon: FeatherName; label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.tabItem} testID={`tab-${label.toLowerCase()}`}>
      <Feather name={icon} size={21} color={active ? S.green : S.text} />
      <AppText weight={active ? "700" : "500"} size={11} color={active ? S.green : S.text}>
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
  card: { backgroundColor: S.card, borderRadius: 16, borderWidth: 1, borderColor: S.border, padding: 14, gap: 10, ...shadow },
  branchRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
  divider: { width: 1, alignSelf: "stretch", backgroundColor: S.border },
  tiles: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 10 },
  tile: {
    width: "23.5%",
    minHeight: 86,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 4,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: S.border,
    backgroundColor: "#FFFFFF",
    ...shadow,
  },
  tileHi: { backgroundColor: S.greenSoft, borderColor: "#FDD7B5" },
  targetCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  bigIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  track: { height: 8, borderRadius: 4, backgroundColor: "#E5E7EB", overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4, backgroundColor: S.green },
  row3: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, gap: 4, padding: 12 },
  row2: { flexDirection: "row", gap: 12 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  perfRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 2 },
  smallAvatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  catChip: { backgroundColor: S.greenSoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, minWidth: 54, alignItems: "center" },
  hlRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  moreBtn: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
  tabBar: { flexDirection: "row", backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: S.border, paddingTop: 8 },
  tabItem: { flex: 1, alignItems: "center", gap: 3 },
  tabLine: { width: 34, height: 3, borderRadius: 2, backgroundColor: S.green, marginTop: 1 },
});
