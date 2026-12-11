import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { AppText } from "@/components/AppText";
import { clearStaffProfile, loadStaffProfile, staffFetch, type StaffProfile } from "@/lib/staffSession";

import { S } from "./shared";

/** Shared pieces for the orange studio dashboard and its self-service screens. */

export type StaffMe = StaffProfile & { gymId?: number | null; gymName?: string | null; staffCategory?: string | null };

export type AttendanceDay = {
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  workingMinutes: number;
  punches: number;
  source: string;
};

export type SelfOverview = {
  today: string;
  attendance: AttendanceDay | null;
  earnings: { todayInr: number; monthInr: number; daily: { date: string; amountInr: number }[]; incentiveInr: number | null };
  target: { month: string; targetInr: number | null; achievedInr: number; achievementPct: number | null } | null;
  openTasks: number;
  pendingLeaves: number;
};

export type SalaryRecord = {
  id: number;
  module: "payroll" | "salary";
  title: string;
  description: string;
  status: string;
  entryDate: string | null;
  amount: number | null;
  createdAt: string;
};

/** Verifies the staff cookie session; bounces to the studio login on 401/403. */
export function useStaffMe() {
  const router = useRouter();
  const [me, setMe] = useState<StaffMe | null>(null);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadStaffProfile();
      if (!cancelled && stored) setMe(stored);
      try {
        const res = await staffFetch("/staff/me");
        if (cancelled) return;
        if (res.ok) setMe((await res.json()) as StaffMe);
        else if (res.status === 401 || res.status === 403 || !stored) {
          if (res.status === 401 || res.status === 403) await clearStaffProfile();
          router.replace("/staff-login");
        }
      } catch {
        if (!stored && !cancelled) router.replace("/staff-login");
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);
  return { me, checking };
}

export function istTime(iso: string | null): string {
  if (!iso) return "--:--";
  return new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });
}

export function hoursLabel(minutes: number): string {
  if (!minutes) return "0h 00m";
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function dayLabel(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${days[d.getUTCDay()]}, ${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}

export function greeting(now = new Date()): string {
  const h = Number(new Date(now.getTime() + 330 * 60_000).toISOString().slice(11, 13));
  if (h < 12) return "Good Morning,";
  if (h < 17) return "Good Afternoon,";
  return "Good Evening,";
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

/** Circular progress ring with the percentage in the middle. */
export function Ring({ pct, size = 84, label = "Achieved" }: { pct: number | null; size?: number; label?: string }) {
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={S.greenSoft} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={S.green}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={`${(clamped / 100) * c} ${c}`}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <AppText size={9.5} color={S.muted}>
        {label}
      </AppText>
      <AppText weight="700" size={17} color={S.text}>
        {pct === null ? "—" : `${Math.floor(pct)}%`}
      </AppText>
    </View>
  );
}

/** Tiny bar chart; values are scaled to the tallest bar. */
export function MiniBars({ values, height = 38, highlightLast = true }: { values: number[]; height?: number; highlightLast?: boolean }) {
  const max = Math.max(1, ...values);
  if (values.length === 0) {
    return <View style={{ height, justifyContent: "flex-end" }}><View style={styles.baseline} /></View>;
  }
  return (
    <View style={[styles.bars, { height }]}>
      {values.map((v, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height: Math.max(3, (v / max) * height),
            borderRadius: 3,
            backgroundColor: highlightLast && i === values.length - 1 ? S.green : "#FDC9A1",
          }}
        />
      ))}
    </View>
  );
}

export function StatusChip({ label, tone }: { label: string; tone: "green" | "orange" | "red" | "grey" | "blue" }) {
  const map = {
    green: ["#E8F7EA", S.success],
    orange: [S.greenSoft, S.greenDeep],
    red: ["#FEE2E2", "#B91C1C"],
    grey: ["#F1F2F4", S.muted],
    blue: ["#E6EEFF", "#2563EB"],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      <AppText weight="700" size={11} color={fg}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 3 },
  baseline: { height: 2, backgroundColor: S.border, borderRadius: 1 },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignSelf: "flex-start" },
});
