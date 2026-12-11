import { Feather } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";
import type { BranchPulse } from "@/components/staff-dashboard/BranchOverviewCard";
import { ProgressBar } from "@/components/staff-dashboard/PerformanceCard";
import type { SalesDashboard } from "@/components/staff-dashboard/Sales360Card";
import {
  Badge,
  formatInr,
  istPrettyDate,
  S,
  useStaffJson,
  type FeatherName,
} from "@/components/staff-dashboard/shared";
import { GtHome } from "@/components/staff-dashboard/GtHome";
import { FmHome } from "@/components/staff-dashboard/FmHome";
import { PtHome } from "@/components/staff-dashboard/PtHome";
import { HrHome } from "@/components/staff-dashboard/HrHome";
import { TechHome } from "@/components/staff-dashboard/TechHome";
import { DietHome } from "@/components/staff-dashboard/DietHome";
import {
  BottomSheet,
  NotificationsList,
  type StaffNotificationRow,
} from "@/components/staff-dashboard/StaffSheets";
import {
  greeting,
  hoursLabel,
  initials,
  istTime,
  MiniBars,
  Ring,
  StatusChip,
  useStaffMe,
  type SelfOverview,
} from "@/components/staff-dashboard/studio";
import { notify } from "@/components/staff-crm/ui";
import { ThemeContext } from "@/hooks/useTheme";
import { websiteUrl } from "@/lib/links";
import { useStaffNotificationPolling } from "@/lib/staffPt";

const FORCE_LIGHT = {
  mode: "light" as const,
  scheme: "light" as const,
  setMode: () => {},
  toggle: () => {},
};
const BELL_SEEN_KEY = "staffDashboardBellSeen:v1";
const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

type Tile = {
  key: string;
  label: string;
  icon: FeatherName;
  badge?: number;
  onPress: () => void;
};

export default function StaffHomeScreen() {
  return (
    <ThemeContext.Provider value={FORCE_LIGHT}>
      <StaffHomeContent />
    </ThemeContext.Provider>
  );
}

function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function StaffHomeContent() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { me: profile, checking } = useStaffMe();
  const [sheet, setSheet] = useState<"notifications" | "more" | null>(null);
  const [bellSeen, setBellSeen] = useState<number | null>(null);

  useStaffNotificationPolling(true);
  useEffect(() => {
    void AsyncStorage.getItem(BELL_SEEN_KEY).then((v) =>
      setBellSeen(v ? Number(v) || 0 : 0),
    );
  }, []);

  const perms = useMemo(() => profile?.permissions ?? [], [profile]);
  const has = useCallback(
    (...keys: string[]) => keys.some((k) => perms.includes(k)),
    [perms],
  );
  const ready = !!profile && !checking;
  const hasBranch = profile?.gymId !== null && profile?.gymId !== undefined;

  const overview = useStaffJson<SelfOverview>(
    ready ? "/staff/self/overview" : null,
  );
  const notes = useStaffJson<StaffNotificationRow[]>(
    ready ? "/staff/notifications" : null,
  );
  const sales = useStaffJson<SalesDashboard>(
    ready &&
      profile?.staffCategory === "sales_experts" &&
      has("sales.dashboard")
      ? "/staff/dashboard/sales"
      : null,
  );
  const pulse = useStaffJson<BranchPulse>(
    ready && hasBranch ? "/staff/branch-pulse" : null,
  );

  const unread = useMemo(() => {
    if (!notes.data || bellSeen === null) return 0;
    return notes.data.filter((n) => n.id > bellSeen).length;
  }, [notes.data, bellSeen]);

  const openNotifications = () => {
    setSheet("notifications");
    void notes.reload();
    const maxId = Math.max(0, ...(notes.data ?? []).map((n) => n.id));
    if (maxId > 0) {
      setBellSeen(maxId);
      void AsyncStorage.setItem(BELL_SEEN_KEY, String(maxId));
    }
  };

  const go = useCallback((href: Href) => router.push(href), [router]);
  const gated = useCallback(
    (ok: boolean, href: Href, label: string) => () =>
      ok
        ? router.push(href)
        : notify(
            label,
            "This section is not enabled for your account yet. Ask your admin to switch it on.",
          ),
    [router],
  );
  const openWeb = useCallback(
    (path: string, title: string) =>
      router.push({
        pathname: "/web",
        params: { url: `${websiteUrl}${path}`, title },
      }),
    [router],
  );

  const refreshing = overview.loading && !!overview.data;
  const onRefresh = () => {
    void overview.reload();
    void notes.reload();
    void sales.reload();
    void pulse.reload();
  };

  if (checking && !profile) {
    return (
      <View
        style={[styles.flex, styles.center, { backgroundColor: "#FFFFFF" }]}
      >
        <ActivityIndicator color={S.green} />
      </View>
    );
  }
  if (!profile) return null;

  const o = overview.data;
  const followUps = sales.data?.summary.followUpsDue ?? 0;
  const callTasks = sales.data
    ? sales.data.summary.callTasksDue + sales.data.summary.callTasksMissed
    : 0;
  const renewalsDue = pulse.data?.expiringSoon.count ?? 0;
  const canEnquiry = has("enquiry.manage", "lead.manage");
  const canMembers = has("clients.manage", "crm.billing");

  const tiles: Tile[] = [
    {
      key: "tasks",
      label: "My Tasks",
      icon: "clipboard",
      badge: o?.openTasks,
      onPress: () => go("/staff-my-tasks"),
    },
    {
      key: "attendance",
      label: "Attendance",
      icon: "calendar",
      onPress: () => go("/staff-attendance"),
    },
    {
      key: "targets",
      label: "My Targets",
      icon: "target",
      onPress: () => go("/staff-performance"),
    },
    {
      key: "performance",
      label: "My Performance",
      icon: "trending-up",
      onPress: () => go("/staff-my-performance"),
    },
    {
      key: "leave",
      label: "Apply Leave",
      icon: "file-text",
      badge: o?.pendingLeaves,
      onPress: () => go("/staff-leave"),
    },
    {
      key: "members",
      label: "Members",
      icon: "users",
      onPress: gated(canMembers, "/staff-members", "Members"),
    },
    {
      key: "enquiries",
      label: "Enquiries",
      icon: "message-square",
      badge: followUps,
      onPress: gated(canEnquiry, "/staff-leads", "Enquiries"),
    },
    {
      key: "incentives",
      label: "Incentives",
      icon: "award",
      onPress: () =>
        go({ pathname: "/staff-earnings", params: { focus: "incentives" } }),
    },
    {
      key: "earnings",
      label: "Daily Earnings",
      icon: "credit-card",
      onPress: () =>
        go({ pathname: "/staff-earnings", params: { focus: "daily" } }),
    },
    {
      key: "profile",
      label: "My Profile",
      icon: "user",
      onPress: () => go("/staff-my-profile"),
    },
  ];

  // Everything else the account can open (kept reachable from "More tools").
  const moreTools: Tile[] = [];
  if (has("client_renewals.manage"))
    moreTools.push({
      key: "renewals",
      label: "Renewals",
      icon: "refresh-cw",
      badge: renewalsDue,
      onPress: () => go("/staff-renewals"),
    });
  if (has("enquiry_calls.manage"))
    moreTools.push({
      key: "calls",
      label: "Call tasks",
      icon: "phone-call",
      badge: callTasks,
      onPress: () => go("/staff-tasks"),
    });
  if (has("journey.view", "journey.manage"))
    moreTools.push({
      key: "journeys",
      label: "Member journeys",
      icon: "map",
      onPress: () => go("/staff-journey"),
    });
  if (has("pt.manage")) {
    moreTools.push({
      key: "pt-requests",
      label: "PT requests",
      icon: "inbox",
      onPress: () => go("/staff-pt/requests"),
    });
    moreTools.push({
      key: "pt-dashboard",
      label: "PT dashboard",
      icon: "bar-chart-2",
      onPress: () => go("/staff-pt/dashboard"),
    });
    moreTools.push({
      key: "pt-members",
      label: "My PT members",
      icon: "user-check",
      onPress: () => go("/staff-pt/members"),
    });
    moreTools.push({
      key: "engagement",
      label: "Member engagement",
      icon: "activity",
      onPress: () => go("/staff-pt/engagement"),
    });
    moreTools.push({
      key: "assessments",
      label: "Fitness assessments",
      icon: "clipboard",
      onPress: () => go("/staff-pt/assessments"),
    });
    moreTools.push({
      key: "network-coach",
      label: "Online coaching",
      icon: "video",
      onPress: () => go("/staff-network-coach"),
    });
  }
  if (has("online_coach.manage"))
    moreTools.push({
      key: "coach-profile",
      label: "Coaching profile",
      icon: "user-check",
      onPress: () => go("/staff-coach-profile"),
    });
  if (has("ticket.manage", "tickets.manage"))
    moreTools.push({
      key: "tickets",
      label: "Helpdesk",
      icon: "headphones",
      onPress: () => openWeb("/staff/tickets", "Helpdesk"),
    });
  if (has("hr.dashboard"))
    moreTools.push({
      key: "hr",
      label: "HR portal",
      icon: "briefcase",
      onPress: () => openWeb("/staff/hrms", "HR portal"),
    });

  const isGt = profile.staffCategory === "general_trainer";
  if (isGt) {
    moreTools.unshift(
      {
        key: "leave",
        label: "Apply Leave",
        icon: "file-text",
        badge: o?.pendingLeaves,
        onPress: () => go("/staff-leave"),
      },
      {
        key: "team",
        label: "My Team",
        icon: "users",
        onPress: () => go("/staff-team"),
      },
      {
        key: "earnings",
        label: "Incentives & salary",
        icon: "award",
        onPress: () =>
          go({ pathname: "/staff-earnings", params: { focus: "incentives" } }),
      },
    );
    if (canEnquiry)
      moreTools.push({
        key: "enquiries",
        label: "Enquiries",
        icon: "message-square",
        badge: followUps,
        onPress: () => go("/staff-leads"),
      });
  }

  const daily = o?.earnings.daily ?? [];
  const todayIdx = daily.findIndex((d) => d.date === o?.today);
  const yesterday =
    todayIdx > 0
      ? daily[todayIdx - 1]
      : daily.length && daily[daily.length - 1]?.date !== o?.today
        ? daily[daily.length - 1]
        : undefined;
  const att = o?.attendance ?? null;
  const target = o?.target ?? null;

  const activity: {
    key: string;
    icon: FeatherName;
    title: string;
    sub: string;
    onPress?: () => void;
  }[] = [];
  if (o && o.openTasks > 0)
    activity.push({
      key: "tasks",
      icon: "clipboard",
      title: `${o.openTasks} task${o.openTasks === 1 ? "" : "s"} waiting for you`,
      sub: "Approve and start from My Tasks",
      onPress: () => go("/staff-my-tasks"),
    });
  if (followUps > 0)
    activity.push({
      key: "follow",
      icon: "message-square",
      title: `${followUps} enquiry follow-up${followUps === 1 ? "" : "s"} due`,
      sub: "Open Enquiries to follow up",
      onPress: gated(canEnquiry, "/staff-leads", "Enquiries"),
    });
  if (renewalsDue > 0)
    activity.push({
      key: "renew",
      icon: "refresh-cw",
      title: `${renewalsDue} renewal${renewalsDue === 1 ? "" : "s"} coming up`,
      sub: "Memberships expiring soon at your branch",
      onPress: gated(
        has("client_renewals.manage"),
        "/staff-renewals",
        "Renewals",
      ),
    });
  if (callTasks > 0)
    activity.push({
      key: "calls",
      icon: "phone-call",
      title: `${callTasks} call task${callTasks === 1 ? "" : "s"} due`,
      sub: "Includes missed calls",
      onPress: gated(has("enquiry_calls.manage"), "/staff-tasks", "Call tasks"),
    });
  for (const n of (notes.data ?? []).slice(
    0,
    Math.max(0, 5 - activity.length),
  )) {
    activity.push({
      key: `n${n.id}`,
      icon: "bell",
      title: n.title,
      sub: ago(n.createdAt),
    });
  }

  const sheets = (
    <>
      <BottomSheet
        visible={sheet === "notifications"}
        title="Notifications"
        onClose={() => setSheet(null)}
      >
        <NotificationsList rows={notes.data} loading={notes.loading} />
      </BottomSheet>
      <BottomSheet
        visible={sheet === "more"}
        title="More tools"
        onClose={() => setSheet(null)}
      >
        {moreTools.map((t) => (
          <Pressable
            key={t.key}
            onPress={() => {
              setSheet(null);
              t.onPress();
            }}
            style={[styles.card, styles.moreBtn]}
          >
            <Feather name={t.icon} size={16} color={S.green} />
            <AppText weight="600" size={14} color={S.text} style={{ flex: 1 }}>
              {t.label}
            </AppText>
            {t.badge ? (
              <StatusChip label={String(t.badge)} tone="orange" />
            ) : null}
            <Feather name="chevron-right" size={16} color={S.muted} />
          </Pressable>
        ))}
      </BottomSheet>
    </>
  );

  if (profile.staffCategory === "fitness_manager") {
    return (
      <View style={[styles.flex, { backgroundColor: "#FFFFFF" }]}>
        <FmHome
          profile={profile}
          unread={unread}
          onBell={openNotifications}
          onMore={() => setSheet("more")}
          go={go}
        />
        {sheets}
      </View>
    );
  }

  if (profile.staffCategory === "dietician") {
    return (
      <View style={[styles.flex, { backgroundColor: "#FFFFFF" }]}>
        <DietHome profile={profile} unread={unread} onBell={openNotifications} onMore={() => setSheet("more")} go={go} />
        {sheets}
      </View>
    );
  }

  if (profile.staffCategory === "technicians") {
    return (
      <View style={[styles.flex, { backgroundColor: "#FFFFFF" }]}>
        <TechHome profile={profile} unread={unread} onBell={openNotifications} onMore={() => setSheet("more")} go={go} />
        {sheets}
      </View>
    );
  }

  if (profile.staffCategory === "hr") {
    return (
      <View style={[styles.flex, { backgroundColor: "#FFFFFF" }]}>
        <HrHome profile={profile} unread={unread} onBell={openNotifications} onMore={() => setSheet("more")} go={go} />
        {sheets}
      </View>
    );
  }

  if (profile.staffCategory === "pt_trainer") {
    return (
      <View style={[styles.flex, { backgroundColor: "#FFFFFF" }]}>
        <PtHome
          profile={profile}
          self={overview}
          unread={unread}
          onBell={openNotifications}
          onMore={() => setSheet("more")}
          go={go}
        />
        {sheets}
      </View>
    );
  }

  if (isGt) {
    return (
      <View style={[styles.flex, { backgroundColor: "#FFFFFF" }]}>
        <GtHome
          profile={profile}
          self={overview}
          unread={unread}
          onBell={openNotifications}
          onMore={() => setSheet("more")}
          canMembers={canMembers}
          go={go}
        />
        {sheets}
      </View>
    );
  }

  return (
    <View style={[styles.flex, { backgroundColor: "#FFFFFF" }]}>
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
            onRefresh={onRefresh}
            tintColor={S.green}
          />
        }
      >
        {/* Greeting */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <AppText size={16} color={S.text}>
              {greeting()}
            </AppText>
            <AppText weight="700" size={26} color={S.green} numberOfLines={1}>
              {profile.name.split(/\s+/)[0]}
            </AppText>
            <AppText size={13} color={S.muted}>
              Let's make today count 💪
            </AppText>
          </View>
          <Pressable
            onPress={openNotifications}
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

        {/* Branch + date */}
        <View style={[styles.card, styles.branchRow]}>
          <View style={styles.iconBubble}>
            <Feather name="map-pin" size={16} color={S.green} />
          </View>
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
          <Feather name="calendar" size={15} color={S.green} />
          <AppText weight="600" size={12.5} color={S.text}>
            {istPrettyDate()}
          </AppText>
        </View>

        {/* Tiles */}
        <View style={styles.tiles}>
          {tiles.map((t) => (
            <Pressable
              key={t.key}
              onPress={t.onPress}
              style={({ pressed }) => [
                styles.tile,
                { opacity: pressed ? 0.7 : 1 },
              ]}
              testID={`tile-${t.key}`}
            >
              <View style={styles.tileIcon}>
                <Feather name={t.icon} size={20} color={S.green} />
                <Badge count={t.badge ?? 0} />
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

        {/* Monthly target */}
        <Pressable
          onPress={() => go("/staff-performance")}
          style={[styles.card, styles.targetCard]}
          testID="card-target"
        >
          <View style={{ flex: 1, gap: 6 }}>
            <AppText weight="700" size={14} color={S.text}>
              Monthly Sales Target
            </AppText>
            <AppText weight="700" size={22} color={S.text}>
              {formatInr(target?.achievedInr ?? 0)}
              <AppText size={13} color={S.muted}>
                {target?.targetInr ? ` / ${formatInr(target.targetInr)}` : ""}
              </AppText>
            </AppText>
            <ProgressBar pct={target?.achievementPct ?? 0} />
            <AppText size={11.5} color={S.muted}>
              {target?.targetInr
                ? `${formatInr(Math.max(0, target.targetInr - target.achievedInr))} to go this month`
                : "No target set for this month yet"}
            </AppText>
          </View>
          <Ring pct={target?.targetInr ? target.achievementPct : null} />
        </Pressable>

        {/* Earnings */}
        <View style={styles.row2}>
          <Pressable
            onPress={() =>
              go({ pathname: "/staff-earnings", params: { focus: "daily" } })
            }
            style={[styles.card, styles.half]}
            testID="card-today-earnings"
          >
            <AppText weight="600" size={12.5} color={S.muted}>
              Today's Earnings
            </AppText>
            <AppText weight="700" size={20} color={S.text}>
              {formatInr(o?.earnings.todayInr ?? 0)}
            </AppText>
            <AppText size={11} color={S.muted}>
              {yesterday
                ? `Yesterday ${formatInr(yesterday.amountInr)}`
                : "Sales you closed today"}
            </AppText>
            <MiniBars
              values={daily.slice(-7).map((d) => d.amountInr)}
              height={30}
            />
          </Pressable>
          <Pressable
            onPress={() =>
              go({
                pathname: "/staff-earnings",
                params: { focus: "incentives" },
              })
            }
            style={[styles.card, styles.half]}
            testID="card-month-earnings"
          >
            <AppText weight="600" size={12.5} color={S.muted}>
              This Month
            </AppText>
            <AppText weight="700" size={20} color={S.text}>
              {formatInr(o?.earnings.monthInr ?? 0)}
            </AppText>
            <AppText size={11} color={S.success} weight="600">
              {o?.earnings.incentiveInr
                ? `Incentive ${formatInr(o.earnings.incentiveInr)}`
                : "Incentive —"}
            </AppText>
            <MiniBars values={daily.map((d) => d.amountInr)} height={30} />
          </Pressable>
        </View>

        {/* Attendance today */}
        <Pressable
          onPress={() => go("/staff-attendance")}
          style={styles.card}
          testID="card-attendance"
        >
          <View style={styles.cardHead}>
            <AppText weight="700" size={14} color={S.text}>
              Attendance Today
            </AppText>
            <StatusChip
              label={
                !att
                  ? "Not checked in"
                  : att.checkOut
                    ? "Checked Out"
                    : "Checked In"
              }
              tone={!att ? "grey" : att.checkOut ? "blue" : "green"}
            />
          </View>
          <View style={styles.attRow}>
            <AttCell
              icon="log-in"
              label="Check In"
              value={istTime(att?.checkIn ?? null)}
            />
            <AttCell
              icon="log-out"
              label="Check Out"
              value={istTime(att?.checkOut ?? null)}
            />
            <AttCell
              icon="clock"
              label="Working Hours"
              value={hoursLabel(att?.workingMinutes ?? 0)}
            />
          </View>
        </Pressable>

        {/* Recent activity */}
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <AppText weight="700" size={14} color={S.text}>
              Recent Activity
            </AppText>
            <Pressable
              onPress={openNotifications}
              hitSlop={8}
              testID="activity-view-all"
            >
              <AppText weight="700" size={12.5} color={S.green}>
                View All
              </AppText>
            </Pressable>
          </View>
          {activity.length === 0 ? (
            <AppText size={13} color={S.muted}>
              {overview.loading || notes.loading
                ? "Loading…"
                : "You're all caught up."}
            </AppText>
          ) : (
            activity.map((a) => (
              <Pressable
                key={a.key}
                onPress={a.onPress}
                disabled={!a.onPress}
                style={styles.activityRow}
              >
                <View style={styles.iconBubble}>
                  <Feather name={a.icon} size={15} color={S.green} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppText
                    weight="600"
                    size={13}
                    color={S.text}
                    numberOfLines={1}
                  >
                    {a.title}
                  </AppText>
                  <AppText size={11.5} color={S.muted} numberOfLines={1}>
                    {a.sub}
                  </AppText>
                </View>
                {a.onPress ? (
                  <Feather name="chevron-right" size={16} color={S.muted} />
                ) : null}
              </Pressable>
            ))
          )}
        </View>

        {moreTools.length ? (
          <Pressable
            onPress={() => setSheet("more")}
            style={[styles.card, styles.moreBtn]}
            testID="more-tools"
          >
            <Feather name="grid" size={16} color={S.green} />
            <AppText
              weight="700"
              size={13.5}
              color={S.text}
              style={{ flex: 1 }}
            >
              More tools
            </AppText>
            <Feather name="chevron-right" size={16} color={S.muted} />
          </Pressable>
        ) : null}
      </ScrollView>

      {/* Bottom tab bar */}
      <View
        style={[
          styles.tabBar,
          { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 6 },
        ]}
      >
        <TabItem icon="home" label="Home" active onPress={() => {}} />
        <TabItem icon="users" label="Team" onPress={() => go("/staff-team")} />
        <TabItem
          icon="activity"
          label="Fitness"
          onPress={
            has("pt.manage")
              ? () => go("/staff-pt/dashboard")
              : () => go("/staff-my-tasks")
          }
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

      {sheets}
    </View>
  );
}

function AttCell({
  icon,
  label,
  value,
}: {
  icon: FeatherName;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.attCell}>
      <Feather name={icon} size={16} color={S.green} />
      <AppText size={11} color={S.muted}>
        {label}
      </AppText>
      <AppText weight="700" size={13.5} color={S.text}>
        {value}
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
      <Feather name={icon} size={21} color={active ? S.green : "#9CA3AF"} />
      <AppText
        weight={active ? "700" : "500"}
        size={11}
        color={active ? S.green : "#9CA3AF"}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: "center", justifyContent: "center" },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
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
  iconBubble: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  divider: { width: 1, alignSelf: "stretch", backgroundColor: S.border },
  tiles: { flexDirection: "row", flexWrap: "wrap", rowGap: 14 },
  tile: { width: "20%", alignItems: "center", gap: 6, paddingHorizontal: 2 },
  tileIcon: {
    width: 50,
    height: 50,
    borderRadius: 14,
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  targetCard: { flexDirection: "row", alignItems: "center", gap: 14 },
  row2: { flexDirection: "row", gap: 12 },
  half: { flex: 1, gap: 6 },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  attRow: { flexDirection: "row", gap: 8 },
  attCell: {
    flex: 1,
    alignItems: "center",
    gap: 3,
    backgroundColor: "#FFF8F2",
    borderRadius: 12,
    paddingVertical: 10,
  },
  activityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 4,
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
});
