import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { getGetEnquiryCallTasksQueryKey, getGetStaffSalesDashboardQueryKey } from "@workspace/api-client-react";
import { Plus } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AddEnquirySheet } from "@/components/partner/enquiries/AddEnquirySheet";
import { SalesAddMemberSheet } from "./SalesAddMemberSheet";
import { hasStaffPermission, isSalesWorkspaceStaff, staffApi, type StaffUser } from "@/lib/staffApi";

export function StaffQuickActions({ staff, onAddMember }: { staff: StaffUser; onAddMember?: () => void }) {
  const [location, navigate] = useLocation();
  const search = useSearch();
  const queryClient = useQueryClient();
  const [enquiryOpen, setEnquiryOpen] = useState(false);
  const [memberOpen, setMemberOpen] = useState(false);
  const canEnquire = hasStaffPermission(staff.permissions, "enquiry.manage");
  const canEnroll = isSalesWorkspaceStaff(staff) && hasStaffPermission(staff.permissions, "crm.billing");
  const canSupport = hasStaffPermission(staff.permissions, "tickets.manage");
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (canEnquire && params.get("new") === "1") {
      setEnquiryOpen(true);
      params.delete("new");
      navigate(`${location}${params.size ? `?${params}` : ""}`, { replace: true });
    }
  }, [canEnquire, location, search, navigate]);
  if (!canEnquire && !canEnroll && !canSupport) return null;

  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="Quick actions" title="Quick actions" data-testid="button-sales-quick-actions"
          className="grid h-8 w-8 place-items-center rounded-full border border-zinc-300 bg-white text-zinc-600 hover:border-[#ff6933] hover:text-[#ff6933]">
          <Plus className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 bg-white text-zinc-900">
        {canEnquire && <DropdownMenuItem data-testid="quick-action-enquiry" onSelect={() => setEnquiryOpen(true)}>Enquiry</DropdownMenuItem>}
        {canEnroll && <DropdownMenuItem data-testid="quick-action-member" onSelect={() => onAddMember ? onAddMember() : setMemberOpen(true)}>Membership</DropdownMenuItem>}
        {canSupport && <DropdownMenuItem data-testid="quick-action-support-request" onSelect={() => navigate("/staff/tickets?new=1")}>Support request</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
    {canEnquire && <AddEnquirySheet
      api={staffApi.leads}
      todayOnlyEnquiryDate={location === "/staff/sales"}
      lockedAssigneeValue={`staff:${staff.id}`}
      lockedAssigneeName={staff.name}
      open={enquiryOpen}
      onOpenChange={setEnquiryOpen}
      onSaved={(id) => {
        void queryClient.invalidateQueries({ queryKey: getGetStaffSalesDashboardQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetEnquiryCallTasksQueryKey("staff") });
        window.dispatchEvent(new Event("staff-enquiry-saved"));
        navigate(`/staff/leads?leadId=${id}&saved=1`);
      }}
      onOpenExisting={(id) => {
        setEnquiryOpen(false);
        navigate(`/staff/leads?leadId=${id}`);
      }}
    />}
    {canEnroll && !onAddMember && <SalesAddMemberSheet open={memberOpen} onOpenChange={setMemberOpen} />}
  </>;
}
