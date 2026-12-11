import { useLocation } from "wouter";
import { Plus } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Partner } from "@/lib/partnerApi";

export function PartnerQuickActions({ partner }: { partner: Partner }) {
  const [, navigate] = useLocation();
  const canViewBookings = !partner.isStaff || partner.permissions?.includes("bookings");
  const isOwner = !partner.isStaff;
  const canManageProducts = isOwner || partner.permissions?.includes("products");
  const itemClass = "cursor-pointer text-[13px] focus:bg-orange-50 focus:text-orange-900";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Quick actions"
          title="Quick actions"
          className="h-8 w-8 flex items-center justify-center rounded-full border border-zinc-300 bg-white text-zinc-600 hover:border-orange-600 hover:text-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-48 border-zinc-200 bg-white text-zinc-800">
        {canViewBookings && (
          <DropdownMenuItem className={itemClass} onSelect={() => navigate("/partner/leads?new=1")}>Enquiry</DropdownMenuItem>
        )}
        {isOwner && (
          <DropdownMenuItem className={itemClass} onSelect={() => navigate("/partner/members?add=1")}>Member</DropdownMenuItem>
        )}
        {isOwner && (
          <DropdownMenuItem className={itemClass} onSelect={() => navigate("/partner/staff")}>Staff</DropdownMenuItem>
        )}
        {canManageProducts && (
          <DropdownMenuItem className={itemClass} onSelect={() => navigate("/partner/products")}>Inventory</DropdownMenuItem>
        )}
        {canViewBookings && (
          <DropdownMenuItem className={itemClass} onSelect={() => navigate("/partner/online-billing")}>Invoice</DropdownMenuItem>
        )}
        <DropdownMenuItem className={itemClass} onSelect={() => navigate("/partner/tickets?new=1")}>Support request</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
