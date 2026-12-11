import { useEffect, useState, type KeyboardEvent } from "react";
import { PartnerLayout, PartnerCard } from "@/components/partner/PartnerLayout";
import { useLocation, useSearch } from "wouter";
import { partnerApi } from "@/lib/partnerApi";
import { ClientRenewals } from "@/components/renewals/ClientRenewals";
import { PartnerTrainerBookingsPanel } from "@/components/partner/PartnerTrainerBookingsPanel";
import { PartnerMembershipPurchases } from "@/components/partner/PartnerMembershipPurchases";
import { SalesAddMemberSheet, type AddMemberApi } from "@/components/staff/SalesAddMemberSheet";
import { request, type StaffMembershipPackage } from "@/lib/staffApi";
import { UserPlus } from "lucide-react";
import { MemberBillsPanel, type MemberBillEditApi, type MemberBillRow } from "@/components/staff/MemberBillsPanel";
import { BilledMemberProfileDialog } from "@/components/partner/BilledMemberProfileDialog";
import type { SavedSalesMemberProfile } from "@/lib/staffApi";
import {
  YoactivMembersBrowser,
  type YoactivMembersApi,
} from "@/components/YoactivMembersBrowser";

const api: YoactivMembersApi = {
  branches: partnerApi.yoactiv.branches,
  members: partnerApi.yoactiv.members,
  memberDetail: partnerApi.yoactiv.memberDetail,
  refreshMembers: partnerApi.yoactiv.refreshMembers,
  exportMembers: partnerApi.yoactiv.exportMembers,
  importMembers: partnerApi.yoactiv.importMembers,
  trainers: partnerApi.yoactiv.trainers,
  setTrainerPhoto: partnerApi.yoactiv.setTrainerPhoto,
  removeTrainerPhoto: partnerApi.yoactiv.removeTrainerPhoto,
};

export const addMemberApi: AddMemberApi = {
  branches: async () =>
    (await partnerApi.gyms.list())
      .filter((gym) => gym.ownerPartnerId !== null)
      .map((gym) => ({ id: gym.id, name: gym.name })),
  noBranchMessage: "No branches are assigned to this partner account.",
  lockSalesRep: false,
  packages: (gymId) =>
    request<StaffMembershipPackage[]>(`/crm/membership-packages?gymId=${encodeURIComponent(gymId)}`),
  options: (gymId) => partnerApi.memberProfiles.options(gymId),
  saveBill: (gymId, bill) => partnerApi.memberProfiles.saveBill(gymId, bill),
  employeeDiscount: (code) => partnerApi.memberProfiles.employeeDiscount(code),
  getProfile: (gymId, mobile) => partnerApi.memberProfiles.get(gymId, mobile),
  lookupEnquiry: (mobile) => partnerApi.memberProfiles.enquiryMatch(mobile),
  saveProfile: (gymId, mobile, profile) => partnerApi.memberProfiles.save(gymId, mobile, profile),
  createEnrollment: (body) => partnerApi.createMemberEnrollment(body),
};

const memberBillEditApi: MemberBillEditApi = {
  loadPackages: addMemberApi.packages,
  loadOptions: partnerApi.memberProfiles.options,
  save: partnerApi.memberProfiles.updateBill,
  lookupEmployeeDiscount: partnerApi.memberProfiles.employeeDiscount,
};

export default function PartnerMembers() {
  const [, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const q = params.get("q") ?? "";
  const by = params.get("by");
  const [canViewPt, setCanViewPt] = useState(false);
  const [canViewBookings, setCanViewBookings] = useState(false);
  const [canManageDirectory, setCanManageDirectory] = useState(false);
  const [canManageBilling, setCanManageBilling] = useState(false);
  const [canAddMember, setCanAddMember] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [canEditPersonalInfo, setCanEditPersonalInfo] = useState(false);
  const [purchaseAccountKey, setPurchaseAccountKey] = useState<string | null>(null);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [billedProfile, setBilledProfile] = useState<{
    row: MemberBillRow;
    profile: SavedSalesMemberProfile | null;
  } | null>(null);
  const requestedTab = params.get("tab");
  const activeTab =
    requestedTab === "renewals"
      ? canViewBookings ? "renewals" : "members"
      : requestedTab === "pt" && canViewPt
        ? "pt"
        : "members";
  const tabs = [
    { id: "members" as const, label: "Gym Members" },
    ...(canViewBookings ? [{ id: "renewals" as const, label: "Client Renewals" }] : []),
    ...(canViewPt ? [{ id: "pt" as const, label: "PT Bookings" }] : []),
  ];

  const chooseTab = (tab: "members" | "renewals" | "pt") => {
    const nextParams = new URLSearchParams(search);
    if (tab === "members") nextParams.delete("tab");
    else nextParams.set("tab", tab);
    const query = nextParams.toString();
    navigate(`/partner/members${query ? `?${query}` : ""}`);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = tabs.findIndex((tab) => tab.id === activeTab);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    chooseTab(nextTab.id);
    window.requestAnimationFrame(() => {
      document.getElementById(`partner-record-tab-${nextTab.id}`)?.focus();
    });
  };

  const openBilledMemberProfile = async (row: MemberBillRow) => {
    const mobile = row.mobile.replace(/\D/g, "").slice(-10);
    if (mobile.length === 10 && row.gymName?.toLowerCase().includes("electronic city")) {
      const params = new URLSearchParams();
      if (row.source === "membership" && row.onlineBookingId !== undefined) {
        params.set("bookingId", String(row.onlineBookingId));
      } else {
        params.set("billId", String(row.id));
      }
      navigate(`/partner/members/gym-${row.gymId}/mobile-${mobile}?${params.toString()}`);
      return;
    }
    if (mobile.length === 10) {
      try {
        const saved = await partnerApi.memberProfiles.get(row.gymId, mobile);
        if (saved.profile) {
          setBilledProfile({ row, profile: saved.profile });
          return;
        }
      } catch {
        // A local profile may be unavailable; still open the available member record below.
      }
    }
    if (mobile.length === 10) {
      try {
        const branches = await partnerApi.yoactiv.branches();
        const branch = branches.find((option) => option.gymId === row.gymId);
        if (branch) {
          navigate(`/partner/members/${branch.branchId}/mobile-${mobile}`);
          return;
        }
      } catch {
        // Fall through to the bill's branch-scoped member details.
      }
    }
    setBilledProfile({ row, profile: null });
  };

  useEffect(() => {
    let active = true;
    partnerApi
      .me()
      .then((partner) => {
        if (!active) return;
        const permissions = new Set(partner.permissions ?? []);
        setIsOwner(!partner.isStaff);
        setCanEditPersonalInfo(permissions.has("member.personal_info.edit"));
        setCanViewBookings(permissions.has("bookings"));
        setCanManageDirectory(permissions.has("bookings"));
        setCanManageBilling(permissions.has("member.billing"));
        setCanAddMember(
          permissions.has("member.enrollment") &&
          permissions.has("member.billing") &&
          permissions.has("member.profile.edit"),
        );
        if (permissions.has("bookings")) {
          setPurchaseAccountKey(`${partner.id}:${partner.isStaff ? "team" : "owner"}`);
        }
        setCanViewPt(permissions.has("classes"));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const requestedAdd = new URLSearchParams(search);
    if (!canAddMember || requestedAdd.get("add") !== "1") return;
    setEnrollOpen(true);
    requestedAdd.delete("add");
    const remaining = requestedAdd.toString();
    navigate(`/partner/members${remaining ? `?${remaining}` : ""}`, { replace: true });
  }, [canAddMember, navigate, search]);

  return (
    <PartnerLayout
      title={
        activeTab === "renewals"
          ? "Client Renewals"
          : activeTab === "pt"
            ? "PT Bookings"
            : "Gym Members"
      }
    >
      <SalesAddMemberSheet
        open={enrollOpen}
        onOpenChange={setEnrollOpen}
        api={addMemberApi}
        personalInfoEditable={canEditPersonalInfo}
      />
      <BilledMemberProfileDialog
        row={billedProfile?.row ?? null}
        profile={billedProfile?.profile ?? null}
        onClose={() => setBilledProfile(null)}
      />
      <div className="space-y-4">
        {canAddMember && activeTab === "members" && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setEnrollOpen(true)}
              data-testid="button-partner-add-membership"
              className="inline-flex h-10 items-center gap-2 rounded-md bg-[#ff6933] px-4 text-sm font-semibold text-white hover:bg-[#e85a28]"
            >
              <UserPlus className="h-4 w-4" /> Add membership
            </button>
          </div>
        )}
        <div
          role="tablist"
          aria-label="Branch records"
          onKeyDown={handleTabKeyDown}
          className="flex flex-wrap gap-2 border-b border-slate-200"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              id={`partner-record-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1}
              aria-controls={`partner-record-panel-${tab.id}`}
              data-testid={`tab-partner-records-${tab.id}`}
              onClick={() => chooseTab(tab.id)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933] ${
                activeTab === tab.id
                  ? "border-[#ff6933] text-[#ff6933]"
                  : "border-transparent text-slate-600 hover:text-[#ff6933]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {tabs.map((tab) => (
          <div
            key={tab.id}
            id={`partner-record-panel-${tab.id}`}
            role="tabpanel"
            aria-labelledby={`partner-record-tab-${tab.id}`}
            tabIndex={0}
            hidden={activeTab !== tab.id}
            data-testid={`panel-partner-records-${tab.id}`}
          >
            {activeTab === tab.id && tab.id === "members" && (
              <div className="space-y-4">
                {isOwner && canManageBilling && (
                  <PartnerCard>
                    <MemberBillsPanel
                      load={partnerApi.memberProfiles.bills}
                      loadBill={partnerApi.memberProfiles.bill}
                      deliverInvoice={partnerApi.memberProfiles.deliverInvoice}
                      loadMembershipPayments={partnerApi.packageBookings.list}
                      loadPtMembershipPayments={partnerApi.memberProfiles.ptOnlinePayments}
                      deletePendingBill={(row) => row.source === "membership" && row.onlineBookingId !== undefined
                        ? partnerApi.packageBookings.deletePending(row.onlineBookingId)
                        : partnerApi.memberProfiles.deletePendingBill(row.id)}
                      loadOnlineInvoiceDocument={partnerApi.packageBookings.invoiceDocument}
                      loadIncentiveStaff={partnerApi.packageBookings.staffOptions}
                      assignIncentiveStaff={partnerApi.packageBookings.assignIncentiveStaff}
                      showBranch
                      showDeliveryActions
                      onOpenMember={openBilledMemberProfile}
                      editApi={memberBillEditApi}
                    />
                  </PartnerCard>
                )}
                {purchaseAccountKey && (
                  <PartnerCard>
                    <PartnerMembershipPurchases search={q} accountKey={purchaseAccountKey} />
                  </PartnerCard>
                )}
                <PartnerCard>
                  <h2 className="mb-3 text-base font-semibold">External member directory</h2>
                <YoactivMembersBrowser
                  api={api}
                  initialSearch={q}
                  searchBy={by === "name" || by === "mobile" || by === "email" || by === "memberId" ? by : "all"}
                  canManageDirectory={canManageDirectory}
                  canViewTrainers={canViewPt}
                  onOpenProfile={(branchId, memberId) =>
                    navigate(`/partner/members/${branchId}/${memberId}`)
                  }
                  emptyBranchesMessage="No YoActiv directory is connected for your gyms. Website and branch membership purchases are shown above."
                />
                </PartnerCard>
              </div>
            )}
            {activeTab === tab.id && tab.id === "renewals" && canViewBookings && (
              <ClientRenewals portal="partner" />
            )}
            {activeTab === tab.id && tab.id === "pt" && canViewPt && (
              <PartnerCard>
                <PartnerTrainerBookingsPanel />
              </PartnerCard>
            )}
          </div>
        ))}
      </div>
    </PartnerLayout>
  );
}
