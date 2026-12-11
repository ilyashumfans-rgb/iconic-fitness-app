import { Feather } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { AppText } from "@/components/AppText";
import { FRANCHISE_SECTIONS, timeAgo, useFranchiseJson, type FranchiseSectionKey } from "@/components/franchise/shared";
import { FORCE_LIGHT } from "@/components/staff-crm/ui";
import { formatInr, istPrettyDate, S, type FeatherName } from "@/components/staff-dashboard/shared";
import { greeting, initials } from "@/components/staff-dashboard/studio";
import { ThemeContext } from "@/hooks/useTheme";
import {
  clearFranchiseProfile,
  franchiseFetch,
  loadFranchiseBranch,
  loadFranchiseProfile,
  saveFranchiseBranch,
  saveFranchiseProfile,
  type FranchiseProfile,
} from "@/lib/franchiseSession";

const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

type Metric = { value: number; trend: number | null };
type HomeData = {
  gym: { id: number; name: string };
  today: string;
  month: string;
  activeMembers: Metric;
  ptSessions: Metric;
  revenue: Metric;
  newMembers: Metric;
  overview: { active: number; onHold: number; expired: number; total: number };
  utilization: { value: number | null; target: number; visitors30d: number };
  overallGrowth: number | null;
  recentActivity: { kind: string; title: string; detail: string; at: string }[];
};

const ACT_ICON: Record<string, FeatherName> = {
  enrolment: "user-plus",
  bill: "file-text",
  pt: "activity",
  diet: "heart",
  appointment: "calendar",
  maintenance: "tool",
};

const TILES: { key: FranchiseSectionKey; label: string }[] = [
  { key: "members", label: "Membership\n& Clients" },
  { key: "appointments", label: "Appointments\n& Sessions" },
  { key: "team", label: "My Team\n(Staff)" },
  { key: "pt", label: "Trainers\n& PT" },
  { key: "diet", label: "Dietician &\nNutrition" },
  { key: "physio", label: "Physiotherapy\n& Recovery" },
  { key: "operations", label: "Operations &\nMaintenance" },
  { key: "reports", label: "Reports &\nPerformance" },
];

export default function FranchiseHomeScreen() {
  return (
    <ThemeContext.Provider value={FORCE_LIGHT}>
      <FranchiseHome />
    </ThemeContext.Provider>
  );
}

function FranchiseHome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [profile, setProfile] = useState<FranchiseProfile | null>(null);
  const [gymId, setGymId] = useState<number | null>(null);
  const [picker, setPicker] = useState(false);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [cached, savedGym] = await Promise.all([loadFranchiseProfile(), loadFranchiseBranch()]);
      if (!alive) return;
      if (cached) {
        setProfile(cached);
        setGymId((g) => g ?? pickBranch(cached, savedGym));
      }
      try {
        const res = await franchiseFetch("/franchise/me");
        if (!alive) return;
        if (res.status === 401) {
          await clearFranchiseProfile();
          router.replace("/franchise-login");
          return;
        }
        if (res.ok) {
          const fresh = (await res.json()) as FranchiseProfile;
          await saveFranchiseProfile(fresh);
          setProfile(fresh);
          setGymId((g) => (g && fresh.branches.some((b) => b.id === g) ? g : pickBranch(fresh, savedGym)));
        }
      } catch {
        // Offline: keep the cached profile; the dashboard call will show the error.
      }
    })();
    return () => {
      alive = false;
    };
  }, [router]);

  const q = useFranchiseJson<HomeData>(gymId ? `/franchise/home?gymId=${gymId}` : null);
  const d = q.data;
  const branch = profile?.branches.find((b) => b.id === gymId) ?? null;
  const go = (key: FranchiseSectionKey) => {
    if (!gymId) return;
    router.push({ pathname: "/franchise-section", params: { key, gymId: String(gymId) } } as Href);
  };
  const recentCount = d ? d.recentActivity.filter((a) => Date.now() - new Date(a.at).getTime() < 86_400_000).length : 0;

  const logout = async () => {
    setMenu(false);
    await franchiseFetch("/franchise/logout", { method: "POST" }).catch(() => undefined);
    await clearFranchiseProfile();
    router.replace("/(auth)/welcome");
  };

  const ov = d?.overview;
  const pct = (n: number) => (ov && ov.total > 0 ? Math.round((n / ov.total) * 100) : null);
  const util = d?.utilization.value ?? null;

  return (
    <View style={[styles.flex, { backgroundColor: S.bg }]}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: Math.max(insets.top, Platform.OS === "web" ? 52 : 0) + 8,
          paddingHorizontal: 16,
          paddingBottom: 24,
          gap: 12,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={q.loading && !!d} onRefresh={() => void q.reload(true)} tintColor={S.green} />}
      >
        <View style={styles.topRow}>
          <Image source={require("@/assets/images/iconic-logo.png")} style={styles.logo} resizeMode="contain" />
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable onPress={() => go("activity")} hitSlop={8} style={styles.bell} accessibilityLabel="Recent activity" testID="franchise-bell">
              <Feather name="bell" size={21} color={S.text} />
              {recentCount > 0 ? (
                <View style={styles.badge}>
                  <AppText weight="700" size={10} color="#FFFFFF">
                    {recentCount > 9 ? "9+" : String(recentCount)}
                  </AppText>
                </View>
              ) : null}
            </Pressable>
            <Pressable onPress={() => setMenu(true)} style={styles.avatar} accessibilityLabel="Account" testID="franchise-avatar">
              <AppText weight="700" size={16} color={S.greenDeep}>
                {profile ? initials(profile.name) : "—"}
              </AppText>
            </Pressable>
          </View>
        </View>

        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={19} color={S.text}>
              {greeting()},
            </AppText>
            <AppText weight="700" size={25} color={S.green} numberOfLines={1}>
              {profile ? `${profile.name.split(" ")[0]}!` : "—"}
            </AppText>
            <AppText weight="700" size={15} color={S.text}>
              Franchise Owner
            </AppText>
            <AppText size={12.5} color={S.text}>
              Your Club. Your Team. Our Support. 💪
            </AppText>
          </View>
          <View style={styles.rolePill}>
            <Feather name="briefcase" size={14} color="#FFFFFF" />
            <AppText weight="700" size={13} color="#FFFFFF">
              Franchise Owner
            </AppText>
          </View>
        </View>

        <View style={[styles.card, styles.branchRow]}>
          <Pressable
            onPress={() => (profile && profile.branches.length > 1 ? setPicker(true) : undefined)}
            style={[styles.inline, { flex: 1 }]}
            testID="franchise-branch-picker"
          >
            <Feather name="home" size={20} color={S.green} />
            <AppText weight="700" size={13.5} color={S.text} numberOfLines={1} style={{ flex: 1 }}>
              {branch ? `Iconic Fitness – ${branch.name}` : profile && profile.branches.length === 0 ? "No branch assigned" : "—"}
            </AppText>
            {profile && profile.branches.length > 1 ? <Feather name="chevron-down" size={18} color={S.text} /> : null}
          </Pressable>
          <View style={styles.divider} />
          <Feather name="calendar" size={16} color={S.green} />
          <AppText weight="600" size={12.5} color={S.text}>
            {istPrettyDate()}
          </AppText>
        </View>

        <View style={styles.tiles}>
          {TILES.map((t) => (
            <Pressable key={t.key} onPress={() => go(t.key)} style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.7 : 1 }]} testID={`franchise-tile-${t.key}`}>
              <View style={styles.tileIcon}>
                <Feather name={FRANCHISE_SECTIONS[t.key].icon} size={22} color={S.green} />
              </View>
              <AppText weight="700" size={10.5} color={S.text} style={{ textAlign: "center" }} numberOfLines={2}>
                {t.label}
              </AppText>
            </Pressable>
          ))}
        </View>

        {profile && profile.branches.length === 0 ? (
          <AppText size={12.5} color={S.red}>
            No branch is assigned to this account yet. Please contact the Iconic Fitness admin team.
          </AppText>
        ) : q.error ? (
          <AppText size={12.5} color={S.red}>
            {q.error}
          </AppText>
        ) : null}

        <Pressable onPress={() => go("reports")} style={styles.banner} testID="franchise-performance">
          <View style={styles.bannerIcon}>
            <Feather name="trending-up" size={22} color={S.green} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={16} color="#FFFFFF">
              Club Performance
            </AppText>
            <AppText size={11} color="#D1D5DB">
              (This Month)
            </AppText>
            <AppText size={10.5} color="#9CA3AF">
              Members • Revenue • Utilization • Growth
            </AppText>
          </View>
          <View style={styles.bannerDivider} />
          <View style={{ alignItems: "center", gap: 4 }}>
            <AppText weight="600" size={11} color="#FFFFFF">
              Overall Growth
            </AppText>
            <View style={styles.growthPill}>
              <AppText weight="700" size={16} color={d?.overallGrowth != null && d.overallGrowth < 0 ? "#FCA5A5" : "#A3E635"}>
                {d?.overallGrowth == null ? "—" : `${d.overallGrowth > 0 ? "+" : ""}${d.overallGrowth}%`}
              </AppText>
              {d?.overallGrowth != null ? (
                <Feather name={d.overallGrowth >= 0 ? "arrow-up" : "arrow-down"} size={14} color={d.overallGrowth >= 0 ? "#A3E635" : "#FCA5A5"} />
              ) : null}
            </View>
          </View>
        </Pressable>

        <View style={styles.row4}>
          <Stat icon="users" label="Active Members" value={d ? String(d.activeMembers.value) : undefined} trend={d?.activeMembers.trend} onPress={() => go("members")} />
          <Stat icon="activity" label="PT Sessions" value={d ? String(d.ptSessions.value) : undefined} trend={d?.ptSessions.trend} onPress={() => go("pt")} />
          <Stat icon="credit-card" label="Revenue" value={d ? compactInr(d.revenue.value) : undefined} trend={d?.revenue.trend} onPress={() => go("reports")} />
          <Stat icon="user-plus" label="New Members" value={d ? String(d.newMembers.value) : undefined} trend={d?.newMembers.trend} onPress={() => go("members")} />
        </View>

        <View style={styles.row2}>
          <Pressable onPress={() => go("members")} style={[styles.card, { flex: 1.15, gap: 8 }]} testID="franchise-membership-overview">
            <View style={styles.inline}>
              <Feather name="pie-chart" size={16} color={S.green} />
              <AppText weight="700" size={13} color={S.text}>
                Membership Overview
              </AppText>
            </View>
            <View style={styles.inline}>
              <Donut
                size={86}
                parts={[
                  { value: ov?.active ?? 0, color: "#F97316" },
                  { value: ov?.onHold ?? 0, color: "#FDBA74" },
                  { value: ov?.expired ?? 0, color: "#D1D5DB" },
                ]}
                center={ov ? String(ov.total) : "—"}
              />
              <View style={{ flex: 1, gap: 6 }}>
                <Legend color="#F97316" label="Active" pct={pct(ov?.active ?? 0)} />
                <Legend color="#FDBA74" label="On Hold" pct={pct(ov?.onHold ?? 0)} />
                <Legend color="#D1D5DB" label="Expired" pct={pct(ov?.expired ?? 0)} />
              </View>
            </View>
          </Pressable>
          <Pressable onPress={() => go("members")} style={[styles.card, { flex: 1, gap: 8 }]} testID="franchise-utilization">
            <View style={styles.inline}>
              <Feather name="bar-chart" size={16} color={S.green} />
              <AppText weight="700" size={13} color={S.text}>
                Club Utilization
              </AppText>
            </View>
            <AppText weight="700" size={30} color={S.text}>
              {util === null ? "—" : `${util}%`}
            </AppText>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${Math.min(100, util ?? 0)}%` }]} />
              {d ? <View style={[styles.targetMark, { left: `${Math.min(100, d.utilization.target)}%` }]} /> : null}
            </View>
            <AppText size={11} color={S.muted}>
              Target: {d ? `${d.utilization.target}%` : "—"}
            </AppText>
            <AppText size={10} color={S.muted}>
              Members visiting in last 30 days
            </AppText>
          </Pressable>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.inline}>
              <Feather name="zap" size={16} color={S.green} />
              <AppText weight="700" size={14} color={S.text}>
                Recent Activity
              </AppText>
            </View>
            <Pressable onPress={() => go("activity")} hitSlop={8} testID="franchise-activity-all">
              <AppText weight="700" size={11.5} color={S.greenDeep}>
                View All →
              </AppText>
            </Pressable>
          </View>
          {!d || d.recentActivity.length === 0 ? (
            <AppText size={11.5} color={S.muted}>
              {q.loading ? "Loading…" : "No activity recorded yet at this branch."}
            </AppText>
          ) : (
            d.recentActivity.slice(0, 5).map((a, i) => (
              <View key={`${a.kind}-${a.at}-${i}`} style={styles.actRow}>
                <View style={styles.actIcon}>
                  <Feather name={ACT_ICON[a.kind] ?? "circle"} size={16} color={S.greenDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppText weight="700" size={12.5} color={S.text} numberOfLines={1}>
                    {a.title}
                  </AppText>
                  <AppText size={10.5} color={S.muted} numberOfLines={1}>
                    {a.detail}
                  </AppText>
                </View>
                <AppText size={10.5} color={S.muted}>
                  {timeAgo(a.at)}
                </AppText>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      <View style={[styles.nav, { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 6 }]}>
        <NavItem icon="home" label="Home" active onPress={() => undefined} />
        <NavItem icon="users" label="Members" onPress={() => go("members")} />
        <NavItem icon="calendar" label="Appointments" onPress={() => go("appointments")} />
        <NavItem icon="bar-chart-2" label="Reports" onPress={() => go("reports")} />
        <NavItem icon="settings" label="Operations" onPress={() => go("operations")} />
      </View>

      <Modal visible={picker} transparent animationType="fade" onRequestClose={() => setPicker(false)}>
        <Pressable style={styles.scrim} onPress={() => setPicker(false)}>
          <View style={styles.sheet}>
            <AppText weight="700" size={16} color={S.text}>
              Select branch
            </AppText>
            {(profile?.branches ?? []).map((b) => (
              <Pressable
                key={b.id}
                onPress={() => {
                  setGymId(b.id);
                  void saveFranchiseBranch(b.id);
                  setPicker(false);
                }}
                style={styles.sheetRow}
                testID={`franchise-branch-${b.id}`}
              >
                <Feather name="home" size={16} color={S.green} />
                <AppText weight={b.id === gymId ? "700" : "500"} size={14} color={S.text} style={{ flex: 1 }}>
                  {b.name}
                </AppText>
                {b.id === gymId ? <Feather name="check" size={16} color={S.green} /> : null}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
        <Pressable style={styles.scrim} onPress={() => setMenu(false)}>
          <View style={styles.sheet}>
            <AppText weight="700" size={16} color={S.text}>
              {profile?.name ?? "—"}
            </AppText>
            <AppText size={12.5} color={S.muted}>
              @{profile?.username ?? "—"} • {profile?.email || "—"}
            </AppText>
            <AppText size={12.5} color={S.muted}>
              {profile ? `${profile.branches.length} branch${profile.branches.length === 1 ? "" : "es"}` : "—"}
            </AppText>
            <Pressable onPress={() => void logout()} style={[styles.sheetRow, { marginTop: 8 }]} testID="franchise-logout">
              <Feather name="log-out" size={16} color={S.red} />
              <AppText weight="700" size={14} color={S.red}>
                Log out
              </AppText>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

function pickBranch(p: FranchiseProfile, saved: number | null): number | null {
  if (saved && p.branches.some((b) => b.id === saved)) return saved;
  return p.branches[0]?.id ?? null;
}

function compactInr(n: number): string {
  if (n >= 10_000_000) return `₹${(n / 10_000_000).toFixed(1)}Cr`;
  if (n >= 100_000) return `₹${(n / 100_000).toFixed(1)}L`;
  if (n >= 1_000) return `₹${(n / 1_000).toFixed(1)}K`;
  return formatInr(n);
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
              const el =
                p.value > 0 ? (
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
                ) : null;
              offset += len;
              return el;
            })
          : null}
      </Svg>
      <AppText weight="700" size={18} color={S.text}>
        {center}
      </AppText>
      <AppText size={9.5} color={S.muted}>
        Members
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

function Stat({ icon, label, value, trend, onPress }: { icon: FeatherName; label: string; value: string | undefined; trend: number | null | undefined; onPress: () => void }) {
  const up = trend != null && trend >= 0;
  return (
    <Pressable onPress={onPress} style={[styles.card, styles.stat]} testID={`franchise-stat-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <Feather name={icon} size={19} color={S.green} />
      <AppText weight="600" size={9.5} color={S.text} numberOfLines={1}>
        {label}
      </AppText>
      <AppText weight="700" size={17} color={S.text} numberOfLines={1}>
        {value ?? "—"}
      </AppText>
      {trend == null ? (
        <AppText size={10} color={S.muted}>
          —
        </AppText>
      ) : (
        <View style={styles.inline}>
          <Feather name={up ? "arrow-up" : "arrow-down"} size={10} color={up ? S.success : S.red} />
          <AppText weight="700" size={10.5} color={up ? S.success : S.red}>
            {`${up ? "+" : ""}${trend}%`}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

function NavItem({ icon, label, active, onPress }: { icon: FeatherName; label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.navItem} testID={`franchise-nav-${label.toLowerCase()}`}>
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
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  logo: { width: 120, height: 40 },
  header: { flexDirection: "row", alignItems: "flex-end", gap: 10 },
  bell: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: 4, right: 4, minWidth: 17, height: 17, borderRadius: 9, backgroundColor: S.red, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  rolePill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: S.green, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 22 },
  card: { backgroundColor: S.card, borderRadius: 16, borderWidth: 1, borderColor: S.border, padding: 12, ...shadow },
  branchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  divider: { width: 1, height: 22, backgroundColor: S.border },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: {
    width: "23.4%",
    flexGrow: 1,
    minHeight: 92,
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
  tileIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  banner: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#111214", borderRadius: 16, padding: 12 },
  bannerIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#2A1A0E", alignItems: "center", justifyContent: "center" },
  bannerDivider: { width: 1, height: 40, backgroundColor: "#374151" },
  growthPill: { flexDirection: "row", alignItems: "center", gap: 3, borderWidth: 1.5, borderColor: "#65A30D", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 },
  row4: { flexDirection: "row", gap: 6 },
  row2: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, alignItems: "center", gap: 2, paddingHorizontal: 2, paddingVertical: 10 },
  track: { height: 10, borderRadius: 5, backgroundColor: "#F1F2F4", overflow: "visible" },
  fill: { height: 10, borderRadius: 5, backgroundColor: S.green },
  targetMark: { position: "absolute", top: -3, width: 2, height: 16, backgroundColor: S.text, borderRadius: 1 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  actRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: S.border },
  actIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  nav: { flexDirection: "row", borderTopWidth: 1, borderTopColor: S.border, backgroundColor: "#FFFFFF", paddingTop: 6 },
  navItem: { flex: 1, alignItems: "center", gap: 2 },
  navIcon: { width: 40, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  sheet: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 6, paddingBottom: 36 },
  sheetRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderTopWidth: 1, borderTopColor: S.border },
});
