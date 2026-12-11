import { Feather } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Switch, View } from "react-native";

import { AppText } from "@/components/AppText";
import { S } from "@/components/staff-dashboard/shared";
import { resolveImageUrl } from "@/lib/images";
import { prepareMobileImageForUpload } from "@/lib/imageUpload";
import {
  expiryFor,
  fmtDay,
  istDay,
  membersApi,
  PAYMENT_MODES,
  type BillInput,
  type BillResult,
  type EmployeeDiscount,
  type MemberProfile,
  type MembershipPackage,
  type PaymentMode,
  type StaffMe,
} from "@/lib/staffCrm";
import { staffFetch } from "@/lib/staffSession";

import { ChipRow, crmStyles, ErrorText, Field, FormModal, notify, PrimaryButton, SectionTitle, SelectField } from "./ui";

const LEAD_SOURCES = ["Walk-in", "Referral", "Website", "Google", "Instagram", "Facebook", "WhatsApp", "Phone Enquiry", "Corporate", "Existing Member", "Other"];
const STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh",
  "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
];
const RELATIONSHIPS = ["Spouse", "Parent", "Sibling", "Child", "Friend", "Relative", "Other"];
const GST_RATE = 5;
const STORAGE_PATH = /^\/(?:api\/)?storage\/db-images\/[a-zA-Z0-9-]+$/;

const emptyProfile = (): MemberProfile => ({
  name: "", countryCode: "+91", mobile: "", email: "", gender: "", dateOfBirth: "", age: "", address: "", locality: "",
  emergencyName: "", emergencyCountryCode: "+91", emergencyNumber: "", emergencyRelationship: "", leadSource: "",
  salesRep: "Iconic Fitness", memberManager: "", generalTrainer: "", personalTrainer: "", attendanceId: "", rfIdCard: "",
  clubId: "", gstNo: "", country: "India", state: "Karnataka", occupation: "", employer: "", industry: "", designation: "",
  workEmail: "", workPhone: "", workAddress: "", heightCm: "", weightKg: "", fitnessGoal: "", experienceLevel: "",
  activityLevel: "", medicalConditions: "", movementLimitations: "", fitnessNotes: "", sms: true, mail: true,
  pushNotification: true, whatsapp: true, photoUrl: "", mailerList: "", injuries: [],
});

type Line = { key: number; packageId: number; startDate: string; quantity: string; feeInr: string; discountValue: string; discountType: "percent" | "flat" };
type PayRow = { key: number; mode: PaymentMode | ""; amount: string };
const num = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const inr = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Same calculation as the web bill step (server totals are authoritative). */
function totalsFor(lines: Line[], pays: PayRow[], employee: EmployeeDiscount | null) {
  let subtotal = 0;
  let tax = 0;
  let discount = 0;
  const lineDiscounts: number[] = [];
  const baseOf = (l: Line) => num(l.feeInr) * Math.max(1, Math.floor(num(l.quantity)) || 1);
  const gross = lines.reduce((s, l) => s + baseOf(l), 0);
  for (const l of lines) {
    const base = baseOf(l);
    const type = employee ? employee.discountType : l.discountType;
    const value = employee ? employee.discountValue : num(l.discountValue);
    const d = Math.min(
      base,
      type === "percent" ? (base * Math.min(value, 100)) / 100 : employee ? (gross > 0 ? (Math.min(value, gross) * base) / gross : 0) : value,
    );
    const net = base - d;
    const lineTax = net - net / (1 + GST_RATE / 100);
    subtotal += net - lineTax;
    tax += lineTax;
    discount += d;
    lineDiscounts.push(d);
  }
  const total = Math.round(Math.round((subtotal + tax) * 100) / 100);
  const paid = pays.reduce((s, p) => s + num(p.amount), 0);
  return { subtotal, tax, discount, lineDiscounts, total, paid, pending: Math.max(0, total - paid) };
}

async function uploadMemberPhoto(uri: string, dims: { width?: number; height?: number }): Promise<string> {
  const prepared = await prepareMobileImageForUpload(uri, "avatar", dims);
  const blob = await (await fetch(prepared.uri)).blob();
  const res = await staffFetch("/storage/uploads/inline", {
    method: "POST",
    body: blob,
    headers: { "Content-Type": "image/jpeg", "x-filename": "member-photo.jpg" },
  });
  const data = (await res.json().catch(() => null)) as { url?: unknown; error?: string } | null;
  if (!res.ok) throw new Error(data?.error || "Upload failed. Please try again.");
  if (!data || typeof data.url !== "string" || !STORAGE_PATH.test(data.url)) throw new Error("Upload finished but no image was returned.");
  return data.url;
}

export function AddMemberModal({
  visible,
  onClose,
  onSaved,
  me,
  prefill,
}: {
  visible: boolean;
  onClose: () => void;
  onSaved: (r: BillResult) => void;
  me: StaffMe | null;
  prefill?: { mobile?: string; name?: string; email?: string } | null;
}) {
  const gymId = me?.gymId ?? null;
  const canEditPersonal = !!me?.permissions.includes("member.personal_info.edit");
  const [step, setStep] = useState<"details" | "bill">("details");
  const [profile, setProfile] = useState<MemberProfile>(emptyProfile);
  const [savedExists, setSavedExists] = useState(false);
  const [lookupMsg, setLookupMsg] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [packages, setPackages] = useState<MembershipPackage[]>([]);
  const [team, setTeam] = useState<string[]>([]);
  const [trainers, setTrainers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const lookupRef = useRef(0);
  const lastLookup = useRef("");

  // Bill step state
  const today = istDay();
  const [defaultPkg, setDefaultPkg] = useState<number>(0);
  const [defaultStart, setDefaultStart] = useState(today);
  const [billType, setBillType] = useState<BillInput["billType"]>("service");
  const [lines, setLines] = useState<Line[]>([]);
  const [pays, setPays] = useState<PayRow[]>([{ key: 1, mode: "", amount: "" }]);
  const [discountReason, setDiscountReason] = useState("");
  const [customerNotes, setCustomerNotes] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [empOn, setEmpOn] = useState(false);
  const [empCode, setEmpCode] = useState("");
  const [employee, setEmployee] = useState<EmployeeDiscount | null>(null);
  const [empBusy, setEmpBusy] = useState(false);
  const [empErr, setEmpErr] = useState("");

  const set = <K extends keyof MemberProfile>(k: K, v: MemberProfile[K]) => setProfile((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    if (!visible) return;
    const p = emptyProfile();
    if (me?.name) p.salesRep = me.name;
    if (prefill?.name) p.name = prefill.name;
    if (prefill?.email) p.email = prefill.email;
    if (prefill?.mobile) p.mobile = prefill.mobile.replace(/\D/g, "").slice(-10);
    setProfile(p);
    setStep("details");
    setSavedExists(false);
    setLookupMsg("");
    setError(null);
    setDefaultPkg(0);
    setDefaultStart(istDay());
    lastLookup.current = "";
    if (!gymId) return;
    void Promise.allSettled([membersApi.packages(gymId), membersApi.options()]).then(([pk, op]) => {
      if (pk.status === "fulfilled") setPackages(pk.value);
      if (op.status === "fulfilled") {
        setTeam(op.value.team);
        setTrainers(op.value.trainers);
      }
    });
    if (p.mobile.length === 10) void lookup(p.mobile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const lookup = async (mobile: string) => {
    if (mobile.length !== 10 || lastLookup.current === mobile) return;
    lastLookup.current = mobile;
    const id = ++lookupRef.current;
    setLookingUp(true);
    setLookupMsg("");
    try {
      const [saved, enq] = await Promise.allSettled([membersApi.getProfile(mobile), membersApi.enquiryMatch(mobile)]);
      if (id !== lookupRef.current) return;
      const savedProfile = saved.status === "fulfilled" ? saved.value.profile : null;
      const match = enq.status === "fulfilled" ? enq.value.match : null;
      setSavedExists(!!savedProfile);
      if (!savedProfile && !match) {
        setLookupMsg(saved.status === "rejected" || enq.status === "rejected" ? "Could not check all records." : "New member — no saved profile or enquiry for this number.");
        return;
      }
      const fromEnq: Partial<MemberProfile> = match
        ? {
            ...(match.name ? { name: match.name } : {}),
            ...(match.email ? { email: match.email } : {}),
            ...(match.gender ? { gender: match.gender.charAt(0).toUpperCase() + match.gender.slice(1).toLowerCase() } : {}),
            ...(match.countryCode ? { countryCode: match.countryCode } : {}),
            ...(match.locality ? { locality: match.locality } : {}),
          }
        : {};
      const { serviceCard, ...savedRest } = savedProfile ?? {};
      const savedFilled = Object.fromEntries(Object.entries(savedRest).filter(([, v]) => v !== "" && v !== null && v !== undefined)) as Partial<MemberProfile>;
      setProfile((cur) => ({ ...cur, ...fromEnq, ...savedFilled, salesRep: me?.name || cur.salesRep, mobile }));
      if (serviceCard?.packageId) setDefaultPkg(serviceCard.packageId);
      if (serviceCard?.startDate && serviceCard.startDate >= istDay()) setDefaultStart(serviceCard.startDate);
      setLookupMsg(savedProfile && match ? "Saved profile and matching enquiry loaded." : savedProfile ? "Saved profile loaded. Review the details." : "Matching enquiry found. Details loaded.");
    } finally {
      if (id === lookupRef.current) setLookingUp(false);
    }
  };

  const pickPhoto = async (camera: boolean) => {
    if (photoBusy) return;
    if (savedExists && !canEditPersonal && profile.photoUrl) return;
    if (camera && Platform.OS !== "web") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return notify("Permission needed", "Allow camera access to capture the member photo.");
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 1 };
    const result = camera && Platform.OS !== "web" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    const asset = result.canceled ? null : result.assets?.[0];
    if (!asset) return;
    setPhotoBusy(true);
    try {
      set("photoUrl", await uploadMemberPhoto(asset.uri, { width: asset.width, height: asset.height }));
    } catch (e) {
      notify("Upload failed", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const lineFor = (key: number, pkg: MembershipPackage | undefined, startDate: string): Line => ({
    key,
    packageId: pkg?.id ?? 0,
    startDate,
    quantity: "1",
    feeInr: pkg ? String(pkg.amountInr) : "",
    discountValue: "",
    discountType: "percent",
  });

  const toBill = () => {
    const mobile = profile.mobile.replace(/\D/g, "");
    const email = profile.email.trim();
    const missing = [
      profile.name.trim().length < 2 && "full name",
      mobile.length !== 10 && "10-digit mobile",
      !email && "email",
      !profile.gender && "gender",
      !profile.leadSource.trim() && "lead source",
      !profile.country.trim() && "country",
      !profile.state.trim() && "state",
    ].filter(Boolean);
    if (missing.length) return setError(`Please fill in: ${missing.join(", ")}.`);
    if (!profile.photoUrl) return setError("Member photo is required. Upload or capture an image.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("Enter a valid email address.");
    setError(null);
    const pkg = packages.find((p) => p.id === defaultPkg) ?? packages[0];
    setLines([lineFor(1, pkg, defaultStart < today ? today : defaultStart)]);
    setPays([{ key: 1, mode: "", amount: "" }]);
    setBillType("service");
    setDiscountReason("");
    setCustomerNotes("");
    setInternalNotes("");
    setEmpOn(false);
    setEmpCode("");
    setEmployee(null);
    setEmpErr("");
    setStep("bill");
  };

  const totals = useMemo(() => totalsFor(lines, pays, employee), [lines, pays, employee]);
  const patchLine = (key: number, patch: Partial<Line>) => setLines((cur) => cur.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const patchPay = (key: number, patch: Partial<PayRow>) => setPays((cur) => cur.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const applyEmp = async () => {
    const code = empCode.trim();
    if (!code) return setEmpErr("Enter the employee discount code.");
    setEmpBusy(true);
    setEmpErr("");
    try {
      setEmployee(await membersApi.employeeDiscount(code));
    } catch (e) {
      setEmployee(null);
      setEmpErr(e instanceof Error ? e.message : "This employee discount code is not valid.");
    } finally {
      setEmpBusy(false);
    }
  };

  const saveBill = async () => {
    if (saving || !gymId) return;
    setError(null);
    if (!lines.length) return setError("Add at least one plan.");
    if (lines.some((l) => !l.packageId)) return setError("Choose a plan for every line.");
    if (lines.some((l) => !/^\d{4}-\d{2}-\d{2}$/.test(l.startDate))) return setError("Enter a start date (YYYY-MM-DD) for every line.");
    if (lines.some((l) => l.startDate < today)) return setError("Membership start dates cannot be in the past.");
    const filled = pays.filter((p) => p.mode || num(p.amount) > 0);
    if (filled.some((p) => !p.mode || num(p.amount) <= 0)) return setError("Each payment needs a mode and an amount.");
    if (totals.paid > totals.total) return setError("Payments cannot be more than the total due.");
    if (empOn && !employee) return setError("Apply a valid employee discount code, or turn off Employee discount.");
    if (totals.discount > 0 && !employee && !discountReason.trim()) return setError("Enter a discount reason.");
    for (const [i, l] of lines.entries()) {
      const pkg = packages.find((p) => p.id === l.packageId);
      if (!pkg) continue;
      const q = Math.max(1, Math.floor(num(l.quantity)) || 1);
      const unitNet = (num(l.feeInr) * q - (totals.lineDiscounts[i] ?? 0)) / q;
      if (pkg.minPriceInr != null && unitNet + 0.005 < pkg.minPriceInr)
        return setError(`Minimum amount is exhausted for ${pkg.name}. The price cannot go below ₹${pkg.minPriceInr.toLocaleString("en-IN")}.`);
      if (pkg.maxPriceInr != null && num(l.feeInr) > pkg.maxPriceInr + 0.005)
        return setError(`Maximum price for ${pkg.name} is ₹${pkg.maxPriceInr.toLocaleString("en-IN")}. Lower the service fee.`);
    }
    const mobile = profile.mobile.replace(/\D/g, "");
    const items = lines.map((l) => {
      const pkg = packages.find((p) => p.id === l.packageId)!;
      return {
        packageId: pkg.id,
        description: pkg.name,
        serviceName: pkg.serviceName,
        duration: pkg.duration,
        startDate: l.startDate,
        expiryDate: expiryFor(l.startDate, pkg.duration),
        sessions: pkg.sessions ?? null,
        quantity: Math.max(1, Math.floor(num(l.quantity)) || 1),
        feeInr: num(l.feeInr),
        discountValue: num(l.discountValue),
        discountType: l.discountType,
        taxRate: GST_RATE,
      };
    });
    const bill: BillInput = {
      billType,
      invoiceDate: today,
      salesRep: profile.salesRep,
      memberName: profile.name.trim(),
      mobile,
      taxInclusive: true,
      items,
      payments: filled.map((p) => ({ mode: p.mode as PaymentMode, amountInr: num(p.amount) })),
      discountReason: discountReason.trim(),
      customerNotes: customerNotes.trim(),
      internalNotes: internalNotes.trim(),
      employeeDiscountCode: employee?.code ?? "",
    };
    const first = items[0]!;
    setSaving(true);
    let profileSaved = false;
    try {
      if (!savedExists || canEditPersonal) {
        await membersApi.saveProfile(mobile, {
          ...profile,
          mobile,
          email: profile.email.trim(),
          workEmail: profile.workEmail.trim(),
          salesRep: bill.salesRep || profile.salesRep,
          serviceCard: {
            packageId: first.packageId,
            packageName: first.description,
            serviceName: first.serviceName,
            amountInr: first.feeInr,
            duration: first.duration,
            startDate: first.startDate,
          },
        });
        profileSaved = true;
      }
      const result = await membersApi.saveBill(bill);
      onSaved(result);
    } catch (e) {
      const m = e instanceof Error ? e.message : "Please try again.";
      setError(profileSaved ? `The profile was saved, but the bill could not be saved: ${m}` : `Could not save the member: ${m}`);
    } finally {
      setSaving(false);
    }
  };

  const locked = savedExists && !canEditPersonal;
  const pkgOptions = packages.map((p) => ({ value: String(p.id), label: `${p.name} · ₹${p.amountInr.toLocaleString("en-IN")}` }));

  return (
    <FormModal
      visible={visible}
      title={step === "details" ? "Add membership" : "Bill"}
      onClose={() => !saving && onClose()}
      footer={
        step === "details" ? (
          <>
            <View style={crmStyles.col}>
              <PrimaryButton tone="light" label="Cancel" onPress={onClose} />
            </View>
            <View style={crmStyles.col}>
              <PrimaryButton label="Continue to bill" icon="arrow-right" disabled={!gymId || photoBusy} onPress={toBill} testID="button-member-continue" />
            </View>
          </>
        ) : (
          <>
            <View style={crmStyles.col}>
              <PrimaryButton tone="light" label="Back" icon="arrow-left" disabled={saving} onPress={() => { setError(null); setStep("details"); }} />
            </View>
            <View style={crmStyles.col}>
              <PrimaryButton label={`Save · ${inr(totals.total)}`} icon="check" busy={saving} onPress={() => void saveBill()} testID="button-save-bill" />
            </View>
          </>
        )
      }
    >
      {!gymId ? (
        <ErrorText>An admin must assign a branch before you can add a member.</ErrorText>
      ) : step === "details" ? (
        <>
          <AppText size={13} color={S.muted}>
            Branch: {me?.gymName?.trim()} · Sales rep: {profile.salesRep}
          </AppText>
          <Field
            label="Mobile"
            required
            value={profile.mobile}
            onChange={(v) => {
              const d = v.replace(/\D/g, "").slice(0, 10);
              set("mobile", d);
              if (d.length === 10) void lookup(d);
            }}
            keyboardType="number-pad"
            maxLength={10}
            testID="input-member-mobile"
            hint={lookingUp ? "Checking saved profiles and enquiries…" : lookupMsg || "Enter the mobile first to load saved details."}
          />
          {locked ? (
            <AppText size={12} color={S.amber}>
              This member already has a saved profile. You can bill them; personal details stay as saved.
            </AppText>
          ) : null}

          <SectionTitle>Photo *</SectionTitle>
          <View style={styles.photoRow}>
            <View style={styles.photo}>
              {photoBusy ? (
                <ActivityIndicator color={S.green} />
              ) : profile.photoUrl ? (
                <Image source={{ uri: resolveImageUrl(profile.photoUrl) ?? undefined }} style={styles.photoImg} />
              ) : (
                <Feather name="user" size={30} color={S.muted} />
              )}
            </View>
            <View style={{ flex: 1, gap: 8 }}>
              <PrimaryButton small tone="light" icon="image" label="Upload image" disabled={photoBusy || (locked && !!profile.photoUrl)} onPress={() => void pickPhoto(false)} testID="button-member-photo-upload" />
              {Platform.OS !== "web" ? (
                <PrimaryButton small tone="light" icon="camera" label="Capture image" disabled={photoBusy || (locked && !!profile.photoUrl)} onPress={() => void pickPhoto(true)} />
              ) : null}
            </View>
          </View>

          <SectionTitle>Personal</SectionTitle>
          <Field label="Full name" required value={profile.name} onChange={(v) => set("name", v)} maxLength={120} testID="input-member-name" />
          <Field label="Email" required value={profile.email} onChange={(v) => set("email", v)} keyboardType="email-address" maxLength={254} />
          <View style={{ gap: 6 }}>
            <AppText weight="600" size={12} color={S.muted}>
              Gender <AppText size={12} color={S.red}>*</AppText>
            </AppText>
            <ChipRow
              value={profile.gender || "none"}
              onChange={(v) => set("gender", v)}
              options={[
                { value: "Male", label: "Male" },
                { value: "Female", label: "Female" },
              ]}
            />
          </View>
          <View style={crmStyles.twoCol}>
            <View style={crmStyles.col}>
              <Field label="Date of birth" placeholder="YYYY-MM-DD" value={profile.dateOfBirth} onChange={(v) => set("dateOfBirth", v)} maxLength={10} />
            </View>
            <View style={{ width: 90 }}>
              <Field label="Age" value={profile.age} onChange={(v) => set("age", v.replace(/\D/g, ""))} keyboardType="number-pad" maxLength={3} />
            </View>
          </View>
          <Field label="Address" value={profile.address} onChange={(v) => set("address", v)} multiline maxLength={300} />
          <Field label="Locality" value={profile.locality} onChange={(v) => set("locality", v)} maxLength={200} />
          <SelectField label="Lead source" required value={profile.leadSource} onChange={(v) => set("leadSource", v)} options={LEAD_SOURCES.map((s) => ({ value: s, label: s }))} />
          <View style={crmStyles.twoCol}>
            <View style={crmStyles.col}>
              <Field label="Country" required value={profile.country} onChange={(v) => set("country", v)} />
            </View>
            <View style={crmStyles.col}>
              <SelectField label="State" required value={profile.state} onChange={(v) => set("state", v)} options={STATES.map((s) => ({ value: s, label: s }))} />
            </View>
          </View>
          <SelectField
            label="Member manager"
            value={profile.memberManager}
            onChange={(v) => set("memberManager", v)}
            options={[{ value: "", label: "None" }, ...team.map((t) => ({ value: t, label: t }))]}
          />
          <SelectField
            label="General trainer"
            value={profile.generalTrainer}
            onChange={(v) => set("generalTrainer", v)}
            options={[{ value: "", label: "None" }, ...trainers.map((t) => ({ value: t, label: t }))]}
          />

          <SectionTitle>Emergency contact</SectionTitle>
          <Field label="Name" value={profile.emergencyName} onChange={(v) => set("emergencyName", v)} maxLength={120} />
          <View style={crmStyles.twoCol}>
            <View style={crmStyles.col}>
              <Field label="Number" value={profile.emergencyNumber} onChange={(v) => set("emergencyNumber", v.replace(/\D/g, ""))} keyboardType="number-pad" maxLength={15} />
            </View>
            <View style={crmStyles.col}>
              <SelectField label="Relationship" value={profile.emergencyRelationship} onChange={(v) => set("emergencyRelationship", v)} options={RELATIONSHIPS.map((r) => ({ value: r, label: r }))} />
            </View>
          </View>

          <SectionTitle>Fitness</SectionTitle>
          <View style={crmStyles.twoCol}>
            <View style={crmStyles.col}>
              <Field label="Height (cm)" value={profile.heightCm} onChange={(v) => set("heightCm", v)} keyboardType="decimal-pad" maxLength={6} />
            </View>
            <View style={crmStyles.col}>
              <Field label="Weight (kg)" value={profile.weightKg} onChange={(v) => set("weightKg", v)} keyboardType="decimal-pad" maxLength={6} />
            </View>
          </View>
          <Field label="Fitness goal" value={profile.fitnessGoal} onChange={(v) => set("fitnessGoal", v)} maxLength={200} />
          <Field label="Medical conditions" value={profile.medicalConditions} onChange={(v) => set("medicalConditions", v)} multiline maxLength={500} />

          <SectionTitle>Communication</SectionTitle>
          {(["sms", "mail", "pushNotification", "whatsapp"] as const).map((k) => (
            <View key={k} style={styles.switchRow}>
              <AppText size={14} color={S.text}>
                {k === "sms" ? "SMS" : k === "mail" ? "Email" : k === "pushNotification" ? "Push notification" : "WhatsApp"}
              </AppText>
              <Switch value={profile[k]} onValueChange={(v) => set(k, v)} trackColor={{ true: S.green, false: "#D1D5DB" }} />
            </View>
          ))}
          <ErrorText>{error}</ErrorText>
        </>
      ) : (
        <>
          <AppText size={13} color={S.muted}>
            {profile.name.trim()} · {profile.mobile} · Invoice {fmtDay(today)}
          </AppText>
          <ChipRow
            value={billType}
            onChange={setBillType}
            options={[
              { value: "service", label: "Service" },
              { value: "package", label: "Package" },
              { value: "deal", label: "Deal" },
            ]}
          />
          {lines.map((l, i) => {
            const pkg = packages.find((p) => p.id === l.packageId);
            return (
              <View key={l.key} style={styles.lineCard}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <AppText weight="700" size={13} color={S.text}>
                    Plan {i + 1}
                  </AppText>
                  {lines.length > 1 ? (
                    <Pressable onPress={() => setLines((cur) => cur.filter((x) => x.key !== l.key))} hitSlop={8}>
                      <Feather name="trash-2" size={16} color={S.red} />
                    </Pressable>
                  ) : null}
                </View>
                <SelectField
                  label="Plan"
                  required
                  value={l.packageId ? String(l.packageId) : ""}
                  onChange={(v) => {
                    const p = packages.find((x) => String(x.id) === v);
                    patchLine(l.key, { packageId: p?.id ?? 0, feeInr: p ? String(p.amountInr) : "" });
                  }}
                  options={pkgOptions}
                  placeholder={packages.length ? "Choose a plan" : "No plans available"}
                />
                <View style={crmStyles.twoCol}>
                  <View style={crmStyles.col}>
                    <Field label="Start date" required value={l.startDate} onChange={(v) => patchLine(l.key, { startDate: v })} maxLength={10} />
                  </View>
                  <View style={crmStyles.col}>
                    <Field label="Expiry" value={pkg ? fmtDay(expiryFor(l.startDate, pkg.duration)) : "—"} onChange={() => undefined} editable={false} />
                  </View>
                </View>
                <View style={crmStyles.twoCol}>
                  <View style={crmStyles.col}>
                    <Field label="Fee incl. GST (₹)" required value={l.feeInr} onChange={(v) => patchLine(l.key, { feeInr: v.replace(/[^\d.]/g, "") })} keyboardType="decimal-pad" />
                  </View>
                  <View style={{ width: 70 }}>
                    <Field label="Qty" value={l.quantity} onChange={(v) => patchLine(l.key, { quantity: v.replace(/\D/g, "") })} keyboardType="number-pad" maxLength={3} />
                  </View>
                </View>
                {!employee ? (
                  <View style={crmStyles.twoCol}>
                    <View style={crmStyles.col}>
                      <Field label="Discount" value={l.discountValue} onChange={(v) => patchLine(l.key, { discountValue: v.replace(/[^\d.]/g, "") })} keyboardType="decimal-pad" />
                    </View>
                    <View style={{ width: 120, justifyContent: "flex-end" }}>
                      <ChipRow
                        value={l.discountType}
                        onChange={(v) => patchLine(l.key, { discountType: v })}
                        options={[
                          { value: "percent", label: "%" },
                          { value: "flat", label: "₹" },
                        ]}
                      />
                    </View>
                  </View>
                ) : null}
                {pkg && (pkg.minPriceInr != null || pkg.maxPriceInr != null) ? (
                  <AppText size={11} color={S.muted}>
                    Allowed price: {pkg.minPriceInr != null ? `min ₹${pkg.minPriceInr.toLocaleString("en-IN")}` : ""}
                    {pkg.minPriceInr != null && pkg.maxPriceInr != null ? " · " : ""}
                    {pkg.maxPriceInr != null ? `max ₹${pkg.maxPriceInr.toLocaleString("en-IN")}` : ""}
                  </AppText>
                ) : null}
              </View>
            );
          })}
          <PrimaryButton
            small
            tone="light"
            icon="plus"
            label="Add another plan"
            onPress={() => setLines((cur) => [...cur, lineFor(Math.max(0, ...cur.map((x) => x.key)) + 1, undefined, today)])}
          />

          <View style={styles.switchRow}>
            <AppText size={14} color={S.text}>
              Employee discount
            </AppText>
            <Switch
              value={empOn}
              onValueChange={(v) => {
                setEmpOn(v);
                if (!v) {
                  setEmployee(null);
                  setEmpCode("");
                  setEmpErr("");
                }
              }}
              trackColor={{ true: S.green, false: "#D1D5DB" }}
            />
          </View>
          {empOn ? (
            <View style={crmStyles.twoCol}>
              <View style={crmStyles.col}>
                <Field
                  label="Employee code"
                  value={empCode}
                  onChange={(v) => {
                    setEmpCode(v);
                    setEmployee(null);
                  }}
                  hint={employee ? `${employee.employeeName} · ${employee.discountType === "percent" ? `${employee.discountValue}%` : `₹${employee.discountValue}`}` : empErr || undefined}
                />
              </View>
              <View style={{ justifyContent: "center", paddingTop: 18 }}>
                <PrimaryButton small label="Apply" busy={empBusy} onPress={() => void applyEmp()} />
              </View>
            </View>
          ) : null}
          {totals.discount > 0 && !employee ? (
            <Field label="Discount reason" required value={discountReason} onChange={setDiscountReason} maxLength={300} />
          ) : null}

          <SectionTitle>Payments</SectionTitle>
          {pays.map((p) => (
            <View key={p.key} style={crmStyles.twoCol}>
              <View style={crmStyles.col}>
                <SelectField label="Mode" value={p.mode} onChange={(v) => patchPay(p.key, { mode: v as PaymentMode })} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
              </View>
              <View style={crmStyles.col}>
                <Field label="Amount (₹)" value={p.amount} onChange={(v) => patchPay(p.key, { amount: v.replace(/[^\d.]/g, "") })} keyboardType="decimal-pad" />
              </View>
              {pays.length > 1 ? (
                <Pressable onPress={() => setPays((cur) => cur.filter((x) => x.key !== p.key))} style={{ justifyContent: "center", paddingTop: 18 }} hitSlop={8}>
                  <Feather name="x" size={18} color={S.red} />
                </Pressable>
              ) : null}
            </View>
          ))}
          <View style={crmStyles.rowActions}>
            <PrimaryButton small tone="light" icon="plus" label="Add payment" onPress={() => setPays((cur) => [...cur, { key: Math.max(0, ...cur.map((x) => x.key)) + 1, mode: "", amount: "" }])} />
            <PrimaryButton
              small
              tone="light"
              label="Pay full"
              onPress={() => setPays((cur) => [{ key: cur[0]?.key ?? 1, mode: cur[0]?.mode ?? "", amount: String(totals.total) }])}
            />
          </View>

          <View style={styles.totals}>
            <TotalRow label="Subtotal" value={inr(totals.subtotal)} />
            <TotalRow label="Discount" value={`− ${inr(totals.discount)}`} />
            <TotalRow label={`GST (${GST_RATE}%)`} value={inr(totals.tax)} />
            <TotalRow label="Total" value={inr(totals.total)} bold />
            <TotalRow label="Paid" value={inr(totals.paid)} />
            <TotalRow label="Pending" value={inr(totals.pending)} bold color={totals.pending > 0 ? S.amber : S.green} />
          </View>

          <Field label="Customer notes (needs approval)" value={customerNotes} onChange={setCustomerNotes} multiline maxLength={1000} />
          <Field label="Internal notes" value={internalNotes} onChange={setInternalNotes} multiline maxLength={1000} />
          <ErrorText>{error}</ErrorText>
        </>
      )}
    </FormModal>
  );
}

function TotalRow({ label, value, bold, color }: { label: string; value: string; bold?: boolean; color?: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <AppText size={13} weight={bold ? "700" : "400"} color={S.muted}>
        {label}
      </AppText>
      <AppText size={13} weight={bold ? "700" : "600"} color={color ?? S.text}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  photoRow: { flexDirection: "row", gap: 14, alignItems: "center" },
  photo: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: S.bg,
    borderWidth: 1,
    borderColor: S.border,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  photoImg: { width: 88, height: 88 },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 4 },
  lineCard: { borderWidth: 1, borderColor: S.border, borderRadius: 12, padding: 10, gap: 10, backgroundColor: S.bg },
  totals: { borderWidth: 1, borderColor: S.border, borderRadius: 12, padding: 12, gap: 6, backgroundColor: S.bg },
});
