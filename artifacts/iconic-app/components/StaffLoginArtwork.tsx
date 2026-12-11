import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import {
  ActivityIndicator as NativeActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRef, useState } from "react";

import { AppText } from "@/components/AppText";
import { AppleSsoButton } from "@/components/AppleSsoButton";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { useColors } from "@/hooks/useColors";

const ART_W = 941;
const ART_H = 1672;
const LIME = "#27F10A";

type Hotspot = {
  key: string;
  label: string;
  testID: string;
  rect: [number, number, number, number];
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
};

type Props = {
  identifier: string;
  password: string;
  whatsappMobile: string;
  otpCode: string;
  otpChallengeId: string | null;
  otpBusy: boolean;
  otpError: string | null;
  otpNotice: string | null;
  busy: boolean;
  ssoBusy: "google" | "apple" | null;
  error: string | null;
  onIdentifierChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onWhatsappMobileChange: (value: string) => void;
  onOtpCodeChange: (value: string) => void;
  onClearOtpChallenge: () => void;
  onLogin: () => void;
  onRequestOrVerifyOtp: () => void;
  onResendOtp: () => void;
  onGoogle: () => void;
  onApple: () => void;
  onBack: () => void;
  onMembershipLogin: () => void;
  onOtpErrorClear: () => void;
};

export function StaffLoginArtwork(props: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const passwordRef = useRef<TextInput>(null);
  const [otpSheetOpen, setOtpSheetOpen] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [focusedAction, setFocusedAction] = useState<string | null>(null);

  const topPadding = Math.max(insets.top, Platform.OS === "web" ? 40 : 12);
  const bottomPadding = Math.max(
    insets.bottom,
    Platform.OS === "web" ? 24 : 12,
  );
  const availableHeight = Math.max(1, height - topPadding - bottomPadding);
  const scale = Math.min(width / ART_W, availableHeight / ART_H);
  const artWidth = ART_W * scale;
  const artHeight = ART_H * scale;

  const openOtp = () => {
    props.onOtpErrorClear();
    setOtpSheetOpen(true);
  };

  const hotspots: Hotspot[] = [
    {
      key: "back",
      label: "Back to membership sign-in",
      testID: "staff-art-back",
      rect: [0.018, 0.008, 0.105, 0.058],
      onPress: props.onBack,
    },
    {
      key: "otp",
      label: "Login with WhatsApp OTP",
      testID: "staff-art-otp",
      rect: [0.098, 0.474, 0.902, 0.538],
      onPress: openOtp,
      disabled: props.ssoBusy !== null || props.busy,
    },
    {
      key: "google",
      label: "Continue with Google",
      testID: "staff-art-google",
      rect: [0.098, 0.584, 0.902, 0.647],
      onPress: props.onGoogle,
      loading: props.ssoBusy === "google",
      disabled: props.ssoBusy !== null || props.otpBusy || props.busy,
    },
    {
      key: "login",
      label: "Log in with username and password",
      testID: "staff-art-password-submit",
      rect: [0.1, 0.842, 0.9, 0.9],
      onPress: props.onLogin,
      loading: props.busy,
      disabled: props.otpBusy || props.ssoBusy !== null,
    },
  ];

  return (
    <View style={[styles.flex, { backgroundColor: "#020805" }]}>
      <KeyboardAwareScrollViewCompat
        style={styles.flex}
        contentContainerStyle={[
          styles.artViewport,
          {
            minHeight: height,
            paddingTop: topPadding,
            paddingBottom: bottomPadding,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <View style={[styles.artboard, { width: artWidth, height: artHeight }]}>
          <Image
            source={require("@/assets/images/staff-login-neon.webp")}
            style={[
              styles.artworkImage,
              { width: artWidth, height: artHeight },
            ]}
            resizeMode="stretch"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
          />

          <AppText accessibilityRole="header" style={styles.srOnly}>
            Iconic Fitness staff login. Access your dashboard and manage
            operations. Sign in with WhatsApp OTP, Google, or your username and
            password.
          </AppText>

          <TextInput
            testID="staff-art-username"
            accessibilityLabel="Username"
            accessibilityHint="Enter the username assigned by your administrator."
            value={props.identifier}
            onChangeText={props.onIdentifierChange}
            placeholder=" "
            placeholderTextColor="transparent"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="username"
            textContentType="username"
            keyboardType="email-address"
            returnKeyType="next"
            selectionColor={LIME}
            onSubmitEditing={() => passwordRef.current?.focus()}
            style={[
              styles.artInput,
              {
                left: artWidth * 0.23,
                top: artHeight * 0.682,
                width: artWidth * 0.57,
                height: artHeight * 0.06,
                fontSize: Math.max(13, 33 * scale),
                backgroundColor: props.identifier
                  ? "rgba(7,13,9,0.94)"
                  : "transparent",
                borderColor: props.identifier
                  ? "rgba(39,241,10,0.72)"
                  : "transparent",
              },
            ]}
          />

          <TextInput
            ref={passwordRef}
            testID="staff-art-password"
            accessibilityLabel="Password"
            accessibilityHint="Enter your staff account password."
            value={props.password}
            onChangeText={props.onPasswordChange}
            placeholder=" "
            placeholderTextColor="transparent"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="current-password"
            textContentType="password"
            secureTextEntry={!passwordVisible}
            returnKeyType="go"
            onSubmitEditing={props.onLogin}
            selectionColor={LIME}
            style={[
              styles.artInput,
              {
                left: artWidth * 0.23,
                top: artHeight * 0.758,
                width: artWidth * 0.57,
                height: artHeight * 0.06,
                fontSize: Math.max(13, 33 * scale),
                backgroundColor: props.password
                  ? "rgba(7,13,9,0.94)"
                  : "transparent",
                borderColor: props.password
                  ? "rgba(39,241,10,0.72)"
                  : "transparent",
              },
            ]}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={passwordVisible ? "Hide password" : "Show password"}
            accessibilityState={{ selected: passwordVisible }}
            testID="staff-art-password-visibility"
            onPress={() => setPasswordVisible((visible) => !visible)}
            style={({ pressed }) => [
              styles.overlayButton,
              {
                left: artWidth * 0.82,
                top: artHeight * 0.758,
                width: artWidth * 0.08,
                height: artHeight * 0.06,
                borderColor:
                  focusedAction === "password-visibility" || pressed
                    ? LIME
                    : "transparent",
              },
            ]}
            onFocus={() => setFocusedAction("password-visibility")}
            onBlur={() => setFocusedAction(null)}
          >
            {passwordVisible ? (
              <View style={styles.passwordEyeCover}>
                <Feather
                  name="eye"
                  size={Math.max(16, 38 * scale)}
                  color="#F4F7F2"
                />
              </View>
            ) : null}
          </Pressable>

          {hotspots.map((hotspot) => {
            const [left, top, right, bottom] = hotspot.rect;
            return (
              <Pressable
                key={hotspot.key}
                testID={hotspot.testID}
                accessibilityRole="button"
                accessibilityLabel={hotspot.label}
                accessibilityState={{
                  disabled: !!hotspot.disabled,
                  busy: !!hotspot.loading,
                }}
                disabled={hotspot.disabled}
                onPress={hotspot.onPress}
                onFocus={() => setFocusedAction(hotspot.key)}
                onBlur={() => setFocusedAction(null)}
                style={({ pressed }) => [
                  styles.overlayButton,
                  {
                    left: artWidth * left,
                    top: artHeight * top,
                    width: artWidth * (right - left),
                    height: artHeight * (bottom - top),
                    borderColor:
                      focusedAction === hotspot.key || pressed
                        ? LIME
                        : "transparent",
                    backgroundColor: pressed
                      ? "rgba(255,255,255,0.08)"
                      : "transparent",
                  },
                ]}
              >
                {hotspot.loading ? (
                  <NativeActivityIndicator color={LIME} />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </KeyboardAwareScrollViewCompat>

      {props.error ? (
        <View
          accessibilityRole="alert"
          style={[styles.errorBanner, { top: Math.max(insets.top, 12) + 8 }]}
        >
          <AppText size={13} color="#FFFFFF" style={styles.centerText}>
            {props.error}
          </AppText>
        </View>
      ) : null}

      <Modal
        visible={otpSheetOpen}
        transparent
        animationType="fade"
        statusBarTranslucent={Platform.OS === "android"}
        onRequestClose={() => setOtpSheetOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close WhatsApp sign-in"
            style={StyleSheet.absoluteFill}
            onPress={() => setOtpSheetOpen(false)}
          />
          <KeyboardAwareScrollViewCompat
            style={styles.flex}
            contentContainerStyle={[
              styles.modalViewport,
              {
                paddingTop: Math.max(insets.top, 20),
                paddingBottom: Math.max(insets.bottom, 20),
              },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View style={styles.otpSheet}>
              <LinearGradient
                colors={["rgba(39,241,10,0.11)", "rgba(255,255,255,0.025)"]}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.sheetHeader}>
                <View style={styles.sheetTitle}>
                  <AppText size={11} weight="700" color={colors.primary}>
                    SECURE STAFF ACCESS
                  </AppText>
                  <AppText size={21} weight="700">
                    Sign in with WhatsApp
                  </AppText>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close WhatsApp sign-in"
                  hitSlop={10}
                  onPress={() => setOtpSheetOpen(false)}
                  style={styles.closeButton}
                >
                  <Feather name="x" size={20} color={colors.foreground} />
                </Pressable>
              </View>
              <AppText size={13} color={colors.mutedForeground}>
                Enter the WhatsApp number saved on your active staff account.
              </AppText>

              <Field
                label="Registered WhatsApp mobile"
                value={props.whatsappMobile}
                onChangeText={props.onWhatsappMobileChange}
                placeholder="9876543210"
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                editable={!props.otpChallengeId && !props.otpBusy}
                testID="staff-whatsapp-mobile"
              />

              {props.otpChallengeId ? (
                <Field
                  label="Six-digit code"
                  value={props.otpCode}
                  onChangeText={props.onOtpCodeChange}
                  placeholder="Enter the code"
                  keyboardType="number-pad"
                  autoComplete="one-time-code"
                  textContentType="oneTimeCode"
                  maxLength={6}
                  editable={!props.otpBusy}
                  testID="staff-whatsapp-code"
                />
              ) : null}

              {props.otpNotice ? (
                <AppText size={12} color={colors.mutedForeground}>
                  {props.otpNotice}
                </AppText>
              ) : null}
              {props.otpError ? (
                <AppText
                  size={14}
                  weight="700"
                  color={colors.destructive}
                  accessibilityRole="alert"
                  testID="staff-whatsapp-error"
                >
                  {props.otpError}
                </AppText>
              ) : null}

              <Button
                label={
                  props.otpBusy
                    ? props.otpChallengeId
                      ? "Verifying…"
                      : "Sending code…"
                    : props.otpChallengeId
                      ? "Verify code and sign in"
                      : "Send WhatsApp code"
                }
                onPress={props.onRequestOrVerifyOtp}
                loading={props.otpBusy}
                disabled={
                  props.ssoBusy !== null || props.busy || props.otpBusy
                }
                size="lg"
                testID="staff-whatsapp-submit"
              />

              {props.otpChallengeId ? (
                <View style={styles.otpLinks}>
                  <Pressable
                    onPress={props.onClearOtpChallenge}
                    hitSlop={8}
                    accessibilityRole="button"
                    disabled={props.otpBusy}
                    testID="staff-whatsapp-change-number"
                  >
                    <AppText size={12} weight="600" color={colors.primary}>
                      Use a different number
                    </AppText>
                  </Pressable>
                  <Pressable
                    onPress={props.onResendOtp}
                    hitSlop={8}
                    accessibilityRole="button"
                    disabled={props.otpBusy}
                    testID="staff-whatsapp-resend"
                  >
                    <AppText size={12} weight="600" color={colors.primary}>
                      Resend code
                    </AppText>
                  </Pressable>
                </View>
              ) : null}

              {Platform.OS === "ios" ? (
                <>
                  <View style={styles.dividerRow}>
                    <View style={styles.dividerLine} />
                    <AppText size={12} color={colors.mutedForeground}>
                      or use Apple
                    </AppText>
                    <View style={styles.dividerLine} />
                  </View>
                  <AppleSsoButton
                    onPress={props.onApple}
                    loading={props.ssoBusy === "apple"}
                    disabled={
                      props.ssoBusy !== null || props.otpBusy || props.busy
                    }
                    tone="dark"
                  />
                </>
              ) : null}

              <Pressable
                onPress={props.onMembershipLogin}
                hitSlop={8}
                accessibilityRole="button"
                style={styles.membershipLink}
              >
                <AppText size={12} weight="600" color={colors.mutedForeground}>
                  Not staff? Go to membership sign-in
                </AppText>
              </Pressable>
            </View>
          </KeyboardAwareScrollViewCompat>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  artViewport: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 0,
  },
  artboard: {
    position: "relative",
    flexShrink: 0,
    overflow: "hidden",
  },
  artworkImage: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  artInput: {
    position: "absolute",
    zIndex: 1,
    paddingHorizontal: 0,
    paddingVertical: 0,
    borderWidth: 1,
    borderRadius: 999,
    color: "#F5FFF4",
    fontFamily: undefined,
    fontWeight: "500",
  },
  overlayButton: {
    position: "absolute",
    zIndex: 2,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderRadius: 999,
    overflow: "hidden",
  },
  passwordEyeCover: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
    backgroundColor: "rgba(20,24,20,0.98)",
  },
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    opacity: 0,
    overflow: "hidden",
  },
  errorBanner: {
    position: "absolute",
    left: 16,
    right: 16,
    alignSelf: "center",
    maxWidth: 440,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "rgba(150,30,30,0.94)",
  },
  centerText: { textAlign: "center" },
  modalBackdrop: {
    flex: 1,
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.76)",
  },
  modalViewport: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  otpSheet: {
    width: "100%",
    maxWidth: 440,
    alignSelf: "center",
    gap: 16,
    padding: 22,
    borderWidth: 1,
    borderColor: "rgba(39,241,10,0.48)",
    borderRadius: 26,
    overflow: "hidden",
    backgroundColor: "rgba(8,13,9,0.98)",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  sheetTitle: { flex: 1, gap: 4 },
  closeButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  otpLinks: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 20,
  },
  dividerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: "rgba(255,255,255,0.2)" },
  membershipLink: { alignItems: "center", paddingTop: 2 },
});
