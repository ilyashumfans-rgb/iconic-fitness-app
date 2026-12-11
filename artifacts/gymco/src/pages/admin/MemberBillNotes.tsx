import { useCallback, useEffect, useState } from "react";
import { AdminLayout, AdminCard } from "@/components/admin/AdminLayout";
import { adminApi } from "@/lib/adminApi";
import { Button } from "@/components/ui/button";
import { NoteStatusBadge, type MemberBillRow } from "@/components/staff/MemberBillsPanel";
import { Check, Loader2, MessageSquareText, X } from "lucide-react";

type Filter = "pending" | "approved" | "rejected" | "all";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "pending", label: "Unapproved" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "all", label: "All" },
];
const money = (value: number) => `₹${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default function AdminMemberBillNotes() {
  const [filter, setFilter] = useState<Filter>("pending");
  const [rows, setRows] = useState<MemberBillRow[] | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    setRows(null);
    setErr(null);
    adminApi.memberBillNotes
      .list(filter)
      .then(setRows)
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : "Failed to load notes"));
  }, [filter]);
  useEffect(() => load(), [load]);

  const review = async (id: number, status: "approved" | "rejected") => {
    setBusyId(id);
    setErr(null);
    try {
      await adminApi.memberBillNotes.review(id, status);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to update");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AdminLayout title="Bill Note Approvals">
      <AdminCard>
        <div className="flex items-center gap-2 font-semibold">
          <MessageSquareText className="h-4 w-4" /> Customer notes from CRM bills
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Notes staff write for the customer appear on the invoice only after you approve them. Staff see the status in the CRM.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {FILTERS.map((item) => (
            <Button key={item.id} size="sm" variant={filter === item.id ? "default" : "outline"} onClick={() => setFilter(item.id)} data-testid={`filter-notes-${item.id}`}>
              {item.label}
            </Button>
          ))}
        </div>
        {err && <p role="alert" className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        {!rows && !err && <Loader2 className="mx-auto mt-6 h-5 w-5 animate-spin text-muted-foreground" />}
        {rows && rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No notes here.</p>}
        {rows && rows.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3">Invoice</th>
                  <th className="py-2 pr-3">Branch</th>
                  <th className="py-2 pr-3">Member</th>
                  <th className="py-2 pr-3">Written by</th>
                  <th className="py-2 pr-3 text-right">Total</th>
                  <th className="py-2 pr-3">Customer note</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b align-top" data-testid={`row-bill-note-${row.id}`}>
                    <td className="py-2 pr-3 font-medium">#{row.id}<div className="text-xs text-muted-foreground">{row.invoiceDate.split("-").reverse().join("-")}</div></td>
                    <td className="py-2 pr-3">{row.gymName ?? "—"}</td>
                    <td className="py-2 pr-3">{row.memberName}<div className="text-xs text-muted-foreground">{row.mobile}</div></td>
                    <td className="py-2 pr-3">{row.salesRep || "—"}</td>
                    <td className="py-2 pr-3 text-right">{money(row.totalInr)}</td>
                    <td className="max-w-[320px] whitespace-pre-wrap break-words py-2 pr-3">{row.customerNotes}</td>
                    <td className="py-2 pr-3"><NoteStatusBadge status={row.customerNotesStatus} /></td>
                    <td className="py-2">
                      <div className="flex gap-2">
                        {row.customerNotesStatus !== "approved" && (
                          <Button size="sm" disabled={busyId === row.id} onClick={() => void review(row.id, "approved")} data-testid={`button-approve-note-${row.id}`}>
                            <Check className="mr-1 h-3.5 w-3.5" /> Approve
                          </Button>
                        )}
                        {row.customerNotesStatus !== "rejected" && (
                          <Button size="sm" variant="outline" disabled={busyId === row.id} onClick={() => void review(row.id, "rejected")} data-testid={`button-reject-note-${row.id}`}>
                            <X className="mr-1 h-3.5 w-3.5" /> Reject
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>
    </AdminLayout>
  );
}
