import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, Camera, Loader2, RotateCcw, UserRound, X } from "lucide-react";
import { MemberBillStep, type EmployeeDiscountInfo, type MemberBillInput, type MemberBillResult } from "@/components/staff/MemberBillStep";
import confetti from "canvas-confetti";
import { invoiceLogoUrl, memberBillInvoiceHtml } from "@/lib/memberBillInvoiceHtml";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { uploadOne } from "@/components/FileUpload";
import {
  staffApi,
  type SalesMemberProfile,
  type SavedSalesMemberProfile,
  type StaffMembershipPackage,
} from "@/lib/staffApi";
import type { EnquiryMatchResponse } from "@workspace/api-client-react";

type Tab = "personal" | "professional" | "fitness";
const TABS: { id: Tab; label: string }[] = [
  { id: "personal", label: "Personal Information" },
  { id: "professional", label: "Professional Information" },
  { id: "fitness", label: "Fitness Profile" },
];

export type AddMemberBranch = { id: number; name: string };

/** Data source for the Add Member form, so Sales staff and branch partners share one form. */
export type AddMemberApi = {
  branches: () => Promise<AddMemberBranch[]>;
  noBranchMessage: string;
  /** When set, the signed-in employee owns the Sales Rep field. */
  lockSalesRep?: boolean;
  packages: (gymId: number) => Promise<StaffMembershipPackage[]>;
  /** Names for the Sales Rep / Member Manager / General Trainer dropdowns. */
  options: (gymId: number) => Promise<{ team: string[]; trainers: string[]; branch?: { name: string; address: string } | null }>;
  /** Records a desk-collected bill (no payment gateway). */
  saveBill: (gymId: number, bill: MemberBillInput) => Promise<MemberBillResult>;
  /** Validates an admin-issued employee discount code. */
  employeeDiscount: (code: string) => Promise<EmployeeDiscountInfo>;
  getProfile: (gymId: number, mobile: string) => Promise<{ profile: SavedSalesMemberProfile | null }>;
  lookupEnquiry: (mobile: string) => Promise<EnquiryMatchResponse>;
  saveProfile: (gymId: number, mobile: string, profile: SavedSalesMemberProfile) => Promise<unknown>;
  createEnrollment: (body: {
    gymId: number;
    packageId: number;
    name: string;
    mobile: string;
    email?: string;
    startDate: string;
    whatsappOptIn: boolean;
  }) => Promise<{ paymentUrl: string }>;
};

export const staffAddMemberApi: AddMemberApi = {
  branches: async () => {
    const staff = await staffApi.me();
    return staff.gymId ? [{ id: staff.gymId, name: staff.gymName || "Your branch" }] : [];
  },
  noBranchMessage: "An admin must assign a branch before you can add a member.",
  lockSalesRep: true,
  packages: (gymId) => staffApi.membershipPackages(gymId),
  options: () => staffApi.memberProfiles.options(),
  saveBill: (_gymId, bill) => staffApi.memberProfiles.saveBill(bill),
  employeeDiscount: (code) => staffApi.memberProfiles.employeeDiscount(code),
  getProfile: (_gymId, mobile) => staffApi.memberProfiles.get(mobile),
  lookupEnquiry: (mobile) => staffApi.memberProfiles.enquiryMatch(mobile),
  saveProfile: (_gymId, mobile, profile) =>
    staffApi.memberProfiles.save(mobile, profile as Parameters<typeof staffApi.memberProfiles.save>[1]),
  createEnrollment: ({ whatsappOptIn: _ignored, ...body }) => staffApi.enrollments.createGymMembership(body),
};

const LEAD_SOURCES = [
  "Walk-in", "Referral", "Website", "Google", "Instagram", "Facebook",
  "WhatsApp", "Phone Enquiry", "Corporate", "Existing Member", "Other",
];
const MAILER_LISTS = ["General Newsletter", "Offers & Promotions", "Events", "None"];
const STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh",
  "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
  "West Bengal",
];
const INJURIES = [
  "Asthma/COPD", "Back Pain", "Bone Fracture", "Carpal Tunnel", "Diabetes",
  "Digestive Disorder", "Dizziness/Vertigo", "Epilepsy", "Foot Pain", "Glaucoma",
  "Heart Disease/Condition", "Hernia/Diastasis Recti", "High Blood Pressure", "High Cholestrol", "Hip Pain",
  "Hip Replacement", "Injury Recent", "Joint Pain", "Knee Replacement", "Leg Pain",
  "Metabolic Disorders (thyroid,kidney,etc)", "Multiple Sclerosis", "Neck Pain/Disorder", "Osteopenia/Osteoporosis", "Pacemaker",
  "Parkinson's Disease", "Pregnancy", "Scoliosis", "Shoulder Pain/Condition", "Smoking",
  "Stroke", "Surgery",
];

const emptyProfile = (): SalesMemberProfile => ({
  name: "",
  countryCode: "+91",
  mobile: "",
  email: "",
  gender: "",
  dateOfBirth: "",
  age: "",
  address: "",
  locality: "",
  emergencyName: "",
  emergencyCountryCode: "+91",
  emergencyNumber: "",
  emergencyRelationship: "",
  leadSource: "",
  salesRep: "Iconic Fitness",
  memberManager: "",
  generalTrainer: "",
  personalTrainer: "",
  attendanceId: "",
  rfIdCard: "",
  clubId: "",
  gstNo: "",
  country: "India",
  state: "Karnataka",
  occupation: "",
  employer: "",
  industry: "",
  designation: "",
  workEmail: "",
  workPhone: "",
  workAddress: "",
  heightCm: "",
  weightKg: "",
  fitnessGoal: "",
  experienceLevel: "",
  activityLevel: "",
  medicalConditions: "",
  movementLimitations: "",
  fitnessNotes: "",
  sms: true,
  mail: true,
  pushNotification: true,
  whatsapp: true,
  photoUrl: "",
  mailerList: "",
  injuries: [],
});

const istToday = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};

const money = (amount: number) => `₹${Math.round(amount).toLocaleString("en-IN")}`;
const inputClass =
  "h-[30px] w-full min-w-0 rounded border border-zinc-300 bg-white px-2 text-[13px] text-zinc-800 outline-none placeholder:text-zinc-400 focus:border-[#ff6933] focus:ring-1 focus:ring-[#ff6933]";
const selectClass = `${inputClass} bg-zinc-100`;
const orangeButton =
  "inline-flex h-10 items-center justify-center gap-2 rounded bg-[#ff6933] px-5 text-[13px] font-medium text-white shadow-sm hover:bg-[#e85a28] disabled:cursor-not-allowed disabled:opacity-60";

function Section({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`space-y-2.5 ${className}`}>
      <h2 className="pb-1 text-[15px] font-bold text-zinc-900">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] items-start gap-2 sm:grid-cols-[120px_minmax(0,180px)]">
      <span className="pt-1.5 text-[13px] text-zinc-700">
        {label}{required && <span className="text-red-600">*</span>}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function TextRow({
  label, value, onChange, required, type = "text", placeholder, maxLength, testId,
}: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean;
  type?: string; placeholder?: string; maxLength?: number; testId?: string;
}) {
  return (
    <Row label={label} required={required}>
      <input
        aria-label={label}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        className={inputClass}
        data-testid={testId}
      />
    </Row>
  );
}

function SelectRow({
  label, value, onChange, options, required, placeholder = "Select",
}: {
  label: string; value: string; onChange: (value: string) => void; options: string[];
  required?: boolean; placeholder?: string;
}) {
  return (
    <Row label={label} required={required}>
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={selectClass}>
        <option value="">{placeholder}</option>
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </Row>
  );
}

function YesNoToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="grid grid-cols-[120px_auto] items-center gap-2">
      <span className="text-[13px] text-zinc-700">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`flex h-[30px] w-[58px] items-center rounded border text-[13px] font-medium transition-colors ${checked ? "justify-start border-[#25b92c] bg-[#25b92c] pl-2.5 text-white" : "justify-end border-zinc-300 bg-zinc-100 pr-2.5 text-zinc-600"}`}
      >
        {checked ? "Yes" : "No"}
        <span className={`ml-auto h-full w-2.5 rounded-r bg-white ${checked ? "" : "hidden"}`} />
      </button>
    </div>
  );
}

function CameraCapture({ onCapture, onClose }: { onCapture: (file: File) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot open the camera. Use Upload Image instead.");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      })
      .catch(() => setError("Camera access was blocked. Allow camera access or use Upload Image."));
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) onCapture(new File([blob], "member-photo.jpg", { type: "image/jpeg" }));
    }, "image/jpeg", 0.9);
  };

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-label="Capture member photo">
      <div className="w-full max-w-md rounded bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm font-semibold text-zinc-900">Capture Image</p>
          <button type="button" aria-label="Close camera" onClick={onClose} className="rounded p-1 text-zinc-500 hover:bg-zinc-100"><X className="h-4 w-4" /></button>
        </div>
        {error ? (
          <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-800">{error}</p>
        ) : (
          <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full rounded bg-zinc-900 object-cover" />
        )}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded border border-zinc-300 px-4 text-[13px] text-zinc-700 hover:bg-zinc-50">Cancel</button>
          <button type="button" onClick={capture} disabled={Boolean(error)} className={`${orangeButton} h-9`} data-testid="button-take-member-photo">
            <Camera className="h-4 w-4" /> Capture
          </button>
        </div>
      </div>
    </div>
  );
}

export function SalesAddMemberSheet({
  open,
  onOpenChange,
  api = staffAddMemberApi,
  personalInfoEditable,
  salesDashboardDateRules = false,
  prefill,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api?: AddMemberApi;
  personalInfoEditable?: boolean;
  salesDashboardDateRules?: boolean;
  /** Enquiry conversion: start the form with this contact and branch. */
  prefill?: { name: string; mobile: string; email: string; gymId?: number | null } | null;
}) {
  const [tab, setTab] = useState<Tab>("personal");
  const [profile, setProfile] = useState<SalesMemberProfile>(emptyProfile);
  const [branches, setBranches] = useState<AddMemberBranch[]>([]);
  const [packages, setPackages] = useState<StaffMembershipPackage[]>([]);
  const [gymId, setGymId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [savedProfileExists, setSavedProfileExists] = useState(false);
  const [canEditPersonalInfo, setCanEditPersonalInfo] = useState(personalInfoEditable ?? false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [startDate, setStartDate] = useState(istToday);
  const [packageId, setPackageId] = useState("");
  const [teamOptions, setTeamOptions] = useState<string[]>([]);
  const [trainerOptions, setTrainerOptions] = useState<string[]>([]);
  const [branchInfo, setBranchInfo] = useState<{ name: string; address: string } | null>(null);
  const [step, setStep] = useState<"details" | "bill" | "done">("details");
  const [savedBill, setSavedBill] = useState<{ result: MemberBillResult; bill: MemberBillInput } | null>(null);
  const invoiceFrameRef = useRef<HTMLIFrameElement>(null);
  const profileLookupRef = useRef(0);
  // Mobile already looked up automatically for the current open (prefilled from an enquiry).
  const autoLookupRef = useRef<string | null>(null);
  const staffSalesRepRef = useRef("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const prefillRef = useRef(prefill);
  prefillRef.current = prefill;

  useEffect(() => {
    if (!open || !gymId) return;
    let active = true;
    api.options(gymId)
      .then((result) => {
        if (!active) return;
        setTeamOptions(result.team);
        setTrainerOptions(result.trainers);
        setBranchInfo(result.branch ?? null);
      })
      .catch(() => {
        if (!active) return;
        setTeamOptions([]);
        setTrainerOptions([]);
      });
    return () => {
      active = false;
    };
  }, [api, gymId, open]);

  const update = <K extends keyof SalesMemberProfile>(key: K, value: SalesMemberProfile[K]) =>
    setProfile((current) => ({ ...current, [key]: value }));

  const loadPackages = useCallback(async (branchId: number) => {
    setLoading(true);
    setLoadingError(null);
    try {
      const rows = await api.packages(branchId);
      // CRM plans include gym memberships, PT session bundles, GX packages,
      // and one-time fees. They are all billable line items here.
      const available = rows;
      setPackages(available);
      setPackageId((current) =>
        current && available.some((item) => String(item.id) === current)
          ? current
          : String(available[0]?.id ?? ""),
      );
    } catch (error) {
      setPackages([]);
      setLoadingError(error instanceof Error ? error.message : "Could not load membership packages.");
    } finally {
      setLoading(false);
    }
  }, [api]);

  const loadBranches = useCallback(async () => {
    setLoading(true);
    setLoadingError(null);
    try {
      const rows = await api.branches();
      setBranches(rows);
      if (!rows.length) {
        setGymId(null);
        setPackages([]);
        setLoadingError(api.noBranchMessage);
        setLoading(false);
        return;
      }
      const preferred = prefillRef.current?.gymId;
      const next = preferred && rows.some((row) => row.id === preferred) ? preferred : rows[0]!.id;
      setGymId(next);
      await loadPackages(next);
    } catch (error) {
      setLoadingError(error instanceof Error ? error.message : "Could not load your branches.");
      setLoading(false);
    }
  }, [api, loadPackages]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    profileLookupRef.current += 1;
    setLoadingProfile(false);
    setSavedProfileExists(false);
    setCanEditPersonalInfo(personalInfoEditable ?? false);
    staffSalesRepRef.current = "";
    setTab("personal");
    setStep("details");
    setSavedBill(null);
    autoLookupRef.current = null;
    const seed = prefillRef.current;
    const seedMobile = (seed?.mobile ?? "").replace(/\D/g, "").slice(-10);
    setProfile({
      ...emptyProfile(),
      ...(api.lockSalesRep ? { salesRep: "" } : {}),
      ...(seed
        ? {
            name: seed.name.trim(),
            mobile: seedMobile,
            email: seed.email.trim(),
          }
        : {}),
    });
    if (api.lockSalesRep) {
      // Staff-created bills credit the signed-in employee as Sales Rep.
      staffApi.me()
        .then((me) => {
          if (!active) return;
          setCanEditPersonalInfo((me.permissions ?? []).includes("member.personal_info.edit"));
          if (!me.name.trim()) return;
          staffSalesRepRef.current = me.name.trim();
          setProfile((current) => ({ ...current, salesRep: staffSalesRepRef.current }));
        })
        .catch(() => {});
    }
    setStartDate(istToday());
    setSaveError(null);
    setProfileMessage(null);
    setLoadingError(null);
    setPhotoError(null);
    setCameraOpen(false);
    void loadBranches();
    return () => {
      active = false;
    };
  }, [open, loadBranches, api, personalInfoEditable]);

  const chooseBranch = (value: string) => {
    const next = Number(value);
    if (!next) return;
    profileLookupRef.current += 1;
    setLoadingProfile(false);
    setGymId(next);
    setProfileMessage(null);
    void loadPackages(next);
  };

  const savePhoto = async (file: File) => {
    setCameraOpen(false);
    setPhotoUploading(true);
    setPhotoError(null);
    try {
      const url = await uploadOne(file);
      update("photoUrl", url);
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : "Could not save the photo.");
    } finally {
      setPhotoUploading(false);
    }
  };

  const loadSavedProfile = async (rawMobile = profile.mobile) => {
    const mobile = rawMobile.replace(/\D/g, "");
    if (mobile.length !== 10 || !gymId) return;
    const lookupId = ++profileLookupRef.current;
    setLoadingProfile(true);
    setSavedProfileExists(false);
    setProfileMessage(null);
    try {
      const [savedResult, enquiryResult] = await Promise.allSettled([
        api.getProfile(gymId, mobile),
        api.lookupEnquiry(mobile),
      ]);
      if (lookupId !== profileLookupRef.current) return;

      const savedProfile = savedResult.status === "fulfilled" ? savedResult.value.profile : null;
      setSavedProfileExists(Boolean(savedProfile));
      const enquiryMatch = enquiryResult.status === "fulfilled" ? enquiryResult.value.match : null;
      const savedFailed = savedResult.status === "rejected";
      const enquiryFailed = enquiryResult.status === "rejected";

      if (savedFailed && enquiryFailed) {
        throw savedResult.reason;
      }
      if (!savedProfile && !enquiryMatch) {
        setProfileMessage(
          savedFailed || enquiryFailed
            ? "Could not check all records. Review the details and try again."
            : "No saved profile or matching enquiry found for this number.",
        );
        return;
      }

      const enquiryProfile: Partial<SalesMemberProfile> = enquiryMatch
        ? {
            ...(enquiryMatch.name ? { name: enquiryMatch.name } : {}),
            ...(enquiryMatch.email ? { email: enquiryMatch.email } : {}),
            ...(enquiryMatch.gender ? { gender: enquiryMatch.gender } : {}),
            ...(enquiryMatch.countryCode ? { countryCode: enquiryMatch.countryCode } : {}),
            ...(enquiryMatch.locality ? { locality: enquiryMatch.locality } : {}),
          }
        : {};
      // Blank saved values must not wipe details already on the form (e.g. enquiry prefill).
      const savedFilled = Object.fromEntries(
        Object.entries(savedProfile ?? {}).filter(([, value]) => value !== "" && value !== null && value !== undefined),
      ) as Partial<SalesMemberProfile>;
      const mergedProfile = {
        ...enquiryProfile,
        ...savedFilled,
        ...(enquiryMatch?.salesRep.trim() && !api.lockSalesRep
          ? { salesRep: enquiryMatch.salesRep }
          : {}),
        ...(api.lockSalesRep ? { salesRep: staffSalesRepRef.current } : {}),
      };
      setProfile((current) => ({ ...current, ...mergedProfile, mobile }));
      if (savedProfile?.serviceCard?.startDate) {
        const today = istToday();
        setStartDate(
          salesDashboardDateRules && savedProfile.serviceCard.startDate < today
            ? today
            : savedProfile.serviceCard.startDate,
        );
      } else {
        setStartDate(istToday());
      }
      if (savedProfile?.serviceCard?.packageId) {
        setPackageId(String(savedProfile.serviceCard.packageId));
      }

      if (savedProfile && enquiryMatch) {
        setProfileMessage("Saved profile and matching enquiry loaded. Review the Sales Rep and details.");
      } else if (savedProfile) {
        setProfileMessage(
          enquiryFailed
            ? "Saved profile loaded. Enquiry records could not be checked."
            : "Saved profile loaded. Review the details before continuing.",
        );
      } else {
        setProfileMessage(
          savedFailed
            ? "Matching enquiry loaded. Saved profile could not be checked."
            : "Matching enquiry found across branches. Details and Sales Rep loaded.",
        );
      }
    } catch (error) {
      if (lookupId !== profileLookupRef.current) return;
      setProfileMessage(error instanceof Error ? error.message : "Could not check for a saved profile.");
    } finally {
      if (lookupId === profileLookupRef.current) setLoadingProfile(false);
    }
  };

  // Opening from an enquiry's Invoice button prefills the mobile without typing, so
  // load the saved profile / enquiry details for it once the branch is known.
  useEffect(() => {
    if (!open || !gymId || loading) return;
    const mobile = (prefillRef.current?.mobile ?? "").replace(/\D/g, "").slice(-10);
    if (mobile.length !== 10 || autoLookupRef.current === `${gymId}:${mobile}`) return;
    autoLookupRef.current = `${gymId}:${mobile}`;
    void loadSavedProfile(mobile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, gymId, loading]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || photoUploading || !gymId) return;
    const mobile = profile.mobile.replace(/\D/g, "");
    const email = profile.email.trim();
    const missing = [
      profile.name.trim().length < 2 && "full name",
      mobile.length !== 10 && "10-digit contact number",
      !email && "email",
      !profile.gender && "gender",
      !profile.leadSource.trim() && "lead source",
      !profile.country.trim() && "country",
      !profile.state.trim() && "state",
    ].filter(Boolean);
    if (missing.length) {
      setTab("personal");
      setSaveError(`Please fill in: ${missing.join(", ")}.`);
      return;
    }
    if (!profile.photoUrl) {
      setTab("personal");
      setSaveError("Member photo is required. Use Upload Image or Capture Image.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setTab("personal");
      setSaveError("Enter a valid email address.");
      return;
    }
    const workEmail = profile.workEmail.trim();
    if (workEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail)) {
      setTab("professional");
      setSaveError("Enter a valid official email address.");
      return;
    }

    setSaveError(null);
    setStep("bill");
  };

  const celebrate = () => {
    const burst = (x: number, delay: number) =>
      window.setTimeout(() => confetti({ particleCount: 90, spread: 80, startVelocity: 45, origin: { x, y: 0.6 }, zIndex: 9999 }), delay);
    burst(0.55, 0);
    burst(0.75, 250);
    burst(0.95, 500);
    burst(0.65, 800);
  };

  // Second step: save the profile (first bill line becomes its service card)
  // and record the desk-collected bill. No payment gateway is involved.
  const saveBill = async (bill: MemberBillInput) => {
    if (saving || !gymId) return;
    const today = istToday();
    if (salesDashboardDateRules && bill.invoiceDate !== today) {
      setSaveError("Invoice date must be today.");
      return;
    }
    if (salesDashboardDateRules && bill.items.some((item) => item.startDate < today)) {
      setSaveError("Membership start dates cannot be in the past.");
      return;
    }
    const mobile = profile.mobile.replace(/\D/g, "");
    const first = bill.items[0]!;
    setSaving(true);
    setSaveError(null);
    let profileSaved = false;
    try {
      if (!savedProfileExists || canEditPersonalInfo) {
        await api.saveProfile(gymId, mobile, {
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
      const result = await api.saveBill(gymId, bill);
      setSavedBill({ result, bill });
      setStep("done");
      celebrate();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Please try again.";
      setSaveError(
        profileSaved
          ? `The profile was saved, but the bill could not be saved: ${message}`
          : `Could not save the member profile: ${message}`,
      );
    } finally {
      setSaving(false);
    }
  };

  const selectedPackage = packages.find((item) => String(item.id) === packageId);
  const toggleInjury = (injury: string) =>
    setProfile((current) => ({
      ...current,
      injuries: current.injuries?.includes(injury)
        ? current.injuries.filter((item) => item !== injury)
        : [...(current.injuries ?? []), injury],
    }));

  const actionButtons = (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <button type="submit" disabled={saving || loading || photoUploading || !gymId} data-testid="button-sales-add-member-and-bill" className={orangeButton}>
        Add Member & Bill
      </button>
      <button type="button" disabled title="Advance payments are not available yet" className={orangeButton}>Add Advance Payment</button>
      <button type="button" disabled title="Transfers are not available yet" className={orangeButton}>Add to Transfer</button>
      <button type="button" disabled title="Product sales are not available yet" className={orangeButton}>Sell Product</button>
      <button type="button" disabled title="Estimates are not available yet" className={orangeButton}>Estimate</button>
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <SheetContent
        side="right"
        className="flex min-w-0 w-full flex-col overflow-hidden border-l border-zinc-200 bg-white p-0 text-zinc-900 sm:max-w-[1020px] [&>button]:hidden"
        style={{ width: "min(1020px, 100vw)", maxWidth: "100vw", backgroundColor: "#ffffff", colorScheme: "light" }}
        onInteractOutside={(event) => { if (saving) event.preventDefault(); }}
        onEscapeKeyDown={(event) => { if (saving) event.preventDefault(); }}
        data-testid="sheet-sales-add-member"
      >
        <div className="flex items-center justify-between px-8 py-4">
          <SheetTitle className="text-xl font-normal text-zinc-900">Add Member</SheetTitle>
          <SheetDescription className="sr-only">Save a branch member profile in Iconic Fitness and start a membership checkout.</SheetDescription>
          <button type="button" aria-label="Close Add Member" disabled={saving} onClick={() => onOpenChange(false)} className="rounded p-1 text-zinc-900 hover:bg-zinc-100 disabled:opacity-50">
            <X className="h-5 w-5" strokeWidth={3} />
          </button>
        </div>
        <div className="h-3 shrink-0 bg-zinc-100" />

        {step === "bill" && (
          <MemberBillStep
            packages={packages}
            branch={branchInfo ?? (branches.find((item) => item.id === gymId) ? { name: branches.find((item) => item.id === gymId)!.name, address: "" } : null)}
            memberName={profile.name.trim()}
            mobile={profile.mobile.replace(/\D/g, "")}
            salesRep={profile.salesRep}
            salesRepOptions={teamOptions}
            defaultPackageId={packageId ? Number(packageId) : null}
            defaultStartDate={startDate}
            invoiceDate={istToday()}
            todayOnlyInvoiceDate={salesDashboardDateRules}
            minimumStartDate={salesDashboardDateRules ? istToday() : undefined}
            saving={saving}
            error={saveError}
            onBack={() => { setSaveError(null); setStep("details"); }}
            onSave={(bill) => void saveBill(bill)}
            lookupEmployeeDiscount={api.employeeDiscount}
          />
        )}

        {step === "done" && savedBill && (() => {
          const branch = branches.find((item) => item.id === gymId);
          const html = memberBillInvoiceHtml({
            billId: savedBill.result.id,
            ...(gymId !== null ? { gymId } : {}),
            createdAt: savedBill.result.createdAt,
            email: profile.email.trim(),
            billType: savedBill.bill.billType,
            invoiceDate: savedBill.bill.invoiceDate,
            salesRep: savedBill.bill.salesRep,
            branchName: branchInfo?.name ?? branch?.name ?? "",
            branchAddress: branchInfo?.address ?? "",
            memberName: savedBill.bill.memberName,
            mobile: savedBill.bill.mobile,
            taxInclusive: savedBill.bill.taxInclusive,
            lines: savedBill.result.lines,
            subtotalInr: savedBill.result.subtotalInr,
            discountInr: savedBill.result.discountInr,
            taxInr: savedBill.result.taxInr,
            roundingInr: savedBill.result.roundingInr,
            totalInr: savedBill.result.totalInr,
            paidInr: savedBill.result.paidInr,
            pendingInr: savedBill.result.pendingInr,
            payments: savedBill.bill.payments,
            discountReason: savedBill.result.discountReason,
            // Customer notes print only after admin approval.
            customerNotes: savedBill.result.customerNotesStatus === "approved" ? savedBill.bill.customerNotes : "",
          }, { logoUrl: invoiceLogoUrl() });
          return (
            <div className="flex min-h-0 flex-1 flex-col bg-white" data-testid="member-bill-saved">
              <div className="shrink-0 px-6 pb-3 pt-5 text-center">
                <p className="text-3xl" aria-hidden="true">🎉</p>
                <p className="text-xl font-bold text-zinc-900">Congratulations!</p>
                <p className="text-sm text-zinc-600">
                  Your bill is generated · Invoice #{savedBill.result.id} · Total {money(savedBill.result.totalInr)} · Paid {money(savedBill.result.paidInr)} · Pending {money(savedBill.result.pendingInr)}
                </p>
                {savedBill.result.customerNotesStatus === "pending" && (
                  <p className="mt-1 text-[13px] text-amber-700" data-testid="text-note-pending">
                    Customer note sent for admin approval. It will appear on the invoice once approved.
                  </p>
                )}
              </div>
              <div className="min-h-0 flex-1 px-4 sm:px-6">
                <iframe ref={invoiceFrameRef} title={`Invoice #${savedBill.result.id}`} srcDoc={html} className="h-full w-full rounded border border-zinc-200" data-testid="frame-member-invoice" />
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-center gap-3 border-t border-zinc-200 px-4 py-3">
                <button type="button" onClick={() => invoiceFrameRef.current?.contentWindow?.print()} className={orangeButton} data-testid="button-print-member-invoice">Print / Save PDF</button>
                <button type="button" onClick={() => onOpenChange(false)} className="inline-flex h-10 items-center rounded border border-zinc-300 px-5 text-[13px] hover:bg-zinc-50">Done</button>
              </div>
            </div>
          );
        })()}

        {step === "details" && (<>
        <div className="flex shrink-0 gap-2 overflow-x-auto bg-white px-3" role="tablist" aria-label="Member information">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              aria-controls="sales-add-member-panel"
              onClick={() => setTab(item.id)}
              className={`my-2 shrink-0 rounded-full px-4 py-2 text-[14px] font-semibold transition-colors ${tab === item.id ? "bg-[#ff6933] text-white shadow-sm" : "text-zinc-700 hover:bg-orange-50 hover:text-[#ff6933]"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="h-2 shrink-0 bg-zinc-100" />

        <form onSubmit={submit} noValidate className="relative flex min-h-0 flex-1 flex-col bg-white">
          {cameraOpen && <CameraCapture onCapture={(file) => void savePhoto(file)} onClose={() => setCameraOpen(false)} />}
          <div id="sales-add-member-panel" role="tabpanel" className="min-h-0 flex-1 overflow-y-auto bg-white px-4 py-5 sm:px-6">
            {tab === "personal" && (
              <fieldset
                disabled={savedProfileExists && !canEditPersonalInfo}
                className="m-0 min-w-0 border-0 p-0"
              >
              {savedProfileExists && !canEditPersonalInfo && (
                <p role="status" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Personal information for this saved member is view-only. You can still complete the membership bill.
                </p>
              )}
              <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,330px)]">
                <div className="space-y-8">
                  <Section title="Personal Details">
                    <div className="flex flex-col gap-4 sm:flex-row">
                      <div className="flex w-[120px] shrink-0 flex-col items-center gap-1.5">
                        <div className="flex h-[118px] w-[118px] items-center justify-center overflow-hidden bg-zinc-200">
                          {photoUploading ? (
                            <Loader2 className="h-6 w-6 animate-spin text-zinc-500" />
                          ) : profile.photoUrl ? (
                            <img src={profile.photoUrl} alt="Member" className="h-full w-full object-cover" data-testid="img-member-photo" />
                          ) : (
                            <UserRound className="h-24 w-24 fill-zinc-400 text-zinc-400" strokeWidth={1} />
                          )}
                        </div>
                        <input
                          ref={fileRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void savePhoto(file);
                          }}
                        />
                        <button type="button" disabled={photoUploading} onClick={() => fileRef.current?.click()} className="h-[26px] w-full rounded-md bg-[#ff6933] text-[12px] text-white hover:bg-[#e85a28] disabled:opacity-60" data-testid="button-upload-member-photo">Upload Image</button>
                        <button type="button" disabled={photoUploading} onClick={() => { setPhotoError(null); setCameraOpen(true); }} className="h-[26px] w-full rounded-md bg-[#ff6933] text-[12px] text-white hover:bg-[#e85a28] disabled:opacity-60" data-testid="button-capture-member-photo">Capture Image</button>
                        <p className="text-center text-[11px] text-zinc-600">Member photo <span className="text-red-600">*</span></p>
                        {photoError && <p role="alert" className="text-center text-[10px] text-red-700">{photoError}</p>}
                      </div>

                      <div className="min-w-0 flex-1 space-y-2.5">
                        {branches.length > 1 && (
                          <Row label="Branch" required>
                            <select aria-label="Branch" value={gymId ?? ""} onChange={(event) => chooseBranch(event.target.value)} className={selectClass} data-testid="select-add-member-branch">
                              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                            </select>
                          </Row>
                        )}
                        <TextRow label="Full Name" required value={profile.name} onChange={(value) => update("name", value)} placeholder="First Name and Last Name" maxLength={120} testId="input-sales-member-name" />
                        <Row label="Country Code">
                          <select aria-label="Country Code" value={profile.countryCode} onChange={(event) => update("countryCode", event.target.value)} className={inputClass}>
                            <option value="+91">India (+91)</option>
                          </select>
                        </Row>
                        <Row label="Contact Number" required>
                          <input
                            aria-label="Contact Number"
                            inputMode="numeric"
                            maxLength={10}
                            value={profile.mobile}
                            onChange={(event) => {
                              const mobile = event.target.value.replace(/\D/g, "").slice(0, 10);
                              update("mobile", mobile);
                              if (mobile.length === 10) {
                                void loadSavedProfile(mobile);
                              } else {
                                profileLookupRef.current += 1;
                                setLoadingProfile(false);
                                setProfileMessage(null);
                              }
                            }}
                            className={inputClass}
                            data-testid="input-sales-member-mobile"
                          />
                          {(loadingProfile || profileMessage) && (
                            <p className="mt-1 text-[10px] leading-snug text-zinc-500">{loadingProfile ? "Checking saved profiles and enquiries…" : profileMessage}</p>
                          )}
                        </Row>
                        <TextRow label="Email" required type="email" value={profile.email} onChange={(value) => update("email", value)} maxLength={254} testId="input-sales-member-email" />
                        <Row label="Gender" required>
                          <div className="flex h-[30px] items-center gap-5 text-[13px] text-zinc-700">
                            {["Male", "Female"].map((option) => (
                              <label key={option} className="flex items-center gap-1.5">
                                <input type="radio" name="sales-member-gender" checked={profile.gender === option} onChange={() => update("gender", option)} className="h-5 w-5 accent-[#38bdf8]" />
                                {option}
                              </label>
                            ))}
                          </div>
                        </Row>
                        <TextRow label="Date of Birth" type="date" value={profile.dateOfBirth} onChange={(value) => update("dateOfBirth", value)} />
                        <Row label="Address">
                          <textarea aria-label="Address" value={profile.address} onChange={(event) => update("address", event.target.value)} maxLength={500} className="h-11 w-full min-w-0 resize-y rounded border border-zinc-300 bg-white px-2 py-1 text-[13px] text-zinc-800 outline-none focus:border-[#ff6933] focus:ring-1 focus:ring-[#ff6933]" />
                        </Row>
                        <TextRow label="Locality" value={profile.locality} onChange={(value) => update("locality", value)} placeholder="Enter a Locality" maxLength={120} />
                      </div>
                    </div>
                  </Section>

                  <Section title="Emergency Contact" className="sm:pl-[136px]">
                    <TextRow label="Name" value={profile.emergencyName} onChange={(value) => update("emergencyName", value)} maxLength={120} />
                    <Row label="Country Code">
                      <select aria-label="Emergency Country Code" value={profile.emergencyCountryCode} onChange={(event) => update("emergencyCountryCode", event.target.value)} className={inputClass}>
                        <option value="+91">India (+91)</option>
                      </select>
                    </Row>
                    <TextRow label="Number" value={profile.emergencyNumber} onChange={(value) => update("emergencyNumber", value.replace(/[^\d]/g, "").slice(0, 15))} maxLength={15} />
                    <TextRow label="Relationship" value={profile.emergencyRelationship} onChange={(value) => update("emergencyRelationship", value)} maxLength={80} />
                  </Section>

                </div>

                <div className="space-y-6">
                  <Section title="Lead Information">
                    <SelectRow label="Lead source" required value={profile.leadSource} onChange={(value) => update("leadSource", value)} options={LEAD_SOURCES} />
                  </Section>
                  <Section title="Member Manager">
                    {api.lockSalesRep ? (
                      <Row label="Sales Rep">
                        <input
                          aria-label="Sales Rep"
                          value={profile.salesRep}
                          readOnly
                          placeholder="Loading staff profile…"
                          className={`${selectClass} cursor-default`}
                          data-testid="input-sales-member-sales-rep"
                        />
                      </Row>
                    ) : (
                      <SelectRow label="Sales Rep" value={profile.salesRep} onChange={(value) => update("salesRep", value)} options={teamOptions} />
                    )}
                    <SelectRow label="Member Manager" value={profile.memberManager} onChange={(value) => update("memberManager", value)} options={teamOptions} />
                    <SelectRow label="Mailer List" value={profile.mailerList} onChange={(value) => update("mailerList", value)} options={MAILER_LISTS} />
                    <SelectRow label="General Trainer" value={profile.generalTrainer} onChange={(value) => update("generalTrainer", value)} options={trainerOptions} />
                  </Section>
                  <Section title="IDs">
                    <TextRow label="Attendance ID" value={profile.attendanceId} onChange={(value) => update("attendanceId", value)} maxLength={120} />
                    <TextRow label="Club ID" value={profile.clubId} onChange={(value) => update("clubId", value)} maxLength={120} />
                    <TextRow label="GST No" value={profile.gstNo} onChange={(value) => update("gstNo", value.toUpperCase())} maxLength={30} />
                    <SelectRow label="Country" required value={profile.country} onChange={(value) => update("country", value)} options={["India"]} />
                    <SelectRow label="State(Place of supply)" required value={profile.state} onChange={(value) => update("state", value)} options={STATES} />
                  </Section>
                  <Section title="Communication Preference Settings">
                    <YesNoToggle label="SMS" checked={profile.sms} onChange={(value) => update("sms", value)} />
                    <YesNoToggle label="Mail" checked={profile.mail} onChange={(value) => update("mail", value)} />
                    <YesNoToggle label="Push Notification" checked={profile.pushNotification} onChange={(value) => update("pushNotification", value)} />
                    <YesNoToggle label="WhatsApp" checked={profile.whatsapp} onChange={(value) => update("whatsapp", value)} />
                  </Section>
                </div>
              </div>
              </fieldset>
            )}

            {tab === "professional" && (
              <div className="space-y-8 px-0 sm:px-6">
                <Section title="Professional Information Primary Contact">
                  <TextRow label="Occupation" value={profile.occupation} onChange={(value) => update("occupation", value)} maxLength={120} />
                  <TextRow label="Company name" value={profile.employer} onChange={(value) => update("employer", value)} maxLength={160} />
                  <TextRow label="Official Email" type="email" value={profile.workEmail} onChange={(value) => update("workEmail", value)} maxLength={254} />
                </Section>
                {actionButtons}
              </div>
            )}

            {tab === "fitness" && (
              <div className="space-y-6">
                <Section title="Injuries and conditions">
                  <div className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-3 lg:grid-cols-5">
                    {INJURIES.map((injury) => (
                      <label key={injury} className="flex items-center gap-1.5 text-[13px] text-zinc-800">
                        <input type="checkbox" checked={profile.injuries?.includes(injury) ?? false} onChange={() => toggleInjury(injury)} className="h-3.5 w-3.5 accent-[#ff6933]" />
                        <span className="truncate" title={injury}>{injury}</span>
                      </label>
                    ))}
                  </div>
                </Section>
                {actionButtons}
              </div>
            )}

            {loadingError && (
              <div role="alert" className="mt-5 flex flex-wrap items-center gap-2 rounded border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span className="flex-1">{loadingError}</span>
                <button type="button" onClick={() => (gymId ? void loadPackages(gymId) : void loadBranches())} className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 font-semibold hover:bg-red-100" data-testid="button-retry-member-packages">
                  <RotateCcw className="h-3 w-3" /> Retry
                </button>
              </div>
            )}
            {saveError && <p role="alert" className="mt-4 rounded border border-red-200 bg-red-50 p-3 text-xs text-red-800">{saveError}</p>}
          </div>

          {tab === "personal" && (
            <div className="shrink-0 border-t border-zinc-200 bg-white px-3 py-3 sm:px-5">
              {actionButtons}
            </div>
          )}
        </form>
        </>)}
      </SheetContent>
    </Sheet>
  );
}
