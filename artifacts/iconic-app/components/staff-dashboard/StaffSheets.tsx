import { Feather } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";

import { S } from "./shared";

export function BottomSheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <View style={styles.head}>
          <AppText weight="700" size={17} color={S.text}>
            {title}
          </AppText>
          <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
            <Feather name="x" size={22} color={S.muted} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 8 }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}

export type StaffNotificationRow = { id: number; title: string; body: string; createdAt: string };

function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function NotificationsList({ rows, loading }: { rows: StaffNotificationRow[] | null; loading: boolean }) {
  if (loading && !rows) return <AppText color={S.muted}>Loading…</AppText>;
  if (!rows || rows.length === 0) return <AppText color={S.muted}>No notifications yet.</AppText>;
  return (
    <>
      {rows.slice(0, 30).map((n) => (
        <View key={n.id} style={styles.note}>
          <Feather name="bell" size={16} color={S.green} style={{ marginTop: 2 }} />
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="700" size={14} color={S.text}>
              {n.title}
            </AppText>
            {n.body ? (
              <AppText size={13} color={S.muted}>
                {n.body}
              </AppText>
            ) : null}
            <AppText size={11} color={S.muted}>
              {ago(n.createdAt)}
            </AppText>
          </View>
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: {
    maxHeight: "80%",
    backgroundColor: S.bg,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 16,
    gap: 12,
  },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  note: {
    flexDirection: "row",
    gap: 10,
    backgroundColor: S.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: S.border,
    padding: 12,
  },
});
