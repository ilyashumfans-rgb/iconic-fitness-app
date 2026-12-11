import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearch } from "wouter";
import { ArrowLeft, Printer, UserRound, CreditCard, Phone, CalendarDays, Gift, Users, ShoppingBag, FileText, Activity, Dumbbell, ClipboardCheck, IdCard, CircleHelp, Pencil, Save, X } from "lucide-react";
import { CrmLogo } from "@/components/CrmLogo";
import { PartnerLayout, PartnerCard } from "@/components/partner/PartnerLayout";
import { PermissionGate, StaffLayout } from "@/components/staff/StaffLayout";
import { partnerApi } from "@/lib/partnerApi";
import type { PartnerGym } from "@/lib/partnerApi";
import type { YoactivBranchOption, YoactivMemberDetail, YoactivMemberRow } from "@/lib/adminApi";
import { hasStaffPermission, isSalesWorkspaceStaff, staffApi, type SavedSalesMemberProfile } from "@/lib/staffApi";
import { PersonalInfoTab } from "@/components/partner/member-profile/PersonalInfoTab";
import { ProfileEditor } from "@/components/partner/member-profile/ProfileEditor";
import { Field, Group } from "@/components/partner/member-profile/ProfileParts";
import { matchesServiceCardFilter, type ServiceCardFilter } from "@/lib/memberProfileMembershipFilter";
import { MemberProfileActions, type MemberProfileActionId } from "@/components/partner/member-profile/MemberProfileActions";
import type { PartnerMemberProfileActionData } from "@/lib/partnerApi";
import "@/components/partner/member-profile/member-profile.css";

export type Tab = "personal" | "professional" | "fitness";
type ProfileArea = "Profile" | "Service Card" | "Payments" | "Call Log" | "Appointments" | "Referrals" | "Family Member" | "Store" | "Documents" | "Attendance" | "Trial History" | "Training" | "Terms & Conditions";
type ProfileBranch = Pick<YoactivBranchOption, "branchId" | "gymId" | "branchName" | "gymLabel"> & { address?: string };
type Loaded = {
  branch: ProfileBranch;
  member: YoactivMemberRow;
  memberships: YoactivMemberDetail["memberships"];
  salesProfile?: SavedSalesMemberProfile | null;
  actions: PartnerMemberProfileActionData | null;
  actionsError: string | null;
};
type State = { kind: "loading" } | { kind: "invalid" } | { kind: "notfound"; what: string } | { kind: "error"; msg: string } | { kind: "ok"; data: Loaded };

function parseId(v: string | undefined): number | null {
  if (!v || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseLocalGymId(v: string | undefined): number | null {
  const match = /^gym-(\d+)$/.exec(v ?? "");
  return match ? parseId(match[1]) : null;
}

function parseMemberLookup(v: string | undefined): { id: number | null; mobile: string | null } {
  const mobileMatch = /^mobile-(\d{10})$/.exec(v ?? "");
  if (mobileMatch) return { id: null, mobile: mobileMatch[1] };
  return { id: parseId(v), mobile: null };
}

const normalizeMobile = (value: string) => value.replace(/\D/g, "").slice(-10);

const AREAS: { id: ProfileArea; icon: typeof UserRound }[] = [
  { id: "Profile", icon: UserRound }, { id: "Service Card", icon: IdCard },
  { id: "Payments", icon: CreditCard }, { id: "Call Log", icon: Phone },
  { id: "Appointments", icon: CalendarDays }, { id: "Referrals", icon: Gift },
  { id: "Family Member", icon: Users }, { id: "Store", icon: ShoppingBag },
  { id: "Documents", icon: FileText }, { id: "Attendance", icon: Activity },
  { id: "Trial History", icon: ClipboardCheck }, { id: "Training", icon: Dumbbell },
  { id: "Terms & Conditions", icon: FileText },
];
const areaElementId = (area: ProfileArea) =>
  `mp-area-${area.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
const TABS: { id: Tab; label: string }[] = [
  { id: "personal", label: "Personal Information" },
  { id: "professional", label: "Professional Information" },
  { id: "fitness", label: "Fitness Profile" },
];

const PROFILE_KEYS_BY_TAB: Record<Tab, (keyof SavedSalesMemberProfile)[]> = {
  personal: [
    "name", "email", "membershipNumber", "countryCode", "gender", "dateOfBirth", "age", "address", "locality",
    "emergencyName", "emergencyCountryCode", "emergencyNumber", "emergencyRelationship",
    "leadSource", "salesRep", "memberManager", "generalTrainer", "personalTrainer",
    "attendanceId", "rfIdCard", "clubId", "gstNo", "country", "state",
    "sms", "mail", "pushNotification", "whatsapp",
  ],
  professional: [
    "occupation", "employer", "industry", "designation", "workEmail", "workPhone", "workAddress",
  ],
  fitness: [
    "heightCm", "weightKg", "fitnessGoal", "experienceLevel", "activityLevel", "injuries",
    "medicalConditions", "movementLimitations", "fitnessNotes",
  ],
};

function blankProfile(member: YoactivMemberRow): SavedSalesMemberProfile {
  return {
    name: member.name,
    countryCode: "+91",
    mobile: member.mobile,
    email: member.email,
    membershipNumber: "",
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
    salesRep: "",
    memberManager: "",
    generalTrainer: "",
    personalTrainer: "",
    attendanceId: "",
    rfIdCard: "",
    clubId: "",
    gstNo: "",
    country: "",
    state: "",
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
  };
}

export default function PartnerMemberProfile() {
  const params = useParams<{ branchId: string; memberId: string }>();
  const search = useSearch();
  return <MemberProfileContent key={`${params.branchId}/${params.memberId}?${search}`} branchParam={params.branchId} memberParam={params.memberId} search={search} portal="partner" />;
}

export function StaffMemberProfile() {
  const params = useParams<{ branchId: string; memberId: string }>();
  const search = useSearch();
  return (
    <PermissionGate perm="clients.manage">
      <MemberProfileContent
        key={`${params.branchId}/${params.memberId}?${search}`}
        branchParam={params.branchId}
        memberParam={params.memberId}
        search={search}
        portal="staff"
      />
    </PermissionGate>
  );
}

function MemberProfileContent({ branchParam, memberParam, search, portal }: {
  branchParam?: string;
  memberParam?: string;
  search: string;
  portal: "partner" | "staff";
}) {
  const localGymId = parseLocalGymId(branchParam);
  const branchId = localGymId === null ? parseId(branchParam) : null;
  const memberLookup = parseMemberLookup(memberParam);
  const memberId = memberLookup.id;
  const memberMobile = memberLookup.mobile;
  const query = new URLSearchParams(search);
  const billId = parseId(query.get("billId") ?? undefined);
  const bookingId = parseId(query.get("bookingId") ?? undefined);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [tab, setTab] = useState<Tab>("personal");
  const initialAreaParam = query.get("area");
  const initialArea: ProfileArea =
    AREAS.some((entry) => entry.id === initialAreaParam)
      ? (initialAreaParam as ProfileArea)
      : "Profile";
  const [area, setArea] = useState<ProfileArea>(initialArea);
  const [canEditProfile, setCanEditProfile] = useState(false);
  const [canEditPersonalInfo, setCanEditPersonalInfo] = useState(false);
  const [canManageActions, setCanManageActions] = useState(false);
  const [allowedActions, setAllowedActions] = useState<MemberProfileActionId[]>([]);
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<SavedSalesMemberProfile | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState("");
  const [profileSavedMessage, setProfileSavedMessage] = useState("");
  const [profileActionMessage, setProfileActionMessage] = useState("");
  const seq = useRef(0);

  useEffect(() => {
    let active = true;
    if (portal === "staff") {
      staffApi.me().then((staff) => {
        if (!active) return;
        const permissions = new Set(staff.permissions);
        // Staff profiles are read-only here; the branch member page has the
        // supported edit flow and enforces the personal-information switch.
        setCanEditProfile(false);
        setCanEditPersonalInfo(false);
        const allowed: MemberProfileActionId[] = [];
        if (permissions.has("clients.manage")) {
          allowed.push("transfer", "call", "appointment");
        }
        if (permissions.has("crm.billing")) {
          allowed.push("advance");
          if (isSalesWorkspaceStaff(staff)) {
            allowed.push("invoice", "payment-link");
          }
        }
        setAllowedActions(allowed);
        setCanManageActions(allowed.length > 0);
        if (!permissions.has("clients.manage")) setState({ kind: "notfound", what: "Member-directory access is not enabled for this account." });
      }).catch(() => {
        if (active) setCanEditProfile(false);
      });
      return () => { active = false; };
    }
    void partnerApi.me()
      .then((partner) => {
        if (!active) return;
        const permissions = new Set(partner.permissions ?? []);
        setCanEditProfile(permissions.has("member.profile.edit"));
        setCanEditPersonalInfo(permissions.has("member.personal_info.edit"));
        setCanManageActions(!partner.isStaff && permissions.has("member.profile_actions"));
        setAllowedActions([]);
      })
      .catch(() => {
        if (active) setCanEditProfile(false);
      });
    return () => { active = false; };
  }, [portal]);

  const load = useCallback(async () => {
    const my = ++seq.current;
    const alive = () => seq.current === my;
    setState({ kind: "loading" }); // clears previous PII immediately
    if ((branchId === null && localGymId === null) || (memberId === null && memberMobile === null)) return setState({ kind: "invalid" });
    try {
      if (localGymId !== null) {
        if (!memberMobile) return setState({ kind: "invalid" });
        if (portal === "staff") {
          const staff = await staffApi.me();
          if (!alive()) return;
          if (staff.gymId !== localGymId) {
            return setState({ kind: "notfound", what: "This branch is not available to your staff account." });
          }
          const [savedResult, bookingResult, billResult, actionsResult] = await Promise.allSettled([
            staffApi.memberProfiles.get(memberMobile),
            staffApi.enrollments.list(),
            billId === null ? Promise.resolve(null) : staffApi.memberProfiles.bill(billId),
            staffApi.memberProfileActions.list(memberMobile),
          ]);
          if (!alive()) return;
          const salesProfile = savedResult.status === "fulfilled" ? savedResult.value.profile : null;
          const allBookings = bookingResult.status === "fulfilled" ? bookingResult.value : [];
          const bookings = allBookings.filter((row) =>
            row.gymId === localGymId && normalizeMobile(row.mobile) === memberMobile,
          );
          const selectedBooking = bookingId === null
            ? null
            : bookings.find((row) => row.id === bookingId) ?? null;
          let bill = billResult.status === "fulfilled" ? billResult.value : null;
          if (bill && (bill.gymId !== localGymId || normalizeMobile(bill.mobile) !== memberMobile)) bill = null;
          if (!salesProfile && !bookings.length && !bill) {
            return setState({ kind: "notfound", what: "No member or purchase record was found at this branch." });
          }
          const branchName = staff.gymName || "Your branch";
          const localMemberships: YoactivMemberDetail["memberships"] = bookings.map((row) => ({
            branchId: 0,
            branchName: row.gymName || branchName,
            planName: row.packageName,
            serviceName: row.kind === "pt" ? "Personal Training" : "Membership",
            status: row.paymentStatus,
            startDate: row.startDate || null,
            expiryDate: row.endDate,
            sessionsTotal: null,
            sessionsUsed: null,
            billId: String(row.id),
            invoiceDate: dateInIST(row.createdAt),
            amountInr: row.amountInr,
            discountInr: null,
          }));
          if (bill) {
            for (const line of bill.lines) {
              localMemberships.push({
                branchId: 0,
                branchName,
                planName: line.description,
                serviceName: line.serviceName,
                status: bill.pendingInr > 0 ? "pending" : bill.paidInr > 0 ? "paid" : "unpaid",
                startDate: line.startDate || null,
                expiryDate: line.expiryDate || null,
                sessionsTotal: null,
                sessionsUsed: null,
                billId: String(bill.billId),
                invoiceDate: bill.invoiceDate,
                amountInr: line.totalInr,
                discountInr: line.discountInr,
              });
            }
          }
          const serviceCard = salesProfile?.serviceCard;
          if (serviceCard && !localMemberships.some((row) =>
            row.planName === serviceCard.packageName && row.startDate === serviceCard.startDate,
          )) {
            localMemberships.push({
              branchId: 0,
              branchName,
              planName: serviceCard.packageName,
              serviceName: serviceCard.serviceName,
              status: "recorded",
              startDate: serviceCard.startDate || null,
              expiryDate: null,
              sessionsTotal: null,
              sessionsUsed: null,
              billId: "profile",
              invoiceDate: serviceCard.startDate,
              amountInr: serviceCard.amountInr,
              discountInr: null,
            });
          }
          const latestBooking = selectedBooking ?? bookings[0];
          const member: YoactivMemberRow = {
            memberId: 0,
            name: salesProfile?.name || bill?.memberName || latestBooking?.memberName || "Member",
            mobile: memberMobile,
            email: salesProfile?.email || bill?.email || "",
            status: salesProfile ? "Profile recorded" : "Purchase record",
            photoUrl: salesProfile?.photoUrl || null,
          };
          return setState({
            kind: "ok",
            data: {
              branch: { branchId: 0, gymId: localGymId, branchName, gymLabel: branchName, address: "" },
              member,
              memberships: localMemberships,
              salesProfile,
              actions: actionsResult.status === "fulfilled" ? actionsResult.value : null,
              actionsError: actionsResult.status === "rejected"
                ? actionsResult.reason instanceof Error ? actionsResult.reason.message : "Member actions could not be loaded."
                : null,
            },
          });
        }
        const [gyms, savedResult, bookingResult, actionsResult] = await Promise.allSettled([
          partnerApi.gyms.list(),
          partnerApi.memberProfiles.get(localGymId, memberMobile),
          partnerApi.packageBookings.list(),
          partnerApi.memberProfileActions.list(localGymId, memberMobile),
        ]);
        if (!alive()) return;
        if (gyms.status === "rejected") throw gyms.reason;
        const gym = gyms.value.find((row: PartnerGym) => row.id === localGymId);
        if (!gym) return setState({ kind: "notfound", what: "This branch is not available to your account." });
        const salesProfile = savedResult.status === "fulfilled" ? savedResult.value.profile : null;
        const allBookings = bookingResult.status === "fulfilled" ? bookingResult.value : [];
        const bookings = allBookings.filter((row) =>
          row.gymId === localGymId && normalizeMobile(row.mobile) === memberMobile,
        );
        const selectedBooking = bookingId === null
          ? null
          : bookings.find((row) => row.id === bookingId) ?? null;
        let bill: Awaited<ReturnType<typeof partnerApi.memberProfiles.bill>> | null = null;
        if (billId !== null) {
          try {
            bill = await partnerApi.memberProfiles.bill(billId);
          } catch {
            // The saved profile and purchase rows can still fill the record.
          }
        }
        if (!alive()) return;
        if (bill && (bill.gymId !== localGymId || normalizeMobile(bill.mobile) !== memberMobile)) {
          bill = null;
        }
        if (!salesProfile && !bookings.length && !bill) {
          return setState({ kind: "notfound", what: "No member or purchase record was found at this branch." });
        }
        const localMemberships: YoactivMemberDetail["memberships"] = bookings.map((row) => ({
          branchId: 0,
          branchName: gym.name,
          planName: row.packageName,
          serviceName: row.serviceName,
          status: row.status,
          startDate: row.startDate || null,
          expiryDate: null,
          sessionsTotal: null,
          sessionsUsed: null,
          billId: String(row.id),
          invoiceDate: dateInIST(row.paidAt || row.createdAt),
          amountInr: row.amountInr,
          discountInr: null,
        }));
        if (bill) {
          for (const line of bill.lines) {
            localMemberships.push({
              branchId: 0,
              branchName: gym.name,
              planName: line.description,
              serviceName: line.serviceName,
              status: bill.pendingInr > 0 ? "pending" : bill.paidInr > 0 ? "paid" : "unpaid",
              startDate: line.startDate || null,
              expiryDate: line.expiryDate || null,
              sessionsTotal: null,
              sessionsUsed: null,
              billId: String(bill.billId),
              invoiceDate: bill.invoiceDate,
              amountInr: line.totalInr,
              discountInr: line.discountInr,
            });
          }
        }
        const serviceCard = salesProfile?.serviceCard;
        if (serviceCard && !localMemberships.some((row) =>
          row.planName === serviceCard.packageName && row.startDate === serviceCard.startDate,
        )) {
          localMemberships.push({
            branchId: 0,
            branchName: gym.name,
            planName: serviceCard.packageName,
            serviceName: serviceCard.serviceName,
            status: "recorded",
            startDate: serviceCard.startDate || null,
            expiryDate: null,
            sessionsTotal: null,
            sessionsUsed: null,
            billId: "profile",
            invoiceDate: serviceCard.startDate,
            amountInr: serviceCard.amountInr,
            discountInr: null,
          });
        }
        const latestBooking = selectedBooking ?? bookings[0];
        const member: YoactivMemberRow = {
          memberId: 0,
          name: salesProfile?.name || bill?.memberName || latestBooking?.memberName || "Member",
          mobile: memberMobile,
          email: salesProfile?.email || bill?.email || "",
          status: salesProfile ? "Profile recorded" : "Purchase record",
          photoUrl: salesProfile?.photoUrl || null,
        };
        return setState({
          kind: "ok",
          data: {
            branch: { branchId: 0, gymId: localGymId, branchName: gym.name, gymLabel: gym.name, address: gym.address },
            member,
            memberships: localMemberships,
            salesProfile,
            actions: actionsResult.status === "fulfilled" ? actionsResult.value : null,
            actionsError: actionsResult.status === "rejected"
              ? actionsResult.reason instanceof Error ? actionsResult.reason.message : "Member actions could not be loaded."
              : null,
          },
        });
      }
      if (branchId === null) return setState({ kind: "invalid" });
      const branches = await partnerApi.yoactiv.branches();
      if (!alive()) return;
      const branch = branches.find((b) => b.branchId === branchId);
      if (!branch) return setState({ kind: "notfound", what: "This branch is not available to your account." });
      const rows = await partnerApi.yoactiv.members(branchId);
      if (!alive()) return;
      const member = rows.find((m) =>
        memberMobile !== null
          ? normalizeMobile(m.mobile) === memberMobile
          : m.memberId === memberId,
      );
      if (!member) return setState({ kind: "notfound", what: "No member matching this record was found at this branch." });
      let memberships: YoactivMemberDetail["memberships"] = [];
      {
        const detail = await partnerApi.yoactiv.memberDetail(
          member.mobile,
          branchId,
          member.memberId,
        );
        if (!alive()) return;
        memberships = detail.memberships.filter((membership) => membership.branchId === branchId);
      }
      let salesProfile: SavedSalesMemberProfile | null = null;
      if (branch.gymId && normalizeMobile(member.mobile).length === 10) {
        try {
          salesProfile = (await partnerApi.memberProfiles.get(branch.gymId, member.mobile)).profile;
        } catch {
          // Directory data remains readable if the optional GYMCO profile is unavailable.
        }
      }
      if (!alive()) return;
      let actions: PartnerMemberProfileActionData | null = null;
      let actionsError: string | null = null;
      if (branch.gymId) {
        try {
          actions = await partnerApi.memberProfileActions.list(branch.gymId, member.mobile);
        } catch (error) {
          actionsError = error instanceof Error ? error.message : "Member actions could not be loaded.";
        }
      }
      if (!alive()) return;
      setState({ kind: "ok", data: { branch, member, memberships, salesProfile, actions, actionsError } });
    } catch (e) {
      if (alive()) setState({ kind: "error", msg: e instanceof Error ? e.message : String(e) });
    }
  }, [branchId, localGymId, memberId, memberMobile, billId, bookingId, portal]);

  useEffect(() => {
    setTab("personal");
    void load();
    return () => { seq.current++; };
  }, [load]);

  const startEditing = () => {
    if (state.kind !== "ok") return;
    const defaults = blankProfile(state.data.member);
    const saved = state.data.salesProfile ?? defaults;
    setDraft({
      ...defaults,
      ...saved,
      name: saved.name || defaults.name,
      email: saved.email || defaults.email,
      injuries: Array.isArray(saved.injuries) ? saved.injuries : defaults.injuries,
    });
    setProfileSaveError("");
    setProfileSavedMessage("");
    setIsEditing(true);
  };

  const changeDraft = (key: keyof SavedSalesMemberProfile, value: string | boolean | string[]) => {
    setDraft((current) => current ? { ...current, [key]: value } as SavedSalesMemberProfile : current);
  };

  const saveEditedProfile = async () => {
    if (state.kind !== "ok" || !draft || !state.data.branch.gymId) return;
    setSavingProfile(true);
    setProfileSaveError("");
    setProfileSavedMessage("");
    const patch = Object.fromEntries(
      PROFILE_KEYS_BY_TAB[tab].map((key) => [key, draft[key]]),
    ) as Partial<SavedSalesMemberProfile>;
    try {
      await partnerApi.memberProfiles.update(state.data.branch.gymId, state.data.member.mobile, patch);
      setState((current) => current.kind === "ok"
        ? {
            ...current,
            data: {
              ...current.data,
              salesProfile: {
                ...blankProfile(current.data.member),
                ...(current.data.salesProfile ?? {}),
                ...patch,
              },
            },
          }
        : current);
      setIsEditing(false);
      setDraft(null);
      setProfileSavedMessage("Profile details saved to this branch.");
    } catch (error) {
      setProfileSaveError(error instanceof Error ? error.message : "Could not save profile details.");
    } finally {
      setSavingProfile(false);
    }
  };

  const name = state.kind === "ok" ? state.data.member.name || "Unnamed member" : "";
  const canEditCurrentTab = tab === "personal" ? canEditPersonalInfo : canEditProfile;

  const profileBody = (
    <PartnerCard>
        <div className="mp-root">
          <div className="mp-header">
            <div className="mp-title-wrap">
              <CrmLogo className="mp-brand-mark" />
              <div><p className="mp-eyebrow">MEMBER RECORD · BRANCH SCOPED</p><h2 className="mp-title" data-testid="text-profile-title">{area}{name ? ` — ${name}` : ""}</h2></div>
            </div>
            <div className="mp-actions mp-noprint">
              <Link href={portal === "staff" ? "/staff/clients" : "/partner/members"} className="mp-btn mp-btn-back" data-testid="link-back-members"><ArrowLeft className="h-4 w-4" />Back to members</Link>
              <button type="button" className="mp-btn mp-btn-print" onClick={() => window.print()} disabled={state.kind !== "ok"} data-testid="button-print-profile"><Printer className="h-4 w-4" />Print profile</button>
              {state.kind === "ok" && canManageActions && state.data.branch.gymId !== null && (
                <MemberProfileActions
                  gymId={state.data.branch.gymId}
                  portal={portal}
                  allowedActions={portal === "staff" ? allowedActions : undefined}
                  memberName={state.data.member.name || state.data.salesProfile?.name || "Member"}
                  mobile={state.data.member.mobile}
                  email={state.data.salesProfile?.email || state.data.member.email}
                  countryCode={state.data.salesProfile?.countryCode || "+91"}
                  profile={state.data.salesProfile ?? null}
                  branchName={state.data.branch.branchName ?? state.data.branch.gymLabel ?? "Branch"}
                  branchAddress={state.data.branch.address ?? ""}
                  onSaved={async (message) => {
                    setProfileActionMessage(message);
                    await load();
                  }}
                />
              )}
            </div>
          </div>
          {state.kind === "ok" && !canManageActions && <p className="mp-note mp-noprint">Member follow-up actions are not enabled for this account.</p>}
          {profileActionMessage && <p className="mp-edit-message mp-noprint" role="status" data-testid="status-member-profile-action">{profileActionMessage}</p>}

          {state.kind === "loading" && (
            <div className="mp-body" aria-busy="true" role="status">
              <span className="sr-only">Loading member profile</span>
              {Array.from({ length: 8 }).map((_, i) => <div key={i} className="mp-skel" style={{ width: `${40 + ((i * 17) % 50)}%`, marginBottom: 12 }} />)}
            </div>
          )}
          {state.kind === "invalid" && <div className="mp-body"><div className="mp-empty">This profile link is invalid.</div></div>}
          {state.kind === "notfound" && <div className="mp-body"><div className="mp-empty" data-testid="status-not-found">{state.what}</div></div>}
          {state.kind === "error" && (
            <div className="mp-body"><div className="mp-empty" role="alert">
              <p>Could not load this profile: {state.msg}</p>
              <button type="button" className="mp-btn" style={{ marginTop: 10 }} onClick={() => void load()} data-testid="button-retry">Retry</button>
            </div></div>
          )}
          {state.kind === "ok" && (
            <>
              <nav className="mp-area-nav mp-noprint" aria-label="Member record sections">
                {AREAS.map(({ id, icon: Icon }) => (
                  <button key={id} id={areaElementId(id)} type="button" className="mp-area-link" aria-current={area === id ? "page" : undefined} onClick={() => { setArea(id); setTab("personal"); setIsEditing(false); setDraft(null); }} data-testid={`area-${id.toLowerCase().replace(/[^a-z]+/g, "-")}`}><Icon aria-hidden="true" />{id}</button>
                ))}
              </nav>
              <div className="mp-body" role="tabpanel" id="mp-panel" aria-labelledby={area === "Profile" ? `mp-tab-${tab}` : areaElementId(area)}>
                {area === "Profile" ? <>
                  <div className="mp-tab-header">
                    <div className="mp-tabs mp-noprint" role="tablist" aria-label="Profile details">
                      {TABS.map((t) => <button key={t.id} id={`mp-tab-${t.id}`} role="tab" type="button" className="mp-tab" aria-selected={tab === t.id} aria-controls="mp-panel" onClick={() => { setTab(t.id); setIsEditing(false); setDraft(null); setProfileSaveError(""); }} data-testid={`tab-${t.id}`}>{t.label}</button>)}
                    </div>
                    {canEditCurrentTab && state.data.branch.gymId !== null && (
                      <button
                        type="button"
                        className="mp-btn mp-noprint"
                        onClick={() => {
                          if (isEditing) {
                            setIsEditing(false);
                            setDraft(null);
                            setProfileSaveError("");
                          } else {
                            startEditing();
                          }
                        }}
                        data-testid="button-edit-profile-details"
                      >
                        {isEditing ? <X className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
                        {isEditing ? "Cancel editing" : "Edit all fields on this tab"}
                      </button>
                    )}
                  </div>
                  {profileSavedMessage && <p className="mp-edit-message mp-noprint" role="status">{profileSavedMessage}</p>}
                  {isEditing && draft ? (
                    <form
                      onSubmit={(event) => { event.preventDefault(); void saveEditedProfile(); }}
                      data-testid="form-edit-profile-details"
                    >
                      <ProfileEditor tab={tab} profile={draft} onChange={changeDraft} />
                      {profileSaveError && <p className="mp-edit-message" role="alert">{profileSaveError}</p>}
                      <div className="mp-edit-actions mp-noprint">
                        <button type="submit" className="mp-btn mp-btn-print" disabled={savingProfile} data-testid="button-save-profile-details">
                          <Save className="h-4 w-4" />{savingProfile ? "Saving…" : "Save details"}
                        </button>
                        <button type="button" className="mp-btn" disabled={savingProfile} onClick={() => { setIsEditing(false); setDraft(null); }} data-testid="button-cancel-profile-edit">Cancel</button>
                      </div>
                    </form>
                  ) : tab === "personal" ? (
                    <PersonalInfoTab
                      member={state.data.member}
                      branch={state.data.branch}
                      memberships={state.data.memberships}
                      profile={state.data.salesProfile}
                      canEdit={canEditPersonalInfo && state.data.branch.gymId !== null}
                      onEdit={startEditing}
                    />
                  ) : state.data.salesProfile ? (
                    tab === "professional"
                      ? <ProfessionalProfileDetails profile={state.data.salesProfile} canEdit={canEditProfile && state.data.branch.gymId !== null} onEdit={startEditing} />
                      : <FitnessProfileDetails profile={state.data.salesProfile} canEdit={canEditProfile && state.data.branch.gymId !== null} onEdit={startEditing} />
                  ) : (
                    <div className="mp-unavailable">
                      <span className="mp-unavailable-mark">C</span>
                      <h3>{tab === "professional" ? "Professional Information" : "Fitness Profile"}</h3>
                      {canEditProfile && state.data.branch.gymId !== null
                        ? <>
                            <p>No {tab === "professional" ? "professional" : "fitness"} details have been saved for this branch yet.</p>
                            <button type="button" className="mp-btn mp-btn-print" onClick={startEditing}><Pencil className="h-4 w-4" />Add {tab === "professional" ? "professional" : "fitness"} details</button>
                          </>
                        : <p>Branch profile editing is available to the branch owner when this branch is connected to GYMCO.</p>}
                    </div>
                  )}
                </> : <AreaContent area={area} memberships={state.data.memberships} actions={state.data.actions} actionsError={state.data.actionsError} />}
              </div>
            </>
          )}
        </div>
    </PartnerCard>
  );
  return portal === "staff"
    ? <StaffLayout title="Member Profile" layoutVariant="branch" branchLabel={state.kind === "ok" ? state.data.branch.branchName ?? undefined : undefined}>{profileBody}</StaffLayout>
    : <PartnerLayout title="Member Profile">{profileBody}</PartnerLayout>;
}

function ProfessionalProfileDetails({ profile, canEdit, onEdit }: { profile: SavedSalesMemberProfile; canEdit: boolean; onEdit: () => void }) {
  const edit = canEdit ? onEdit : undefined;
  return (
    <div className="space-y-5">
      <Group title="Lead and member management">
        <Field label="Lead source" value={profile.leadSource} onEdit={edit} />
        <Field label="Sales Rep" value={profile.salesRep} onEdit={edit} />
        <Field label="Member Manager" value={profile.memberManager} onEdit={edit} />
        <Field label="General Trainer" value={profile.generalTrainer} onEdit={edit} />
        <Field label="Personal Trainer" value={profile.personalTrainer} onEdit={edit} />
      </Group>
      <Group title="Professional Information">
        <Field label="Occupation" value={profile.occupation} onEdit={edit} />
        <Field label="Employer" value={profile.employer} onEdit={edit} />
        <Field label="Industry" value={profile.industry} onEdit={edit} />
        <Field label="Designation" value={profile.designation} onEdit={edit} />
        <Field label="Work email" value={profile.workEmail} onEdit={edit} />
        <Field label="Work phone" value={profile.workPhone} onEdit={edit} />
        <Field label="Work address" value={profile.workAddress} onEdit={edit} />
      </Group>
      <Group title="IDs and billing">
        <Field label="Membership number" value={profile.membershipNumber} onEdit={edit} />
        <Field label="Attendance ID" value={profile.attendanceId} onEdit={edit} />
        <Field label="RF ID card" value={profile.rfIdCard} onEdit={edit} />
        <Field label="Club ID" value={profile.clubId} onEdit={edit} />
        <Field label="GST No" value={profile.gstNo} onEdit={edit} />
        <Field label="Country" value={profile.country} onEdit={edit} />
        <Field label="State" value={profile.state} onEdit={edit} />
      </Group>
    </div>
  );
}

function FitnessProfileDetails({ profile, canEdit, onEdit }: { profile: SavedSalesMemberProfile; canEdit: boolean; onEdit: () => void }) {
  const edit = canEdit ? onEdit : undefined;
  return (
    <div className="mp-grid">
      <Group title="Fitness Profile">
        <Field label="Height" value={profile.heightCm ? `${profile.heightCm} cm` : ""} onEdit={edit} />
        <Field label="Weight" value={profile.weightKg ? `${profile.weightKg} kg` : ""} onEdit={edit} />
        <Field label="Fitness goal" value={profile.fitnessGoal} onEdit={edit} />
        <Field label="Experience level" value={profile.experienceLevel} onEdit={edit} />
        <Field label="Activity level" value={profile.activityLevel} onEdit={edit} />
        <Field label="Injuries" value={(profile.injuries ?? []).join(", ")} onEdit={edit} />
      </Group>
      <Group title="Health Information">
        <Field label="Medical conditions" value={profile.medicalConditions} onEdit={edit} />
        <Field label="Movement limitations" value={profile.movementLimitations} onEdit={edit} />
        <Field label="Fitness notes" value={profile.fitnessNotes} onEdit={edit} />
      </Group>
    </div>
  );
}

function AreaContent({
  area, memberships, actions, actionsError,
}: {
  area: ProfileArea;
  memberships: Loaded["memberships"];
  actions: PartnerMemberProfileActionData | null;
  actionsError: string | null;
}) {
  const [serviceFilter, setServiceFilter] = useState<ServiceCardFilter>("all");
  if (area === "Service Card") {
    const todayIst = dateInIST(new Date().toISOString());
    const visibleMemberships = memberships.filter((membership) => {
      return matchesServiceCardFilter(membership, serviceFilter, todayIst);
    });
    return <section className="mp-area-content">
      <div className="mp-section-heading"><div><p className="mp-eyebrow">MEMBERSHIP SNAPSHOT</p><h3>Service Card</h3></div><span className="mp-count">{memberships.length} {memberships.length === 1 ? "record" : "records"}</span></div>
      <div className="mp-filter-row" role="group" aria-label="Filter service cards">
        {(["all", "active", "expired"] as const).map((filter) => (
          <button key={filter} type="button" className="mp-filter-chip" aria-pressed={serviceFilter === filter} onClick={() => setServiceFilter(filter)}>
            {filter === "all" ? "All" : filter === "active" ? "Active" : "Expired"}
          </button>
        ))}
      </div>
      {visibleMemberships.length ? <div className="mp-membership-cards">{visibleMemberships.map((m, index) => <article className="mp-membership-card" key={`${m.branchId}-${m.billId}-${index}`}>
        <div className="mp-membership-top"><span className="mp-membership-kicker">{m.serviceName || "Membership"}</span><span className="mp-status">{m.status || "Status unavailable"}</span></div>
        <h4>{m.planName || "Plan not named"}</h4><p className="mp-branch-line">{m.branchName || `Branch ${m.branchId}`}</p>
        <div className="mp-card-meta"><div><span>Starts</span><strong>{dateLabel(m.startDate)}</strong></div><div><span>Expires</span><strong>{dateLabel(m.expiryDate)}</strong></div><div><span>Sessions</span><strong>{m.sessionsTotal !== null ? `${m.sessionsUsed ?? 0} / ${m.sessionsTotal}` : "Not available"}</strong></div></div>
      </article>)}</div> : <EmptyArea message={memberships.length ? `No ${serviceFilter} membership records are available for this member at this branch.` : "No service-card membership records are available for this member at this branch."} />}
    </section>;
  }
  if (area === "Payments") {
    return <section className="mp-area-content">
      <div className="mp-section-heading"><div><p className="mp-eyebrow">BRANCH MEMBERSHIP RECORDS</p><h3>Payments</h3></div><span className="mp-count">{memberships.length} {memberships.length === 1 ? "record" : "records"}</span></div>
      {memberships.length ? (
        <>
          <div className="overflow-x-auto">
            <table className="mp-table mp-payments-table">
              <caption className="sr-only">Membership invoice details available for this branch</caption>
              <thead><tr><th scope="col">Invoice date</th><th scope="col">Membership</th><th scope="col">Branch</th><th scope="col">Bill ID</th><th scope="col">Status</th><th scope="col">Amount</th><th scope="col">Discount</th></tr></thead>
              <tbody>{memberships.map((membership, index) => (
                <tr key={`${membership.branchId}-${membership.billId}-${index}`}>
                  <td>{dateLabel(membership.invoiceDate)}</td>
                  <td><strong>{membership.planName || "Plan not named"}</strong>{membership.serviceName && <span className="mp-payment-subtitle">{membership.serviceName}</span>}</td>
                  <td>{membership.branchName || `Branch ${membership.branchId}`}</td>
                  <td>{membership.billId || "Not available"}</td>
                  <td>{membership.status || "Not available"}</td>
                  <td>{moneyLabel(membership.amountInr)}</td>
                  <td>{moneyLabel(membership.discountInr)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="mp-source-note">Payment settlement, tax, payment mode, and receipt details are not included in this member source.</p>
        </>
      ) : <EmptyArea message="No membership invoice records are available for this member at this branch." />}
      {actionsError && <p className="mp-edit-message" role="alert">{actionsError}</p>}
      <div className="mt-8">
        <div className="mp-section-heading"><div><p className="mp-eyebrow">BRANCH BILLING</p><h3>Invoices and advances</h3></div></div>
        {actions?.invoices.length ? (
          <div className="overflow-x-auto">
            <table className="mp-table" data-testid="table-member-invoices">
              <caption className="sr-only">Saved desk invoices for this member</caption>
              <thead><tr><th scope="col">Invoice</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Total</th><th scope="col">Paid</th><th scope="col">Due</th></tr></thead>
              <tbody>{actions.invoices.map((invoice) => <tr key={invoice.id} data-testid={`row-member-invoice-${invoice.id}`}><td>#{invoice.id} · {invoice.billType}</td><td>{dateLabel(invoice.invoiceDate)}</td><td>{invoice.status}</td><td>{moneyLabel(invoice.totalInr)}</td><td>{moneyLabel(invoice.paidInr)}</td><td>{moneyLabel(invoice.pendingInr)}</td></tr>)}</tbody>
            </table>
          </div>
        ) : !actionsError ? <p className="mp-source-note">No desk invoices are saved for this member.</p> : null}
        <h4 className="mt-6 text-base font-bold">Advance payments</h4>
        {actions?.advancePayments.length ? (
          <p className="mp-source-note" data-testid="text-advance-payment-balance">
            Unapplied advance total: {moneyLabel(actions.advancePayments.reduce((total, row) => total + row.amountInr, 0))}. These amounts are not included in invoice paid totals.
          </p>
        ) : null}
        {actions?.advancePayments.length ? (
          <div className="overflow-x-auto">
            <table className="mp-table" data-testid="table-member-advance-payments">
              <caption className="sr-only">Advance payments recorded separately from invoices</caption>
              <thead><tr><th scope="col">Date</th><th scope="col">Amount</th><th scope="col">Method</th><th scope="col">Reference</th><th scope="col">Note</th></tr></thead>
              <tbody>{actions.advancePayments.map((advance) => <tr key={advance.id} data-testid={`row-member-advance-${advance.id}`}><td>{new Date(advance.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</td><td>{moneyLabel(advance.amountInr)}</td><td>{advance.paymentMode}</td><td>{advance.reference || "—"}</td><td>{advance.note || "Not applied to an invoice"}</td></tr>)}</tbody>
            </table>
          </div>
        ) : !actionsError ? <p className="mp-source-note">No advance payments are recorded for this member.</p> : null}
      </div>
    </section>;
  }
  if (area === "Call Log") {
    return <section className="mp-area-content">
      <div className="mp-section-heading"><div><p className="mp-eyebrow">MEMBER FOLLOW-UP</p><h3>Call Log</h3></div><span className="mp-count">{actions?.calls.length ?? 0} records</span></div>
      {actionsError ? <div className="mp-empty" role="alert">{actionsError}</div> : actions?.calls.length
        ? <div className="space-y-3">{actions.calls.map((call) => <article key={call.id} className="rounded-lg border border-zinc-200 bg-white p-4" data-testid={`row-member-call-${call.id}`}><div className="flex flex-wrap items-center justify-between gap-2"><strong className="capitalize">{call.outcome.replaceAll("_", " ")}</strong><time className="text-sm text-zinc-500">{new Date(call.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</time></div><p className="mb-0 mt-2 text-sm text-zinc-700">{call.note || "No note added."}</p></article>)}</div>
        : <EmptyArea message="No call records have been saved for this member." />}
    </section>;
  }
  if (area === "Appointments") {
    return <section className="mp-area-content">
      <div className="mp-section-heading"><div><p className="mp-eyebrow">SCHEDULED VISITS</p><h3>Appointments</h3></div><span className="mp-count">{actions?.appointments.length ?? 0} records</span></div>
      {actionsError ? <div className="mp-empty" role="alert">{actionsError}</div> : actions?.appointments.length
        ? <div className="space-y-3">{actions.appointments.map((appointment) => <article key={appointment.id} className="rounded-lg border border-zinc-200 bg-white p-4" data-testid={`row-member-appointment-${appointment.id}`}><div className="flex flex-wrap items-center justify-between gap-2"><div><strong>{appointment.appointmentType}</strong><span className="ml-2 rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">{appointment.status}</span></div><time className="text-sm text-zinc-500">{new Date(appointment.scheduledAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</time></div><p className="mb-0 mt-2 text-sm text-zinc-700">{appointment.note || "No note added."}</p></article>)}</div>
        : <EmptyArea message="No appointments have been saved for this member." />}
    </section>;
  }
  if (area === "Profile") return null;
  return <section className="mp-area-content">
    <div className="mp-section-heading"><div><p className="mp-eyebrow">MEMBER RECORD</p><h3>{area}</h3></div><span className="mp-source-tag">Branch-scoped</span></div>
    <EmptyArea message={`${area} records are not available from the current member detail source.`} />
  </section>;
}

function EmptyArea({ message }: { message: string }) {
  return <div className="mp-unavailable"><span className="mp-unavailable-mark"><CircleHelp aria-hidden="true" /></span><h4>No records to show</h4><p>{message}</p></div>;
}

function dateLabel(value: string | null) {
  if (!value) return "Not available";
  const parts = value.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : value;
}

function moneyLabel(value: number | null) {
  return value === null ? "Not available" : `₹${value.toLocaleString("en-IN")}`;
}

function dateInIST(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
