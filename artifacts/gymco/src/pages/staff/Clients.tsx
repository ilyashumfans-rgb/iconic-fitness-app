import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { UserPlus } from "lucide-react";
import { PermissionGate, StaffLayout } from "@/components/staff/StaffLayout";
import { PartnerCard } from "@/components/partner/PartnerLayout";
import { ClientRenewals } from "@/components/renewals/ClientRenewals";
import { MemberBillsPanel, type MemberBillEditApi } from "@/components/staff/MemberBillsPanel";
import { SalesAddMemberSheet, staffAddMemberApi } from "@/components/staff/SalesAddMemberSheet";
import { YoactivMembersBrowser, type YoactivMembersApi } from "@/components/YoactivMembersBrowser";
import { BilledMemberProfileDialog } from "@/components/partner/BilledMemberProfileDialog";
import { PackageBookingsTable } from "@/components/PackageBookingsTable";
import type { PackageBookingRow } from "@/lib/partnerApi";
import { hasStaffPermission, isSalesWorkspaceStaff, staffApi, type SavedSalesMemberProfile, type StaffEnrollment, type StaffUser } from "@/lib/staffApi";
import type { MemberBillRow } from "@/components/staff/MemberBillsPanel";

const directoryApi: YoactivMembersApi = {
  branches: staffApi.yoactiv.branches,
  members: staffApi.yoactiv.members,
  memberDetail: staffApi.yoactiv.memberDetail,
  refreshMembers: staffApi.yoactiv.refreshMembers,
  exportMembers: staffApi.yoactiv.exportMembers,
  importMembers: staffApi.yoactiv.importMembers,
  trainers: staffApi.yoactiv.trainers,
  setTrainerPhoto: staffApi.yoactiv.setTrainerPhoto,
  removeTrainerPhoto: staffApi.yoactiv.removeTrainerPhoto,
};

const staffMemberBillEditApi: MemberBillEditApi = {
  loadPackages: staffApi.membershipPackages,
  loadOptions: staffApi.memberProfiles.options,
  save: staffApi.memberProfiles.updateBill,
  lookupEmployeeDiscount: staffApi.memberProfiles.employeeDiscount,
};

function toPackageBooking(row: StaffEnrollment): PackageBookingRow {
  return {
    id: row.id,
    gymId: row.gymId,
    gymName: row.gymName,
    memberName: row.memberName,
    mobile: row.mobile,
    packageName: row.packageName,
    serviceName: row.kind === "pt" ? "Personal Training" : "Membership",
    amountInr: row.amountInr,
    startDate: row.startDate,
    status: row.paymentStatus,
    createdAt: row.createdAt,
    paidAt: row.paymentStatus === "paid" ? row.createdAt : null,
    incentiveStaffId: null,
    incentiveStaffName: null,
    invoiceStatus: "pending",
    invoiceNumber: null,
    emailStatus: "pending",
    whatsappStatus: "pending",
  };
}

function StaffOwnedPurchases({
  rows,
  search,
  kind,
}: {
  rows: StaffEnrollment[];
  search: string;
  kind?: "gym" | "pt";
}) {
  const normalized = search.trim().toLowerCase();
  const purchases = rows
    .filter((row) => !kind || row.kind === kind)
    .filter((row) => !normalized || [
      row.memberName,
      row.mobile,
      row.packageName,
      row.gymName,
      String(row.id),
    ].some((value) => value.toLowerCase().includes(normalized)))
    .map(toPackageBooking);

  return purchases.length
    ? <PackageBookingsTable rows={purchases} />
    : <p className="text-sm text-muted-foreground">{normalized ? "No purchases match your search." : "No purchases recorded for this account yet."}</p>;
}

function StaffMembersWorkspace() {
  const [, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const searchTerm = params.get("q") ?? "";
  const by = params.get("by");
  const [staff, setStaff] = useState<StaffUser | null>(null);
  const [staffFailed, setStaffFailed] = useState(false);
  const [memberSheetOpen, setMemberSheetOpen] = useState(false);
  const [requestedAddHandled, setRequestedAddHandled] = useState(false);
  const [memberSearch, setMemberSearch] = useState(searchTerm);
  const [billedProfile, setBilledProfile] = useState<{
    row: MemberBillRow;
    profile: SavedSalesMemberProfile | null;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    staffApi.me()
      .then((user) => { if (alive) setStaff(user); })
      .catch(() => { if (alive) setStaffFailed(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    setMemberSearch(searchTerm);
  }, [searchTerm]);

  const canManageDirectory = !!staff && hasStaffPermission(staff.permissions, "clients.manage");
  const canManageBilling = !!staff && hasStaffPermission(staff.permissions, "crm.billing");
  const canViewRenewals = !!staff && hasStaffPermission(staff.permissions, "client_renewals.manage");
  const canEditPersonalInfo = !!staff && hasStaffPermission(staff.permissions, "member.personal_info.edit");
  const canAddMember = isSalesWorkspaceStaff(staff) && canManageBilling;
  const canViewPtSales = isSalesWorkspaceStaff(staff) && canManageBilling;
  const enrollmentQuery = useQuery({
    queryKey: ["staff", staff?.id, "members-workspace-enrollments"],
    queryFn: staffApi.enrollments.list,
    enabled: canManageBilling,
    refetchInterval: 30_000,
  });
  const branchPackageBookingsQuery = useQuery({
    queryKey: ["staff", staff?.id, "branch-package-bookings"],
    queryFn: staffApi.packageBookings.list,
    enabled: canManageBilling,
    refetchInterval: 30_000,
  });
  const loadBranchPackageBookings = useCallback(async () => {
    if (branchPackageBookingsQuery.isError) {
      throw new Error("Online membership purchases could not load.");
    }
    return branchPackageBookingsQuery.data ?? [];
  }, [branchPackageBookingsQuery.data, branchPackageBookingsQuery.isError]);
  const localDirectoryQuery = useQuery({
    queryKey: ["staff", staff?.id, "local-member-directory"],
    queryFn: staffApi.memberDirectory.list,
    enabled: canManageDirectory,
    refetchInterval: 60_000,
  });
  const yoactivBranchesQuery = useQuery({
    queryKey: ["staff", staff?.id, "yoactiv-directory-branches"],
    queryFn: staffApi.yoactiv.branches,
    enabled: canManageDirectory,
    staleTime: 5 * 60_000,
  });
  const filteredLocalMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return localDirectoryQuery.data ?? [];
    return (localDirectoryQuery.data ?? []).filter((member) =>
      [member.name, member.mobile, member.email].some((value) => value.toLowerCase().includes(q)),
    );
  }, [localDirectoryQuery.data, memberSearch]);
  const enrollments = enrollmentQuery.data ?? [];
  const filteredBranchPackageBookings = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    const bookings = branchPackageBookingsQuery.data ?? [];
    if (!q) return bookings;
    return bookings.filter((booking) =>
      [booking.memberName, booking.mobile, booking.gymName, booking.packageName, booking.serviceName ?? "", String(booking.id)]
        .some((value) => value.toLowerCase().includes(q)),
    );
  }, [branchPackageBookingsQuery.data, memberSearch]);
  const openBilledMemberProfile = async (row: MemberBillRow) => {
    const mobile = row.mobile.replace(/\D/g, "").slice(-10);
    if (mobile.length === 10 && staff?.gymId === row.gymId) {
      const params = new URLSearchParams();
      if (row.source === "membership" && row.onlineBookingId !== undefined) {
        params.set("bookingId", String(row.onlineBookingId));
      } else {
        params.set("billId", String(row.id));
      }
      navigate(`/staff/clients/gym-${row.gymId}/mobile-${mobile}?${params.toString()}`);
      return;
    }
    if (mobile.length === 10) {
      try {
        const saved = await staffApi.memberProfiles.get(mobile);
        if (saved.profile) {
          setBilledProfile({ row, profile: saved.profile });
          return;
        }
      } catch {
        // Keep the bill's branch-scoped details available if no saved profile exists.
      }
    }
    setBilledProfile({ row, profile: null });
  };

  const tabs = [
    { id: "members" as const, label: "Gym Members" },
    ...(canViewRenewals ? [{ id: "renewals" as const, label: "Client Renewals" }] : []),
    ...(canViewPtSales ? [{ id: "pt" as const, label: "PT Bookings" }] : []),
  ];
  const requestedTab = params.get("tab");
  const activeTab =
    requestedTab === "renewals" && canViewRenewals ? "renewals"
      : requestedTab === "pt" && canViewPtSales ? "pt"
        : "members";

  const chooseTab = (tab: "members" | "renewals" | "pt") => {
    const nextParams = new URLSearchParams(search);
    if (tab === "members") nextParams.delete("tab");
    else nextParams.set("tab", tab);
    const query = nextParams.toString();
    navigate(`/staff/clients${query ? `?${query}` : ""}`);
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
    window.requestAnimationFrame(() => document.getElementById(`staff-record-tab-${nextTab.id}`)?.focus());
  };

  useEffect(() => {
    if (requestedAddHandled || !canAddMember || params.get("add") !== "1") return;
    setMemberSheetOpen(true);
    setRequestedAddHandled(true);
    const nextParams = new URLSearchParams(search);
    nextParams.delete("add");
    const query = nextParams.toString();
    navigate(`/staff/clients${query ? `?${query}` : ""}`, { replace: true });
  }, [canAddMember, navigate, params, requestedAddHandled, search]);

  return (
    <StaffLayout
      title={activeTab === "renewals" ? "Client Renewals" : activeTab === "pt" ? "PT Bookings" : "Gym Members"}
      layoutVariant={isSalesWorkspaceStaff(staff) ? "branch" : "standard"}
      branchLabel={staff?.gymName ?? undefined}
    >
      {staffFailed ? (
        <div role="alert" className="client-page-error">Your assigned branch could not be confirmed. Reload the page or contact an administrator.</div>
      ) : !staff ? (
        <div className="client-page-loading" role="status"><span /><span /><span /></div>
      ) : (
        <>
          <BilledMemberProfileDialog
            row={billedProfile?.row ?? null}
            profile={billedProfile?.profile ?? null}
            onClose={() => setBilledProfile(null)}
          />
          <SalesAddMemberSheet
            open={memberSheetOpen}
            onOpenChange={(open) => {
              setMemberSheetOpen(open);
              if (!open && canManageDirectory) void localDirectoryQuery.refetch();
            }}
            api={staffAddMemberApi}
            personalInfoEditable={canEditPersonalInfo}
          />
          <div className="space-y-4">
            {canAddMember && activeTab === "members" && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setMemberSheetOpen(true)}
                  data-testid="button-staff-add-membership"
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
                  id={`staff-record-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  tabIndex={activeTab === tab.id ? 0 : -1}
                  aria-controls={`staff-record-panel-${tab.id}`}
                  data-testid={`tab-staff-records-${tab.id}`}
                  onClick={() => chooseTab(tab.id)}
                  className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933] ${
                    activeTab === tab.id ? "border-[#ff6933] text-[#ff6933]" : "border-transparent text-slate-600 hover:text-[#ff6933]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" aria-labelledby={`staff-record-tab-${activeTab}`} tabIndex={0}>
              {activeTab === "members" && (
                <div className="space-y-4">
                  {canManageBilling && (
                    <PartnerCard>
                      <MemberBillsPanel
                        load={staffApi.memberProfiles.bills}
                        loadBill={staffApi.memberProfiles.bill}
                        deliverInvoice={staffApi.memberProfiles.deliverInvoice}
                        showDeliveryActions
                        showOnlineDeliveryActions={false}
                        loadMembershipPayments={loadBranchPackageBookings}
                        loadPtMembershipPayments={staffApi.memberProfiles.ptOnlinePayments}
                        onOpenMember={openBilledMemberProfile}
                        editApi={staffMemberBillEditApi}
                      />
                    </PartnerCard>
                  )}
                  {canManageBilling && (
                    <PartnerCard className="p-4">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h2 className="text-base font-semibold">Membership purchases</h2>
                          <p className="mt-1 text-sm text-muted-foreground">Online purchases from all checkout sources at {staff.gymName || "your assigned branch"}.</p>
                        </div>
                        <button
                          type="button"
                          className="rounded-md border px-3 py-2 text-sm"
                          onClick={() => void branchPackageBookingsQuery.refetch()}
                          disabled={branchPackageBookingsQuery.isFetching}
                        >
                          Refresh purchases
                        </button>
                      </div>
                      {branchPackageBookingsQuery.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading branch purchases…</p>
                        : branchPackageBookingsQuery.isError ? <p role="alert" className="text-sm text-destructive">Purchases could not load. Refresh to try again.</p>
                          : <PackageBookingsTable rows={filteredBranchPackageBookings} />}
                    </PartnerCard>
                  )}
                  <PartnerCard className="p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                      <h2 className="text-base font-semibold">Member directory</h2>
                      <form
                        className="flex gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const next = new URLSearchParams(search);
                          if (memberSearch.trim()) next.set("q", memberSearch.trim());
                          else next.delete("q");
                          const query = next.toString();
                          navigate(`/staff/clients${query ? `?${query}` : ""}`);
                        }}
                      >
                        <input
                          value={memberSearch}
                          onChange={(event) => setMemberSearch(event.target.value)}
                          aria-label="Search member name, mobile, or email"
                          placeholder="Search name, mobile, or email"
                          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
                        />
                        <button type="submit" className="rounded-md bg-[#ff6933] px-3 py-2 text-sm font-semibold text-white">Go</button>
                      </form>
                    </div>
                    {canManageDirectory ? (
                      <>
                        <p className="mb-3 text-xs text-slate-500">
                          Members added through GYMCO at {staff.gymName || "your assigned branch"}.
                        </p>
                        {localDirectoryQuery.isPending ? (
                          <p role="status" className="py-5 text-sm text-muted-foreground">Loading branch members…</p>
                        ) : localDirectoryQuery.isError ? (
                          <p role="alert" className="py-5 text-sm text-destructive">Branch members could not load. Try refreshing the page.</p>
                        ) : filteredLocalMembers.length === 0 ? (
                          <p className="py-5 text-sm text-muted-foreground">
                            {memberSearch.trim()
                              ? "No branch members match your search."
                              : "No members have been added to this branch yet. Add a membership or save a member bill to create a directory record."}
                          </p>
                        ) : (
                          <div className="overflow-x-auto rounded-md border border-slate-200">
                            <table className="w-full min-w-[560px] text-left text-sm">
                              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                                <tr>
                                  <th className="px-3 py-2">Member name</th>
                                  <th className="px-3 py-2">Mobile</th>
                                  <th className="px-3 py-2">Email</th>
                                  <th className="px-3 py-2 text-right">Profile</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filteredLocalMembers.map((member) => (
                                  <tr key={`${member.gymId}:${member.mobile}`} className="border-t border-slate-100">
                                    <td className="px-3 py-2 font-medium">
                                      <button
                                        type="button"
                                        className="text-left text-[#c84d20] underline-offset-2 hover:underline"
                                        onClick={() => navigate(`/staff/clients/gym-${member.gymId}/mobile-${encodeURIComponent(member.mobile)}`)}
                                        data-testid={`button-open-local-member-${member.mobile}`}
                                      >
                                        {member.name}
                                      </button>
                                    </td>
                                    <td className="px-3 py-2">{member.mobile}</td>
                                    <td className="px-3 py-2">{member.email || "—"}</td>
                                    <td className="px-3 py-2 text-right">
                                      <button
                                        type="button"
                                        className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold hover:bg-slate-50"
                                        onClick={() => navigate(`/staff/clients/gym-${member.gymId}/mobile-${encodeURIComponent(member.mobile)}`)}
                                      >
                                        View profile
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">Member-directory access is not enabled for this account.</p>
                    )}
                  </PartnerCard>
                  {canManageDirectory && yoactivBranchesQuery.data && yoactivBranchesQuery.data.length > 0 && (
                    <PartnerCard className="p-4">
                      <h2 className="mb-3 text-base font-semibold">External directory (YoActiv)</h2>
                      <YoactivMembersBrowser
                        key={`${searchTerm}:${by ?? ""}`}
                        api={directoryApi}
                        initialSearch={searchTerm}
                        searchBy={by === "name" || by === "mobile" || by === "email" || by === "memberId" ? by : "all"}
                        canManageDirectory
                        canViewTrainers={canManageDirectory}
                        emptyBranchesMessage="No external members found for this branch."
                      />
                    </PartnerCard>
                  )}
                </div>
              )}
              {activeTab === "renewals" && canViewRenewals && (
                <PartnerCard className="p-4">
                  <ClientRenewals portal="staff" fixedBranchName={staff.gymName} />
                </PartnerCard>
              )}
              {activeTab === "pt" && canViewPtSales && (
                <PartnerCard className="p-4">
                  <div className="mb-3">
                    <h2 className="text-base font-semibold">PT Bookings</h2>
                    <p className="mt-1 text-sm text-muted-foreground">Your own PT sales at {staff.gymName || "your assigned branch"}.</p>
                  </div>
                  {enrollmentQuery.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading PT sales…</p>
                    : enrollmentQuery.isError ? <p role="alert" className="text-sm text-destructive">PT sales could not load.</p>
                      : <StaffOwnedPurchases rows={enrollments} search={memberSearch} kind="pt" />}
                </PartnerCard>
              )}
            </div>
          </div>
        </>
      )}
    </StaffLayout>
  );
}

export default function StaffClients() {
  return (
    <PermissionGate perm="clients.manage">
      <StaffMembersWorkspace />
    </PermissionGate>
  );
}
