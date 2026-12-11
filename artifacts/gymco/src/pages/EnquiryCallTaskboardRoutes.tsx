import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { adminApi } from "@/lib/adminApi";
import { staffApi, type StaffUser } from "@/lib/staffApi";
import { partnerApi, type Partner } from "@/lib/partnerApi";
import { PermissionGate } from "@/components/staff/StaffLayout";
import {
  AdminEnquiryCallTaskboard,
  PartnerEnquiryCallTaskboard,
  StaffEnquiryCallTaskboard,
} from "@/pages/EnquiryCallTaskboard";

export function AdminEnquiryTasksRoute() {
  const [, navigate] = useLocation();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    adminApi.me().then(() => setReady(true)).catch(() => navigate("/admin/login"));
  }, [navigate]);
  return ready ? <AdminEnquiryCallTaskboard /> : <RouteLoading label="Opening admin taskboard" />;
}

export function StaffEnquiryTasksRoute() {
  return (
    <PermissionGate perm="enquiry_calls.manage">
      <StaffEnquiryTasksContent />
    </PermissionGate>
  );
}

function StaffEnquiryTasksContent() {
  const [, navigate] = useLocation();
  const [staff, setStaff] = useState<StaffUser | null>(null);
  useEffect(() => {
    staffApi.me().then(setStaff).catch(() => navigate("/staff/login"));
  }, [navigate]);
  return staff ? <StaffEnquiryCallTaskboard staff={staff} /> : <RouteLoading label="Opening staff taskboard" />;
}

export function PartnerEnquiryTasksRoute() {
  const [, navigate] = useLocation();
  const [partner, setPartner] = useState<Partner | null>(null);
  useEffect(() => {
    partnerApi.me().then(setPartner).catch(() => navigate("/partner/login"));
  }, [navigate]);
  return partner ? <PartnerEnquiryCallTaskboard partner={partner} /> : <RouteLoading label="Opening partner taskboard" />;
}

function RouteLoading({ label }: { label: string }) {
  return <div className="min-h-[50dvh] bg-[#f3f4f0] p-8"><div className="mx-auto max-w-5xl space-y-4"><p className="text-xs font-semibold uppercase tracking-[.14em] text-[#72796c]">{label}</p><div className="h-24 animate-pulse rounded border border-[#e3e5de] bg-white" /><div className="h-12 animate-pulse rounded border border-[#e3e5de] bg-white" /><div className="h-64 animate-pulse rounded border border-[#e3e5de] bg-white" /></div></div>;
}
