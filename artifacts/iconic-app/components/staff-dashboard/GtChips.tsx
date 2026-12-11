import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";

import { S } from "./shared";

/** Wrapping single-select chips used by the GT desk forms. */
export function Chips({
  options,
  value,
  onChange,
}: {
  options: { key: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <View style={styles.chips}>
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Pressable
            key={o.key}
            onPress={() => onChange(o.key)}
            style={[styles.chip, active && styles.chipActive]}
            testID={`chip-${o.key}`}
          >
            <AppText
              weight="600"
              size={12.5}
              color={active ? "#FFFFFF" : S.text}
            >
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Five yellow stars for a 1–5 rating. */
export function Stars({
  rating,
  size = 14,
}: {
  rating: number;
  size?: number;
}) {
  return (
    <View style={{ flexDirection: "row", gap: 1 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <AppText
          key={i}
          size={size}
          color={i <= Math.round(rating) ? "#F59E0B" : "#E5E7EB"}
        >
          ★
        </AppText>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: S.border,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipActive: { backgroundColor: S.green, borderColor: S.green },
});
