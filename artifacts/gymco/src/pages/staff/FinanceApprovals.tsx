import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { PermissionGate, StaffLayout } from "@/components/staff/StaffLayout";
import { PaymentCollectionsTable, type PaymentCollectionRow } from "@/components/dashboard/PaymentCollectionsTable";
import { request } from "@/lib/staffApi";

type Filter = "pending" | "approved" | "all";

function FinanceApprovalsInner() {
  const [filter, setFilter] = useState<Filter>("pending");
  const [rows, setRows] = useState<PaymentCollectionRow[]>([]);
  const [branch, setBranch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await request<{ branchName: string; rows: PaymentCollectionRow[] }>(
        `/staff/finance/collections${filter === "all" ? "" : `?status=${filter}`}`,
      );
      setRows(data.rows);
      setBranch(data.branchName);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load collections.");
    } finally {
      setLoading(false);
    }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  const decide = async (row: PaymentCollectionRow, status: "approved" | "pending") => {
    const key = `${row.kind}-${row.id}`;
    setBusyKey(key);
    setError("");
    try {
      await request(`/staff/finance/collections/${row.kind}/${row.id}`, { method: "POST", body: JSON.stringify({ status }) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the status.");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <StaffLayout title="Finance approvals">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-auto text-sm text-slate-600">{branch ? `${branch} · ` : ""}approve each paid collection. Approved rows turn green on the Sales team's dashboard.</p>
          {(["pending", "approved", "all"] as const).map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)} data-testid={`finance-filter-${f}`}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize ${filter === f ? "bg-[#f97316] text-white" : "bg-slate-100 text-slate-700"}`}>
              {f}
            </button>
          ))}
        </div>
        {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <PaymentCollectionsTable
          testId="finance-collections"
          title="Payment Collections"
          rows={rows}
          loading={loading}
          empty={filter === "pending" ? "Nothing waiting for approval." : "No collections found."}
          action={(row) => {
            const busy = busyKey === `${row.kind}-${row.id}`;
            return row.financeStatus === "approved" ? (
              <button type="button" disabled={busy} onClick={() => void decide(row, "pending")} data-testid={`finance-undo-${row.kind}-${row.id}`}
                className="text-xs font-semibold text-slate-500 underline disabled:opacity-50">{busy ? "…" : "Mark pending"}</button>
            ) : (
              <button type="button" disabled={busy} onClick={() => void decide(row, "approved")} data-testid={`finance-approve-${row.kind}-${row.id}`}
                className="inline-flex items-center gap-1 rounded-md bg-[#16a34a] px-3 py-1 text-xs font-semibold text-white hover:bg-[#15803d] disabled:opacity-50">
                {busy && <Loader2 className="h-3 w-3 animate-spin" />}Approve
              </button>
            );
          }}
        />
      </div>
    </StaffLayout>
  );
}

export default function FinanceApprovals() {
  return (
    <PermissionGate perm="finance.approvals">
      <FinanceApprovalsInner />
    </PermissionGate>
  );
}
