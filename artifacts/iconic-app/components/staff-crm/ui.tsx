import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type KeyboardTypeOptions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";
import { S, type FeatherName } from "@/components/staff-dashboard/shared";
import { ThemeContext } from "@/hooks/useTheme";

/** Shared light-theme building blocks for the native studio CRM screens. */

export const FORCE_LIGHT = {
  mode: "light" as const,
  scheme: "light" as const,
  setMode: () => {},
  toggle: () => {},
};

const WEB_TOP = Platform.OS === "web" ? 67 : 0;
const WEB_BOTTOM = Platform.OS === "web" ? 34 : 0;

export function notify(title: string, message: string) {
  if (Platform.OS === "web") window.alert(`${title}\n${message}`);
  else Alert.alert(title, message);
}

export function confirmAsk(title: string, message: string, okLabel = "OK"): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(`${title}\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: okLabel, onPress: () => resolve(true) },
    ]),
  );
}

export function CrmScreen({
  title,
  subtitle,
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <ThemeContext.Provider value={FORCE_LIGHT}>
      <View style={[styles.flex, { backgroundColor: S.bg }]}>
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, WEB_TOP) + 8 }]}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/staff-home"))}
            hitSlop={10}
            style={styles.iconBtn}
            testID="button-back"
          >
            <Feather name="arrow-left" size={20} color={S.text} />
          </Pressable>
          <View style={styles.flex}>
            <AppText weight="700" size={18} color={S.text} numberOfLines={1}>
              {title}
            </AppText>
            {subtitle ? (
              <AppText size={12} color={S.muted} numberOfLines={1}>
                {subtitle}
              </AppText>
            ) : null}
          </View>
          {right}
        </View>
        {children}
      </View>
    </ThemeContext.Provider>
  );
}

export function PrimaryButton({
  label,
  icon,
  onPress,
  busy,
  disabled,
  tone = "green",
  testID,
  small,
}: {
  label: string;
  icon?: FeatherName;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  tone?: "green" | "dark" | "light" | "red";
  testID?: string;
  small?: boolean;
}) {
  const bg = tone === "green" ? S.green : tone === "dark" ? S.text : tone === "red" ? "#FEE2E2" : S.card;
  const fg = tone === "light" ? S.text : tone === "red" ? "#B91C1C" : "#FFFFFF";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      testID={testID}
      style={({ pressed }) => [
        styles.btn,
        small && styles.btnSmall,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        tone === "light" && { borderWidth: 1, borderColor: S.border },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={fg} />
      ) : (
        <>
          {icon ? <Feather name={icon} size={small ? 13 : 15} color={fg} /> : null}
          <AppText weight="700" size={small ? 12 : 14} color={fg}>
            {label}
          </AppText>
        </>
      )}
    </Pressable>
  );
}

export function ChipRow<T extends string>({
  options,
  value,
  onChange,
  testIDPrefix,
}: {
  options: { value: T; label: string; count?: number; color?: string; tint?: string; borderColor?: string }[];
  value: T;
  onChange: (v: T) => void;
  testIDPrefix?: string;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
      {options.map((o) => {
        const active = o.value === value;
        const activeStyle = active && o.color ? { backgroundColor: o.color, borderColor: o.color } : null;
        const idleStyle = !active && o.color
          ? { backgroundColor: o.tint ?? "#FFFFFF", borderColor: o.borderColor ?? o.color }
          : null;
        const textColor = active ? "#FFFFFF" : o.color ?? S.text;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            testID={testIDPrefix ? `${testIDPrefix}-${o.value}` : undefined}
            style={[styles.chip, active && styles.chipActive, activeStyle, idleStyle]}
          >
            <AppText weight="600" size={12} color={textColor}>
              {o.label}
              {o.count !== undefined ? ` · ${o.count}` : ""}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <View style={styles.search}>
      <Feather name="search" size={16} color={S.muted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#9CA3AF"
        style={styles.searchInput}
        autoCapitalize="none"
        autoCorrect={false}
        testID="input-search"
      />
      {value ? (
        <Pressable onPress={() => onChange("")} hitSlop={8}>
          <Feather name="x" size={16} color={S.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  required,
  keyboardType,
  multiline,
  maxLength,
  editable = true,
  testID,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
  keyboardType?: KeyboardTypeOptions;
  multiline?: boolean;
  maxLength?: number;
  editable?: boolean;
  testID?: string;
  hint?: string;
}) {
  return (
    <View style={styles.fieldWrap}>
      <AppText weight="600" size={12} color={S.muted}>
        {label}
        {required ? <AppText size={12} color={S.red}> *</AppText> : null}
      </AppText>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#9CA3AF"
        keyboardType={keyboardType}
        multiline={multiline}
        maxLength={maxLength}
        editable={editable}
        testID={testID}
        style={[styles.input, multiline && styles.inputMulti, !editable && styles.inputDisabled]}
      />
      {hint ? (
        <AppText size={11} color={S.muted}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

/** Tap-to-open option picker (bottom sheet list). */
export function SelectField({
  label,
  value,
  options,
  onChange,
  required,
  placeholder = "Select",
  disabled,
  testID,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <View style={styles.fieldWrap}>
      {label ? (
        <AppText weight="600" size={12} color={S.muted}>
          {label}
          {required ? <AppText size={12} color={S.red}> *</AppText> : null}
        </AppText>
      ) : null}
      <Pressable
        onPress={() => !disabled && setOpen(true)}
        testID={testID}
        style={[styles.input, styles.selectBox, disabled && styles.inputDisabled]}
      >
        <AppText size={14} color={current ? S.text : "#9CA3AF"} numberOfLines={1} style={styles.flex}>
          {current?.label ?? placeholder}
        </AppText>
        <Feather name="chevron-down" size={16} color={S.muted} />
      </Pressable>
      <OptionSheet
        visible={open}
        title={label || placeholder}
        options={options}
        value={value}
        onClose={() => setOpen(false)}
        onPick={(v) => {
          onChange(v);
          setOpen(false);
        }}
      />
    </View>
  );
}

export function OptionSheet({
  visible,
  title,
  options,
  value,
  onClose,
  onPick,
}: {
  visible: boolean;
  title: string;
  options: { value: string; label: string }[];
  value?: string;
  onClose: () => void;
  onPick: (v: string) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 12 }]} onPress={() => {}}>
          <View style={styles.sheetHandle} />
          <AppText weight="700" size={16} color={S.text} style={styles.sheetTitle}>
            {title}
          </AppText>
          <ScrollView style={styles.sheetList}>
            {options.map((o) => (
              <Pressable key={o.value || "__empty"} onPress={() => onPick(o.value)} style={styles.optionRow}>
                <AppText size={14} color={S.text} style={styles.flex}>
                  {o.label}
                </AppText>
                {o.value === value ? <Feather name="check" size={16} color={S.green} /> : null}
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** Full-screen form modal with a header and scrollable body. */
export function FormModal({
  visible,
  title,
  onClose,
  children,
  footer,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <ThemeContext.Provider value={FORCE_LIGHT}>
        <KeyboardAvoidingView style={[styles.flex, { backgroundColor: S.bg }]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={[styles.topBar, { paddingTop: Math.max(insets.top, WEB_TOP) + 8 }]}>
            <AppText weight="700" size={18} color={S.text} style={styles.flex} numberOfLines={1}>
              {title}
            </AppText>
            <Pressable onPress={onClose} hitSlop={10} style={styles.iconBtn} testID="button-close-form">
              <Feather name="x" size={20} color={S.text} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.formBody} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? (
            <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, WEB_BOTTOM) + 10 }]}>{footer}</View>
          ) : null}
        </KeyboardAvoidingView>
      </ThemeContext.Provider>
    </Modal>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <AppText weight="700" size={13} color={S.greenDeep} style={styles.sectionTitle}>
      {children}
    </AppText>
  );
}

export function StatTile({ label, value, tone }: { label: string; value: string | number; tone?: "green" | "amber" | "red" }) {
  const color = tone === "amber" ? S.amber : tone === "red" ? S.red : tone === "green" ? S.green : S.text;
  return (
    <View style={styles.stat}>
      <AppText weight="700" size={17} color={color}>
        {String(value)}
      </AppText>
      <AppText size={11} color={S.muted} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

export function StatusPill({ label, color }: { label: string; color: string }) {
  return (
    <View style={[styles.pill, { backgroundColor: `${color}1A` }]}>
      <AppText weight="700" size={11} color={color}>
        {label}
      </AppText>
    </View>
  );
}

export function EmptyState({ icon = "inbox", title, body }: { icon?: FeatherName; title: string; body?: string }) {
  return (
    <View style={styles.empty}>
      <Feather name={icon} size={26} color={S.muted} />
      <AppText weight="700" size={15} color={S.text}>
        {title}
      </AppText>
      {body ? (
        <AppText size={13} color={S.muted} style={styles.center}>
          {body}
        </AppText>
      ) : null}
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <View style={styles.errorBox}>
      <Feather name="alert-circle" size={14} color="#B91C1C" />
      <AppText size={13} color="#B91C1C" style={styles.flex}>
        {children}
      </AppText>
    </View>
  );
}

export function Pager({ page, totalPages, onPage }: { page: number; totalPages: number; onPage: (p: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <View style={styles.pager}>
      <PrimaryButton small tone="light" label="Prev" icon="chevron-left" disabled={page <= 1} onPress={() => onPage(page - 1)} />
      <AppText size={13} color={S.muted}>
        Page {page} of {totalPages}
      </AppText>
      <PrimaryButton small tone="light" label="Next" disabled={page >= totalPages} onPress={() => onPage(page + 1)} />
    </View>
  );
}

export const crmStyles = StyleSheet.create({
  list: { padding: 14, gap: 10, paddingBottom: 40 + WEB_BOTTOM },
  rowCard: {
    backgroundColor: S.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: S.border,
    padding: 12,
    gap: 8,
  },
  rowTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  rowActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  statsRow: { flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingTop: 10 },
  filters: { gap: 8, paddingTop: 10 },
  padX: { paddingHorizontal: 14 },
  meta: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  twoCol: { flexDirection: "row", gap: 10 },
  col: { flex: 1 },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: "center" },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 10,
    backgroundColor: S.card,
    borderBottomWidth: 1,
    borderBottomColor: S.border,
  },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: S.bg },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 16,
    height: 44,
    borderRadius: 12,
  },
  btnSmall: { height: 32, paddingHorizontal: 10, borderRadius: 9 },
  chipRow: { gap: 8, paddingHorizontal: 14 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: S.card,
    borderWidth: 1,
    borderColor: S.border,
  },
  chipActive: { backgroundColor: S.green, borderColor: S.green },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 14,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 12,
    backgroundColor: S.card,
    borderWidth: 1,
    borderColor: S.border,
  },
  searchInput: { flex: 1, fontSize: 14, color: S.text, fontFamily: "Inter_400Regular" },
  fieldWrap: { gap: 5 },
  input: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: S.border,
    backgroundColor: S.card,
    paddingHorizontal: 12,
    fontSize: 14,
    color: S.text,
    fontFamily: "Inter_400Regular",
  },
  inputMulti: { minHeight: 84, paddingTop: 10, textAlignVertical: "top" },
  inputDisabled: { backgroundColor: "#F1F3F0", color: S.muted },
  selectBox: { flexDirection: "row", alignItems: "center", gap: 8 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: S.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
    maxHeight: "75%",
  },
  sheetHandle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: S.border, marginBottom: 8 },
  sheetTitle: { paddingHorizontal: 18, paddingBottom: 8 },
  sheetList: { paddingHorizontal: 6 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: S.border,
  },
  formBody: { padding: 16, gap: 14, paddingBottom: 40 },
  footer: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: S.card,
    borderTopWidth: 1,
    borderTopColor: S.border,
  },
  sectionTitle: { marginTop: 6, textTransform: "uppercase", letterSpacing: 0.6 },
  stat: {
    flex: 1,
    backgroundColor: S.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: S.border,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: "center",
    gap: 2,
  },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: "flex-start" },
  empty: { alignItems: "center", gap: 8, paddingVertical: 48, paddingHorizontal: 24 },
  errorBox: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-start",
    padding: 10,
    borderRadius: 10,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
  },
  pager: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 8 },
});
