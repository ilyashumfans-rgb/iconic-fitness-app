import { Feather } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";

import { Badge, S, type FeatherName } from "./shared";

export type Tool = {
  key: string;
  label: string;
  icon: FeatherName;
  /** Icon tint + soft background, one per tile like the reference grid. */
  tint: string;
  onPress: () => void;
  badge?: number;
};

export function ToolGrid({ title, tools }: { title: string; tools: Tool[] }) {
  if (tools.length === 0) return null;
  return (
    <View style={{ gap: 10 }}>
      <AppText weight="700" size={16} color={S.text}>
        {title}
      </AppText>
      <View style={styles.grid}>
        {tools.map((t) => (
          <Pressable
            key={t.key}
            onPress={t.onPress}
            testID={`staff-tool-${t.key}`}
            accessibilityRole="button"
            accessibilityLabel={t.label}
            style={({ pressed }) => [styles.item, { opacity: pressed ? 0.75 : 1 }]}
          >
            <View style={styles.tile}>
              <View style={[styles.iconWrap, { backgroundColor: `${t.tint}1A` }]}>
                <Feather name={t.icon} size={26} color={t.tint} />
              </View>
              <Badge count={t.badge ?? 0} />
            </View>
            <AppText size={12.5} weight="600" color={S.text} style={styles.label} numberOfLines={2}>
              {t.label}
            </AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 14 },
  item: { width: "33.333%", alignItems: "center", gap: 6, paddingHorizontal: 4 },
  tile: {
    width: "100%",
    aspectRatio: 1,
    maxWidth: 104,
    borderRadius: 18,
    backgroundColor: S.card,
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
  iconWrap: { width: 56, height: 56, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  label: { textAlign: "center" },
});
