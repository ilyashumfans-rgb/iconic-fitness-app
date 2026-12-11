import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";
import { saveFcProfile, type FcProfile } from "@/lib/fcSession";
import { franchiseFetch, saveFranchiseProfile, type FranchiseProfile } from "@/lib/franchiseSession";

const ORANGE = "#F97316";

type Role = "owner" | "consultant";

/**
 * Franchise sign-in for two admin-created account types: Franchise Owners (branch dashboard)
 * and Franchise Consultants (franchise-development pipeline dashboard).
 */
export default function FranchiseLoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<Role>("owner");
  const consultant = role === "consultant";

  const onLogin = useCallback(async () => {
    setError(null);
    if (!identifier.trim() || !password) {
      setError(consultant ? "Enter your username, email or mobile, and your password." : "Enter your username or email, and your password.");
      return;
    }
    setBusy(true);
    try {
      const res = await franchiseFetch(consultant ? "/fc/login" : "/franchise/login", {
        method: "POST",
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });
      const data = (await res.json().catch(() => null)) as ((FranchiseProfile | FcProfile) & { error?: string }) | null;
      if (!res.ok || !data) {
        setError(data?.error ?? "Invalid login details or password");
        return;
      }
      if (consultant) {
        await saveFcProfile(data as FcProfile);
        router.replace("/fc-home");
      } else {
        await saveFranchiseProfile(data as FranchiseProfile);
        router.replace("/franchise-home");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection.");
    } finally {
      setBusy(false);
    }
  }, [identifier, password, router, consultant]);

  return (
    <View style={styles.flex}>
      <Image
        source={require("@/assets/images/login-all-club-screen.jpg")}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
        blurRadius={18}
        accessible={false}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(5,6,8,0.72)" }]} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: Math.max(insets.top, 20) + 12, paddingBottom: Math.max(insets.bottom, 20) + 12 }]}
          keyboardShouldPersistTaps="handled"
        >
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(auth)/welcome"))}
            hitSlop={10}
            style={styles.back}
            accessibilityLabel="Back"
            testID="franchise-login-back"
          >
            <Feather name="arrow-left" size={20} color="#FFFFFF" />
          </Pressable>

          <View style={styles.brand}>
            <Image source={require("@/assets/images/iconic-logo.png")} style={styles.logo} resizeMode="contain" />
            <View style={styles.pill}>
              <Feather name={consultant ? "award" : "briefcase"} size={14} color="#FFFFFF" />
              <AppText weight="700" size={13} color="#FFFFFF">
                {consultant ? "Franchise Consultant" : "Franchise Owner"}
              </AppText>
            </View>
            <AppText weight="700" size={28} color="#FFFFFF" style={{ textAlign: "center" }}>
              Franchisee Login
            </AppText>
            <AppText size={14} color="#D1D5DB" style={{ textAlign: "center" }}>
              {consultant ? "Drive Franchise Growth. Build Successful Clubs. 💪" : "Your Club. Your Team. Our Support. 💪"}
            </AppText>
          </View>

          <View style={styles.card}>
            <View style={styles.roles} accessibilityRole="tablist">
              {([["owner", "Franchise Owner"], ["consultant", "Franchise Consultant"]] as const).map(([value, text]) => {
                const active = role === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => { setRole(value); setError(null); }}
                    style={[styles.roleBtn, active && styles.roleActive]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    testID={`franchise-role-${value}`}
                  >
                    <AppText weight="700" size={13} color={active ? "#FFFFFF" : "#D1D5DB"}>
                      {text}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <AppText weight="600" size={12} color="#9CA3AF">
              {consultant ? "USERNAME, EMAIL OR MOBILE" : "USERNAME OR EMAIL"}
            </AppText>
            <View style={styles.inputRow}>
              <Feather name="user" size={18} color={ORANGE} />
              <TextInput
                value={identifier}
                onChangeText={setIdentifier}
                placeholder={consultant ? "Enter username, email or mobile" : "Enter username or email"}
                placeholderTextColor="#6B7280"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                style={styles.input}
                testID="franchise-identifier"
              />
            </View>
            <AppText weight="600" size={12} color="#9CA3AF" style={{ marginTop: 6 }}>
              PASSWORD
            </AppText>
            <View style={styles.inputRow}>
              <Feather name="lock" size={18} color={ORANGE} />
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Enter password"
                placeholderTextColor="#6B7280"
                secureTextEntry={!show}
                autoCapitalize="none"
                style={styles.input}
                onSubmitEditing={() => void onLogin()}
                returnKeyType="go"
                testID="franchise-password"
              />
              <Pressable onPress={() => setShow((v) => !v)} hitSlop={8} accessibilityLabel={show ? "Hide password" : "Show password"}>
                <Feather name={show ? "eye-off" : "eye"} size={18} color="#9CA3AF" />
              </Pressable>
            </View>
            {error ? (
              <AppText size={13} color="#FCA5A5" testID="franchise-login-error">
                {error}
              </AppText>
            ) : null}
            <Pressable
              onPress={() => void onLogin()}
              disabled={busy}
              style={({ pressed }) => [styles.button, { opacity: pressed || busy ? 0.8 : 1 }]}
              testID="franchise-login-submit"
            >
              {busy ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <AppText weight="700" size={16} color="#FFFFFF">
                    Login to Dashboard
                  </AppText>
                  <Feather name="arrow-right" size={18} color="#FFFFFF" />
                </>
              )}
            </Pressable>
            <AppText size={12} color="#9CA3AF" style={{ textAlign: "center" }}>
              Login details are created by the Iconic Fitness admin team.
            </AppText>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: "#07090A" },
  scroll: { flexGrow: 1, paddingHorizontal: 22, gap: 22, maxWidth: 480, width: "100%", alignSelf: "center" },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" },
  brand: { alignItems: "center", gap: 10, marginTop: 8 },
  logo: { width: 150, height: 64 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: ORANGE, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20 },
  card: {
    marginTop: "auto",
    backgroundColor: "rgba(17,18,20,0.92)",
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "rgba(249,115,22,0.35)",
    padding: 18,
    gap: 8,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: "#2A2D31",
    backgroundColor: "#0D0F11",
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 52,
  },
  roles: { flexDirection: "row", backgroundColor: "#0D0F11", borderRadius: 14, padding: 4, gap: 4, marginBottom: 6, borderWidth: 1, borderColor: "#2A2D31" },
  roleBtn: { flex: 1, height: 40, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  roleActive: { backgroundColor: ORANGE },
  input: { flex: 1, color: "#FFFFFF", fontSize: 15, height: "100%" },
  button: {
    marginTop: 8,
    height: 54,
    borderRadius: 27,
    backgroundColor: ORANGE,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
});
