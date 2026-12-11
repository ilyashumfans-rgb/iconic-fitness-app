import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Alert, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";
import { ActivityCard } from "@/components/fc/ActivityCard";
import { ActivityForm } from "@/components/fc/forms";
import { KINDS, useFcJson, type Activity } from "@/components/fc/shared";
import { ChipRow, EmptyState, ErrorText, FORCE_LIGHT, PrimaryButton } from "@/components/staff-crm/ui";
import { S } from "@/components/staff-dashboard/shared";
import { ThemeContext } from "@/hooks/useTheme";
import { fcSend } from "@/lib/fcSession";

const WEB_TOP = Platform.OS === "web" ? 52 : 0;
const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

/** One list screen per dashboard tile: presentations, proposals, site visits, business cases, communication, or everything. */
export default function FcActivitiesScreen() {
  return (
    <ThemeContext.Provider value={FORCE_LIGHT}>
      <FcActivities />
    </ThemeContext.Provider>
  );
}

const TITLES: Record<string, string> = {
  all: "All Activities",
  "meeting,call,message": "Client Communication",
};

function FcActivities() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { kind = "all" } = useLocalSearchParams<{ kind?: string }>();
  const kinds = kind === "all" ? [] : kind.split(",").filter((k) => KINDS[k]);
  const title = TITLES[kind] ?? KINDS[kinds[0] ?? ""]?.title ?? "Activities";
  const q = useFcJson<{ rows: Activity[] }>(`/fc/activities${kinds.length ? `?kind=${kinds.join(",")}` : ""}`);
  const [filter, setFilter] = useState<"open" | "done" | "all">("all");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const rows = q.data?.rows ?? [];
  const isOpen = (a: Activity) => a.status === "scheduled" || a.status === "in_progress";
  const shown = rows.filter((a) => (filter === "all" ? true : filter === "open" ? isOpen(a) : !isOpen(a)));

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      await q.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update.");
    }
  };
  const ask = (t: string): Promise<boolean> =>
    Platform.OS === "web"
      ? Promise.resolve(window.confirm(`Delete "${t}"?`))
      : new Promise((r) => Alert.alert("Delete activity?", t, [{ text: "Cancel", style: "cancel", onPress: () => r(false) }, { text: "Delete", style: "destructive", onPress: () => r(true) }]));

  return (
    <View style={{ flex: 1, backgroundColor: S.bg }}>
      <View style={[styles.top, { paddingTop: Math.max(insets.top, WEB_TOP) + 6 }]}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/fc-home"))} hitSlop={10} style={styles.iconBtn} testID="fc-activities-back">
          <Feather name="arrow-left" size={20} color={S.text} />
        </Pressable>
        <AppText weight="700" size={18} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
          {title}
        </AppText>
        <PrimaryButton small icon="plus" label="New" onPress={() => setAdding(true)} testID="fc-activity-new" />
      </View>
      <View style={{ paddingHorizontal: 14, paddingTop: 10 }}>
        <ChipRow
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All", count: rows.length },
            { value: "open", label: "Upcoming / open", count: rows.filter(isOpen).length },
            { value: "done", label: "Done", count: rows.filter((a) => !isOpen(a)).length },
          ]}
        />
      </View>
      <ScrollView
        contentContainerStyle={{ padding: 14, gap: 10, paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 30 }}
        refreshControl={<RefreshControl refreshing={q.loading && !!q.data} onRefresh={() => void q.reload()} />}
      >
        <ErrorText>{q.error ?? err}</ErrorText>
        {!q.data && q.loading ? (
          <AppText color={S.muted}>Loading…</AppText>
        ) : shown.length === 0 ? (
          <EmptyState icon={KINDS[kinds[0] ?? ""]?.icon ?? "clock"} title="Nothing here yet" body="Tap “New” to log one against a lead." />
        ) : (
          shown.map((a) => (
            <Pressable key={a.id} onPress={() => router.push({ pathname: "/fc-lead", params: { id: String(a.leadId) } } as Href)}>
              <ActivityCard
                a={a}
                showLead
                onEdit={() => setEditing(a)}
                onDelete={() => void ask(a.title).then((ok) => (ok ? run(() => fcSend(`/fc/activities/${a.id}`, "DELETE")) : undefined))}
                onDone={() => void run(() => fcSend(`/fc/activities/${a.id}`, "PATCH", { status: a.kind === "proposal" ? "sent" : "completed" }))}
              />
            </Pressable>
          ))
        )}
      </ScrollView>
      <ActivityForm
        visible={adding || !!editing}
        kind={kinds.length === 1 ? kinds[0] : undefined}
        activity={editing}
        onClose={() => { setAdding(false); setEditing(null); }}
        onSaved={() => { setAdding(false); setEditing(null); void q.reload(); }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 8, backgroundColor: S.card, borderBottomWidth: 1, borderBottomColor: S.border },
  iconBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: S.bg },
});
