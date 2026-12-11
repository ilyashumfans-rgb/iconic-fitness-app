import { Feather } from "@expo/vector-icons";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";

import { AppText } from "@/components/AppText";
import { staffFetch } from "@/lib/staffSession";

/** Light studio palette: white cards with the Iconic orange accent. */
export const S = {
  bg: "#F7F7F8",
  card: "#FFFFFF",
  border: "#EEEEF0",
  text: "#14181A",
  muted: "#6B7280",
  // Primary studio accent (orange theme). Keys keep their legacy names so every studio screen follows.
  green: "#F97316",
  greenDeep: "#EA580C",
  greenSoft: "#FFF1E6",
  red: "#EF4444",
  amber: "#D97706",
  success: "#16A34A",
};

export type FeatherName = React.ComponentProps<typeof Feather>["name"];

export function formatInr(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const rounded = Math.round(n);
  const s = String(Math.abs(rounded));
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rounded < 0 ? "-" : ""}₹${rest ? `${rest},${last3}` : last3}`;
}

/** Today's date in IST as YYYY-MM-DD. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Monday of the current IST week as YYYY-MM-DD. */
export function istWeekStart(now = new Date()): string {
  const d = new Date(`${istToday(now)}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Mon = 0
  return new Date(d.getTime() - dow * 86_400_000).toISOString().slice(0, 10);
}

export function istPrettyDate(now = new Date()): string {
  const d = new Date(`${istToday(now)}T12:00:00Z`);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d.getUTCDate()).padStart(2, "0")} ${months[d.getUTCMonth()]}, ${d.getUTCFullYear()}`;
}

/** Fetch JSON from a staff endpoint. 403 = feature off for this account (not an error). */
export function useStaffJson<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const token = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const mine = ++token.current;
    setLoading(true);
    try {
      const res = await staffFetch(path);
      if (mine !== token.current) return;
      if (res.status === 403) {
        setForbidden(true);
        setData(null);
        setError(null);
      } else if (!res.ok) {
        setError("Could not load right now.");
      } else {
        setForbidden(false);
        setError(null);
        setData((await res.json()) as T);
      }
    } catch {
      if (mine === token.current) setError("Could not load right now.");
    } finally {
      if (mine === token.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  return { data, loading, error, forbidden, reload: load };
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function CardHeader({
  icon,
  title,
  right,
}: {
  icon: FeatherName;
  title: string;
  right?: ReactNode;
}) {
  return (
    <View style={styles.header}>
      <View style={styles.headerLeft}>
        <Feather name={icon} size={18} color={S.green} />
        <AppText weight="700" size={17} color={S.text}>
          {title}
        </AppText>
      </View>
      {right}
    </View>
  );
}

export function Pill({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.pill, { opacity: pressed ? 0.7 : 1 }]}
    >
      <AppText weight="600" size={12} color={S.greenDeep}>
        {label}
      </AppText>
      <Feather name="chevron-right" size={13} color={S.greenDeep} />
    </Pressable>
  );
}

export function Badge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View style={styles.badge}>
      <AppText weight="700" size={10} color="#FFFFFF">
        {count > 99 ? "99+" : String(count)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: S.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: S.border,
    padding: 14,
    gap: 12,
    shadowColor: "#000",
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: S.greenSoft,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  badge: {
    position: "absolute",
    top: -6,
    right: -8,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: S.red,
    alignItems: "center",
    justifyContent: "center",
  },
});
