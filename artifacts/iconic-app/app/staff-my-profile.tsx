import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { CrmScreen, crmStyles, ErrorText, Field, PrimaryButton, SectionTitle } from "@/components/staff-crm/ui";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";
import { initials } from "@/components/staff-dashboard/studio";
import { clearStaffProfile, staffFetch } from "@/lib/staffSession";

type Profile = {
  id: number;
  name: string;
  email: string;
  username: string | null;
  employeeCode: string | null;
  staffCategory: string | null;
  whatsappMobile: string | null;
  gymName: string | null;
  department: string;
  designation: string;
  dateOfBirth: string | null;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  joiningDate: string | null;
};

const titleCase = (v: string) => v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default function StaffMyProfileScreen() {
  const router = useRouter();
  const p = useStaffJson<Profile>("/staff/self/profile");
  const [form, setForm] = useState({ whatsappMobile: "", dateOfBirth: "", address: "", emergencyContactName: "", emergencyContactPhone: "" });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (!p.data) return;
    setForm({
      whatsappMobile: p.data.whatsappMobile ?? "",
      dateOfBirth: p.data.dateOfBirth ?? "",
      address: p.data.address,
      emergencyContactName: p.data.emergencyContactName,
      emergencyContactPhone: p.data.emergencyContactPhone,
    });
  }, [p.data]);

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setMsg("");
    setError("");
    const mobile = form.whatsappMobile.replace(/\D/g, "");
    if (mobile && mobile.length !== 10) return setError("Mobile number must be 10 digits.");
    if (form.dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(form.dateOfBirth)) return setError("Date of birth must be YYYY-MM-DD.");
    setSaving(true);
    try {
      const res = await staffFetch("/staff/self/profile", { method: "PUT", body: JSON.stringify({ ...form, whatsappMobile: mobile }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) setError(body.error ?? "Could not save your profile.");
      else {
        setMsg("Profile saved.");
        void p.reload();
      }
    } catch {
      setError("Network problem — please try again.");
    } finally {
      setSaving(false);
    }
  };

  const logout = async () => {
    setLoggingOut(true);
    try {
      await staffFetch("/staff/logout", { method: "POST" }).catch(() => null);
    } finally {
      await clearStaffProfile();
      setLoggingOut(false);
      router.replace("/(auth)/welcome");
    }
  };

  const d = p.data;
  return (
    <CrmScreen title="My Profile">
      <ScrollView contentContainerStyle={crmStyles.list} keyboardShouldPersistTaps="handled">
        {p.error ? <ErrorText>{p.error}</ErrorText> : null}
        {!d ? (
          <ActivityIndicator color={S.green} />
        ) : (
          <>
            <View style={[crmStyles.rowCard, styles.idCard]}>
              <View style={styles.avatar}>
                <AppText weight="700" size={22} color={S.greenDeep}>
                  {initials(d.name)}
                </AppText>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText weight="700" size={18} color={S.text}>
                  {d.name}
                </AppText>
                <AppText size={12.5} color={S.muted}>
                  {d.designation || (d.staffCategory ? titleCase(d.staffCategory) : "Studio team")}
                  {d.department ? ` · ${d.department}` : ""}
                </AppText>
                <AppText size={12.5} color={S.muted}>
                  {d.gymName ?? "No branch assigned"}
                </AppText>
              </View>
            </View>
            <View style={crmStyles.rowCard}>
              <Info label="Email" value={d.email} />
              {d.username ? <Info label="Username" value={d.username} /> : null}
              {d.employeeCode ? <Info label="Employee code" value={d.employeeCode} /> : null}
              {d.joiningDate ? <Info label="Joining date" value={d.joiningDate} /> : null}
            </View>

            <SectionTitle>Personal details</SectionTitle>
            <View style={crmStyles.rowCard}>
              <Field label="Mobile (WhatsApp)" value={form.whatsappMobile} onChange={set("whatsappMobile")} keyboardType="phone-pad" maxLength={10} testID="profile-mobile" />
              <Field label="Date of birth" value={form.dateOfBirth} onChange={set("dateOfBirth")} placeholder="YYYY-MM-DD" maxLength={10} testID="profile-dob" />
              <Field label="Address" value={form.address} onChange={set("address")} multiline maxLength={1200} testID="profile-address" />
              <Field label="Emergency contact name" value={form.emergencyContactName} onChange={set("emergencyContactName")} maxLength={120} testID="profile-ec-name" />
              <Field label="Emergency contact phone" value={form.emergencyContactPhone} onChange={set("emergencyContactPhone")} keyboardType="phone-pad" maxLength={32} testID="profile-ec-phone" />
              {error ? <ErrorText>{error}</ErrorText> : null}
              {msg ? (
                <AppText size={13} weight="600" color={S.success}>
                  {msg}
                </AppText>
              ) : null}
              <PrimaryButton label="Save profile" icon="save" onPress={save} busy={saving} testID="profile-save" />
            </View>
          </>
        )}
        <Pressable onPress={logout} disabled={loggingOut} style={[styles.logout, { opacity: loggingOut ? 0.6 : 1 }]} testID="staff-logout">
          {loggingOut ? <ActivityIndicator color={S.red} /> : <Feather name="log-out" size={16} color={S.red} />}
          <AppText weight="700" size={14} color={S.red}>
            Log out of studio
          </AppText>
        </Pressable>
      </ScrollView>
    </CrmScreen>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.info}>
      <AppText size={12.5} color={S.muted}>
        {label}
      </AppText>
      <AppText weight="600" size={13.5} color={S.text} numberOfLines={1} style={{ flexShrink: 1 }}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  idCard: { flexDirection: "row", alignItems: "center", gap: 14 },
  avatar: { width: 60, height: 60, borderRadius: 30, backgroundColor: S.greenSoft, borderWidth: 2, borderColor: S.green, alignItems: "center", justifyContent: "center" },
  info: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  logout: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#FCA5A5",
    backgroundColor: "#FFFFFF",
    paddingVertical: 13,
    marginTop: 6,
  },
});
