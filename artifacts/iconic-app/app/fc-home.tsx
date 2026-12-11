import { Feather } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { AppText } from "@/components/AppText";
import { ClientsTab, LeadsTab, PipelineTab, ProfileTab, ReportsTab } from "@/components/fc/tabs";
import { fmtWhen, KINDS, statusOf, useFcJson } from "@/components/fc/shared";
import { FORCE_LIGHT } from "@/components/staff-crm/ui";
import { istPrettyDate, S, type FeatherName } from "@/components/staff-dashboard/shared";
import { greeting, initials } from "@/components/staff-dashboard/studio";
import { ThemeContext } from "@/hooks/useTheme";
import { clearFcProfile, fcFetch, loadFcProfile, saveFcProfile, type FcProfile } from "@/lib/fcSession";

const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;
const WEB_TOP = Platform.OS === "web" ? 52 : 0;

type Metric = { value: number; trend: number | null };
type HomeData = {
  profile: FcProfile;
  totalLeads: Metric & { thisMonth: number };
  siteVisits: Metric;
  dealsClosed: Metric;
  pipeline: { inDiscussion: number; proposalSent: number; siteVisit: number; nearClosure: number; open: number; won: number; lost: number };
  target: { achieved: number; target: number };
  alerts: number;
  recentActivity: { id: number; kind: string; title: string; status: string; leadId: number; leadName: string; company: string; scheduledAt: string | null; createdAt: string }[];
};

type Tab = "home" | "leads" | "pipeline" | "clients" | "reports" | "profile";
const NAV: { key: Tab; label: string; icon: FeatherName }[] = [
  { key: "home", label: "Home", icon: "home" },
  { key: "leads", label: "Leads", icon: "users" },
  { key: "pipeline", label: "Pipeline", icon: "filter" },
  { key: "clients", label: "Clients", icon: "briefcase" },
  { key: "reports", label: "Reports", icon: "bar-chart-2" },
  { key: "profile", label: "Profile", icon: "user" },
];

type Tile = { label: string; icon: FeatherName; tab?: Tab; kind?: string };
const TILES: Tile[] = [
  { label: "Lead\nManagement", icon: "user-plus", tab: "leads" },
  { label: "Franchise\nPresentations", icon: "monitor", kind: "presentation" },
  { label: "Proposals\n& Offers", icon: "file-text", kind: "proposal" },
  { label: "Site Visits\n& Assessments", icon: "calendar", kind: "site_visit" },
  { label: "Business\nCase & ROI", icon: "pie-chart", kind: "business_case" },
  { label: "Deal\nProgress", icon: "shopping-bag", tab: "pipeline" },
  { label: "Client\nCommunication", icon: "message-circle", kind: "meeting,call,message" },
  { label: "Reports\n& Pipeline", icon: "bar-chart-2", tab: "reports" },
];

const PIPE = [
  { key: "inDiscussion", label: "In Discussion", color: "#65A30D" },
  { key: "proposalSent", label: "Proposal Sent", color: "#F59E0B" },
  { key: "siteVisit", label: "Site Visit", color: "#F97316" },
  { key: "nearClosure", label: "Near Closure", color: "#D1D5DB" },
] as const;

export default function FcHomeScreen() {
  return (
    <ThemeContext.Provider value={FORCE_LIGHT}>
      <FcHome />
    </ThemeContext.Provider>
  );
}

function FcHome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>("home");
  const [profile, setProfile] = useState<FcProfile | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const cached = await loadFcProfile();
      if (alive && cached) setProfile(cached);
      try {
        const res = await fcFetch("/fc/me");
        if (!alive) return;
        if (res.status === 401) {
          await clearFcProfile();
          router.replace("/franchise-login");
          return;
        }
        if (res.ok) {
          const fresh = (await res.json()) as FcProfile;
          await saveFcProfile(fresh);
          setProfile(fresh);
        }
      } catch {
        // Offline: keep the cached profile; screens show their own load errors.
      }
    })();
    return () => {
      alive = false;
    };
  }, [router]);

  const logout = async () => {
    await fcFetch("/fc/logout", { method: "POST" }).catch(() => undefined);
    await clearFcProfile();
    router.replace("/(auth)/welcome");
  };

  return (
    <View style={[styles.flex, { backgroundColor: S.bg }]}>
      <View style={[styles.flex, { paddingTop: tab === "home" ? 0 : Math.max(insets.top, WEB_TOP) }]}>
        {tab === "home" ? (
          <HomeTab profile={profile} onTab={setTab} />
        ) : tab === "leads" ? (
          <LeadsTab />
        ) : tab === "pipeline" ? (
          <PipelineTab />
        ) : tab === "clients" ? (
          <ClientsTab />
        ) : tab === "reports" ? (
          <ReportsTab />
        ) : (
          <ProfileTab profile={profile} onProfile={setProfile} onLogout={() => void logout()} />
        )}
      </View>
      <View style={[styles.nav, { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 6 }]}>
        {NAV.map((n) => {
          const active = n.key === tab;
          return (
            <Pressable key={n.key} onPress={() => setTab(n.key)} style={styles.navItem} testID={`fc-nav-${n.key}`} accessibilityRole="tab" accessibilityState={{ selected: active }}>
              <View style={[styles.navIcon, active && { backgroundColor: S.green }]}>
                <Feather name={n.icon} size={20} color={active ? "#FFFFFF" : S.text} />
              </View>
              <AppText weight={active ? "700" : "500"} size={11.5} color={active ? S.greenDeep : S.text}>
                {n.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function HomeTab({ profile, onTab }: { profile: FcProfile | null; onTab: (t: Tab) => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const q = useFcJson<HomeData>("/fc/home");
  const d = q.data;
  const p = d?.profile ?? profile;

  const openKind = (kind: string) => router.push({ pathname: "/fc-activities", params: { kind } } as Href);
  const pipeTotal = d ? PIPE.reduce((t, x) => t + d.pipeline[x.key], 0) : 0;
  const share = (n: number) => (pipeTotal > 0 ? Math.round((n / pipeTotal) * 100) : 0);
  const targetPct = d && d.target.target > 0 ? Math.min(100, Math.round((d.target.achieved / d.target.target) * 100)) : 0;

  return (
    <ScrollView
      contentContainerStyle={{ paddingTop: Math.max(insets.top, WEB_TOP) + 8, paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={q.loading && !!d} onRefresh={() => void q.reload()} tintColor={S.green} />}
    >
      <View style={styles.topRow}>
        <Image source={require("@/assets/images/iconic-logo.png")} style={styles.logo} resizeMode="contain" />
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Pressable onPress={() => openKind("all")} hitSlop={8} style={styles.bell} accessibilityLabel="Upcoming and due activities" testID="fc-bell">
            <Feather name="bell" size={21} color={S.text} />
            {d && d.alerts > 0 ? (
              <View style={styles.badge}>
                <AppText weight="700" size={10} color="#FFFFFF">
                  {d.alerts > 9 ? "9+" : String(d.alerts)}
                </AppText>
              </View>
            ) : null}
          </Pressable>
          <Pressable onPress={() => onTab("profile")} style={styles.avatar} accessibilityLabel="Profile" testID="fc-avatar">
            <AppText weight="700" size={16} color={S.greenDeep}>
              {p ? initials(p.name) : "—"}
            </AppText>
          </Pressable>
        </View>
      </View>

      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <AppText weight="700" size={19} color={S.text}>
            {greeting()}
          </AppText>
          <AppText weight="700" size={25} color={S.green} numberOfLines={1}>
            {p ? `${p.name}!` : "—"}
          </AppText>
          <AppText weight="700" size={15} color={S.text}>
            {p?.designation || "Franchise Consultant"}
          </AppText>
          <AppText size={12.5} color={S.text}>
            Drive Franchise Growth. Build Successful Clubs. 💪
          </AppText>
        </View>
        <View style={styles.rolePill}>
          <Feather name="award" size={14} color="#FFFFFF" />
          <AppText weight="700" size={12.5} color="#FFFFFF">
            Franchise Consultant
          </AppText>
        </View>
      </View>

      <View style={[styles.card, styles.branchRow]}>
        <Feather name="home" size={20} color={S.green} />
        <AppText weight="700" size={13.5} color={S.text} numberOfLines={1} style={{ flex: 1 }}>
          Iconic Fitness – Franchise Development
        </AppText>
        <View style={styles.divider} />
        <Feather name="calendar" size={16} color={S.green} />
        <AppText weight="600" size={12.5} color={S.text}>
          {istPrettyDate()}
        </AppText>
      </View>

      <View style={styles.tiles}>
        {TILES.map((t) => (
          <Pressable
            key={t.label}
            onPress={() => (t.tab ? onTab(t.tab) : t.kind ? openKind(t.kind) : undefined)}
            style={({ pressed }) => [styles.tile, pressed && { opacity: 0.7 }]}
            testID={`fc-tile-${t.tab ?? t.kind}`}
          >
            <Feather name={t.icon} size={26} color={S.green} />
            <AppText weight="700" size={11.5} color={S.text} style={{ textAlign: "center" }}>
              {t.label}
            </AppText>
          </Pressable>
        ))}
      </View>

      {q.error && !d ? (
        <Pressable onPress={() => void q.reload()} style={[styles.card, { alignItems: "center", gap: 6 }]}>
          <AppText size={13} color={S.red}>
            {q.error}
          </AppText>
          <AppText weight="700" size={13} color={S.green}>
            Tap to retry
          </AppText>
        </Pressable>
      ) : null}

      <View style={styles.statRow}>
        <StatCard icon="target" label="Total Leads" metric={d?.totalLeads} onPress={() => onTab("leads")} />
        <StatCard icon="users" label="Site Visits" metric={d?.siteVisits} onPress={() => openKind("site_visit")} />
        <StatCard icon="check-circle" label="Deals Closed" metric={d?.dealsClosed} onPress={() => onTab("clients")} />
      </View>

      <View style={styles.twoCol}>
        <Pressable onPress={() => onTab("pipeline")} style={[styles.card, styles.half]} testID="fc-pipeline-card">
          <View style={styles.inline}>
            <Feather name="filter" size={17} color={S.green} />
            <AppText weight="700" size={15} color={S.text}>
              Pipeline Status
            </AppText>
          </View>
          <View style={styles.pipeBody}>
            <Donut values={PIPE.map((x) => ({ value: d ? d.pipeline[x.key] : 0, color: x.color }))} total={d ? d.pipeline.open : null} />
            <View style={{ flex: 1, gap: 6 }}>
              {PIPE.map((x) => (
                <View key={x.key} style={styles.legendRow}>
                  <View style={[styles.dot, { backgroundColor: x.color }]} />
                  <AppText size={10.5} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
                    {x.label}
                  </AppText>
                  <AppText weight="700" size={10.5} color={S.text}>
                    {d ? `${share(d.pipeline[x.key])}%` : "—"}
                  </AppText>
                </View>
              ))}
            </View>
          </View>
        </Pressable>
        <View style={[styles.card, styles.half]}>
          <View style={styles.inline}>
            <Feather name="bar-chart" size={17} color={S.green} />
            <AppText weight="700" size={15} color={S.text}>
              Target vs Achievement
            </AppText>
          </View>
          <AppText size={13} color={S.text} style={{ marginTop: 6 }}>
            Deals Closed
          </AppText>
          <AppText weight="700" size={24} color={S.text}>
            {d ? `${d.target.achieved} / ${d.target.target}` : "—"}
          </AppText>
          <View style={styles.inline}>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${targetPct}%` }]} />
            </View>
            <AppText weight="700" size={13} color={S.success}>
              {d ? `${targetPct}%` : "—"}
            </AppText>
          </View>
          <View style={styles.targetPill}>
            <Feather name="target" size={14} color={S.success} />
            <AppText weight="600" size={12} color={S.text}>
              Monthly Target: {d?.target.target ?? p?.monthlyTarget ?? "—"}
            </AppText>
          </View>
        </View>
      </View>

      <View style={styles.card}>
        <View style={[styles.inline, { justifyContent: "space-between" }]}>
          <View style={styles.inline}>
            <Feather name="zap" size={18} color={S.green} />
            <AppText weight="700" size={17} color={S.text}>
              Recent Activities
            </AppText>
          </View>
          <Pressable onPress={() => openKind("all")} style={styles.inline} hitSlop={8} testID="fc-view-all">
            <AppText weight="700" size={13} color={S.text}>
              View All
            </AppText>
            <Feather name="arrow-right" size={16} color={S.text} />
          </Pressable>
        </View>
        {!d ? (
          <AppText size={13} color={S.muted} style={{ paddingVertical: 10 }}>
            {q.loading ? "Loading…" : "—"}
          </AppText>
        ) : d.recentActivity.length === 0 ? (
          <AppText size={13} color={S.muted} style={{ paddingVertical: 10 }}>
            No activity yet. Add a lead, then log meetings, presentations, proposals and site visits.
          </AppText>
        ) : (
          d.recentActivity.map((a, i) => {
            const st = statusOf(a.status);
            const meta = KINDS[a.kind] ?? KINDS.note;
            return (
              <Pressable
                key={a.id}
                onPress={() => router.push({ pathname: "/fc-lead", params: { id: String(a.leadId) } } as Href)}
                style={[styles.actRow, i > 0 && styles.actBorder]}
              >
                <Feather name={meta.icon} size={24} color={S.green} />
                <View style={{ flex: 1, gap: 3 }}>
                  <AppText weight="700" size={13.5} color={S.text} numberOfLines={1}>
                    {a.title}
                  </AppText>
                  <View style={styles.inline}>
                    <AppText size={11.5} color={S.muted} numberOfLines={1} style={{ flexShrink: 1 }}>
                      {a.company || a.leadName} •
                    </AppText>
                    <View style={[styles.status, { backgroundColor: st.bg }]}>
                      <AppText weight="600" size={10.5} color={st.color}>
                        {st.label}
                      </AppText>
                    </View>
                  </View>
                </View>
                <Feather name="calendar" size={16} color={S.green} />
                <AppText size={12} color={S.text}>
                  {fmtWhen(a.scheduledAt ?? a.createdAt)}
                </AppText>
              </Pressable>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

function StatCard({ icon, label, metric, onPress }: { icon: FeatherName; label: string; metric?: Metric; onPress: () => void }) {
  const t = metric?.trend ?? null;
  return (
    <Pressable onPress={onPress} style={[styles.card, styles.stat]}>
      <Feather name={icon} size={24} color={S.green} />
      <AppText weight="700" size={13} color={S.text}>
        {label}
      </AppText>
      <AppText weight="700" size={24} color={S.text}>
        {metric ? String(metric.value) : "—"}
      </AppText>
      {t !== null ? (
        <View style={styles.inline}>
          <Feather name={t >= 0 ? "trending-up" : "trending-down"} size={14} color={t >= 0 ? S.success : S.red} />
          <AppText weight="700" size={12.5} color={t >= 0 ? S.success : S.red}>
            {t >= 0 ? "+" : ""}
            {t}%
          </AppText>
        </View>
      ) : (
        <AppText size={11} color={S.muted}>
          vs last month —
        </AppText>
      )}
    </Pressable>
  );
}

function Donut({ values, total }: { values: { value: number; color: string }[]; total: number | null }) {
  const size = 92;
  const stroke = 15;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const sum = values.reduce((t, v) => t + v.value, 0);
  let offset = 0;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="#F3F4F6" strokeWidth={stroke} fill="none" />
        {sum > 0
          ? values.map((v, i) => {
              const len = (v.value / sum) * c;
              const el = (
                <Circle
                  key={i}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  stroke={v.color}
                  strokeWidth={stroke}
                  fill="none"
                  strokeDasharray={`${len} ${c - len}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              );
              offset += len;
              return el;
            })
          : null}
      </Svg>
      <AppText weight="700" size={20} color={S.text}>
        {total === null ? "—" : String(total)}
      </AppText>
      <AppText size={11} color={S.text}>
        Leads
      </AppText>
    </View>
  );
}

const shadow = {
  shadowColor: "#000",
  shadowOpacity: 0.06,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 2 },
  elevation: 2,
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  logo: { width: 110, height: 40 },
  bell: { width: 44, height: 44, borderRadius: 22, backgroundColor: S.card, alignItems: "center", justifyContent: "center", ...shadow },
  badge: { position: "absolute", top: 4, right: 4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: S.red, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center", ...shadow },
  header: { flexDirection: "row", alignItems: "flex-end", gap: 10 },
  rolePill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: S.green, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 22, marginBottom: 20 },
  card: { backgroundColor: S.card, borderRadius: 18, padding: 14, ...shadow },
  branchRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 12 },
  divider: { width: 1, height: 22, backgroundColor: S.border, marginHorizontal: 2 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: { width: "23.5%", flexGrow: 1, minHeight: 86, backgroundColor: S.card, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 4, paddingVertical: 10, ...shadow },
  statRow: { flexDirection: "row", gap: 8 },
  stat: { flex: 1, alignItems: "center", gap: 2, paddingHorizontal: 6 },
  twoCol: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  half: { flex: 1, minWidth: 160, gap: 6 },
  pipeBody: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 6 },
  legendRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  track: { flex: 1, height: 10, borderRadius: 5, backgroundColor: "#E5E7EB", overflow: "hidden" },
  fill: { height: 10, borderRadius: 5, backgroundColor: "#22C55E" },
  targetPill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#ECFDF5", borderRadius: 10, paddingVertical: 7, paddingHorizontal: 10, marginTop: 4 },
  actRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11 },
  actBorder: { borderTopWidth: 1, borderTopColor: S.border },
  status: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  nav: { flexDirection: "row", backgroundColor: S.card, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8, paddingHorizontal: 4, ...shadow },
  navItem: { flex: 1, alignItems: "center", gap: 2 },
  navIcon: { width: 46, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
});
