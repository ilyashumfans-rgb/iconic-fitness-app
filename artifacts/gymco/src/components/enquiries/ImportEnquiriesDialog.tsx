import { useEffect, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type ImportResult = { inserted: number; updated?: number; failed: number; errors: { row: number; error: string }[] };

const HEADER_KEYS: Record<string, string> = {
  name: "name",
  "full name": "name",
  "member name": "name",
  "client name": "name",
  "lead name": "name",
  "enquiry name": "name",
  phone: "phone",
  mobile: "phone",
  "mobile no": "phone",
  "mobile number": "phone",
  "phone no": "phone",
  "phone number": "phone",
  contact: "phone",
  "contact no": "phone",
  "contact number": "phone",
  email: "email",
  "e mail": "email",
  "email id": "email",
  "email address": "email",
  city: "city",
  locality: "city",
  location: "city",
  message: "message",
  notes: "message",
  remarks: "message",
  comment: "message",
  comments: "message",
  source: "source",
  "lead source": "source",
  "enquiry source": "source",
  status: "status",
  stage: "status",
  "enquiry stage": "status",
  "enquiry status": "status",
  "lead stage": "status",
  "lead status": "status",
  "current status": "status",
  "pipeline stage": "status",
  date: "date",
  "enquiry date": "date",
  "inquiry date": "date",
  "lead date": "date",
  "created date": "date",
  "created on": "date",
  "created at": "date",
};

function formatExcelDateCell(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const adjusted = new Date(value.getTime() + 60_000);
    const y = adjusted.getFullYear();
    const m = String(adjusted.getMonth() + 1).padStart(2, "0");
    const d = String(adjusted.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value ?? "").trim();
}

function normalizeRows(sheetRows: Record<string, unknown>[]): Record<string, string>[] {
  return sheetRows
    .map((raw) => {
      const row: Record<string, string> = {};
      for (const [header, value] of Object.entries(raw)) {
        const key = HEADER_KEYS[header.trim().toLowerCase().replace(/[._-]+/g, " ").replace(/\s+/g, " ")];
        if (!key || row[key]) continue;
        row[key] = key === "date" ? formatExcelDateCell(value) : String(value ?? "").trim();
      }
      return row;
    })
    .filter((row) => Object.values(row).some(Boolean));
}

export function downloadEnquiryTemplate() {
  const sheet = XLSX.utils.json_to_sheet([
    { Name: "Rahul Kumar", Phone: "9876543210", Email: "rahul@example.com", City: "Bengaluru", "Lead Source": "Walk-in", Message: "Interested in 3 month plan" },
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Enquiries");
  XLSX.writeFile(book, "enquiry-import-template.xlsx");
}

export function ImportEnquiriesDialog({
  open,
  onOpenChange,
  branches,
  importRows,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branches: { id: number; name: string }[];
  importRows: (gymId: number, rows: Record<string, string>[]) => Promise<ImportResult>;
  onImported: () => void;
}) {
  const [gymId, setGymId] = useState<number | null>(null);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setRows([]);
    setFileName("");
    setError(null);
    setResult(null);
    setGymId(branches[0]?.id ?? null);
  }, [open, branches]);

  const readFile = async (file: File) => {
    setError(null);
    setResult(null);
    try {
      const book = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      const first = book.Sheets[book.SheetNames[0] ?? ""];
      if (!first) throw new Error("The file has no sheets.");
      const parsed = normalizeRows(XLSX.utils.sheet_to_json<Record<string, unknown>>(first, { defval: "", raw: true }));
      if (parsed.length === 0) throw new Error("No enquiry rows found. Use the template headers: Name, Phone, Email, City, Lead Source, Message.");
      setRows(parsed);
      setFileName(file.name);
    } catch (e) {
      setRows([]);
      setFileName("");
      setError(e instanceof Error ? e.message : "Could not read that file.");
    }
  };

  const submit = async () => {
    if (!gymId || rows.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    setProgress({ done: 0, total: rows.length });
    const BATCH_SIZE = 500;
    let totalInserted = 0;
    let totalUpdated = 0;
    let totalFailed = 0;
    const allErrors: { row: number; error: string }[] = [];
    try {
      for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
        const chunk = rows.slice(offset, offset + BATCH_SIZE);
        const res = await importRows(gymId, chunk);
        totalInserted += res.inserted;
        totalUpdated += res.updated ?? 0;
        totalFailed += res.failed;
        for (const err of res.errors) {
          allErrors.push({ row: offset + err.row, error: err.error });
        }
        setProgress({ done: Math.min(offset + chunk.length, rows.length), total: rows.length });
      }
      setResult({ inserted: totalInserted, updated: totalUpdated, failed: totalFailed, errors: allErrors });
      if (totalInserted > 0 || totalUpdated > 0) onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
      if (totalInserted > 0 || totalUpdated > 0) onImported();
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const sel = "h-9 w-full rounded border border-slate-300 bg-white px-2 text-sm";
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Import Enquiry</DialogTitle>
          <DialogDescription>
            Upload an Excel or CSV file with Name and Phone columns. Email, City, Lead Source and Message are optional.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {branches.length > 1 && (
            <label className="block text-xs font-medium text-slate-700">
              Branch
              <select data-testid="select-import-branch" value={gymId ?? ""} onChange={(e) => setGymId(Number(e.target.value))} className={`${sel} mt-1`}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          )}
          {branches.length === 1 && <p className="text-xs text-slate-600">Branch: <strong>{branches[0]!.name}</strong></p>}
          {branches.length === 0 && <p className="text-xs text-red-700">No branch is available for this account.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" data-testid="input-import-file"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void readFile(f); }} />
            <button type="button" onClick={() => fileRef.current?.click()} className="h-9 rounded border border-slate-300 bg-white px-3 font-medium hover:border-orange-400" data-testid="button-choose-import-file">
              Choose file
            </button>
            <button type="button" onClick={downloadEnquiryTemplate} className="text-xs font-semibold text-orange-600 hover:underline" data-testid="button-import-template">
              Download template
            </button>
          </div>
          {fileName && <p className="text-xs text-slate-600" data-testid="text-import-ready">{fileName}: {rows.length.toLocaleString("en-IN")} enquiries ready to import.</p>}
          {busy && progress && (
            <p className="text-xs font-medium text-orange-700">
              Importing {progress.done.toLocaleString("en-IN")} / {progress.total.toLocaleString("en-IN")} enquiries…
            </p>
          )}
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          {result && (
            <div className="rounded border border-slate-200 bg-slate-50 p-2 text-xs" data-testid="text-import-result">
              <p>
                <strong>{result.inserted}</strong> new imported
                {result.updated ? <>, <strong>{result.updated}</strong> existing updated</> : null}
                , <strong>{result.failed}</strong> skipped.
              </p>
              {result.errors.length > 0 && (
                <ul className="mt-1 max-h-28 list-disc overflow-y-auto pl-4 text-red-700">
                  {result.errors.map((e) => <li key={e.row}>Row {e.row}: {e.error}</li>)}
                </ul>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => onOpenChange(false)} disabled={busy} className="h-9 rounded border border-slate-300 px-3">Close</button>
            <button type="button" onClick={() => void submit()} disabled={busy || !gymId || rows.length === 0 || !!result}
              className="h-9 rounded bg-orange-700 px-3 font-semibold text-white hover:bg-orange-800 disabled:opacity-50" data-testid="button-run-import">
              {busy ? "Importing…" : "Import"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
