import { useEffect, useState } from "react";
import { AdminLayout, AdminCard } from "@/components/admin/AdminLayout";
import { adminApi, type EmployeeDiscountBody, type EmployeeDiscountRecord } from "@/lib/adminApi";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { BadgePercent, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";

type Form = { employeeName: string; mobile: string; code: string; discountType: "percent" | "flat"; discountValue: string; isActive: boolean };
const EMPTY: Form = { employeeName: "", mobile: "", code: "", discountType: "percent", discountValue: "", isActive: true };

export default function AdminEmployeeDiscounts() {
  const [rows, setRows] = useState<EmployeeDiscountRecord[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = () =>
    adminApi.employeeDiscounts
      .list()
      .then(setRows)
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : "Failed to load"));
  useEffect(() => void load(), []);

  const open = (row?: EmployeeDiscountRecord) => {
    setErr(null);
    setEditingId(row?.id ?? null);
    setForm(row ? { ...row, discountValue: String(row.discountValue) } : EMPTY);
  };

  const save = async () => {
    if (!form) return;
    const value = Number(form.discountValue);
    if (form.employeeName.trim().length < 2) return setErr("Enter the employee name.");
    if (form.code.trim().length < 3) return setErr("Discount code needs at least 3 characters.");
    if (!Number.isFinite(value) || value <= 0) return setErr("Enter a discount amount.");
    if (form.discountType === "percent" && value > 100) return setErr("A percent discount cannot be more than 100.");
    const body: EmployeeDiscountBody = { ...form, code: form.code.trim().toUpperCase(), discountValue: value };
    setSaving(true);
    setErr(null);
    try {
      if (editingId) await adminApi.employeeDiscounts.update(editingId, body);
      else await adminApi.employeeDiscounts.create(body);
      setForm(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row: EmployeeDiscountRecord) => {
    if (!window.confirm(`Delete ${row.employeeName}'s discount code ${row.code}?`)) return;
    try {
      await adminApi.employeeDiscounts.remove(row.id);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to delete");
    }
  };

  return (
    <AdminLayout title="Employee Discounts">
      <div className="space-y-4">
        <AdminCard>
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 font-semibold"><BadgePercent className="h-4 w-4" /> Employee discount codes</div>
              <p className="mt-1 text-sm text-muted-foreground">
                Create an employee with a discount code. Branch staff tick "Employee Discount" on the bill and enter this code.
              </p>
            </div>
            {!form && <Button onClick={() => open()} data-testid="button-new-employee-discount"><Plus className="mr-1 h-4 w-4" /> Add employee</Button>}
          </div>
          {err && <p role="alert" className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        </AdminCard>

        {form && (
          <AdminCard>
            <div className="mb-3 flex items-center justify-between">
              <p className="font-semibold">{editingId ? "Edit employee" : "New employee"}</p>
              <Button variant="ghost" size="sm" onClick={() => setForm(null)} aria-label="Close"><X className="h-4 w-4" /></Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1"><Label>Employee name</Label><Input value={form.employeeName} onChange={(e) => setForm({ ...form, employeeName: e.target.value })} data-testid="input-employee-name" /></div>
              <div className="space-y-1"><Label>Mobile (optional)</Label><Input inputMode="numeric" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value.replace(/\D/g, "").slice(0, 10) })} /></div>
              <div className="space-y-1"><Label>Discount code</Label><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") })} placeholder="e.g. EMP-RAHUL" data-testid="input-employee-code" /></div>
              <div className="space-y-1">
                <Label>Discount</Label>
                <div className="flex gap-2">
                  <Input inputMode="decimal" value={form.discountValue} onChange={(e) => setForm({ ...form, discountValue: e.target.value.replace(/[^\d.]/g, "") })} data-testid="input-employee-discount-value" />
                  <select className="h-10 rounded-md border border-input bg-background px-2 text-sm" value={form.discountType} onChange={(e) => setForm({ ...form, discountType: e.target.value as Form["discountType"] })} aria-label="Discount type">
                    <option value="percent">%</option>
                    <option value="flat">₹</option>
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm"><Switch checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} /> Active</label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setForm(null)}>Cancel</Button>
              <Button onClick={() => void save()} disabled={saving} data-testid="button-save-employee-discount">{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
            </div>
          </AdminCard>
        )}

        <AdminCard>
          {!rows && !err && <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />}
          {rows && rows.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No employees yet.</p>}
          {rows && rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b text-xs uppercase text-muted-foreground">
                  <tr><th className="py-2 pr-3">Employee</th><th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Discount</th><th className="py-2 pr-3">Status</th><th className="py-2" /></tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b" data-testid={`row-employee-discount-${row.id}`}>
                      <td className="py-2 pr-3">{row.employeeName}{row.mobile && <div className="text-xs text-muted-foreground">{row.mobile}</div>}</td>
                      <td className="py-2 pr-3 font-mono font-semibold">{row.code}</td>
                      <td className="py-2 pr-3">{row.discountType === "percent" ? `${row.discountValue}%` : `₹${row.discountValue}`}</td>
                      <td className="py-2 pr-3">{row.isActive ? <span className="text-emerald-700">Active</span> : <span className="text-muted-foreground">Inactive</span>}</td>
                      <td className="py-2">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => open(row)} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>
                          <Button size="sm" variant="ghost" onClick={() => void remove(row)} aria-label="Delete"><Trash2 className="h-4 w-4" /></Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      </div>
    </AdminLayout>
  );
}
