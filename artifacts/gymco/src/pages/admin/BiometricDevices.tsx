import { useEffect, useMemo, useRef, useState } from "react";
import { BiometricMappings } from "./BiometricMappings";
import { EbioServerSetupCard } from "@/components/admin/EbioServerSetupCard";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, Eye, EyeOff, History, KeyRound, Loader2, Pencil, Plus, Power, RefreshCcw, Search } from "lucide-react";
import {
  useListBiometricDevices,
  useCreateBiometricDevice,
  useUpdateBiometricDevice,
  useRotateBiometricDeviceKey,
  useListBiometricEvents,
  useGetBiometricReconciliation,
  useCreateBiometricOverlapReview,
  listBiometricOverlapReviews,
  useListBiometricDeviceCutoffHistory,
  useListBiometricAllHistoryApprovals,
  listBiometricCutoffHistory,
  listBiometricAllHistoryApprovals,
  getListBiometricAllHistoryApprovalsQueryKey,
  getListBiometricDevicesQueryKey,
  getGetBiometricReconciliationQueryKey,
  BiometricDeviceInputModel,
  type BiometricDevice,
  type BiometricDeviceInput,
  type BiometricDeviceStatus,
  type BiometricDeviceUpdate,
  type BiometricProvisioning,
  type ListBiometricEventsParams,
  type GetBiometricReconciliationParams,
  type BiometricPossibleOverlap,
  type BiometricOverlapReviewExportRow,
} from "@workspace/api-client-react";
import { AdminCard, AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { BIOMETRIC_REFERENCE_ROWS, BIOMETRIC_REFERENCE_SOURCE_DATE, isLikelyPlaceholderSerial, suggestReferenceBranch } from "./biometric-reference";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { splitRowsIntoWorksheets } from "@/lib/excelWorksheetRows";
import {
  buildCombinedBiometricWorksheets,
  buildAllHistoryApprovalRows,
  buildAllHistoryApprovalWorksheets,
  buildCutoffHistoryRows,
  buildCutoffHistoryWorksheets,
  BIOMETRIC_DEVICE_HISTORY_EXPORT_FILENAME,
  REGISTERED_BIOMETRIC_EXPORT_FILENAME,
  formatAllHistoryApprovalStatus,
  isCutoffDateRangeValid,
  runCutoffExportIfDateRangeValid,
  type BiometricExportWorksheet,
  formatBiometricRecordCount,
  requestCutoffHistoryForExport,
  buildCutoffHistoryParams,
  runBiometricExportWithNotices,
} from "@/lib/biometricCutoffExport";

const REQ = { credentials: "include" as RequestCredentials };
const TZ = "Asia/Kolkata";
const SELECT = "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60";
type Direction = BiometricDeviceInput["direction"];
type Model = BiometricDeviceInput["model"];
const MODELS = Object.values(BiometricDeviceInputModel) as Model[];
const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: "device", label: "Use device punch code" },
  { value: "in", label: "Entry (always in)" },
  { value: "out", label: "Exit (always out)" },
];

function errMsg(e: unknown): string {
  if (e && typeof e === "object") {
    const data = (e as { data?: unknown }).data;
    if (data && typeof data === "object") {
      const d = data as Record<string, unknown>;
      if (typeof d.error === "string") return d.error;
      if (typeof d.message === "string") return d.message;
    }
    if (e instanceof Error && e.message) return e.message;
  }
  return "Request failed. Please try again.";
}

const fmt = (iso: string | Date | null) => {
  if (!iso) return null;
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso instanceof Date ? iso.toISOString() : iso;
  return d.toLocaleString("en-IN", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
};

const STATUS: Record<BiometricDeviceStatus, { label: string; tone: string; hint: string }> = {
  awaiting_connection: { label: "Awaiting connection", tone: "bg-amber-100 text-amber-800", hint: "Registered only. No connector has contacted the server yet." },
  receiving: { label: "Receiving", tone: "bg-lime-100 text-lime-800", hint: "An authenticated device or connector contacted the server recently." },
  offline: { label: "Offline", tone: "bg-red-100 text-red-700", hint: "A device or connector contacted the server before but not recently." },
  disabled: { label: "Disabled", tone: "bg-slate-200 text-slate-700", hint: "Ingestion rejected. History is retained." },
};

function ignoredPunchDateRange(device: BiometricDevice) {
  if (device.earliestIgnoredPunchDate && device.latestIgnoredPunchDate) {
    return device.earliestIgnoredPunchDate === device.latestIgnoredPunchDate
      ? device.earliestIgnoredPunchDate
      : `${device.earliestIgnoredPunchDate} – ${device.latestIgnoredPunchDate}`;
  }
  return device.ignoredPunchCount > 0 ? "Date range unavailable" : "—";
}

export default function AdminBiometricDevices() {
  return <AdminLayout title="Biometric devices"><BiometricContent /></AdminLayout>;
}

function BiometricContent() {
  const qc = useQueryClient();
  useEffect(() => { document.title = "Biometric devices | Iconic Fitness Admin"; }, []);
  const [deviceSearch, setDeviceSearch] = useState("");
  const normalizedDeviceSearch = deviceSearch.trim();
  const deviceFilters = normalizedDeviceSearch ? { search: normalizedDeviceSearch } : {};
  const devicesQ = useListBiometricDevices(deviceFilters, {
    query: { queryKey: getListBiometricDevicesQueryKey(deviceFilters), retry: false, gcTime: 0, staleTime: 0, refetchInterval: 15_000 },
    request: REQ,
  });
  const devices = devicesQ.data?.devices ?? [];
  const branches = devicesQ.data?.branches ?? [];
  const branchName = (id: number) => branches.find((b) => b.id === id)?.name ?? `Branch #${id}`;

  const invalidate = () => qc.invalidateQueries({
    predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).startsWith("/api/admin/biometric/"),
  });

  const [creating, setCreating] = useState(false);
  const [mappingDevice, setMappingDevice] = useState<BiometricDevice | null>(null);
  const [editing, setEditing] = useState<BiometricDevice | null>(null);
  const [cutoffHistoryDevice, setCutoffHistoryDevice] = useState<BiometricDevice | null>(null);
  const [rotating, setRotating] = useState<BiometricDevice | null>(null);
  // One-time secret: local component state only, never cached or logged.
  const [secret, setSecret] = useState<{ prov: BiometricProvisioning; kind: "created" | "rotated" } | null>(null);

  const [view, setView] = useState<"reference" | "registered">("reference");
  const [unknownApprovalHistoryOnly, setUnknownApprovalHistoryOnly] = useState(false);
  const [unknownApprovalBranchId, setUnknownApprovalBranchId] = useState("");
  const unknownApprovalFilters = {
    unknownApprovalHistory: true,
    ...(normalizedDeviceSearch ? { search: normalizedDeviceSearch } : {}),
    ...(unknownApprovalBranchId ? { branchId: Number(unknownApprovalBranchId) } : {}),
  };
  const unknownApprovalDevicesQ = useListBiometricDevices(unknownApprovalFilters, {
    query: {
      queryKey: getListBiometricDevicesQueryKey(unknownApprovalFilters),
      enabled: unknownApprovalHistoryOnly,
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchInterval: 15_000,
    },
    request: REQ,
  });
  const [prefill, setPrefill] = useState<{
    name: string;
    serialNumber: string;
    sourceSerial: string;
    serialLooksPlaceholder: boolean;
    suggestedBranchId: number | null;
    suggestedBranchName: string | null;
  } | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportInProgress = useRef(false);
  const [cutoffBranchId, setCutoffBranchId] = useState("");
  const [cutoffDeviceIds, setCutoffDeviceIds] = useState<number[]>([]);
  const [cutoffFrom, setCutoffFrom] = useState("");
  const [cutoffTo, setCutoffTo] = useState("");
  const listedDevices = unknownApprovalHistoryOnly
    ? unknownApprovalDevicesQ.data?.devices ?? []
    : devices;
  const listedDevicesQ = unknownApprovalHistoryOnly ? unknownApprovalDevicesQ : devicesQ;
  const registeredSerials = useMemo(() => new Set(devices.map((d) => d.serialNumber.trim().toUpperCase())), [devices]);
  const cutoffFilterDevices = useMemo(
    () => cutoffBranchId ? devices.filter((device) => device.gymId === Number(cutoffBranchId)) : devices,
    [cutoffBranchId, devices],
  );
  const cutoffDateRangeInvalid = !isCutoffDateRangeValid(cutoffFrom, cutoffTo);
  const selectedCutoffDevices = devices.filter((device) => cutoffDeviceIds.includes(device.id));
  const cutoffFilterLabel = [
    `Branch: ${branches.find((branch) => branch.id === Number(cutoffBranchId))?.name ?? "All branches"}`,
    `Devices: ${selectedCutoffDevices.length ? selectedCutoffDevices.map((device) => `${device.name} (${device.serialNumber})`).join(", ") : cutoffBranchId ? "All devices in selected branch" : "All devices"}`,
    `History date (IST): ${cutoffFrom || "Any"} to ${cutoffTo || "Any"}`,
  ].join(" | ");

  const runExclusiveExport = async (run: () => Promise<void>) => {
    if (exportInProgress.current) return;
    exportInProgress.current = true;
    setExporting(true);
    try {
      await run();
    } finally {
      exportInProgress.current = false;
      setExporting(false);
    }
  };

  const exportExcel = async () => {
    await runExclusiveExport(async () => {
      const runExport = async () => {
        let cutoffHistoryRecordCount = 0;
        let allHistoryApprovalCount = 0;
        await runBiometricExportWithNotices(async () => {
          const XLSX = await import("xlsx");
          let rows: (string | number)[][];
          let name: string;
          let worksheets: BiometricExportWorksheet[];
          if (view === "reference") {
            rows = [
              [`Source: YoActiv Device List screenshot dated ${BIOMETRIC_REFERENCE_SOURCE_DATE}. Historical snapshot, not live connectivity.`],
              ["Branch Name", "Device Name", "Device ID", "Ping Date & Time (source, historical)", "Status (source, historical)"],
              ...BIOMETRIC_REFERENCE_ROWS.map((r) => [r.branchName, r.name, r.serialNumber, r.pingAt, r.status === "online" ? "Online" : "Offline"]),
            ];
            name = "yoactiv-reference-device-list.xlsx";
            worksheets = [{ name: "Device List", rows }];
          } else {
            rows = [
              [`Source: Iconic Fitness registered devices (live API), exported ${fmt(new Date().toISOString())} IST. Last contact is connector contact, not physical device status.`],
              ["Branch Name", "Device Name", "Device ID", "Last contact (IST)", "Status", "Model", "Direction", "History import", "All-history approval record", "Ignored punches", "Excluded punch date range", "Last punch (IST)", "Stored punches"],
              ...listedDevices.map((d) => [branchName(d.gymId), d.name, d.serialNumber, fmt(d.lastSeenAt) ?? "Never contacted", STATUS[d.status]?.label ?? d.status, d.model, d.direction, d.importFromDate ? `From ${d.importFromDate}` : "All queued history", formatAllHistoryApprovalStatus(d.hasAllHistoryApproval), d.ignoredPunchCount, ignoredPunchDateRange(d), fmt(d.lastPunchAt) ?? "No punches", d.punchCount]),
            ];
            name = REGISTERED_BIOMETRIC_EXPORT_FILENAME;
            const exportFilters = { branchId: cutoffBranchId, deviceIds: cutoffDeviceIds, from: cutoffFrom, to: cutoffTo };
            const params = buildCutoffHistoryParams(exportFilters);
            const [cutoffHistory, approvals] = await Promise.all([
              requestCutoffHistoryForExport(exportFilters, (historyParams) => listBiometricCutoffHistory(historyParams, REQ)),
              listBiometricAllHistoryApprovals(params, REQ),
            ]);
            const approvalStatusDevices = devices
              .filter((device) =>
                (!cutoffBranchId || device.gymId === Number(cutoffBranchId))
                && (!cutoffDeviceIds.length || cutoffDeviceIds.includes(device.id)),
              )
              .map((device) => ({
                deviceId: device.id,
                branchName: branchName(device.gymId),
                deviceName: device.name,
                serialNumber: device.serialNumber,
                hasApprovalRecord: device.hasAllHistoryApproval,
              }));
            cutoffHistoryRecordCount = cutoffHistory.length;
            allHistoryApprovalCount = approvals.length;
            const historyRows = buildCutoffHistoryRows(cutoffHistory, cutoffFilterLabel, fmt(new Date()) ?? "", (value) => fmt(value));
            const approvalRows = buildAllHistoryApprovalRows(approvals, cutoffFilterLabel, fmt(new Date()) ?? "", (value) => fmt(value), approvalStatusDevices);
            worksheets = buildCombinedBiometricWorksheets(rows, historyRows, approvalRows);
          }
          const wb = XLSX.utils.book_new();
          worksheets.forEach((sheet) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name));
          XLSX.writeFile(wb, name);
        }, {
          onStart: () => { setExportErr(null); setExportSuccess(null); },
          onSuccess: () => setExportSuccess(view === "reference"
            ? `Excel export complete. ${formatBiometricRecordCount(BIOMETRIC_REFERENCE_ROWS.length, "reference device record", "reference device records")}`
            : `Excel export complete. ${formatBiometricRecordCount(listedDevices.length, "registered device record", "registered device records")} ${formatBiometricRecordCount(cutoffHistoryRecordCount, "cutoff history record", "cutoff history records")} ${formatBiometricRecordCount(allHistoryApprovalCount, "all-history approval record", "all-history approval records")}`),
          onFailure: (error) => setExportErr(errMsg(error)),
        });
      };
      if (view === "registered") {
        await runCutoffExportIfDateRangeValid(cutoffFrom, cutoffTo, runExport);
      } else {
        await runExport();
      }
    });
  };
  const exportCutoffHistoryExcel = async () => {
    await runExclusiveExport(async () => {
      await runCutoffExportIfDateRangeValid(cutoffFrom, cutoffTo, async () => {
        let cutoffHistoryRecordCount = 0;
        let allHistoryApprovalCount = 0;
        await runBiometricExportWithNotices(async () => {
          const XLSX = await import("xlsx");
          const exportFilters = { branchId: cutoffBranchId, deviceIds: cutoffDeviceIds, from: cutoffFrom, to: cutoffTo };
          const params = buildCutoffHistoryParams(exportFilters);
          const [cutoffHistory, approvals] = await Promise.all([
            requestCutoffHistoryForExport(exportFilters, (historyParams) => listBiometricCutoffHistory(historyParams, REQ)),
            listBiometricAllHistoryApprovals(params, REQ),
          ]);
          const approvalStatusDevices = devices
            .filter((device) =>
              (!cutoffBranchId || device.gymId === Number(cutoffBranchId))
              && (!cutoffDeviceIds.length || cutoffDeviceIds.includes(device.id)),
            )
            .map((device) => ({
              deviceId: device.id,
              branchName: branchName(device.gymId),
              deviceName: device.name,
              serialNumber: device.serialNumber,
              hasApprovalRecord: device.hasAllHistoryApproval,
            }));
          cutoffHistoryRecordCount = cutoffHistory.length;
          allHistoryApprovalCount = approvals.length;
          const historyRows = buildCutoffHistoryRows(cutoffHistory, cutoffFilterLabel, fmt(new Date()) ?? "", (value) => fmt(value));
          const approvalRows = buildAllHistoryApprovalRows(approvals, cutoffFilterLabel, fmt(new Date()) ?? "", (value) => fmt(value), approvalStatusDevices);
          const wb = XLSX.utils.book_new();
          buildCutoffHistoryWorksheets(historyRows).forEach((sheet) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name));
          buildAllHistoryApprovalWorksheets(approvalRows).forEach((sheet) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name));
          XLSX.writeFile(wb, BIOMETRIC_DEVICE_HISTORY_EXPORT_FILENAME);
        }, {
          onStart: () => { setExportErr(null); setExportSuccess(null); },
          onSuccess: () => setExportSuccess(`Device history export complete. ${formatBiometricRecordCount(cutoffHistoryRecordCount, "cutoff history record", "cutoff history records")} ${formatBiometricRecordCount(allHistoryApprovalCount, "all-history approval record", "all-history approval records")}`),
          onFailure: (error) => setExportErr(errMsg(error)),
        });
      });
    });
  };
  const registeredDevicesReady = !unknownApprovalHistoryOnly
    || (!unknownApprovalDevicesQ.isLoading && !unknownApprovalDevicesQ.isError);
  const canExport = view === "reference"
    ? BIOMETRIC_REFERENCE_ROWS.length > 0
    : devices.length > 0 && registeredDevicesReady;
  const TH = "border-b border-slate-200 px-2 py-1.5 text-left text-[11px] font-semibold text-slate-700";
  const TD = "border-b border-slate-200 px-2 py-1 text-[11px] text-slate-700";

  return (
    <div className="space-y-4">
      <nav aria-label="Breadcrumb" data-testid="nav-breadcrumb" className="rounded border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
        Home <span className="mx-1.5 text-slate-400">/</span> Reports <span className="mx-1.5 text-slate-400">/</span> General Reports <span className="mx-1.5 text-slate-400">/</span> <span className="text-orange-500">Device List</span>
      </nav>

      <EbioServerSetupCard />

      <div className="rounded border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2">
          <button type="button" data-testid="button-export-excel" disabled={exporting || !canExport || (view === "registered" && cutoffDateRangeInvalid)} onClick={() => void exportExcel()} className="inline-flex items-center rounded bg-orange-500 px-3 py-1 text-[11px] font-medium text-white hover:bg-orange-600 disabled:opacity-50">{exporting && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{exporting ? "Exporting…" : "Export Excel"}</button>
          {view === "registered" && <button type="button" data-testid="button-export-cutoff-history" disabled={exporting || cutoffDateRangeInvalid} onClick={() => void exportCutoffHistoryExcel()} className="inline-flex items-center rounded border border-slate-300 bg-white px-3 py-1 text-[11px] font-medium text-slate-700 hover:border-orange-400 hover:text-orange-600 disabled:opacity-50">{exporting && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{exporting ? "Exporting…" : "Export device history"}</button>}
          <div role="tablist" className="ml-2 flex overflow-hidden rounded border border-slate-300 text-[11px]">
            <button role="tab" aria-selected={view === "reference"} data-testid="tab-reference" onClick={() => setView("reference")} className={`px-3 py-1 ${view === "reference" ? "bg-slate-700 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}>YoActiv reference ({BIOMETRIC_REFERENCE_ROWS.length})</button>
            <button role="tab" aria-selected={view === "registered"} data-testid="tab-registered" onClick={() => setView("registered")} className={`border-l border-slate-300 px-3 py-1 ${view === "registered" ? "bg-slate-700 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}>Registered devices{devicesQ.data ? ` (${devices.length})` : ""}</button>
          </div>
          <div className="ml-auto">
            <Button size="sm" className="h-7 text-[11px]" data-testid="button-add-device" onClick={() => { setPrefill(null); setCreating(true); }} disabled={!devicesQ.data}><Plus className="mr-1 h-3.5 w-3.5" />Register device</Button>
          </div>
        </div>
        {exportErr && <p role="alert" data-testid="error-export" className="px-3 py-2 text-xs text-red-600">Export failed: {exportErr}</p>}
        {exportSuccess && <p role="status" data-testid="success-export" className="px-3 py-2 text-xs text-green-700">{exportSuccess}</p>}

        {view === "reference" ? (
          <div>
            <p data-testid="text-reference-notice" className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
              YoActiv reference: transcribed from the YoActiv Device List screenshot of {BIOMETRIC_REFERENCE_SOURCE_DATE}. Ping and status are historical source values, not live connectivity. Reference rows do not automatically register devices here. Keep YoActiv running; do not change device server settings.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse">
                <thead><tr><th className={TH}>Branch Name</th><th className={TH}>Device Name</th><th className={TH}>Device ID</th><th className={TH}>Ping Date &amp; Time <span className="font-normal text-slate-400">(source)</span></th><th className={TH}>Status <span className="font-normal text-slate-400">(source)</span></th><th className={TH}>Branch match</th><th className={TH}>Serial review</th><th className={`${TH} text-right`}><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {BIOMETRIC_REFERENCE_ROWS.map((r, i) => {
                    const reg = registeredSerials.has(r.serialNumber.trim().toUpperCase());
                    const placeholderSerial = isLikelyPlaceholderSerial(r.serialNumber);
                    const branchSuggestion = suggestReferenceBranch(r.branchName, branches);
                    return (
                      <tr key={`${r.serialNumber}-${i}`} data-testid={`row-reference-${i}`} className={i % 2 === 0 ? "bg-slate-100/80" : "bg-white"}>
                        <td className={TD}>{r.branchName}</td>
                        <td className={TD}>{r.name}</td>
                        <td className={`${TD} font-mono`}>{r.serialNumber}</td>
                        <td className={`${TD} whitespace-nowrap`}>{r.pingAt}</td>
                        <td className={TD}><Power aria-label={`${r.status} in source snapshot`} data-testid={`status-reference-${i}`} className={`h-3.5 w-3.5 ${r.status === "online" ? "text-green-600" : "text-red-500"}`} /></td>
                        <td className={TD} data-testid={`text-reference-branch-match-${i}`}>{branchSuggestion ? `Suggested: ${branchSuggestion.name} · confirm` : "No unique match; choose manually"}</td>
                        <td className={TD} data-testid={`text-reference-serial-review-${i}`}>{placeholderSerial ? <span className="font-medium text-amber-800">Looks synthetic; verify on terminal</span> : "Verify on terminal"}</td>
                        <td className={`${TD} text-right`}>
                          {reg ? <span className="text-[10px] text-slate-500">{placeholderSerial ? "Registered · verify" : "Registered"}</span> : (
                            <button type="button" data-testid={`button-register-reference-${i}`} disabled={!devicesQ.data} onClick={() => { setPrefill({
                              name: r.name,
                              serialNumber: placeholderSerial ? "" : r.serialNumber,
                              sourceSerial: r.serialNumber,
                              serialLooksPlaceholder: placeholderSerial,
                              suggestedBranchId: branchSuggestion?.id ?? null,
                              suggestedBranchName: branchSuggestion?.name ?? null,
                            }); setCreating(true); }} className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] text-slate-600 hover:border-orange-400 hover:text-orange-600 disabled:opacity-50">Review / register</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div>
            <section aria-label="Device history export filters" data-testid="cutoff-history-export-filters" className="space-y-3 border-b border-slate-200 bg-white p-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="cutoff-export-branch" className="text-xs">Branch</Label>
                  <select
                    id="cutoff-export-branch"
                    data-testid="select-cutoff-export-branch"
                    className={`${SELECT} h-9`}
                    value={cutoffBranchId}
                    onChange={(event) => { setCutoffBranchId(event.target.value); setCutoffDeviceIds([]); }}
                  >
                    <option value="">All branches</option>
                    {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Devices</Label>
                  <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border border-input p-2" data-testid="list-cutoff-export-devices">
                    {cutoffFilterDevices.length ? cutoffFilterDevices.map((device) => (
                      <label key={device.id} className="flex cursor-pointer items-start gap-2 text-xs">
                        <input
                          type="checkbox"
                          data-testid={`checkbox-cutoff-export-device-${device.id}`}
                          checked={cutoffDeviceIds.includes(device.id)}
                          onChange={(event) => setCutoffDeviceIds((current) => event.target.checked
                            ? [...current, device.id]
                            : current.filter((id) => id !== device.id))}
                          className="mt-0.5"
                        />
                        <span>{device.name} <span className="font-mono text-muted-foreground">({device.serialNumber})</span></span>
                      </label>
                    )) : <p className="text-xs text-muted-foreground">No devices in this branch.</p>}
                  </div>
                  <p className="text-[10px] text-muted-foreground">Leave unchecked to include all devices in the selected branch.</p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cutoff-export-from" className="text-xs">History from (IST)</Label>
                  <Input id="cutoff-export-from" data-testid="input-cutoff-export-from" type="date" value={cutoffFrom} max={cutoffTo || undefined} onChange={(event) => setCutoffFrom(event.target.value)} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cutoff-export-to" className="text-xs">History through (IST)</Label>
                  <Input id="cutoff-export-to" data-testid="input-cutoff-export-to" type="date" value={cutoffTo} min={cutoffFrom || undefined} onChange={(event) => setCutoffTo(event.target.value)} className="h-9" />
                </div>
              </div>
              {cutoffDateRangeInvalid && <p role="alert" data-testid="error-cutoff-export-date-range" className="text-xs text-red-600">The start date must be on or before the end date.</p>}
            </section>
            <p className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
              Live data from Iconic Fitness. Status and last contact reflect an authenticated connector heartbeat; last punch and stored-punch count show delivered attendance, so a heartbeat alone is not a punch or proof of physical device power. Excluded-punch dates are day-level summaries from device uploads; previously counted punches have no recoverable dates. Admins receive one notification if an enabled device has not reported for 15 minutes; it resolves when reporting resumes or the device is disabled. Auto-refreshes every 15 s{(devicesQ.isFetching || (unknownApprovalHistoryOnly && unknownApprovalDevicesQ.isFetching)) && " · refreshing"}. Registering issues a connector key; it does not connect hardware.
            </p>
            <section aria-label="Registered device filters" data-testid="registered-device-filters" className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
              <label className="relative block min-w-[220px] flex-1 sm:max-w-sm">
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  type="search"
                  aria-label="Search devices by name or serial number"
                  data-testid="input-search-biometric-devices"
                  className="h-8 pl-9"
                  maxLength={100}
                  value={deviceSearch}
                  onChange={(event) => setDeviceSearch(event.target.value)}
                  placeholder="Search device name or serial"
                />
              </label>
              <Label htmlFor="filter-approval-history" className="text-xs">Approval history</Label>
              <select
                id="filter-approval-history"
                data-testid="select-approval-history-filter"
                className={`${SELECT} h-8 max-w-full`}
                value={unknownApprovalHistoryOnly ? "unknown" : "all"}
                onChange={(event) => setUnknownApprovalHistoryOnly(event.target.value === "unknown")}
              >
                <option value="all">All registered devices</option>
                <option value="unknown">Unavailable approval history</option>
              </select>
              {unknownApprovalHistoryOnly && (
                <>
                  <Label htmlFor="filter-approval-history-branch" className="text-xs">Branch</Label>
                  <select
                    id="filter-approval-history-branch"
                    data-testid="select-approval-history-branch"
                    className={`${SELECT} h-8 max-w-full`}
                    value={unknownApprovalBranchId}
                    onChange={(event) => setUnknownApprovalBranchId(event.target.value)}
                  >
                    <option value="">All branches</option>
                    {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                  </select>
                  <p role="note" data-testid="text-approval-history-filter-warning" className="basis-full rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-950">
                    This filter shows devices with no cutoff and no saved approval. Some older devices predate approval logging, so a missing record does not establish whether they were previously approved.
                  </p>
                </>
              )}
              <span className="ml-auto text-[11px] text-muted-foreground" data-testid="text-registered-device-filter-count">
                {unknownApprovalHistoryOnly && unknownApprovalDevicesQ.isLoading
                  ? "Filtering devices…"
                  : <>Showing {listedDevices.length}{unknownApprovalHistoryOnly && devicesQ.data ? ` of ${devices.length}` : ""} device{listedDevices.length === 1 ? "" : "s"}</>}
              </span>
            </section>
            {listedDevicesQ.isLoading ? (
              <div role="status" data-testid="status-devices-loading" className="space-y-1 p-3">{[0, 1, 2, 3].map((i) => <div key={i} className="h-6 animate-pulse rounded bg-slate-100" />)}</div>
            ) : listedDevicesQ.isError ? (
              <div role="alert" data-testid="error-devices" className="space-y-2 p-6 text-center text-xs">
                <p className="text-red-600">Could not load devices: {errMsg(listedDevicesQ.error)}</p>
                <Button size="sm" data-testid="button-retry-devices" variant="outline" onClick={() => void listedDevicesQ.refetch()}>Retry</Button>
              </div>
            ) : listedDevices.length === 0 ? (
              <div data-testid="text-devices-empty" className="p-8 text-center text-xs text-muted-foreground">
                {normalizedDeviceSearch
                  ? <>No registered devices match “{normalizedDeviceSearch}”{unknownApprovalHistoryOnly ? " with the selected approval-history and branch filters" : ""}.</>
                  : unknownApprovalHistoryOnly
                  ? unknownApprovalBranchId
                    ? `No devices in ${branches.find((branch) => branch.id === Number(unknownApprovalBranchId))?.name ?? "the selected branch"} have unavailable approval history.`
                    : "No registered devices have unavailable approval history."
                  : <>No biometric devices registered. {branches.length === 0 ? "No branches are available to assign a device to." : "Register a device to issue a connector key."}</>}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1120px] border-collapse">
                  <thead><tr><th className={TH}>Branch Name</th><th className={TH}>Device Name</th><th className={TH}>Device ID</th><th className={TH}>Last contact (IST)</th><th className={TH}>Status</th><th className={TH}>Last punch / total</th><th className={TH}>Model / Direction</th><th className={TH}>History import</th><th className={TH}>Ignored punches</th><th className={TH}>Excluded punch dates</th><th className={`${TH} text-right`}>Actions</th></tr></thead>
                  <tbody>
                    {listedDevices.map((d, i) => {
                      const s = STATUS[d.status] ?? { label: d.status, tone: "bg-slate-100 text-slate-700", hint: "" };
                      return (
                        <tr key={d.id} data-testid={`row-device-${d.id}`} className={i % 2 === 0 ? "bg-slate-100/80" : "bg-white"}>
                          <td className={TD}>{branchName(d.gymId)}</td>
                          <td className={TD}>{d.name}</td>
                          <td className={`${TD} font-mono`}>{d.serialNumber}</td>
                          <td className={`${TD} whitespace-nowrap`} data-testid={`text-last-seen-${d.id}`}>{fmt(d.lastSeenAt) ?? <span className="text-muted-foreground">Never contacted</span>}</td>
                          <td className={TD}><span title={s.hint} data-testid={`status-device-${d.id}`} className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium ${s.tone}`}>{s.label}</span></td>
                          <td className={`${TD} whitespace-nowrap`} data-testid={`text-last-punch-${d.id}`}>{fmt(d.lastPunchAt) ?? <span className="text-muted-foreground">No punches yet</span>}<div className="text-[10px] text-muted-foreground">{d.punchCount.toLocaleString("en-IN")} stored</div></td>
                          <td className={TD}>{d.model} · {d.direction === "device" ? "From punch code" : d.direction === "in" ? "Entry" : "Exit"}</td>
                          <td className={TD} data-testid={`text-import-cutoff-${d.id}`}>
                            {d.importFromDate ? `From ${d.importFromDate} (IST, inclusive)` : "No cutoff · all queued dates"}
                            {!d.importFromDate && !d.hasAllHistoryApproval && (
                              <span data-testid={`warning-approval-history-unknown-${d.id}`} className="mt-1 block rounded bg-amber-100 px-2 py-1 text-[10px] font-medium text-amber-900" title="A missing record does not establish whether an administrator approved the device at the time.">
                                No recorded approval history
                              </span>
                            )}
                          </td>
                          <td className={TD} data-testid={`text-ignored-punches-${d.id}`}>{d.ignoredPunchCount.toLocaleString("en-IN")}</td>
                          <td className={`${TD} whitespace-nowrap`} data-testid={`text-ignored-punch-dates-${d.id}`}>{ignoredPunchDateRange(d)}</td>
                          <td className={`${TD} text-right`}>
                            <div className="flex justify-end gap-1">
                              <button type="button" data-testid={`button-members-device-${d.id}`} onClick={() => setMappingDevice(d)} className="inline-flex items-center rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] hover:border-orange-400">Members</button>
                              <button type="button" data-testid={`button-edit-device-${d.id}`} onClick={() => setEditing(d)} className="inline-flex items-center rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] hover:border-orange-400"><Pencil className="mr-1 h-3 w-3" />Edit</button>
                              <button type="button" data-testid={`button-cutoff-history-${d.id}`} onClick={() => setCutoffHistoryDevice(d)} className="inline-flex items-center rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] hover:border-orange-400"><History className="mr-1 h-3 w-3" />Import history</button>
                              <button type="button" data-testid={`button-rotate-device-${d.id}`} onClick={() => setRotating(d)} className="inline-flex items-center rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] hover:border-orange-400"><KeyRound className="mr-1 h-3 w-3" />Rotate key</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {devicesQ.data && <ReconciliationPanel branches={branches} />}
      {devicesQ.data && <EventsPanel devices={devices} branches={branches} branchName={branchName} />}
      {mappingDevice && <BiometricMappings device={mappingDevice} onClose={() => setMappingDevice(null)} />}
      {cutoffHistoryDevice && <CutoffHistoryDialog device={cutoffHistoryDevice} onClose={() => setCutoffHistoryDevice(null)} />}

      {creating && <CreateDialog branches={branches} prefill={prefill} onClose={() => { setCreating(false); setPrefill(null); }} onCreated={(prov) => { setCreating(false); setPrefill(null); setSecret({ prov, kind: "created" }); void invalidate(); }} />}
      {editing && <EditDialog device={editing} branchName={branchName(editing.gymId)} onClose={() => setEditing(null)} onSaved={async () => { await invalidate(); setEditing(null); }} />}
      {rotating && <RotateDialog device={rotating} onClose={() => setRotating(null)} onRotated={(prov) => { setRotating(null); setSecret({ prov, kind: "rotated" }); void invalidate(); }} />}
      {secret && <SecretDialog prov={secret.prov} kind={secret.kind} branchName={branchName(secret.prov.device.gymId)} onClose={() => setSecret(null)} />}
    </div>
  );
}

function CreateDialog({ branches, prefill, onClose, onCreated }: { branches: { id: number; name: string }[]; prefill: {
  name: string;
  serialNumber: string;
  sourceSerial: string;
  serialLooksPlaceholder: boolean;
  suggestedBranchId: number | null;
  suggestedBranchName: string | null;
} | null; onClose: () => void; onCreated: (p: BiometricProvisioning) => void }) {
  const create = useCreateBiometricDevice({ mutation: { gcTime: 0 }, request: REQ });
  const [form, setForm] = useState({ serialNumber: prefill?.serialNumber ?? "", gymId: prefill?.suggestedBranchId ? String(prefill.suggestedBranchId) : "", name: prefill?.name ?? "", model: "" as Model | "", direction: "device" as Direction, importMode: "fromDate" as "all" | "fromDate", importFromDate: "", allHistoryConfirmed: false });
  const [error, setError] = useState<string | null>(null);
  const [verifiedSerialAndBranch, setVerifiedSerialAndBranch] = useState(false);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const serialNumber = form.serialNumber.trim(), name = form.name.trim();
    if (!serialNumber || serialNumber.length > 64) return setError("Serial number is required (max 64 characters).");
    if (!form.gymId) return setError("Choose a branch.");
    if (!verifiedSerialAndBranch) return setError("Confirm the terminal serial and branch before registering.");
    if (!name || name.length > 100) return setError("Name is required (max 100 characters).");
    if (!form.model) return setError("Choose a model.");
    if (form.importMode === "fromDate" && !form.importFromDate) return setError("Choose the first date to import.");
    if (form.importMode === "all" && !form.allHistoryConfirmed) return setError("Confirm the all-history import for this pilot.");
    create.mutate({ data: { serialNumber, gymId: Number(form.gymId), name, model: form.model, direction: form.direction, importFromDate: form.importMode === "fromDate" ? form.importFromDate : null, allHistoryConfirmed: form.importMode === "all" && form.allHistoryConfirmed, verifiedOnSite: true, staffAttendanceEnabled: false } }, {
      onSuccess: (prov) => { onCreated(prov); create.reset(); },
      onError: (err) => setError(errMsg(err)),
    });
  };
  const busy = create.isPending;
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="theme-portal max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Register biometric device</DialogTitle>
          <DialogDescription>
            {prefill && <span className="mb-1 block font-medium text-amber-800">
              Reference values are suggestions only. {prefill.serialLooksPlaceholder
                ? `The screenshot ID ${prefill.sourceSerial} looks synthetic, so the serial field was left blank. Enter the physical terminal serial.`
                : `The screenshot serial ${prefill.sourceSerial} is prefilled; verify it on the physical terminal.`}
              {prefill.suggestedBranchName ? ` Suggested branch: ${prefill.suggestedBranchName}; confirm it before registering.` : " No unique branch match was found; choose the correct branch."}
            </span>}
            Status starts as awaiting connection. The device is not connected until an installer configures a connector with the key shown next.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <div>
              <Label htmlFor="bd-serial">Device serial number</Label>
              <Input id="bd-serial" data-testid="input-device-serial" className="font-mono" maxLength={64} value={form.serialNumber} onChange={(e) => { setVerifiedSerialAndBranch(false); setForm({ ...form, serialNumber: e.target.value }); }} />
              <p className="mt-1 text-xs text-muted-foreground">Physical serial from the terminal (System Info). Cannot be changed later.</p>
            </div>
            <div>
              <Label htmlFor="bd-branch">Branch</Label>
              <select id="bd-branch" data-testid="select-device-branch" className={SELECT} value={form.gymId} onChange={(e) => { setVerifiedSerialAndBranch(false); setForm({ ...form, gymId: e.target.value }); }}>
                <option value="">Select branch</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">Cannot be changed later.</p>
            </div>
            <label className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <input
                type="checkbox"
                data-testid="checkbox-verify-device-identity"
                checked={verifiedSerialAndBranch}
                onChange={(event) => setVerifiedSerialAndBranch(event.target.checked)}
              />
              <span>I checked the physical terminal serial and confirmed this branch. Screenshot status and ping time are not live device facts.</span>
            </label>
            <div>
              <Label htmlFor="bd-name">Display name</Label>
              <Input id="bd-name" data-testid="input-device-name" maxLength={100} placeholder="Main entrance" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="bd-model">Model</Label>
                <select id="bd-model" data-testid="select-device-model" className={SELECT} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value as Model })}>
                  <option value="">Select model</option>
                  {MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div>
                <Label htmlFor="bd-dir">Direction</Label>
                <select id="bd-dir" data-testid="select-device-direction" className={SELECT} value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as Direction })}>
                  {DIRECTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>
            </div>
            <fieldset className="space-y-2 rounded-md border border-slate-200 p-3">
              <legend className="px-1 text-sm font-medium">First-import date for this pilot (IST)</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="bd-import-mode" data-testid="radio-import-from-date" checked={form.importMode === "fromDate"} onChange={() => setForm({ ...form, importMode: "fromDate" })} />
                <span>Set a first attendance date<span className="block text-xs text-muted-foreground">Recommended for a new pilot; punches on this date are included.</span></span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="bd-import-mode" data-testid="radio-import-all" checked={form.importMode === "all"} onChange={() => setForm({ ...form, importMode: "all", allHistoryConfirmed: false })} />
                <span>Import all queued punches<span className="block text-xs text-muted-foreground">Older attendance already stored on the terminal can be included.</span></span>
              </label>
              {form.importMode === "fromDate" && (
                <div className="pl-6">
                  <Label htmlFor="bd-import-from-date">First attendance date to import (IST, inclusive)</Label>
                  <Input id="bd-import-from-date" data-testid="input-import-from-date" type="date" value={form.importFromDate} onChange={(e) => setForm({ ...form, importFromDate: e.target.value })} />
                  <p className="mt-1 text-xs text-muted-foreground">{form.importFromDate ? `Cutoff selected: ${form.importFromDate}. Earlier punches are ignored; terminal history is not cleared.` : "No cutoff is set until you choose a date. Earlier punches will be ignored; terminal history is not cleared."}</p>
                </div>
              )}
              {form.importMode === "all" && (
                <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <p><strong>Pilot warning:</strong> no first-import date means every queued attendance punch may be imported, including old history. The terminal’s stored history will not be cleared.</p>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" data-testid="checkbox-confirm-all-history" checked={form.allHistoryConfirmed} onChange={(event) => setForm({ ...form, allHistoryConfirmed: event.target.checked })} />
                    <span>For this pilot, I reviewed the cutoff and approve importing all queued history.</span>
                  </label>
                </div>
              )}
            </fieldset>
          </fieldset>
          {error && <p role="alert" data-testid="error-device-create" className="text-sm text-red-600">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose} data-testid="button-cancel-device">Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="button-submit-device">{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Register and issue key</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ device, branchName, onClose, onSaved }: { device: BiometricDevice; branchName: string; onClose: () => void; onSaved: () => void }) {
  const update = useUpdateBiometricDevice({ request: REQ });
  const [form, setForm] = useState<BiometricDeviceUpdate>({
    name: device.name,
    direction: device.direction,
    enabled: device.enabled,
    importFromDate: device.importFromDate,
    staffAttendanceEnabled: device.staffAttendanceEnabled,
  });
  const [clearCutoffConfirmed, setClearCutoffConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = update.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const name = form.name.trim();
    if (!name || name.length > 100) return setError("Name is required (max 100 characters).");
    if (device.importFromDate && !form.importFromDate && !clearCutoffConfirmed) {
      return setError("Confirm that older queued punches may be accepted before clearing this cutoff.");
    }
    update.mutate({ id: device.id, data: { ...form, name } }, { onSuccess: onSaved, onError: (err) => setError(errMsg(err)) });
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="theme-portal sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit device</DialogTitle>
          <DialogDescription>Serial <span className="font-mono">{device.serialNumber}</span> · {branchName} · {device.model}. Serial and branch are fixed.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <div>
              <Label htmlFor="be-name">Display name</Label>
              <Input id="be-name" data-testid="input-edit-device-name" maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="be-dir">Direction</Label>
              <select id="be-dir" data-testid="select-edit-device-direction" className={SELECT} value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as Direction })}>
                {DIRECTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </div>
            <div>
              <Label htmlFor="be-import-from-date">First attendance date (IST, inclusive)</Label>
              <div className="flex items-center gap-2">
                <Input id="be-import-from-date" data-testid="input-edit-import-from-date" type="date" value={form.importFromDate ?? ""} onChange={(e) => { setForm({ ...form, importFromDate: e.target.value || null }); setClearCutoffConfirmed(false); }} />
                <Button type="button" size="sm" variant="outline" data-testid="button-clear-import-from-date" disabled={!form.importFromDate} onClick={() => { setForm({ ...form, importFromDate: null }); setClearCutoffConfirmed(false); }}>Clear cutoff</Button>
              </div>
              {form.importFromDate
                ? <p className="mt-1 text-xs text-muted-foreground">Cutoff selected: {form.importFromDate}. Earlier punches will be ignored on future receipts. Existing attendance and ignored-punch totals are kept.</p>
                : <p className="mt-1 text-xs font-medium text-amber-800">No cutoff is set: all queued dates can be accepted on future receipts. Clear the date to accept all dates. Existing attendance and the lifetime ignored-punch total are kept.</p>}
              {device.importFromDate && !form.importFromDate && (
                <div className="mt-2 space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <p><strong>Warning:</strong> older punches already queued on the terminal may be accepted on future receipts. This does not remove existing attendance or ignored-punch history.</p>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      data-testid="checkbox-confirm-clear-cutoff"
                      checked={clearCutoffConfirmed}
                      onChange={(event) => setClearCutoffConfirmed(event.target.checked)}
                    />
                    <span>I understand older queued punches may be accepted on future receipts, and I approve clearing this cutoff.</span>
                  </label>
                </div>
              )}
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" data-testid="checkbox-device-enabled" className="mt-1" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              <span>Enabled<span className="block text-xs text-muted-foreground">When disabled, new punches from this device are rejected. Existing attendance history is kept.</span></span>
            </label>
          </fieldset>
          {error && <p role="alert" data-testid="error-device-edit" className="text-sm text-red-600">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="button-save-device">{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save changes</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RotateDialog({ device, onClose, onRotated }: { device: BiometricDevice; onClose: () => void; onRotated: (p: BiometricProvisioning) => void }) {
  const rotate = useRotateBiometricDeviceKey({ mutation: { gcTime: 0 }, request: REQ });
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = rotate.isPending;
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="theme-portal sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Rotate connector key?</DialogTitle>
          <DialogDescription>{device.name} · <span className="font-mono">{device.serialNumber}</span></DialogDescription>
        </DialogHeader>
        <div className="flex gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>The current key is revoked immediately. The installed connector will stop delivering punches until it is updated with the new key. Rotate only if the key was exposed or you are reconfiguring the connector.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="checkbox-confirm-rotate" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} disabled={busy} />
          I understand the old key stops working now.
        </label>
        {error && <p role="alert" data-testid="error-device-rotate" className="text-sm text-red-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="destructive" data-testid="button-confirm-rotate" disabled={!confirm || busy} onClick={() => { setError(null); rotate.mutate({ id: device.id }, { onSuccess: (prov) => { onRotated(prov); rotate.reset(); }, onError: (err) => setError(errMsg(err)) }); }}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Revoke and issue new key
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CutoffHistoryDialog({ device, onClose }: { device: BiometricDevice; onClose: () => void }) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const approvalParams = { deviceIds: String(device.id) };
  const historyQ = useListBiometricDeviceCutoffHistory(device.id, {
    query: {
      queryKey: ["/api/admin/biometric/devices", device.id, "cutoff-history"],
      retry: false,
      gcTime: 0,
      staleTime: 0,
    },
    request: REQ,
  });
  const approvalsQ = useListBiometricAllHistoryApprovals(approvalParams, {
    query: {
      queryKey: getListBiometricAllHistoryApprovalsQueryKey(approvalParams),
      retry: false,
      gcTime: 0,
      staleTime: 0,
    },
    request: REQ,
  });
  const dateLabel = (date: string | null) => date ?? "All dates";
  const downloadHistory = async () => {
    setExporting(true);
    try {
      let deviceHistoryRecordCount = 0;
      let deviceApprovalCount = 0;
      await runBiometricExportWithNotices(async () => {
        const [XLSX, history, approvals] = await Promise.all([
          import("xlsx"),
          listBiometricCutoffHistory({ branchId: device.gymId, deviceIds: String(device.id) }, REQ),
          listBiometricAllHistoryApprovals(approvalParams, REQ),
        ]);
        const deviceHistory = history.filter((entry) => entry.deviceId === device.id);
        const deviceApprovals = approvals.filter((entry) => entry.deviceId === device.id);
        deviceHistoryRecordCount = deviceHistory.length;
        deviceApprovalCount = deviceApprovals.length;
        const historyRows = [
          [`Source: Iconic Fitness cutoff-change audit history (live API), exported ${fmt(new Date())} IST.`],
          [`Selected device: ${device.name}`],
          [`Device ID: ${device.id} | Serial number: ${device.serialNumber}`],
          [`Branch ID: ${device.gymId} | History records: ${deviceHistory.length}`],
          ["Device Name", "Device ID", "Serial Number", "Previous first attendance date", "New first attendance date", "Changed at (IST)", "Administrator", "Administrator ID"],
          ...(deviceHistory.length
            ? deviceHistory.map((entry) => [
                entry.deviceName,
                entry.deviceId,
                entry.serialNumber,
                entry.previousImportFromDate ?? "All dates",
                entry.importFromDate ?? "All dates",
                fmt(entry.changedAt) ?? "",
                entry.changedByAdminName,
                entry.changedByAdminId,
              ])
            : [["No cutoff changes have been recorded for this device.", "", "", "", "", "", "", ""]]),
        ];
        const approvalRows = buildAllHistoryApprovalRows(
          deviceApprovals,
          `Device: ${device.name} (${device.serialNumber})`,
          fmt(new Date()) ?? "",
          (value) => fmt(value),
          [{
            deviceId: device.id,
            branchName: deviceApprovals[0]?.branchName ?? `Branch #${device.gymId}`,
            deviceName: device.name,
            serialNumber: device.serialNumber,
            hasApprovalRecord: device.hasAllHistoryApproval,
          }],
        );
        const wb = XLSX.utils.book_new();
        splitRowsIntoWorksheets(historyRows, 5).forEach((sheetRows, index) => {
          const sheetName = index === 0 ? "Cutoff History" : `Cutoff History ${index + 1}`;
          XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheetRows), sheetName);
        });
        buildAllHistoryApprovalWorksheets(approvalRows).forEach((sheet) => {
          XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
        });
        const fileDeviceLabel = device.serialNumber.replace(/[^a-z0-9-_]+/gi, "-") || String(device.id);
        XLSX.writeFile(wb, `biometric-device-history-${device.id}-${fileDeviceLabel}.xlsx`);
      }, {
        onStart: () => { setExportError(null); setExportSuccess(null); },
        onSuccess: () => setExportSuccess(`Device history export complete. ${formatBiometricRecordCount(deviceHistoryRecordCount, "cutoff history record", "cutoff history records")} ${formatBiometricRecordCount(deviceApprovalCount, "all-history approval record", "all-history approval records")}`),
        onFailure: (error) => setExportError(errMsg(error)),
      });
    } finally {
      setExporting(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="theme-portal max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Device import history</DialogTitle>
          <DialogDescription>{device.name} · <span className="font-mono">{device.serialNumber}</span>. Cutoff changes and all-history approvals are shown separately; viewing this history does not change attendance or ignored-punch totals.</DialogDescription>
        </DialogHeader>
        {historyQ.isLoading || approvalsQ.isLoading ? (
          <div role="status" data-testid="status-cutoff-history-loading" className="space-y-2 py-4">
            <div className="h-8 animate-pulse rounded bg-slate-100" />
            <div className="h-8 animate-pulse rounded bg-slate-100" />
          </div>
        ) : historyQ.isError || approvalsQ.isError ? (
          <div role="alert" data-testid="error-cutoff-history" className="space-y-3 py-4 text-sm">
            <p className="text-red-600">Could not load device history: {errMsg(historyQ.error ?? approvalsQ.error)}</p>
            <Button size="sm" variant="outline" data-testid="button-retry-cutoff-history" onClick={() => { void historyQ.refetch(); void approvalsQ.refetch(); }}><RefreshCcw className="mr-2 h-4 w-4" />Retry</Button>
          </div>
        ) : (
          <div className="space-y-5">
            <section aria-labelledby="cutoff-history-heading">
              <h3 id="cutoff-history-heading" className="mb-2 text-sm font-semibold">First attendance date changes</h3>
              {historyQ.data?.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse">
                    <thead><tr><th className="border-b px-3 py-2 text-left text-xs font-semibold">Branch</th><th className="border-b px-3 py-2 text-left text-xs font-semibold">Changed at (IST)</th><th className="border-b px-3 py-2 text-left text-xs font-semibold">Previous date</th><th className="border-b px-3 py-2 text-left text-xs font-semibold">New date</th><th className="border-b px-3 py-2 text-left text-xs font-semibold">Changed by</th></tr></thead>
                    <tbody>
                      {historyQ.data.map((entry) => (
                        <tr key={entry.id} data-testid={`row-cutoff-history-${entry.id}`} className="odd:bg-slate-50">
                          <td className="border-b px-3 py-2 text-xs">{entry.branchName}</td>
                          <td className="whitespace-nowrap border-b px-3 py-2 text-xs">{fmt(entry.changedAt)}</td>
                          <td className="border-b px-3 py-2 text-xs">{dateLabel(entry.previousImportFromDate)}</td>
                          <td className="border-b px-3 py-2 text-xs">{dateLabel(entry.importFromDate)}</td>
                          <td className="border-b px-3 py-2 text-xs">{entry.changedByAdminName} <span className="text-muted-foreground">· admin #{entry.changedByAdminId}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p data-testid="text-cutoff-history-empty" className="py-3 text-center text-sm text-muted-foreground">No cutoff changes have been recorded for this device.</p>
              )}
            </section>
            <section aria-labelledby="all-history-approval-heading" data-testid="section-all-history-approvals">
              <h3 id="all-history-approval-heading" className="mb-1 text-sm font-semibold">All-history import approvals</h3>
              <p className="mb-2 text-xs text-muted-foreground">These are approvals to import all queued dates, not cutoff-date changes.</p>
              {!device.importFromDate && !device.hasAllHistoryApproval && (
                <p role="note" data-testid="text-approval-history-unknown-explanation" className="mb-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950">
                  No approval record is saved. Some devices were registered before approval logging began, so this absence does not establish whether an administrator approved the device at the time.
                </p>
              )}
              {approvalsQ.data?.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] border-collapse">
                    <thead><tr><th className="border-b px-3 py-2 text-left text-xs font-semibold">Branch</th><th className="border-b px-3 py-2 text-left text-xs font-semibold">Approved at (IST)</th><th className="border-b px-3 py-2 text-left text-xs font-semibold">Approved by</th></tr></thead>
                    <tbody>
                      {approvalsQ.data.map((approval) => (
                        <tr key={approval.id} data-testid={`row-all-history-approval-${approval.id}`} className="odd:bg-amber-50">
                          <td className="border-b px-3 py-2 text-xs">{approval.branchName}</td>
                          <td className="whitespace-nowrap border-b px-3 py-2 text-xs">{fmt(approval.approvedAt)}</td>
                          <td className="border-b px-3 py-2 text-xs">{approval.approvedByAdminName} <span className="text-muted-foreground">· admin #{approval.approvedByAdminId}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p data-testid="text-all-history-approval-empty" className="py-3 text-center text-sm text-muted-foreground">No all-history approval has been recorded for this device.</p>
              )}
            </section>
          </div>
        )}
        {exportError && <p role="alert" data-testid="error-export-cutoff-history-device" className="text-sm text-red-600">Export failed: {exportError}</p>}
        {exportSuccess && <p role="status" data-testid="success-export-cutoff-history-device" className="text-sm text-green-700">{exportSuccess}</p>}
        <DialogFooter>
          <Button type="button" size="sm" data-testid="button-export-cutoff-history-device" disabled={exporting} onClick={() => void downloadHistory()}>
            {exporting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Download Excel
          </Button>
          <Button type="button" variant="outline" data-testid="button-close-cutoff-history" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SecretDialog({ prov, kind, branchName, onClose }: { prov: BiometricProvisioning; kind: "created" | "rotated"; branchName: string; onClose: () => void }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [closeWarning, setCloseWarning] = useState(false);
  const admsBaseUrl = `${window.location.origin}/api/biometric/adms/${prov.connectorKey}`;
  const copy = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setCopied(label); } catch { setCopied(`fail:${label}`); }
  };
  const sample = `POST ${prov.ingestPath}
Authorization: Bearer <connector key>
Content-Type: application/json

{
  "serialNumber": "${prov.device.serialNumber}",
  "events": [
    { "memberCode": "1042", "occurredAt": "2025-01-15T06:42:10+05:30", "punchCode": "0", "verificationMethod": "fingerprint" }
  ]
}`;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) { if (ack) onClose(); else setCloseWarning(true); } }}>
      <DialogContent className="theme-portal max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{kind === "created" ? "Device registered: connection setup" : "New device key issued"}</DialogTitle>
          <DialogDescription>{prov.device.name} · {branchName} · status: awaiting connection. This key is shown once and is not stored in the browser. Copy it securely now.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          {closeWarning && (
            <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950">
              <p>Closing without saving loses access to this key. You can issue a new key later, which revokes this one.</p>
              <Button type="button" variant="outline" className="mt-2" onClick={onClose}>Close without saving key</Button>
            </div>
          )}
          <div>
            <Label>Connector key</Label>
            <div className="mt-1 flex gap-2">
              <code data-testid="text-connector-key" className="flex-1 break-all rounded-md border border-lime-200 bg-lime-50 px-3 py-2 font-mono text-xs">{shown ? prov.connectorKey : "•".repeat(32)}</code>
              <Button type="button" size="sm" variant="outline" data-testid="button-toggle-key" onClick={() => setShown((s) => !s)} aria-label={shown ? "Hide key" : "Reveal key"}>{shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</Button>
              <Button type="button" size="sm" variant="outline" aria-label="Copy connector key" data-testid="button-copy-key" onClick={() => void copy("key", prov.connectorKey)}><Copy className="h-4 w-4" /></Button>
            </div>
          </div>
          <div>
            <Label>Ingestion path (relative to this API's published origin)</Label>
            <div className="mt-1 flex gap-2">
              <code data-testid="text-ingest-path" className="flex-1 break-all rounded-md border border-lime-200 bg-lime-50 px-3 py-2 font-mono text-xs">{prov.ingestPath}</code>
              <Button type="button" size="sm" variant="outline" aria-label="Copy ingestion path" data-testid="button-copy-path" onClick={() => void copy("path", prov.ingestPath)}><Copy className="h-4 w-4" /></Button>
            </div>
          </div>
          <div>
            <Label>Native ADMS base URL (only for HTTPS-capable devices)</Label>
            <div className="mt-1 flex gap-2">
              <code data-testid="text-adms-base-url" className="flex-1 break-all rounded-md border border-lime-200 bg-lime-50 px-3 py-2 font-mono text-xs">{admsBaseUrl}</code>
              <Button type="button" size="sm" variant="outline" aria-label="Copy ADMS base URL" onClick={() => void copy("ADMS URL", admsBaseUrl)}><Copy className="h-4 w-4" /></Button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">The terminal appends its standard /iclock paths. Use the published app address, not a temporary preview URL.</p>
          </div>
          {copied && <p role="status" className={`text-xs ${copied.startsWith("fail:") ? "text-red-600" : "text-lime-700"}`}>{copied.startsWith("fail:") ? "Copy failed. Reveal and copy manually." : `Copied ${copied}.`}</p>}
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            This key works for either the JSON connector or the native ADMS URL above. The ADMS URL is a secret: use it only over HTTPS, and only if the terminal accepts a server URL path. Firmware that supports HTTP only or host-only settings must use the connector instead. Only attendance punches are stored; biometric templates and photos are ignored. {prov.device.importFromDate ? `Punches before ${prov.device.importFromDate} (India time) will be ignored on every retry.` : "All queued attendance punches will be imported, including older history."} Terminal history is not cleared. Keep YoActiv active until a test punch is verified below.
          </div>
          <div>
            <Label>Request format</Label>
            <pre className="mt-1 overflow-x-auto rounded-md border border-lime-100 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed">{sample}</pre>
            <p className="mt-1 text-xs text-muted-foreground">Up to 500 events per batch. punchCode is the raw device code; memberCode is the enrolled user ID on the terminal.</p>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" data-testid="checkbox-ack-key" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            I have stored the key securely. It cannot be shown again.
          </label>
        </div>
        <DialogFooter>
          <Button data-testid="button-close-secret" disabled={!ack} onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EventsPanel({ devices, branches, branchName }: { devices: BiometricDevice[]; branches: { id: number; name: string }[]; branchName: (id: number) => string }) {
  const [gymId, setGymId] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [memberCode, setMemberCode] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const reset = () => setPage(1);

  const params = useMemo<ListBiometricEventsParams>(() => {
    const p: ListBiometricEventsParams = { page };
    if (gymId) p.gymId = Number(gymId);
    if (deviceId) p.deviceId = Number(deviceId);
    if (memberCode.trim()) p.memberCode = memberCode;
    if (from) p.from = from;
    if (to) p.to = to;
    return p;
  }, [gymId, deviceId, memberCode, from, to, page]);
  const rangeInvalid = !!from && !!to && from > to;

  const eventsQ = useListBiometricEvents(params, {
    query: { queryKey: ["/api/admin/biometric/events", params], retry: false, gcTime: 0, staleTime: 0, refetchInterval: 15_000, enabled: !rangeInvalid },
    request: REQ,
  });
  const events = eventsQ.data?.events ?? [];
  const deviceById = new Map(devices.map((d) => [d.id, d]));
  const deviceOptions = gymId ? devices.filter((d) => d.gymId === Number(gymId)) : devices;
  const filtered = !!(gymId || deviceId || memberCode.trim() || from || to);

  return (
    <AdminCard className="overflow-hidden">
      <div className="border-b border-lime-100 px-5 py-3">
        <h3 className="font-semibold">Received punches</h3>
        <p className="text-xs text-muted-foreground">Raw events delivered by connectors. Times in IST. Matched identities come only from explicit device assignments at the punch time and are saved on receipt. Unresolved punches are never guessed or retroactively rewritten. 50 per page, refreshes every 15 s.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 border-b border-lime-100 p-5 sm:grid-cols-2 lg:grid-cols-6">
        <div>
          <Label htmlFor="ev-branch" className="text-xs">Branch</Label>
          <select id="ev-branch" data-testid="select-event-branch" className={SELECT} value={gymId} onChange={(e) => { setGymId(e.target.value); setDeviceId(""); reset(); }}>
            <option value="">All branches</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
        <div>
          <Label htmlFor="ev-device" className="text-xs">Device</Label>
          <select id="ev-device" data-testid="select-event-device" className={SELECT} value={deviceId} onChange={(e) => { setDeviceId(e.target.value); reset(); }}>
            <option value="">All devices</option>
            {deviceOptions.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.serialNumber})</option>)}
          </select>
        </div>
        <div>
          <Label htmlFor="ev-code" className="text-xs">Member code (exact)</Label>
          <Input id="ev-code" data-testid="input-event-member-code" className="font-mono" maxLength={64} value={memberCode} onChange={(e) => { setMemberCode(e.target.value); reset(); }} />
        </div>
        <div>
          <Label htmlFor="ev-from" className="text-xs">From (IST date)</Label>
          <Input id="ev-from" type="date" data-testid="input-event-from" value={from} onChange={(e) => { setFrom(e.target.value); reset(); }} />
        </div>
        <div>
          <Label htmlFor="ev-to" className="text-xs">To (IST date)</Label>
          <Input id="ev-to" type="date" data-testid="input-event-to" value={to} onChange={(e) => { setTo(e.target.value); reset(); }} />
        </div>
        <div className="flex items-end">
          <Button variant="outline" className="w-full" data-testid="button-clear-event-filters" disabled={!filtered} onClick={() => { setGymId(""); setDeviceId(""); setMemberCode(""); setFrom(""); setTo(""); reset(); }}>Clear filters</Button>
        </div>
      </div>
      {rangeInvalid ? (
        <p role="alert" data-testid="error-event-range" className="p-6 text-sm text-red-600">The From date must be on or before the To date.</p>
      ) : eventsQ.isLoading ? (
        <div role="status" data-testid="status-events-loading" className="space-y-2 p-5">{[0, 1, 2, 3].map((i) => <div key={i} className="h-8 animate-pulse rounded bg-lime-50" />)}</div>
      ) : eventsQ.isError ? (
        <div role="alert" data-testid="error-events" className="space-y-3 p-8 text-center text-sm">
          <p className="text-red-600">Could not load punches: {errMsg(eventsQ.error)}</p>
          <Button variant="outline" data-testid="button-retry-events" onClick={() => void eventsQ.refetch()}><RefreshCcw className="mr-2 h-4 w-4" />Retry</Button>
        </div>
      ) : events.length === 0 ? (
        <div data-testid="text-events-empty" className="p-10 text-center text-sm text-muted-foreground">
          {page > 1 ? "No more punches on this page." : filtered ? "No punches match these filters." : devices.length === 0 ? "No punches received. Register a device and configure its connector first." : "No punches have been received from any connector yet."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-lime-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2">Occurred (IST)</th><th className="px-4 py-2">Device code / matched member</th><th className="px-4 py-2">Direction</th>
                <th className="px-4 py-2">Punch code</th><th className="px-4 py-2">Verification</th><th className="px-4 py-2">Branch / device</th><th className="px-4 py-2">Received (IST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lime-100">
              {events.map((ev) => {
                const dev = deviceById.get(ev.deviceId);
                const dir = ev.direction === "in" || ev.direction === "out" ? ev.direction : "unknown";
                const tone = dir === "in" ? "bg-lime-100 text-lime-800" : dir === "out" ? "bg-sky-100 text-sky-800" : "bg-slate-100 text-slate-600";
                return (
                  <tr key={ev.id} data-testid={`row-event-${ev.id}`}>
                    <td className="whitespace-nowrap px-4 py-2">{fmt(ev.occurredAt)}</td>
                    <td className="px-4 py-2 text-xs" data-testid={`text-event-code-${ev.id}`}><span className="font-mono whitespace-pre-wrap">{ev.memberCode}</span>
                      <div>{ev.matchedUserId ? <>{ev.matchedMemberName} · {ev.matchedMemberReference}<div className="text-muted-foreground">Local member #{ev.matchedUserId} · assignment #{ev.mappingId}</div></> : <span className="text-amber-700">Unresolved</span>}</div>
                    </td>
                    <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{dir}</span></td>
                    <td className="px-4 py-2 font-mono text-xs">{ev.punchCode}</td>
                    <td className="px-4 py-2">{ev.verificationMethod ?? <span className="text-muted-foreground">Not reported</span>}</td>
                    <td className="px-4 py-2">{branchName(ev.gymId)}<div className="text-xs text-muted-foreground">{dev ? `${dev.name} · ${dev.serialNumber}` : `Device #${ev.deviceId}`}</div></td>
                    <td className="whitespace-nowrap px-4 py-2 text-xs text-muted-foreground">{fmt(ev.receivedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!rangeInvalid && !eventsQ.isError && (page > 1 || eventsQ.data?.hasMore) && (
        <div className="flex items-center justify-between border-t border-lime-100 px-5 py-3 text-sm">
          <span data-testid="text-event-page">Page {page}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" data-testid="button-prev-page" disabled={page <= 1 || eventsQ.isFetching} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <Button size="sm" variant="outline" data-testid="button-next-page" disabled={!eventsQ.data?.hasMore || eventsQ.isFetching} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}
    </AdminCard>
  );
}

function todayInIndia() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function ReconciliationPanel({ branches }: { branches: { id: number; name: string }[] }) {
  const qc = useQueryClient();
  const today = todayInIndia();
  const [gymId, setGymId] = useState("");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reviewing, setReviewing] = useState<BiometricPossibleOverlap | null>(null);
  const [reviewDecision, setReviewDecision] = useState<"duplicate" | "separate" | "follow_up">("follow_up");
  const [reviewNote, setReviewNote] = useState("");
  const [exportingReviews, setExportingReviews] = useState(false);
  const [reviewExportError, setReviewExportError] = useState<string | null>(null);
  const [reviewExportSuccess, setReviewExportSuccess] = useState<string | null>(null);
  const params = useMemo<GetBiometricReconciliationParams>(() => ({
    from,
    to,
    ...(gymId ? { gymId: Number(gymId) } : {}),
  }), [from, to, gymId]);
  const invalidRange = !from || !to || from > to;
  const reconciliationQ = useGetBiometricReconciliation(params, {
    query: {
      queryKey: getGetBiometricReconciliationQueryKey(params),
      enabled: !invalidRange,
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchInterval: 15_000,
    },
    request: REQ,
  });
  const saveReview = useCreateBiometricOverlapReview({
    mutation: {
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: getGetBiometricReconciliationQueryKey(params) });
        setReviewing(null);
        setReviewNote("");
      },
    },
    request: REQ,
  });
  const report = reconciliationQ.data;
  const summary = report?.summary;
  const decisionLabel = (decision: "duplicate" | "separate" | "follow_up") => ({
    duplicate: "Duplicate",
    separate: "Separate activity",
    follow_up: "Needs follow-up",
  })[decision];
  const exportReviewDecisions = async () => {
    if (invalidRange || exportingReviews) return;
    setExportingReviews(true);
    setReviewExportError(null);
    setReviewExportSuccess(null);
    try {
      const reviewRows: BiometricOverlapReviewExportRow[] = await listBiometricOverlapReviews(params, REQ);
      const exportedAt = fmt(new Date().toISOString()) ?? "";
      const branchFilter = gymId
        ? branches.find((branch) => branch.id === Number(gymId))?.name ?? `Branch #${gymId}`
        : "All branches";
      const rows: (string | number)[][] = [
        [`Source: Iconic Fitness append-only attendance overlap review history, exported ${exportedAt} IST.`],
        [`Applied filters: Branch: ${branchFilter} | Member-day date (IST): ${from} to ${to}`],
        ["Decision status", "Member-day (IST)", "Branch", "Member", "Member reference", "Member ID", "Reviewer", "Reviewer ID", "Reviewed at (IST)", "Note", "Decision ID"],
        ...(reviewRows.length
          ? reviewRows.map((review) => [
              decisionLabel(review.decision),
              review.date,
              review.branchName,
              review.memberName,
              review.memberReference ?? "",
              review.userId,
              review.reviewedByAdminName,
              review.reviewedByAdminId,
              fmt(review.reviewedAt) ?? "",
              review.note,
              review.id,
            ])
          : [["No review decisions matched the selected filters.", "", "", "", "", "", "", "", "", "", ""]]),
      ];
      const XLSX = await import("xlsx");
      const workbook = XLSX.utils.book_new();
      splitRowsIntoWorksheets(rows, 3).forEach((sheetRows, index) => {
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(sheetRows), index === 0 ? "Review Decisions" : `Review Decisions ${index + 1}`);
      });
      XLSX.writeFile(workbook, `biometric-overlap-review-decisions-${gymId || "all-branches"}-${from}-${to}.xlsx`);
      setReviewExportSuccess(`Excel export complete. ${formatBiometricRecordCount(reviewRows.length, "review decision", "review decisions")}`);
    } catch (error) {
      setReviewExportError(errMsg(error));
    } finally {
      setExportingReviews(false);
    }
  };

  return (
    <AdminCard className="overflow-hidden">
      <div className="border-b border-lime-100 px-5 py-3">
        <h3 className="font-semibold">Attendance source comparison</h3>
        <p className="text-xs text-muted-foreground">
          QR visits and biometric punches stay separate. A possible overlap means the same explicitly mapped member had both sources recorded at the same branch on the same IST day; it is a review signal, not proof of a duplicate, and records are never merged automatically.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 border-b border-lime-100 p-5 sm:grid-cols-2 lg:grid-cols-6">
        <div>
          <Label htmlFor="reconcile-branch" className="text-xs">Branch</Label>
          <select
            id="reconcile-branch"
            data-testid="select-reconciliation-branch"
            className={SELECT}
            value={gymId}
            onChange={(event) => setGymId(event.target.value)}
          >
            <option value="">All branches</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </div>
        <div>
          <Label htmlFor="reconcile-from" className="text-xs">From (IST date)</Label>
          <Input id="reconcile-from" type="date" data-testid="input-reconciliation-from" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
        </div>
        <div>
          <Label htmlFor="reconcile-to" className="text-xs">To (IST date)</Label>
          <Input id="reconcile-to" type="date" data-testid="input-reconciliation-to" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
        </div>
        <div className="flex items-end">
          <Button
            variant="outline"
            className="w-full"
            data-testid="button-refresh-reconciliation"
            disabled={invalidRange || reconciliationQ.isFetching}
            onClick={() => void reconciliationQ.refetch()}
          >
            <RefreshCcw className={`mr-2 h-4 w-4 ${reconciliationQ.isFetching ? "animate-spin" : ""}`} />
            Refresh comparison
          </Button>
        </div>
        <div className="flex items-end">
          <Button
            variant="outline"
            className="w-full"
            data-testid="button-export-overlap-reviews"
            disabled={invalidRange || exportingReviews}
            onClick={() => void exportReviewDecisions()}
          >
            {exportingReviews ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {exportingReviews ? "Exporting…" : "Export review decisions"}
          </Button>
        </div>
        <p className="flex items-end text-xs text-muted-foreground">Up to 31 inclusive dates. Times and day grouping use Asia/Kolkata.</p>
      </div>
      {reviewExportError && <p role="alert" data-testid="error-export-overlap-reviews" className="border-b border-red-200 bg-red-50 px-5 py-2 text-sm text-red-700">Export failed: {reviewExportError}</p>}
      {reviewExportSuccess && <p role="status" data-testid="success-export-overlap-reviews" className="border-b border-green-200 bg-green-50 px-5 py-2 text-sm text-green-700">{reviewExportSuccess}</p>}
      {invalidRange ? (
        <p role="alert" data-testid="error-reconciliation-range" className="p-6 text-sm text-red-600">Choose a valid start date on or before the end date.</p>
      ) : reconciliationQ.isLoading ? (
        <div role="status" data-testid="status-reconciliation-loading" className="space-y-2 p-5">{[0, 1, 2, 3].map((i) => <div key={i} className="h-8 animate-pulse rounded bg-lime-50" />)}</div>
      ) : reconciliationQ.isError ? (
        <div role="alert" data-testid="error-reconciliation" className="space-y-3 p-8 text-center text-sm">
          <p className="text-red-600">Could not compare attendance: {errMsg(reconciliationQ.error)}</p>
          <Button variant="outline" data-testid="button-retry-reconciliation" onClick={() => void reconciliationQ.refetch()}><RefreshCcw className="mr-2 h-4 w-4" />Retry</Button>
        </div>
      ) : report && summary ? (
        <>
          <div className="grid gap-3 border-b border-lime-100 p-5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded border border-slate-200 p-3" data-testid="summary-qr-attendance">
              <p className="text-xs text-muted-foreground">Iconic QR visits</p>
              <p className="text-xl font-semibold">{summary.qrVisits.toLocaleString("en-IN")}</p>
              <p className="text-xs text-muted-foreground">{summary.qrCheckouts.toLocaleString("en-IN")} completed check-outs</p>
            </div>
            <div className="rounded border border-slate-200 p-3" data-testid="summary-biometric-attendance">
              <p className="text-xs text-muted-foreground">Biometric punches</p>
              <p className="text-xl font-semibold">{summary.biometricPunches.toLocaleString("en-IN")}</p>
              <p className="text-xs text-muted-foreground">In {summary.biometricIn} · Out {summary.biometricOut} · Unknown {summary.biometricUnknown}</p>
            </div>
            <div className="rounded border border-slate-200 p-3" data-testid="summary-biometric-resolution">
              <p className="text-xs text-muted-foreground">Mapped / unresolved punches</p>
              <p className="text-xl font-semibold">{summary.mappedPunches.toLocaleString("en-IN")} / {summary.unresolvedPunches.toLocaleString("en-IN")}</p>
              <p className="text-xs text-muted-foreground">Only explicit device-member assignments count as mapped.</p>
            </div>
            <div className="rounded border border-amber-200 bg-amber-50 p-3" data-testid="summary-possible-overlaps">
              <p className="text-xs text-amber-900">Possible same-day overlaps</p>
              <p className="text-xl font-semibold text-amber-950">{summary.possibleSameDayOverlaps.toLocaleString("en-IN")}</p>
              <p className="text-xs text-amber-900">Candidate member-days; source totals remain separate.</p>
            </div>
          </div>
          {report.byDay.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] text-sm">
                <thead className="bg-lime-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Date (IST)</th>
                    <th className="px-4 py-2">Branch</th>
                    <th className="px-4 py-2">QR visits / check-outs</th>
                    <th className="px-4 py-2">Biometric punches</th>
                    <th className="px-4 py-2">In / out / unknown</th>
                    <th className="px-4 py-2">Mapped / unresolved</th>
                    <th className="px-4 py-2">Possible overlaps</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-lime-100">
                  {report.byDay.map((row) => (
                    <tr key={`${row.gymId}-${row.date}`} data-testid={`row-reconciliation-${row.gymId}-${row.date}`}>
                      <td className="whitespace-nowrap px-4 py-2">{row.date}</td>
                      <td className="px-4 py-2">{row.branchName}</td>
                      <td className="px-4 py-2">{row.qrVisits} / {row.qrCheckouts}</td>
                      <td className="px-4 py-2">{row.biometricPunches}</td>
                      <td className="px-4 py-2">{row.biometricIn} / {row.biometricOut} / {row.biometricUnknown}</td>
                      <td className="px-4 py-2">{row.mappedPunches} / {row.unresolvedPunches}</td>
                      <td className="px-4 py-2">{row.possibleSameDayOverlaps}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p data-testid="text-reconciliation-empty" className="p-8 text-center text-sm text-muted-foreground">No QR visits or biometric punches for this branch and date range.</p>
          )}
          {report.possibleOverlaps.length > 0 && (
            <div className="border-t border-amber-200 bg-amber-50/60" data-testid="possible-overlap-records">
              <div className="px-5 py-3">
                <h4 className="font-medium text-amber-950">Possible member/day overlaps</h4>
                <p className="text-xs text-amber-900">Each row has an explicitly mapped member with both QR and biometric activity on the same branch and IST date. Compare the timestamps manually; this is not proof of duplicate attendance and neither source is changed.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1320px] text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-amber-900">
                    <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">Branch</th><th className="px-4 py-2">Member</th><th className="px-4 py-2">QR visits</th><th className="px-4 py-2">QR check-in range (IST)</th><th className="px-4 py-2">Biometric punches</th><th className="px-4 py-2">In / out / unknown</th><th className="px-4 py-2">Punch range (IST)</th><th className="px-4 py-2">Review status and history</th><th className="px-4 py-2">Action</th></tr>
                  </thead>
                  <tbody className="divide-y divide-amber-200">
                    {report.possibleOverlaps.map((row, index) => (
                      <tr key={`${row.gymId}-${row.date}-${row.userId}`} data-testid={`row-possible-overlap-${index}`}>
                        <td className="whitespace-nowrap px-4 py-2">{row.date}</td>
                        <td className="px-4 py-2">{row.branchName}</td>
                        <td className="px-4 py-2">{row.memberName}<div className="text-xs text-muted-foreground">{row.memberReference ?? "No member reference"}</div></td>
                        <td className="px-4 py-2">{row.qrVisits} ({row.qrCheckouts} check-outs)</td>
                        <td className="whitespace-nowrap px-4 py-2">{fmt(row.firstQrCheckinAt)} – {fmt(row.lastQrCheckinAt)}</td>
                        <td className="px-4 py-2">{row.biometricPunches}</td>
                        <td className="px-4 py-2">{row.biometricIn} / {row.biometricOut} / {row.biometricUnknown}</td>
                        <td className="whitespace-nowrap px-4 py-2">{fmt(row.firstBiometricPunchAt)} – {fmt(row.lastBiometricPunchAt)}</td>
                        <td className="px-4 py-2">
                          {row.reviewHistory.length === 0 ? (
                            <span className="text-muted-foreground">Not reviewed</span>
                          ) : (
                            <ol className="space-y-2">
                              {row.reviewHistory.map((review) => (
                                <li key={review.id} data-testid={`overlap-review-${review.id}`} className="border-l-2 border-amber-300 pl-2">
                                  <div className="font-medium">{decisionLabel(review.decision)}</div>
                                  <div className="text-xs text-muted-foreground">{review.reviewedByAdminName} · {fmt(review.reviewedAt)}</div>
                                  {review.note && <p className="mt-1 whitespace-pre-wrap text-xs">{review.note}</p>}
                                </li>
                              ))}
                            </ol>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <Button
                            size="sm"
                            variant="outline"
                            data-testid={`button-review-overlap-${row.gymId}-${row.date}-${row.userId}`}
                            onClick={() => {
                              setReviewing(row);
                              setReviewDecision(row.reviewHistory.at(-1)?.decision ?? "follow_up");
                              setReviewNote("");
                              saveReview.reset();
                            }}
                          >
                            {row.reviewHistory.length ? "Update review" : "Record review"}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {report.possibleOverlapsTruncated && <p className="px-5 py-2 text-xs text-amber-900">Showing the first 200 candidate member-days. Narrow the branch or date range to review the rest.</p>}
            </div>
          )}
          {report.unresolvedRecords.length > 0 && (
            <div className="border-t border-amber-200 bg-amber-50/60">
              <div className="px-5 py-3">
                <h4 className="font-medium text-amber-950">Unresolved biometric records</h4>
                <p className="text-xs text-amber-900">These punch codes have no explicit member assignment. Confirm the terminal and code before assigning it from that device’s Members action; identity is never guessed.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-amber-900">
                    <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">Branch</th><th className="px-4 py-2">Terminal</th><th className="px-4 py-2">Device member code</th><th className="px-4 py-2">Punches</th><th className="px-4 py-2">In / out / unknown</th><th className="px-4 py-2">Last punch (IST)</th></tr>
                  </thead>
                  <tbody className="divide-y divide-amber-200">
                    {report.unresolvedRecords.map((row, index) => (
                      <tr key={`${row.deviceId}-${row.date}-${row.memberCode}`} data-testid={`row-unresolved-reconciliation-${index}`}>
                        <td className="whitespace-nowrap px-4 py-2">{row.date}</td>
                        <td className="px-4 py-2">{row.branchName}</td>
                        <td className="px-4 py-2">{row.deviceName}<div className="font-mono text-xs text-muted-foreground">{row.serialNumber}</div></td>
                        <td className="px-4 py-2 font-mono">{row.memberCode}</td>
                        <td className="px-4 py-2">{row.punches}</td>
                        <td className="px-4 py-2">{row.punchIns} / {row.punchOuts} / {row.punchUnknown}</td>
                        <td className="whitespace-nowrap px-4 py-2">{fmt(row.lastPunchAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {report.unresolvedRecordsTruncated && <p className="px-5 py-2 text-xs text-amber-900">Showing the first 200 unresolved code groups. Narrow the branch or date range to review the rest.</p>}
            </div>
          )}
        </>
      ) : null}
      <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-600">
        <p>YoActiv source limitation: the current integration retrieves member and staff data, but no documented YoActiv attendance-history endpoint or export format is available in this project. Historical rows are not fabricated from the device screenshot. Local biometric history starts when an authenticated terminal connector delivers attendance punches.</p>
      </div>
      <Dialog open={!!reviewing} onOpenChange={(open) => { if (!open && !saveReview.isPending) setReviewing(null); }}>
        <DialogContent className="theme-portal sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Review possible attendance overlap</DialogTitle>
            <DialogDescription>
              This records an administrator decision for {reviewing?.memberName} on {reviewing?.date} at {reviewing?.branchName}. QR and biometric attendance rows and totals will not change.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="overlap-review-decision">Decision</Label>
              <select
                id="overlap-review-decision"
                data-testid="select-overlap-review-decision"
                className={SELECT}
                value={reviewDecision}
                onChange={(event) => setReviewDecision(event.target.value as typeof reviewDecision)}
              >
                <option value="duplicate">Duplicate</option>
                <option value="separate">Separate activity</option>
                <option value="follow_up">Needs follow-up</option>
              </select>
            </div>
            <div>
              <Label htmlFor="overlap-review-note">Note (optional)</Label>
              <Textarea
                id="overlap-review-note"
                data-testid="input-overlap-review-note"
                rows={4}
                maxLength={1000}
                value={reviewNote}
                onChange={(event) => setReviewNote(event.target.value)}
                placeholder="Add context for this decision"
              />
              <p className="mt-1 text-xs text-muted-foreground">{reviewNote.length}/1000</p>
            </div>
            {saveReview.isError && <p role="alert" data-testid="error-overlap-review" className="text-sm text-red-600">{errMsg(saveReview.error)}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={saveReview.isPending} onClick={() => setReviewing(null)}>Cancel</Button>
            <Button
              data-testid="button-save-overlap-review"
              disabled={!reviewing || saveReview.isPending}
              onClick={() => {
                if (!reviewing) return;
                saveReview.mutate({
                  data: {
                    gymId: reviewing.gymId,
                    date: reviewing.date,
                    userId: reviewing.userId,
                    decision: reviewDecision,
                    note: reviewNote,
                  },
                });
              }}
            >
              {saveReview.isPending ? "Saving…" : "Save decision"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminCard>
  );
}
