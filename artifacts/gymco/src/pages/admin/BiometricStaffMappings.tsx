import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import * as XLSX from "xlsx";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock3,
  FileSpreadsheet,
  Fingerprint,
  History,
  LoaderCircle,
  Search,
  ShieldAlert,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import {
  getListBiometricStaffEventsQueryKey,
  getListBiometricStaffMappingAuditQueryKey,
  getListBiometricStaffMappingsQueryKey,
  getSearchBiometricStaffQueryKey,
  useCommitBiometricStaffImport,
  useListBiometricStaffEvents,
  useListBiometricStaffMappingAudit,
  useListBiometricStaffMappings,
  usePreviewBiometricStaffImport,
  useSaveBiometricStaffMapping,
  useSearchBiometricStaff,
  type BiometricDevice,
  type BiometricStaffImportPreviewInput,
} from "@workspace/api-client-react";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const request = { credentials: "include" as RequestCredentials };
const mappingSchema = z.object({
  deviceCode: z.string().min(1, "Enter the exact device code."),
  search: z.string().default(""),
  staffId: z.string().min(1, "Select an active staff member."),
  effectiveAt: z.string().min(1, "Choose when this mapping takes effect."),
});
type MappingFormValues = z.infer<typeof mappingSchema>;

const istDateTimeLocal = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 16);
const istDateTimeLocalToIso = (value: string) => new Date(`${value}:00+05:30`).toISOString();
const fmt = (value: string | null | undefined) => value
  ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })
  : "—";
const errorText = (error: unknown) => {
  const candidate = error as { data?: { error?: string }; message?: string };
  return candidate?.data?.error || candidate?.message || "Request could not be completed. Try again.";
};
export function BiometricStaffMappings({ device, onClose }: { device: BiometricDevice; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"mappings" | "attendance" | "import">("mappings");
  const [codeFilter, setCodeFilter] = useState("");
  const [eventView, setEventView] = useState<"attendance" | "unmapped">("attendance");
  const [eventPage, setEventPage] = useState(1);
  const [fileRows, setFileRows] = useState<BiometricStaffImportPreviewInput["rows"]>([]);
  const [fileName, setFileName] = useState("");
  const [fileError, setFileError] = useState("");
  const [operationMessage, setOperationMessage] = useState("");
  const [operationError, setOperationError] = useState("");
  const [confirmation, setConfirmation] = useState<"save" | "deactivate" | null>(null);

  const form = useForm<MappingFormValues>({
    resolver: zodResolver(mappingSchema),
    defaultValues: { deviceCode: "", search: "", staffId: "", effectiveAt: istDateTimeLocal() },
  });
  const searchText = form.watch("search");
  const deviceId = device.id;
  const mappings = useListBiometricStaffMappings(deviceId, {
    request,
    query: { queryKey: getListBiometricStaffMappingsQueryKey(deviceId), refetchInterval: 30_000 },
  });
  const audit = useListBiometricStaffMappingAudit(deviceId, {
    request,
    query: { queryKey: getListBiometricStaffMappingAuditQueryKey(deviceId), refetchInterval: 30_000 },
  });
  const searchParams = { deviceId, search: searchText.trim() };
  const staffSearch = useSearchBiometricStaff(searchParams, {
    request,
    query: { queryKey: getSearchBiometricStaffQueryKey(searchParams), enabled: searchParams.search.length >= 2 },
  });
  const eventParams = { deviceId, unmappedOnly: eventView === "unmapped", page: eventPage };
  const events = useListBiometricStaffEvents(eventParams, {
    request,
    query: { queryKey: getListBiometricStaffEventsQueryKey(eventParams), refetchInterval: 30_000 },
  });
  const saveMapping = useSaveBiometricStaffMapping({ request });
  const previewImport = usePreviewBiometricStaffImport({ request });
  const commitImport = useCommitBiometricStaffImport({ request });

  const currentMappings = useMemo(
    () => (mappings.data ?? []).filter((item) => !item.validTo),
    [mappings.data],
  );
  const filteredMappings = useMemo(() => {
    const exact = codeFilter;
    return (mappings.data ?? []).filter((item) => !exact || item.deviceCode.includes(exact));
  }, [mappings.data, codeFilter]);
  const currentForCode = currentMappings.find((item) => item.deviceCode === form.watch("deviceCode"));
  const selectedStaff = staffSearch.data?.find((staff) => String(staff.id) === form.watch("staffId"));
  const visibleEvents = (events.data?.events ?? []).filter((event) =>
    eventView === "unmapped" ? event.isUnmapped : !event.isUnmapped,
  );
  const readyRows = previewImport.data?.rows.filter((row) => row.status === "ready" && row.staffId !== null && row.effectiveAt !== null) ?? [];

  const refreshWrittenData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getListBiometricStaffMappingsQueryKey(deviceId) }),
      queryClient.invalidateQueries({ queryKey: getListBiometricStaffMappingAuditQueryKey(deviceId) }),
      queryClient.invalidateQueries({ queryKey: getListBiometricStaffEventsQueryKey({ deviceId }) }),
    ]);
  };

  const updateCode = (value: string) => {
    form.setValue("deviceCode", value, { shouldValidate: true });
    form.setValue("staffId", "");
    setConfirmation(null);
    setOperationMessage("");
    setOperationError("");
  };
  const save = (staffId: number | null) => {
    const values = form.getValues();
    if (!values.deviceCode || !values.effectiveAt || (staffId === null && !currentForCode)) return;
    setOperationMessage("");
    setOperationError("");
    saveMapping.mutate({
      id: deviceId,
      data: {
        deviceCode: values.deviceCode,
        staffId,
        expectedMappingId: currentForCode?.id ?? null,
        effectiveAt: istDateTimeLocalToIso(values.effectiveAt),
      },
    }, {
      onSuccess: async () => {
        setConfirmation(null);
        setOperationMessage(staffId === null
          ? "Mapping deactivated. Historical punches and audit entries remain unchanged."
          : "Mapping saved. Earlier punches have not been changed.");
        form.setValue("staffId", "");
        await refreshWrittenData();
      },
      onError: (error) => {
        setOperationError(errorText(error));
        setConfirmation(null);
        void mappings.refetch();
      },
    });
  };

  const readImportFile = async (file: File) => {
    setFileError("");
    setFileRows([]);
    setFileName(file.name);
    previewImport.reset();
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellText: true, cellDates: false });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("The workbook does not contain a worksheet.");
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" });
      const expected = ["Device Code", "Local Staff ID", "Effective At (ISO 8601)"];
      const headers = (matrix[0] ?? []).map((value) => String(value));
      if (expected.some((header, index) => headers[index] !== header) || headers.length !== expected.length) {
        throw new Error("Use exactly these three columns, in order: Device Code, Local Staff ID, Effective At (ISO 8601).");
      }
      const rows: BiometricStaffImportPreviewInput["rows"] = [];
      matrix.slice(1).forEach((row, index) => {
        const values = row as unknown[];
        const deviceCode = String(values[0] ?? "");
        const staffId = String(values[1] ?? "");
        const effectiveAt = String(values[2] ?? "");
        if (!deviceCode && !staffId && !effectiveAt) return;
        rows.push({ rowNumber: index + 2, deviceCode, staffId, effectiveAt });
      });
      if (!rows.length) throw new Error("No data rows found. Add at least one staff mapping row.");
      if (rows.length > 500) throw new Error("The import is limited to 500 rows.");
      setFileRows(rows);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "Could not read this file.");
    }
  };

  const runPreview = () => {
    setOperationMessage("");
    setOperationError("");
    previewImport.mutate({ id: deviceId, data: { rows: fileRows } }, {
      onError: (error) => setFileError(errorText(error)),
    });
  };
  const commitReadyRows = () => {
    if (!readyRows.length) return;
    setOperationMessage("");
    setOperationError("");
    commitImport.mutate({
      id: deviceId,
      data: {
        rows: readyRows.map((row) => ({
          rowNumber: row.rowNumber,
          deviceCode: row.deviceCode,
          staffId: row.staffId as number,
          effectiveAt: row.effectiveAt as string,
          expectedMappingId: row.expectedMappingId,
        })),
      },
    }, {
      onSuccess: async (result) => {
        setOperationMessage(`Import committed: ${result.created} created, ${result.changed} changed.`);
        setFileRows([]);
        setFileName("");
        previewImport.reset();
        await refreshWrittenData();
      },
      onError: (error) => setFileError(errorText(error)),
    });
  };

  const closeDialog = () => {
    if (!saveMapping.isPending && !commitImport.isPending && !previewImport.isPending) onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) closeDialog(); }}>
      <DialogContent data-testid="dialog-staff-mappings" className="theme-portal max-h-[94dvh] overflow-y-auto border-[#dfe7d9] bg-[#f7f9f4] p-0 sm:max-w-6xl">
        <div className="border-b border-[#e1e8dc] bg-[#f0f5e9] px-5 py-5 sm:px-7">
          <DialogHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="mb-2 flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[.16em] text-[#6c8654]">
                  <Fingerprint className="h-4 w-4" /> Attendance operations / device staff
                </p>
                <DialogTitle className="text-2xl font-bold tracking-[-.04em] text-[#29362b]">{device.name}</DialogTitle>
                <DialogDescription className="mt-1 text-xs text-[#6b796c]">
                  Serial <span className="font-mono text-[#39483a]">{device.serialNumber}</span>
                  <span className="px-2 text-[#a2ad9d]">/</span>
                  Branch #{device.gymId}
                  <span className="px-2 text-[#a2ad9d]">/</span>
                  Staff attendance {device.staffAttendanceEnabled ? "enabled" : "disabled"}
                </DialogDescription>
              </div>
              <Button variant="ghost" size="icon" onClick={closeDialog} disabled={saveMapping.isPending || commitImport.isPending} aria-label="Close staff mappings" data-testid="button-close-staff-mappings">
                <X className="h-4 w-4" />
              </Button>
            </div>
          </DialogHeader>
          <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Staff biometric sections">
            {([
              ["mappings", "Mappings & audit"],
              ["attendance", "Staff attendance"],
              ["import", "Import workbook"],
            ] as const).map(([tab, label]) => (
              <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} data-testid={`tab-staff-${tab}`} onClick={() => setActiveTab(tab)}
                className={`rounded-sm border px-3 py-2 text-xs font-semibold transition-colors ${activeTab === tab ? "border-[#344a31] bg-[#344a31] text-white" : "border-[#dbe4d5] bg-white text-[#60705d] hover:border-[#a8bd97]"}`}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-5 px-5 py-5 sm:px-7 sm:py-6">
          <div className="rounded-sm border border-[#eadfbe] bg-[#fff9e9] px-4 py-3 text-xs leading-5 text-[#685b39]" data-testid="notice-mapping-boundaries">
            Keep the device code exactly as received, including spaces and leading zeroes. Mappings affect staff attendance only; unmapped punches remain a separate review queue and never become member attendance.
          </div>
          {(operationMessage || operationError) && (
            <div data-testid={operationError ? "status-staff-operation-error" : "status-staff-operation"} role={operationError ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-sm border px-3 py-2 text-xs ${operationError ? "border-[#e9c4b8] bg-[#fff2ed] text-[#8a402c]" : "border-[#d2e2c7] bg-[#eef6e8] text-[#476739]"}`}>
              {operationError ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <Check className="mt-0.5 h-4 w-4 shrink-0" />}
              {operationError || operationMessage}
            </div>
          )}

          {activeTab === "mappings" && (
            <div className="grid gap-5 xl:grid-cols-[minmax(340px,.82fr)_minmax(0,1.35fr)]">
              <section className="rounded-sm border border-[#dfe7da] bg-white p-4 sm:p-5">
                <div className="mb-4 flex items-center gap-3">
                  <div className="grid h-9 w-9 place-items-center rounded-sm bg-[#eef4e8] text-[#66834e]"><UserRound className="h-4 w-4" /></div>
                  <div><h3 className="text-sm font-bold text-[#2d3a2e]">Assign a device code</h3><p className="text-[11px] text-[#798479]">Active staff at this device branch only</p></div>
                </div>
                {mappings.isLoading ? <div className="space-y-3" role="status" data-testid="loading-staff-mappings">{[1, 2, 3].map((n) => <div key={n} className="h-8 animate-pulse rounded bg-[#f0f3ed]" />)}</div>
                  : mappings.isError ? <div className="rounded-sm border border-[#e9c4b8] bg-[#fff5f1] p-3 text-xs text-[#85452f]" role="alert" data-testid="error-staff-mappings">Could not load mappings. <button className="ml-1 underline" data-testid="button-retry-staff-mappings" onClick={() => void mappings.refetch()}>Retry</button></div>
                    : <Form {...form}>
                        <form className="space-y-4" onSubmit={form.handleSubmit(() => { setConfirmation("save"); })}>
                        <FormField control={form.control} name="deviceCode" render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-[11px] font-semibold text-[#52634f]">Exact device code</FormLabel>
                            <FormControl><Input {...field} data-testid="input-device-code" autoComplete="off" maxLength={64} placeholder="For example: 000184" onChange={(event) => { field.onChange(event); updateCode(event.target.value); }} className="h-10 rounded-sm border-[#dbe3d7] font-mono text-sm" /></FormControl>
                            <FormMessage />
                          </FormItem>
                        )} />
                        <div className={`rounded-sm border px-3 py-2 text-xs ${currentForCode ? "border-[#d9e4d2] bg-[#f5f8f1]" : "border-dashed border-[#dce3d8] bg-[#fafbf8]"}`} data-testid="status-current-device-mapping">
                          <span className="text-[9px] font-bold uppercase tracking-[.12em] text-[#879184]">Current mapping</span>
                          <p className="mt-1 font-medium text-[#394638]">{currentForCode ? <>{currentForCode.staffName} <span className="font-mono text-[#6e7b6a]">· Local Staff ID {currentForCode.staffId}</span></> : "No active mapping for this exact code"}</p>
                        </div>
                        <FormField control={form.control} name="search" render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-[11px] font-semibold text-[#52634f]">Find active staff</FormLabel>
                            <FormControl><div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#82907e]" /><Input {...field} data-testid="input-search-active-staff" autoComplete="off" placeholder="Name, Local Staff ID or external YoActiv ID" className="h-10 rounded-sm border-[#dbe3d7] pl-9 text-sm" onChange={(event) => { field.onChange(event); form.setValue("staffId", ""); setConfirmation(null); }} /></div></FormControl>
                            <p className="text-[10px] text-[#828b80]">Enter at least 2 characters to search active staff in branch #{device.gymId}.</p>
                            <FormMessage />
                          </FormItem>
                        )} />
                        {searchText.trim().length >= 2 && (
                          <div className="max-h-48 overflow-y-auto rounded-sm border border-[#e1e7dd] bg-[#fafbf8]" data-testid="list-staff-search-results">
                            {staffSearch.isLoading ? <p className="px-3 py-4 text-xs text-[#788276]" role="status">Searching active branch staff…</p>
                              : staffSearch.isError ? <p className="p-3 text-xs text-[#8a402c]" role="alert">Staff search failed. <button className="underline" data-testid="button-retry-staff-search" onClick={() => void staffSearch.refetch()}>Retry</button></p>
                                : !staffSearch.data?.length ? <p className="p-3 text-xs text-[#788276]" data-testid="empty-staff-search">No active staff matched this search.</p>
                                  : staffSearch.data.map((staff) => (
                                    <button type="button" key={staff.id} data-testid={`row-staff-search-${staff.id}`} onClick={() => { form.setValue("staffId", String(staff.id), { shouldValidate: true }); setConfirmation(null); }}
                                      className={`flex w-full items-center justify-between gap-3 border-b border-[#e9eee5] px-3 py-2.5 text-left last:border-0 hover:bg-[#f0f5e9] ${String(staff.id) === form.watch("staffId") ? "bg-[#eff5e9]" : ""}`}>
                                      <span className="min-w-0"><strong className="block truncate text-xs text-[#344234]">{staff.name}</strong><span className="mt-0.5 block text-[10px] text-[#788276]">{staff.staffCategory || "Staff"} · <span className="font-mono">Local Staff ID {staff.id}</span></span></span>
                                      <span className="shrink-0 text-right text-[9px] text-[#75816f]">YoActiv ID<br /><span className="font-mono text-[#596653]">{staff.externalStaffId ?? "—"}</span></span>
                                    </button>
                                  ))}
                          </div>
                        )}
                        <FormField control={form.control} name="effectiveAt" render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-[11px] font-semibold text-[#52634f]">Effective from (IST)</FormLabel>
                            <FormControl><Input {...field} type="datetime-local" data-testid="input-mapping-effective-at" className="h-10 rounded-sm border-[#dbe3d7] text-xs" /></FormControl>
                            <FormMessage />
                          </FormItem>
                        )} />
                        {form.watch("staffId") && selectedStaff && (
                          <p className="rounded-sm bg-[#f2f6ed] px-3 py-2 text-xs text-[#4b6144]" data-testid="status-selected-staff">
                            Selected: <strong>{selectedStaff.name}</strong> · Local Staff ID {selectedStaff.id} · YoActiv ID {selectedStaff.externalStaffId ?? "—"}
                          </p>
                        )}
                        {confirmation === "save" && (
                          <div className="rounded-sm border border-[#ded5b9] bg-[#fff9e9] p-3" data-testid="panel-confirm-mapping">
                            <p className="text-xs font-semibold text-[#5e563d]">{currentForCode ? "This will replace the current mapping." : "Confirm this new device-code mapping."} It takes effect at the selected time; historical punches remain unchanged.</p>
                            <div className="mt-3 flex gap-2">
                              <Button type="button" size="sm" data-testid="button-confirm-save-staff-mapping" disabled={saveMapping.isPending || !form.getValues("staffId")} onClick={() => save(Number(form.getValues("staffId")))} className="rounded-sm bg-[#344a31] text-white hover:bg-[#425c3d]">{saveMapping.isPending ? <LoaderCircle className="mr-2 h-3.5 w-3.5 animate-spin" /> : null}Confirm mapping</Button>
                              <Button type="button" size="sm" variant="outline" data-testid="button-cancel-save-staff-mapping" onClick={() => setConfirmation(null)} className="rounded-sm">Cancel</Button>
                            </div>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" data-testid="button-save-staff-mapping" disabled={!form.watch("deviceCode") || !form.watch("staffId") || saveMapping.isPending} className="h-9 rounded-sm bg-[#344a31] px-4 text-xs text-white hover:bg-[#425c3d]">
                            {saveMapping.isPending ? "Saving…" : currentForCode ? "Change mapping" : "Map staff"}
                          </Button>
                          <Button type="button" variant="outline" data-testid="button-deactivate-staff-mapping" disabled={!currentForCode || !form.watch("effectiveAt") || saveMapping.isPending}
                            onClick={() => setConfirmation((action) => action === "deactivate" ? null : "deactivate")} className="h-9 rounded-sm border-[#e3c9bc] px-3 text-xs text-[#89513c] hover:bg-[#fff5ef]">
                            Deactivate current
                          </Button>
                        </div>
                        {confirmation === "deactivate" && currentForCode && (
                          <div className="rounded-sm border border-[#ead0c2] bg-[#fff5ef] p-3" data-testid="panel-confirm-deactivate">
                            <p className="text-xs text-[#824a35]">End the current assignment from the effective time above?</p>
                            <div className="mt-2 flex gap-2"><Button type="button" size="sm" data-testid="button-confirm-deactivate-staff-mapping" disabled={saveMapping.isPending} onClick={() => save(null)} className="rounded-sm bg-[#8a4d34] text-white hover:bg-[#713d2a]">Confirm deactivation</Button><Button type="button" size="sm" variant="outline" data-testid="button-cancel-deactivate-staff-mapping" onClick={() => setConfirmation(null)} className="rounded-sm">Cancel</Button></div>
                          </div>
                        )}
                      </form>
                    </Form>}
              </section>

              <div className="space-y-5">
                <section className="rounded-sm border border-[#dfe7da] bg-white p-4 sm:p-5">
                  <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                    <div><p className="font-mono text-[9px] font-bold uppercase tracking-[.14em] text-[#87947e]">Append-only record</p><h3 className="mt-1 text-sm font-bold text-[#2d3a2e]">Mapping history</h3></div>
                    <div className="relative w-full sm:w-56"><Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#899586]" /><Input data-testid="input-filter-mapping-code" value={codeFilter} onChange={(event) => setCodeFilter(event.target.value)} placeholder="Filter by exact code" className="h-8 rounded-sm border-[#dbe3d7] pl-8 font-mono text-xs" /></div>
                  </div>
                  {mappings.isLoading ? <p className="py-8 text-center text-xs text-[#7b8678]" data-testid="loading-mapping-history">Loading mapping history…</p>
                    : mappings.isError ? <p className="py-6 text-center text-xs text-[#85452f]" role="alert" data-testid="error-mapping-history">Mapping history is unavailable.</p>
                      : !filteredMappings.length ? <div className="rounded-sm border border-dashed border-[#dce4d7] px-4 py-7 text-center" data-testid="empty-mapping-history"><History className="mx-auto h-5 w-5 text-[#9ba794]" /><p className="mt-2 text-xs text-[#768174]">{codeFilter ? "No mappings match this code filter." : "No staff mappings recorded for this device."}</p></div>
                        : <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                          {filteredMappings.map((mapping) => (
                            <div key={mapping.id} data-testid={`row-staff-mapping-${mapping.id}`} className="rounded-sm border border-[#e4eae0] bg-[#fcfdfa] p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <button type="button" data-testid={`button-select-mapping-code-${mapping.id}`} onClick={() => updateCode(mapping.deviceCode)} className="font-mono text-xs font-bold text-[#3d5334] underline decoration-[#c9d7bc] underline-offset-2">{mapping.deviceCode}</button>
                                <span data-testid={`status-mapping-${mapping.id}`} className={`rounded-sm px-2 py-1 text-[9px] font-bold uppercase tracking-[.08em] ${mapping.validTo ? "bg-[#f1f2ef] text-[#7d847b]" : "bg-[#eaf3e3] text-[#557341]"}`}>{mapping.validTo ? "Ended" : "Current"}</span>
                              </div>
                              <p className="mt-2 text-xs font-semibold text-[#364336]">{mapping.staffName} <span className="font-mono font-normal text-[#737f70]">· Local Staff ID {mapping.staffId}</span></p>
                              <p className="mt-1 text-[10px] text-[#788276]">Effective {fmt(mapping.validFrom)} — {mapping.validTo ? fmt(mapping.validTo) : "Current"}</p>
                              <p className="mt-1 text-[9px] text-[#879084]">Recorded {fmt(mapping.createdAt)} · Created by admin #{mapping.createdBy}{mapping.endedBy ? ` · Ended by admin #${mapping.endedBy}` : ""}</p>
                            </div>
                          ))}
                        </div>}
                </section>
                <section className="rounded-sm border border-[#dfe7da] bg-white p-4 sm:p-5">
                  <div className="mb-3 flex items-center gap-2"><ShieldAlert className="h-4 w-4 text-[#758b5f]" /><div><h3 className="text-sm font-bold text-[#2d3a2e]">Administrator audit</h3><p className="text-[10px] text-[#788276]">Who changed the code, and when it was recorded versus effective</p></div></div>
                  {audit.isLoading ? <p className="py-4 text-xs text-[#788276]" data-testid="loading-staff-audit">Loading audit records…</p>
                    : audit.isError ? <div className="rounded-sm bg-[#fff5f1] p-3 text-xs text-[#85452f]" role="alert" data-testid="error-staff-audit">Audit unavailable. <button className="underline" data-testid="button-retry-staff-audit" onClick={() => void audit.refetch()}>Retry</button></div>
                      : !audit.data?.length ? <p className="rounded-sm border border-dashed border-[#dce4d7] p-4 text-center text-xs text-[#788276]" data-testid="empty-staff-audit">No audit actions recorded.</p>
                        : <div className="max-h-60 space-y-2 overflow-y-auto">
                          {audit.data.map((entry) => (
                            <article key={entry.id} data-testid={`row-staff-audit-${entry.id}`} className="grid gap-1 rounded-sm border border-[#e5eae1] bg-[#fbfcf9] p-3 sm:grid-cols-[1fr_auto]">
                              <div><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs font-bold text-[#40563a]">{entry.deviceCode}</span><span data-testid={`status-staff-audit-${entry.id}`} className="rounded-sm bg-[#eef2e9] px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#607454]">{entry.action}</span></div>
                                <p className="mt-1 text-[10px] text-[#566353]">{entry.previousStaffName ?? "Unassigned"}{entry.previousStaffId !== null ? ` · Local Staff ID ${entry.previousStaffId}` : ""} <span className="px-1 text-[#a3ada0]">→</span> {entry.newStaffName ?? "Unassigned"}{entry.newStaffId !== null ? ` · Local Staff ID ${entry.newStaffId}` : ""}</p>
                                <p className="mt-1 text-[9px] text-[#7b8578]">Administrator: {entry.actorAdminName} · #{entry.actorAdminId}</p></div>
                              <div className="text-[9px] leading-4 text-[#7b8578] sm:text-right"><div>Recorded {fmt(entry.recordedAt)}</div><div>Effective {fmt(entry.effectiveAt)}</div></div>
                            </article>
                          ))}
                        </div>}
                </section>
              </div>
            </div>
          )}

          {activeTab === "attendance" && (
            <section className="rounded-sm border border-[#dfe7da] bg-white p-4 sm:p-5">
              <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                <div><p className="font-mono text-[9px] font-bold uppercase tracking-[.14em] text-[#87947e]">Device #{device.id} · Branch #{device.gymId}</p><h3 className="mt-1 text-base font-bold text-[#2d3a2e]">Staff punch records</h3><p className="mt-1 text-[11px] text-[#788276]">This register is separate from member check-ins and attendance.</p></div>
                <div className="flex rounded-sm border border-[#dfe6da] p-1">
                  <button type="button" data-testid="button-view-staff-attendance" onClick={() => { setEventView("attendance"); setEventPage(1); }} className={`rounded-sm px-3 py-1.5 text-[10px] font-semibold ${eventView === "attendance" ? "bg-[#344a31] text-white" : "text-[#687765]"}`}>Mapped staff</button>
                  <button type="button" data-testid="button-view-unmapped-punches" onClick={() => { setEventView("unmapped"); setEventPage(1); }} className={`rounded-sm px-3 py-1.5 text-[10px] font-semibold ${eventView === "unmapped" ? "bg-[#8a5b3b] text-white" : "text-[#687765]"}`}>Unmapped review {events.data?.totalUnmapped ? `· ${events.data.totalUnmapped}` : ""}</button>
                </div>
              </div>
              {eventView === "unmapped" && <div className="mb-4 flex gap-2 rounded-sm border border-[#ead9c9] bg-[#fff8f0] px-3 py-2.5 text-[11px] text-[#76543b]" data-testid="notice-unmapped-separate"><ShieldAlert className="h-4 w-4 shrink-0" />Identity fields are intentionally blank. These punches are awaiting separate review and are not included in member attendance.</div>}
              {events.isLoading ? <div role="status" data-testid="loading-staff-events" className="space-y-2">{[1, 2, 3].map((n) => <div key={n} className="h-12 animate-pulse rounded-sm bg-[#f0f3ed]" />)}</div>
                : events.isError ? <div className="rounded-sm border border-[#e9c4b8] bg-[#fff5f1] p-4 text-xs text-[#85452f]" role="alert" data-testid="error-staff-events">Could not load staff punches. <button className="ml-1 underline" data-testid="button-retry-staff-events" onClick={() => void events.refetch()}>Retry</button></div>
                  : !visibleEvents.length ? <div className="rounded-sm border border-dashed border-[#dce4d7] px-4 py-9 text-center" data-testid="empty-staff-events"><Clock3 className="mx-auto h-5 w-5 text-[#9ba794]" /><p className="mt-2 text-xs font-semibold text-[#596754]">{eventView === "unmapped" ? "No unmapped punches on this page." : "No mapped staff punches on this page."}</p><p className="mt-1 text-[10px] text-[#879084]">Punches shown here are for staff attendance only.</p></div>
                    : <div className="overflow-x-auto rounded-sm border border-[#e1e8dd]">
                      <table className="w-full min-w-[760px] text-left text-xs">
                        <thead className="bg-[#f3f6ef] text-[9px] font-bold uppercase tracking-[.1em] text-[#778372]"><tr><th className="px-3 py-2.5">Device code</th><th className="px-3 py-2.5">Staff identity</th><th className="px-3 py-2.5">Occurred at</th><th className="px-3 py-2.5">Direction</th><th className="px-3 py-2.5">Punch / method</th><th className="px-3 py-2.5">Review status</th></tr></thead>
                        <tbody>{visibleEvents.map((event) => (
                          <tr key={event.id} data-testid={`row-staff-event-${event.id}`} className="border-t border-[#e8ede5]">
                            <td className="px-3 py-3 font-mono font-semibold text-[#41533d]" data-testid={`text-event-device-code-${event.id}`}>{event.deviceCode}</td>
                            <td className="px-3 py-3" data-testid={`text-event-staff-identity-${event.id}`}>{eventView === "unmapped" || event.isUnmapped ? <span className="text-[#9a8b7a]">—</span> : <><span className="font-semibold text-[#3a4638]">{event.staffName ?? "—"}</span><span className="block font-mono text-[9px] text-[#7c8778]">Local Staff ID {event.staffId ?? "—"}</span></>}</td>
                            <td className="whitespace-nowrap px-3 py-3 text-[#5c6858]" data-testid={`text-event-time-${event.id}`}>{fmt(event.occurredAt)}<span className="block text-[9px] text-[#929c8d]">Received {fmt(event.receivedAt)}</span></td>
                            <td className="px-3 py-3 capitalize text-[#596754]">{event.direction}</td>
                            <td className="px-3 py-3 text-[#596754]">{event.punchCode}<span className="block text-[9px] text-[#879084]">{event.verificationMethod ?? "Verification not supplied"}</span></td>
                            <td className="px-3 py-3"><span data-testid={`status-event-review-${event.id}`} className={`rounded-sm px-2 py-1 text-[9px] font-bold uppercase ${event.isUnmapped ? "bg-[#fff0df] text-[#8c5c31]" : "bg-[#eaf3e3] text-[#557341]"}`}>{event.isUnmapped ? "Needs review" : "Mapped staff"}</span></td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>}
              <div className="mt-3 flex items-center justify-between border-t border-[#edf0eb] pt-3">
                <span className="text-[10px] text-[#879084]" data-testid="text-staff-events-page">Page {eventPage}{eventView === "unmapped" && events.data ? ` · ${events.data.totalUnmapped} unmapped total` : ""}</span>
                <div className="flex gap-2"><Button type="button" variant="outline" size="sm" data-testid="button-staff-events-prev" disabled={eventPage <= 1 || events.isFetching} onClick={() => setEventPage((page) => Math.max(1, page - 1))} className="h-8 rounded-sm text-[10px]"><ArrowLeft className="mr-1 h-3 w-3" />Previous</Button><Button type="button" variant="outline" size="sm" data-testid="button-staff-events-next" disabled={!events.data?.hasMore || events.isFetching} onClick={() => setEventPage((page) => page + 1)} className="h-8 rounded-sm text-[10px]">Next<ArrowRight className="ml-1 h-3 w-3" /></Button></div>
              </div>
            </section>
          )}

          {activeTab === "import" && (
            <section className="grid gap-5 lg:grid-cols-[minmax(260px,.75fr)_minmax(0,1.4fr)]">
              <div className="rounded-sm border border-[#dfe7da] bg-white p-4 sm:p-5">
                <div className="mb-4 flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-sm bg-[#eef4e8] text-[#66834e]"><FileSpreadsheet className="h-4 w-4" /></div><div><h3 className="text-sm font-bold text-[#2d3a2e]">Preview staff mappings</h3><p className="text-[10px] text-[#788276]">.xlsx, .xls or .csv · up to 500 rows</p></div></div>
                <div className="rounded-sm border border-dashed border-[#cfdbc8] bg-[#f8faf5] p-4">
                  <Label htmlFor="input-staff-import-file" className="mb-2 block text-[10px] font-bold uppercase tracking-[.1em] text-[#70806a]">Choose workbook</Label>
                  <Input id="input-staff-import-file" type="file" accept=".xlsx,.xls,.csv" data-testid="input-staff-import-file" className="h-auto rounded-sm border-[#dbe3d7] bg-white py-2 text-xs file:mr-3 file:rounded-sm file:border-0 file:bg-[#edf3e7] file:px-2 file:py-1 file:text-[10px] file:font-semibold file:text-[#506645]" onChange={(event) => { const file = event.target.files?.[0]; event.currentTarget.value = ""; if (file) void readImportFile(file); }} />
                  {fileName && <p className="mt-2 truncate text-[10px] text-[#64745f]" data-testid="text-import-file-name">{fileName}</p>}
                  <div className="mt-3 space-y-1 font-mono text-[9px] leading-4 text-[#74806f]" data-testid="text-import-columns"><p>Device Code</p><p>Local Staff ID</p><p>Effective At (ISO 8601)</p></div>
                </div>
                {fileError && <p className="mt-3 flex gap-2 rounded-sm border border-[#e9c4b8] bg-[#fff5f1] p-2.5 text-[10px] text-[#85452f]" role="alert" data-testid="error-staff-import"><AlertCircle className="h-4 w-4 shrink-0" />{fileError}</p>}
                {fileRows.length > 0 && <div className="mt-3 flex items-center justify-between rounded-sm border border-[#e2e9dd] bg-[#fbfcf9] px-3 py-2" data-testid="status-import-file-ready"><span className="text-[10px] text-[#596754]">{fileRows.length} data row{fileRows.length === 1 ? "" : "s"} ready for validation</span><span className="font-mono text-[9px] text-[#82907d]">Store code cells as text to keep zeroes</span></div>}
                <Button type="button" data-testid="button-preview-staff-import" disabled={!fileRows.length || previewImport.isPending || commitImport.isPending} onClick={runPreview} className="mt-4 h-9 w-full rounded-sm bg-[#344a31] text-xs text-white hover:bg-[#425c3d]">
                  {previewImport.isPending ? <><LoaderCircle className="mr-2 h-4 w-4 animate-spin" />Checking rows…</> : <><Search className="mr-2 h-3.5 w-3.5" />Preview import</>}
                </Button>
                {previewImport.isError && <p className="mt-2 text-[10px] text-[#85452f]" role="alert" data-testid="error-import-preview">{errorText(previewImport.error)}</p>}
                {previewImport.data && (
                  <div className="mt-4 rounded-sm border border-[#dfe7da] bg-[#f7f9f4] p-3" data-testid="panel-import-summary">
                    <p className="text-xs font-bold text-[#344234]">Preview results</p>
                    <div className="mt-2 flex flex-wrap gap-2 text-[10px]"><span className="rounded-sm bg-[#eaf3e3] px-2 py-1 text-[#557341]">{previewImport.data.readyCount} ready</span><span className="rounded-sm bg-[#fff0df] px-2 py-1 text-[#8c5c31]">{previewImport.data.errorCount} need attention</span></div>
                    {!previewImport.data.canImport && readyRows.length > 0 && <p className="mt-2 text-[10px] text-[#765b3c]" data-testid="status-partial-preview">Partial preview: only ready rows can be committed; unresolved rows will be excluded.</p>}
                    <Button type="button" data-testid="button-commit-staff-import" disabled={!readyRows.length || commitImport.isPending} onClick={commitReadyRows} className="mt-3 h-9 w-full rounded-sm bg-[#668b45] text-xs text-white hover:bg-[#54753a]">
                      {commitImport.isPending ? <><LoaderCircle className="mr-2 h-4 w-4 animate-spin" />Committing…</> : <><ArrowDownToLine className="mr-2 h-3.5 w-3.5" />Commit {readyRows.length} ready {readyRows.length === 1 ? "row" : "rows"}</>}
                    </Button>
                    {commitImport.isError && <p className="mt-2 text-[10px] text-[#85452f]" role="alert" data-testid="error-import-commit">{errorText(commitImport.error)}</p>}
                  </div>
                )}
              </div>
              <div className="rounded-sm border border-[#dfe7da] bg-white p-4 sm:p-5">
                <div className="mb-3 flex items-center gap-2"><Upload className="h-4 w-4 text-[#758b5f]" /><div><h3 className="text-sm font-bold text-[#2d3a2e]">Row-by-row validation</h3><p className="text-[10px] text-[#788276]">Every row is checked against active branch staff and current mappings.</p></div></div>
                {!previewImport.data ? <div className="rounded-sm border border-dashed border-[#dce4d7] px-4 py-12 text-center" data-testid="empty-import-preview"><FileSpreadsheet className="mx-auto h-5 w-5 text-[#9ba794]" /><p className="mt-2 text-xs font-semibold text-[#596754]">Preview before committing</p><p className="mt-1 text-[10px] text-[#879084]">No mapping changes are made while selecting or checking a file.</p></div>
                  : !previewImport.data.rows.length ? <p className="py-8 text-center text-xs text-[#788276]" data-testid="empty-import-rows">The preview returned no rows.</p>
                    : <div className="max-h-[540px] overflow-auto rounded-sm border border-[#e1e8dd]">
                      <table className="w-full min-w-[700px] text-left text-[10px]">
                        <thead className="sticky top-0 bg-[#f3f6ef] font-bold uppercase tracking-[.08em] text-[#778372]"><tr><th className="px-3 py-2.5">Row</th><th className="px-3 py-2.5">Device code</th><th className="px-3 py-2.5">Local staff</th><th className="px-3 py-2.5">Effective</th><th className="px-3 py-2.5">Status / detail</th></tr></thead>
                        <tbody>{previewImport.data.rows.map((row) => (
                          <tr key={row.rowNumber} data-testid={`row-import-preview-${row.rowNumber}`} className="border-t border-[#e8ede5]">
                            <td className="px-3 py-2.5 font-mono text-[#7b8678]">{row.rowNumber}</td><td className="px-3 py-2.5 font-mono font-semibold text-[#40563a]">{row.deviceCode}</td>
                            <td className="px-3 py-2.5 text-[#566353]">{row.staffName ?? "—"}<span className="block font-mono text-[9px] text-[#899386]">Local Staff ID {row.staffId ?? "—"}</span></td>
                            <td className="px-3 py-2.5 whitespace-nowrap text-[#667261]">{row.effectiveAt ? fmt(row.effectiveAt) : "—"}</td>
                            <td className="px-3 py-2.5"><span data-testid={`status-import-row-${row.rowNumber}`} className={`rounded-sm px-1.5 py-1 text-[8px] font-bold uppercase ${row.status === "ready" ? "bg-[#eaf3e3] text-[#557341]" : row.status === "conflict" ? "bg-[#fff0df] text-[#8c5c31]" : "bg-[#fff0ec] text-[#934b35]"}`}>{row.status}</span><p className="mt-1 max-w-xs text-[#788276]">{row.message ?? "—"}</p></td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>}
              </div>
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default BiometricStaffMappings;
