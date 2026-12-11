import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import * as ImagePicker from "expo-image-picker";
import { ActivityIndicator, Alert, Image, Linking, Platform, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Screen } from "@/components/Screen";
import { useColors } from "@/hooks/useColors";
import { ThemeContext } from "@/hooks/useTheme";
import { resolveImageUrl } from "@/lib/images";
import { prepareMobileImageForUpload } from "@/lib/imageUpload";
import { clearStaffProfile, staffFetch } from "@/lib/staffSession";

const STORAGE_PATH = /^\/(?:api\/)?storage\/db-images\/[a-zA-Z0-9-]+$/;
const UPLOAD_TIMEOUT_MS = 30_000;

class UploadAuthError extends Error {
  constructor(public status: number) {
    super("auth");
  }
}

/** Compress on device, then send raw bytes to the shared inline upload route using the staff cookie. */
async function uploadStaffImage(uri: string, kind: "avatar" | "photo", dims: { width?: number; height?: number }): Promise<string> {
  const prepared = await prepareMobileImageForUpload(uri, kind, dims);
  const blob = await (await fetch(prepared.uri)).blob();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  try {
    const res = await staffFetch("/storage/uploads/inline", {
      method: "POST",
      body: blob,
      signal: controller.signal,
      headers: { "Content-Type": "image/jpeg", "x-filename": kind === "avatar" ? "coach-photo.jpg" : "coach-cover.jpg" },
    });
    if (res.status === 401 || res.status === 403) throw new UploadAuthError(res.status);
    if (!res.ok) throw new Error(await readError(res, "Upload failed. Please try again."));
    const data = (await res.json().catch(() => null)) as { url?: unknown } | null;
    if (!data || typeof data.url !== "string" || !STORAGE_PATH.test(data.url)) {
      throw new Error("Upload finished but the server returned no usable image. Please try again.");
    }
    return data.url;
  } catch (e) {
    if (controller.signal.aborted) throw new Error("Upload timed out. Check your connection and try again.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function isValidProfile(p: unknown): p is CoachProfileData {
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  const sa = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
  return (
    typeof o.coverPhotoUrl === "string" && typeof o.photoUrl === "string" && typeof o.bio === "string" &&
    sa(o.qualifications) && sa(o.specialties) && sa(o.interests) &&
    Array.isArray(o.certificates) &&
    o.certificates.every((c) => !!c && typeof (c as Certificate).title === "string" && typeof (c as Certificate).url === "string")
  );
}

function previewUri(v: string): string | undefined {
  const t = v.trim();
  if (!t || urlError(t)) return undefined;
  return resolveImageUrl(t) ?? undefined;
}

const FORCE_DARK = {
  mode: "dark" as const,
  scheme: "dark" as const,
  setMode: () => {},
  toggle: () => {},
};

type Certificate = { title: string; url: string };
type CoachProfileData = {
  coverPhotoUrl: string;
  photoUrl: string;
  bio: string;
  qualifications: string[];
  specialties: string[];
  interests: string[];
  certificates: Certificate[];
};
type CoachProfileResponse = {
  id: string;
  staffId: number;
  name: string;
  gymId: number;
  branchName: string;
  profile: CoachProfileData;
};

const LIMITS = { bio: 5000, qualifications: 30, specialties: 20, interests: 20, certificates: 20 };
const ITEM_MAX = { qualifications: 200, specialties: 100, interests: 100 };

function strArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}
function normalize(p: Partial<CoachProfileData> | undefined): CoachProfileData {
  return {
    coverPhotoUrl: typeof p?.coverPhotoUrl === "string" ? p.coverPhotoUrl : "",
    photoUrl: typeof p?.photoUrl === "string" ? p.photoUrl : "",
    bio: typeof p?.bio === "string" ? p.bio : "",
    qualifications: strArr(p?.qualifications),
    specialties: strArr(p?.specialties),
    interests: strArr(p?.interests),
    certificates: Array.isArray(p?.certificates)
      ? p.certificates
          .filter((c): c is Certificate => !!c && typeof c.title === "string" && typeof c.url === "string")
          .map((c) => ({ title: c.title, url: c.url }))
      : [],
  };
}

/** Mirrors the server rule: blank, an uploaded storage path, or a credential-free HTTPS URL. */
function urlError(value: string, required = false): string | null {
  const v = value.trim();
  if (!v) return required ? "A certificate link is required." : null;
  if (v.length > 2000) return "Link is too long.";
  if (/^\/(?:api\/)?storage\/db-images\/[a-zA-Z0-9-]+$/.test(v)) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:") return "Use a secure link starting with https://";
    if (u.username || u.password) return "Links cannot contain login details.";
    return null;
  } catch {
    return "Enter a full link starting with https://";
  }
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown };
    const msg = typeof body.error === "string" ? body.error : typeof body.message === "string" ? body.message : null;
    return msg ?? fallback;
  } catch {
    return fallback;
  }
}

export default function StaffCoachProfileScreen() {
  return (
    <ThemeContext.Provider value={FORCE_DARK}>
      <CoachProfileContent />
    </ThemeContext.Provider>
  );
}

type Phase = "loading" | "ready" | "error" | "denied";

function CoachProfileContent() {
  const colors = useColors();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("loading");
  const [loadError, setLoadError] = useState("");
  const [meta, setMeta] = useState<Omit<CoachProfileResponse, "profile"> | null>(null);
  const [form, setForm] = useState<CoachProfileData>(normalize(undefined));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const handleAuth = useCallback(
    async (status: number): Promise<boolean> => {
      if (status === 401) {
        await clearStaffProfile();
        router.replace("/staff-login");
        return true;
      }
      if (status === 403) {
        setPhase("denied");
        return true;
      }
      return false;
    },
    [router],
  );

  const load = useCallback(async () => {
    setPhase("loading");
    setLoadError("");
    try {
      const res = await staffFetch("/staff/coach-profile");
      if (await handleAuth(res.status)) return;
      if (!res.ok) {
        setLoadError(await readError(res, "We couldn't load your coaching profile."));
        setPhase("error");
        return;
      }
      const data = (await res.json()) as CoachProfileResponse;
      const { profile, ...rest } = data;
      setMeta(rest);
      setForm(normalize(profile));
      setDirty(false);
      setPhase("ready");
    } catch {
      setLoadError("No connection. Check your network and try again.");
      setPhase("error");
    }
  }, [handleAuth]);

  useEffect(() => {
    void load();
  }, [load]);

  const update = (patch: Partial<CoachProfileData>) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
    setSaved(false);
    setSaveError("");
  };

  const errors = {
    cover: urlError(form.coverPhotoUrl),
    photo: urlError(form.photoUrl),
    bio: form.bio.trim().length > LIMITS.bio ? `Keep your bio under ${LIMITS.bio} characters.` : null,
    certs: form.certificates.map((c) => ({
      title: c.title.trim() ? (c.title.trim().length > 200 ? "Title is too long." : null) : "Add a certificate title.",
      url: urlError(c.url, true),
    })),
  };
  const hasErrors =
    !!errors.cover || !!errors.photo || !!errors.bio || errors.certs.some((c) => c.title || c.url);

  const onSave = async () => {
    setShowErrors(true);
    setSaved(false);
    if (hasErrors) {
      setSaveError("Fix the highlighted fields before saving.");
      return;
    }
    const clean = (list: string[], max: number) =>
      list.map((s) => s.trim()).filter(Boolean).map((s) => s.slice(0, max));
    const body: CoachProfileData = {
      coverPhotoUrl: form.coverPhotoUrl.trim(),
      photoUrl: form.photoUrl.trim(),
      bio: form.bio.trim(),
      qualifications: clean(form.qualifications, ITEM_MAX.qualifications),
      specialties: clean(form.specialties, ITEM_MAX.specialties),
      interests: clean(form.interests, ITEM_MAX.interests),
      certificates: form.certificates.map((c) => ({ title: c.title.trim(), url: c.url.trim() })),
    };
    setSaving(true);
    setSaveError("");
    try {
      const res = await staffFetch("/staff/coach-profile", { method: "PUT", body: JSON.stringify(body) });
      if (await handleAuth(res.status)) return;
      if (!res.ok) {
        setSaveError(await readError(res, "Saving failed. Your edits are still here — try again."));
        return;
      }
      const data = (await res.json().catch(() => null)) as Partial<CoachProfileResponse> | null;
      if (!data || !isValidProfile(data.profile)) {
        setSaveError("We couldn't confirm your profile was saved. Your edits are still here. Reload or try saving again.");
        return;
      }
      setForm(normalize(data.profile));
      setDirty(false);
      setShowErrors(false);
      setSaved(true);
    } catch {
      setSaveError("No connection. Your edits are still here — try again.");
    } finally {
      setSaving(false);
    }
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace("/staff-home"));

  const header = (
    <View style={styles.header}>
      <Pressable onPress={back} hitSlop={12} style={[styles.iconBtn, { borderColor: colors.border }]} testID="coach-profile-back">
        <Feather name="arrow-left" size={18} color={colors.foreground} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <AppText size={12} weight="700" color={colors.primary} style={styles.eyebrow}>
          ONLINE COACH
        </AppText>
        <AppText size={20} weight="700">My coaching profile</AppText>
      </View>
    </View>
  );

  if (phase === "loading") {
    return (
      <Screen>
        {header}
        {[180, 90, 140, 110].map((h, i) => (
          <View key={i} style={[styles.skeleton, { height: h, backgroundColor: colors.card, borderColor: colors.border }]} />
        ))}
      </Screen>
    );
  }

  if (phase === "denied" || phase === "error") {
    const denied = phase === "denied";
    return (
      <Screen>
        {header}
        <View style={[styles.card, styles.stateCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Feather name={denied ? "lock" : "wifi-off"} size={26} color={colors.primary} />
          <AppText weight="700" size={16}>{denied ? "Access removed" : "Couldn't load profile"}</AppText>
          <AppText size={13} color={colors.mutedForeground} style={{ textAlign: "center" }}>
            {denied
              ? "Your online coach permission is no longer active. Ask an admin if you think this is a mistake. Unsaved edits were not sent."
              : loadError}
          </AppText>
          {denied ? (
            <Button label="Back to studio" onPress={() => router.replace("/staff-home")} />
          ) : (
            <Button label="Try again" onPress={() => void load()} />
          )}
        </View>
      </Screen>
    );
  }

  const coverErr = showErrors ? errors.cover : null;
  const photoErr = showErrors ? errors.photo : null;

  return (
    <Screen>
      {header}

      {/* Preview */}
      <View style={[styles.preview, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={[styles.cover, { backgroundColor: "rgba(11,230,7,0.08)" }]}>
          {previewUri(form.coverPhotoUrl) ? (
            <Image source={{ uri: previewUri(form.coverPhotoUrl) }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <Feather name="image" size={22} color={colors.mutedForeground} />
          )}
        </View>
        <View style={styles.previewRow}>
          <View style={[styles.avatar, { backgroundColor: colors.background, borderColor: colors.card }]}>
            {previewUri(form.photoUrl) ? (
              <Image source={{ uri: previewUri(form.photoUrl) }} style={styles.avatarImg} />
            ) : (
              <Feather name="user" size={24} color={colors.mutedForeground} />
            )}
          </View>
          <View style={{ flex: 1, paddingTop: 30 }}>
            <AppText weight="700" size={16}>{meta?.name ?? ""}</AppText>
            <AppText size={12} color={colors.mutedForeground}>{meta?.branchName ?? ""}</AppText>
          </View>
        </View>
      </View>

      <Section title="Photos" note="Choose a photo from your library. Uploaded photos go live when you save the profile.">
        <PhotoPicker label="Profile photo" kind="avatar" value={form.photoUrl} error={photoErr}
          onChange={(v) => update({ photoUrl: v })} onAuth={(st) => void handleAuth(st)} testID="photo" />
        <PhotoPicker label="Cover photo" kind="photo" value={form.coverPhotoUrl} error={coverErr}
          onChange={(v) => update({ coverPhotoUrl: v })} onAuth={(st) => void handleAuth(st)} testID="cover" />
      </Section>

      <Section title="About you">
        <Field
          label="Bio"
          value={form.bio}
          onChangeText={(v) => update({ bio: v })}
          multiline
          placeholder="How you coach, who you help, what members can expect."
          style={{ minHeight: 120, textAlignVertical: "top" }}
          maxLength={LIMITS.bio}
          hint={`${form.bio.length}/${LIMITS.bio}`}
          testID="bio"
        />
      </Section>

      <ListSection title="Qualifications" placeholder="e.g. ACE Certified Personal Trainer"
        items={form.qualifications} max={LIMITS.qualifications} itemMax={ITEM_MAX.qualifications}
        onChange={(v) => update({ qualifications: v })} />
      <ListSection title="Specialties" placeholder="e.g. Strength & conditioning"
        items={form.specialties} max={LIMITS.specialties} itemMax={ITEM_MAX.specialties}
        onChange={(v) => update({ specialties: v })} />
      <ListSection title="Interests" placeholder="e.g. Trail running"
        items={form.interests} max={LIMITS.interests} itemMax={ITEM_MAX.interests}
        onChange={(v) => update({ interests: v })} />

      <Section title="Certificates" note="Each certificate needs a title and a secure HTTPS link to the document or image.">
        {form.certificates.length === 0 ? (
          <AppText size={13} color={colors.mutedForeground}>No certificates added.</AppText>
        ) : null}
        {form.certificates.map((c, i) => {
          const e = showErrors ? errors.certs[i] : undefined;
          const set = (patch: Partial<Certificate>) =>
            update({ certificates: form.certificates.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <View key={i} style={[styles.certBox, { borderColor: colors.border }]}>
              <View style={styles.rowBetween}>
                <AppText weight="700" size={13} color={colors.mutedForeground}>Certificate {i + 1}</AppText>
                <Pressable hitSlop={10} onPress={() => update({ certificates: form.certificates.filter((_, j) => j !== i) })}
                  testID={`cert-remove-${i}`}>
                  <Feather name="trash-2" size={16} color={colors.destructive} />
                </Pressable>
              </View>
              <Field label="Certificate title" value={c.title} maxLength={200} onChangeText={(v) => set({ title: v })} />
              {e?.title ? <ErrText text={e.title} /> : null}
              <Field label="Certificate link (HTTPS)" value={c.url} autoCapitalize="none" autoCorrect={false}
                keyboardType="url" placeholder="https://" onChangeText={(v) => set({ url: v })} />
              {e?.url ? <ErrText text={e.url} /> : null}
            </View>
          );
        })}
        {form.certificates.length < LIMITS.certificates ? (
          <AddBtn label="Add certificate" onPress={() => update({ certificates: [...form.certificates, { title: "", url: "" }] })} />
        ) : null}
      </Section>

      {saveError ? (
        <View style={[styles.banner, { borderColor: colors.destructive }]}>
          <Feather name="alert-circle" size={16} color={colors.destructive} />
          <AppText size={13} color={colors.destructive} style={{ flex: 1 }}>{saveError}</AppText>
        </View>
      ) : null}
      {saved && !dirty ? (
        <View style={[styles.banner, { borderColor: colors.primary }]}>
          <Feather name="check-circle" size={16} color={colors.primary} />
          <AppText size={13} color={colors.primary} style={{ flex: 1 }}>Your coaching profile has been saved.</AppText>
        </View>
      ) : null}

      <Button label={dirty ? "Save profile" : "Saved"} onPress={() => void onSave()} loading={saving}
        disabled={saving || !dirty} size="lg" />
    </Screen>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  const colors = useColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <AppText weight="700" size={15}>{title}</AppText>
      {note ? <AppText size={12} color={colors.mutedForeground}>{note}</AppText> : null}
      {children}
    </View>
  );
}

function ErrText({ text }: { text: string }) {
  const colors = useColors();
  return <AppText size={12} color={colors.destructive}>{text}</AppText>;
}

function AddBtn({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.addBtn, { borderColor: colors.primary, opacity: pressed ? 0.8 : 1 }]}>
      <Feather name="plus" size={16} color={colors.primary} />
      <AppText weight="700" size={14} color={colors.primary}>{label}</AppText>
    </Pressable>
  );
}

function notify(title: string, message: string) {
  if (Platform.OS === "web") {
    // eslint-disable-next-line no-alert
    window.alert(`${title}\n${message}`);
    return;
  }
  Alert.alert(title, message);
}

function PhotoPicker({ label, kind, value, error, onChange, onAuth, testID }: {
  label: string; kind: "avatar" | "photo"; value: string; error: string | null;
  onChange: (v: string) => void; onAuth: (status: number) => void; testID: string;
}) {
  const colors = useColors();
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const isUploaded = STORAGE_PATH.test(value.trim());
  const [showLink, setShowLink] = useState(!!value.trim() && !isUploaded);

  const choose = async () => {
    if (busy) return;
    setUploadError("");
    if (Platform.OS === "ios") {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        if (perm.canAskAgain) notify("Permission needed", "Allow photo access to choose a picture.");
        else
          Alert.alert("Permission needed", "Photo access was denied. Enable it in Settings to choose a picture.", [
            { text: "Not now", style: "cancel" },
            { text: "Open Settings", onPress: () => void Linking.openSettings() },
          ]);
        return;
      }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: kind === "avatar" ? [1, 1] : [16, 9],
      quality: 1,
    });
    const asset = result.canceled ? null : result.assets?.[0];
    if (!asset) return;
    setBusy(true);
    try {
      const url = await uploadStaffImage(asset.uri, kind, { width: asset.width, height: asset.height });
      onChange(url);
      setShowLink(false);
    } catch (e) {
      if (e instanceof UploadAuthError) {
        onAuth(e.status);
        return;
      }
      setUploadError(e instanceof Error && e.message ? e.message : "Upload failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.certBox, { borderColor: colors.border }]}>
      <View style={styles.rowBetween}>
        <AppText weight="700" size={13}>{label}</AppText>
        <AppText size={12} color={colors.mutedForeground}>
          {!value.trim() ? "None" : isUploaded ? "Uploaded" : "Link"}
        </AppText>
      </View>
      <View style={styles.listRow}>
        <Pressable onPress={() => void choose()} disabled={busy} testID={`${testID}-upload`}
          style={({ pressed }) => [styles.addBtn, styles.photoBtn, { borderColor: colors.primary, opacity: pressed || busy ? 0.7 : 1 }]}>
          {busy ? <ActivityIndicator size="small" color={colors.primary} /> : <Feather name="upload" size={16} color={colors.primary} />}
          <AppText weight="700" size={14} color={colors.primary}>
            {busy ? "Uploading..." : value.trim() ? "Replace photo" : "Choose photo"}
          </AppText>
        </Pressable>
        {value.trim() && !busy ? (
          <Pressable onPress={() => { onChange(""); setUploadError(""); }} hitSlop={8} testID={`${testID}-remove`}
            accessibilityLabel={`Remove ${label.toLowerCase()}`} style={[styles.iconBtn, { borderColor: colors.border }]}>
            <Feather name="trash-2" size={16} color={colors.destructive} />
          </Pressable>
        ) : null}
      </View>
      {uploadError ? <ErrText text={uploadError} /> : null}
      {showLink ? (
        <>
          <Field label={`${label} link (HTTPS image, optional)`} value={isUploaded ? "" : value} onChangeText={onChange}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://" maxLength={2000}
            testID={`${testID}-url`} />
          {error ? <ErrText text={error} /> : null}
        </>
      ) : (
        <>
          {error ? <ErrText text={error} /> : null}
          <Pressable onPress={() => setShowLink(true)} hitSlop={8} style={styles.inlineLink}>
            <Feather name="link" size={13} color={colors.mutedForeground} />
            <AppText size={12} color={colors.mutedForeground}>Use an HTTPS link instead</AppText>
          </Pressable>
        </>
      )}
    </View>
  );
}

function ListSection({ title, placeholder, items, max, itemMax, onChange }: {
  title: string; placeholder: string; items: string[]; max: number; itemMax: number; onChange: (v: string[]) => void;
}) {
  const colors = useColors();
  return (
    <Section title={title} note={`Up to ${max}. Empty rows are dropped on save.`}>
      {items.length === 0 ? <AppText size={13} color={colors.mutedForeground}>None added.</AppText> : null}
      {items.map((item, i) => (
        <View key={i} style={styles.listRow}>
          <View style={{ flex: 1 }}>
            <Field value={item} placeholder={placeholder} maxLength={itemMax}
              accessibilityLabel={`${title} ${i + 1}`}
              onChangeText={(v) => onChange(items.map((x, j) => (j === i ? v : x)))} />
          </View>
          <Pressable hitSlop={10} onPress={() => onChange(items.filter((_, j) => j !== i))}
            accessibilityLabel={`Remove ${title} ${i + 1}`} style={[styles.iconBtn, { borderColor: colors.border }]}>
            <Feather name="x" size={16} color={colors.mutedForeground} />
          </Pressable>
        </View>
      ))}
      {items.length < max ? <AddBtn label={`Add ${title.toLowerCase().replace(/s$/, "").replace(/ie$/, "y")}`} onPress={() => onChange([...items, ""])} /> : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  eyebrow: { letterSpacing: 3 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 10, marginBottom: 14 },
  stateCard: { alignItems: "center", paddingVertical: 28 },
  skeleton: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, marginBottom: 14, opacity: 0.6 },
  preview: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden", marginBottom: 14, paddingBottom: 16 },
  cover: { height: 120, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  previewRow: { flexDirection: "row", gap: 12, paddingHorizontal: 16, marginTop: -32 },
  avatar: { width: 68, height: 68, borderRadius: 34, borderWidth: 3, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  avatarImg: { width: "100%", height: "100%" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  listRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  certBox: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 12, gap: 8 },
  addBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1.5, borderStyle: "dashed", borderRadius: 14, paddingVertical: 11 },
  photoBtn: { flex: 1, borderStyle: "solid" },
  inlineLink: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start" },
  banner: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
});
