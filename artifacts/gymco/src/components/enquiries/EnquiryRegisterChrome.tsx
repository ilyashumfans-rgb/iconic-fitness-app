import type { ReactNode } from "react";
import * as XLSX from "xlsx";
import { DATE_RANGE_LABELS, type DateRange } from "@/lib/enquiryFilters";

export type EnquiryExportRow = {
  id: number;
  name: string;
  phone: string;
  email?: string | null;
  city?: string | null;
  kind?: string | null;
  gymId?: number | null;
  gymName?: string | null;
  className?: string | null;
  source?: string | null;
  status?: string | null;
  assignedTo?: string | null;
  createdAt?: string | null;
  message?: string | null;
  notes?: string | null;
  partnerEnquiry?: {
    enquiryDate?: string | null;
    serviceName?: string | null;
    enquiryType?: string | null;
    locality?: string | null;
    assignee?: string | null;
  } | null;
};

export function exportEnquiryRows(rows: EnquiryExportRow[], fileName: string) {
  const sheet = XLSX.utils.json_to_sheet(rows.map((row) => ({
    "Enquiry ID": row.id,
    Date: row.partnerEnquiry?.enquiryDate || row.createdAt || "",
    Name: row.name,
    Phone: row.phone,
    Email: row.email || "",
    City: row.city || "",
    Branch: row.gymName || "",
    "Branch ID": row.gymId ?? "",
    Service: row.partnerEnquiry?.serviceName || row.className || row.kind || "",
    "Enquiry Type": row.partnerEnquiry?.enquiryType || "",
    "Lead Source": row.source || "",
    Status: row.status || "",
    "Assigned Staff": row.assignedTo || row.partnerEnquiry?.assignee || "",
    Locality: row.partnerEnquiry?.locality || "",
    Message: row.message || "",
    Notes: row.notes || "",
  })));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Enquiries");
  XLSX.writeFile(workbook, fileName);
}

export function EnquiryRegisterHeader({
  rangeDraft,
  onRangeDraftChange,
  onApplyRange,
  rangeApplied,
  actions,
}: {
  rangeDraft: DateRange;
  onRangeDraftChange: (range: DateRange) => void;
  onApplyRange: () => void;
  rangeApplied?: boolean;
  actions?: ReactNode;
}) {
  return (
    <>
      <div className="bg-white py-3 text-center">
        <h1 className="text-xl font-bold text-slate-900" data-testid="text-page-title">All Enquiries</h1>
      </div>
      <div className="bg-white px-3 py-3 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="enquiry-date-range">Enquiry date range</label>
        <select
          id="enquiry-date-range"
          aria-label="Enquiry date range"
          data-testid="select-date-range"
          value={rangeDraft}
          onChange={(event) => onRangeDraftChange(event.target.value as DateRange)}
          className="h-8 w-44 rounded border border-slate-300 bg-white px-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-400"
        >
          {(Object.keys(DATE_RANGE_LABELS) as DateRange[]).map((key) => (
            <option key={key} value={key}>{DATE_RANGE_LABELS[key]}</option>
          ))}
        </select>
        <button
          type="button"
          data-testid="button-apply-date"
          onClick={onApplyRange}
          className="h-8 rounded bg-orange-700 px-3 text-sm font-semibold text-white hover:bg-orange-800"
        >
          Go
        </button>
        {rangeApplied && <span className="text-xs text-orange-600">Press Go to apply</span>}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </>
  );
}

export function EnquirySummaryPanels({
  total,
  open,
  converted,
  lost,
  fresh,
  contacted,
  qualified,
  trialMessage,
  trial,
  openLabels,
}: {
  total: number | null;
  open: number | null;
  converted: number | null;
  lost: number | null;
  fresh: number | null;
  contacted: number | null;
  qualified: number | null;
  trialMessage: string;
  /** When provided, Trial Status shows real counts instead of the message. */
  trial?: { scheduled: number | null; completed: number | null; converted: number | null };
  /** Override the three Open Enquiries labels (defaults: Enquiry, Contacted, Sales Stage). */
  openLabels?: [string, string, string];
}) {
  const panelClass = "min-w-0 rounded-md border border-slate-200 bg-white px-4 py-3";
  const metric = (label: string, value: number | null, color = "text-slate-900") => (
    <div className="text-center">
      <div className="text-xs font-semibold text-slate-700">{label}</div>
      <div data-testid={`stat-enquiry-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`} className={`mt-1 text-lg font-bold tabular-nums ${color}`}>
        {value == null ? "—" : value}
      </div>
    </div>
  );

  return (
    <div className="grid gap-3 md:grid-cols-[1.1fr_1.2fr_1fr]" data-testid="enquiry-summary-panels">
      <section className={panelClass}>
        <h2 className="mb-2 text-center font-bold text-slate-900">{total == null ? "Enquiries" : `Enquiries - ${total}`}</h2>
        <div className="grid grid-cols-3 gap-2">
          {metric("Open", open)}
          {metric("Converted", converted)}
          {metric("Archived/Lost", lost)}
        </div>
      </section>
      <section className={panelClass}>
        <h2 className="mb-2 text-center font-bold text-slate-900">Open Enquiries</h2>
        <div className="grid grid-cols-3 gap-2">
          {metric(openLabels?.[0] ?? "Enquiry", fresh, "text-lime-600")}
          {metric(openLabels?.[1] ?? "Contacted", contacted, "text-amber-500")}
          {metric(openLabels?.[2] ?? "Sales Stage", qualified, "text-red-600")}
        </div>
      </section>
      <section className={panelClass}>
        <h2 className="mb-2 text-center font-bold text-slate-900">Trial Status</h2>
        {trial ? (
          <div className="grid grid-cols-3 gap-2">
            {metric("Trial Scheduled", trial.scheduled)}
            {metric("Trial Completed", trial.completed)}
            {metric("Trial Converted", trial.converted)}
          </div>
        ) : (
          <div className="flex min-h-12 items-center justify-center text-center text-sm text-slate-500">{trialMessage}</div>
        )}
      </section>
    </div>
  );
}
