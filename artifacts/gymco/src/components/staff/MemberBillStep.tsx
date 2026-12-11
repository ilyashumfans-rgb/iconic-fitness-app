import { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import type { StaffMembershipPackage } from "@/lib/staffApi";
import { ICONIC_TERMS } from "@/lib/memberBillInvoiceHtml";
import { BILLING_COMPANY_NAME, BILLING_GSTIN } from "@/lib/billingIdentity";

export const PAYMENT_MODES = [
  "Cash",
  "Credit Card",
  "Debit Card",
  "UPI",
  "Bank Transfer",
  "Cheque",
  "Online",
  "Wallet",
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
/** Service fee always includes GST at this rate. */
const GST_RATE = 5;

export type MemberBillItem = {
  packageId: number;
  description: string;
  serviceName: string;
  duration: string;
  startDate: string;
  expiryDate: string;
  sessions: number | null;
  quantity: number;
  feeInr: number;
  discountValue: number;
  discountType: "percent" | "flat";
  taxRate: number;
};

export type MemberBillInput = {
  billType: "service" | "package" | "deal";
  invoiceDate: string;
  salesRep: string;
  memberName: string;
  mobile: string;
  taxInclusive: boolean;
  items: MemberBillItem[];
  payments: { mode: PaymentMode; amountInr: number }[];
  discountReason: string;
  customerNotes: string;
  internalNotes: string;
  employeeDiscountCode: string;
};

export type MemberBillResult = {
  id: number;
  totalInr: number;
  paidInr: number;
  pendingInr: number;
  subtotalInr: number;
  discountInr: number;
  taxInr: number;
  roundingInr: number;
  lines: (MemberBillItem & { discountInr: number; taxInr: number; totalInr: number })[];
  discountReason: string;
  customerNotesStatus: "none" | "pending" | "approved" | "rejected";
  employeeDiscount: { name: string; code: string } | null;
  createdAt?: string;
};

export type EmployeeDiscountInfo = {
  code: string;
  employeeName: string;
  discountType: "percent" | "flat";
  discountValue: number;
};

type Line = Omit<MemberBillItem, "quantity" | "feeInr" | "discountValue"> & {
  key: number;
  quantity: string;
  feeInr: string;
  discountValue: string;
};
type PaymentRow = { key: number; mode: PaymentMode | ""; amount: string };

const num = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};
const fixed = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

/** Expiry from a catalog duration like "450 Days" / "12 Months" / "1 Year". */
export function expiryFor(startDate: string, duration: string): string {
  const match = /^\s*(\d+)\s*(day|month|year)/i.exec(duration);
  if (!match || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return "";
  const amount = Number(match[1]);
  const unit = match[2]!.toLowerCase();
  const [y, m, d] = startDate.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (unit === "day") date.setUTCDate(date.getUTCDate() + amount - 1);
  else {
    date.setUTCMonth(date.getUTCMonth() + (unit === "year" ? amount * 12 : amount));
    date.setUTCDate(date.getUTCDate() - 1);
  }
  return date.toISOString().slice(0, 10);
}

/** Mirrors the server's calculation (server totals are authoritative). */
function totalsFor(lines: Line[], payments: PaymentRow[], taxInclusive: boolean, employee: EmployeeDiscountInfo | null) {
  let subtotal = 0;
  let tax = 0;
  let discount = 0;
  const lineDiscounts: number[] = [];
  const baseOf = (line: Line) => num(line.feeInr) * Math.max(1, Math.floor(num(line.quantity)) || 1);
  const gross = lines.reduce((sum, line) => sum + baseOf(line), 0);
  const perLine = lines.map((line) => {
    const base = baseOf(line);
    const type = employee ? employee.discountType : line.discountType;
    const value = employee ? employee.discountValue : num(line.discountValue);
    const lineDiscount = Math.min(
      base,
      type === "percent"
        ? (base * Math.min(value, 100)) / 100
        : employee
          ? gross > 0 ? (Math.min(value, gross) * base) / gross : 0
          : value,
    );
    const net = base - lineDiscount;
    const lineTax = taxInclusive ? net - net / (1 + line.taxRate / 100) : (net * line.taxRate) / 100;
    subtotal += taxInclusive ? net - lineTax : net;
    tax += lineTax;
    discount += lineDiscount;
    lineDiscounts.push(lineDiscount);
    return (taxInclusive ? net - lineTax : net) + lineTax;
  });
  const exact = Math.round((subtotal + tax) * 100) / 100;
  const total = Math.round(exact);
  const paid = payments.reduce((sum, row) => sum + num(row.amount), 0);
  return { perLine, lineDiscounts, subtotal, tax, discount, rounding: total - exact, total, paid, pending: Math.max(0, total - paid) };
}

const input =
  "h-[28px] w-full min-w-0 rounded border border-zinc-300 bg-white px-2 text-[13px] text-zinc-800 outline-none focus:border-[#ff6933] focus:ring-1 focus:ring-[#ff6933]";
const readOnly = "h-[28px] w-full rounded border border-zinc-300 bg-zinc-300/70 px-2 text-right text-[13px] text-zinc-800";
const cell = "border border-zinc-300 p-2 align-top";

export function MemberBillStep({
  packages,
  branch,
  memberName,
  mobile,
  salesRep,
  salesRepOptions,
  defaultPackageId,
  defaultStartDate,
  invoiceDate,
  todayOnlyInvoiceDate = false,
  minimumStartDate,
  saving,
  error,
  initialBill,
  initialEmployeeDiscount = null,
  saveLabel = "Save Bill",
  cancelLabel = "Back",
  onBack,
  onSave,
  lookupEmployeeDiscount,
}: {
  packages: StaffMembershipPackage[];
  branch: { name: string; address: string } | null;
  memberName: string;
  mobile: string;
  salesRep: string;
  salesRepOptions: string[];
  defaultPackageId: number | null;
  defaultStartDate: string;
  invoiceDate: string;
  todayOnlyInvoiceDate?: boolean;
  minimumStartDate?: string;
  saving: boolean;
  error: string | null;
  initialBill?: MemberBillInput;
  initialEmployeeDiscount?: EmployeeDiscountInfo | null;
  saveLabel?: string;
  cancelLabel?: string;
  onBack: () => void;
  onSave: (bill: MemberBillInput) => void;
  lookupEmployeeDiscount: (code: string) => Promise<EmployeeDiscountInfo>;
}) {
  const lineFor = (key: number, pkg?: StaffMembershipPackage): Line => ({
    key,
    packageId: pkg?.id ?? 0,
    description: pkg?.name ?? "",
    serviceName: pkg?.serviceName ?? "",
    duration: pkg?.duration ?? "",
    startDate: defaultStartDate,
    expiryDate: pkg ? expiryFor(defaultStartDate, pkg.duration) : "",
    sessions: pkg?.sessions ?? null,
    quantity: "1",
    feeInr: pkg ? String(pkg.amountInr) : "",
    discountValue: "",
    discountType: "percent",
    taxRate: GST_RATE,
  });

  const [billType, setBillType] = useState<MemberBillInput["billType"]>(initialBill?.billType ?? "service");
  const [rep, setRep] = useState(initialBill?.salesRep ?? salesRep);
  const [memberNameValue, setMemberNameValue] = useState(initialBill?.memberName ?? memberName);
  const [mobileValue, setMobileValue] = useState(initialBill?.mobile ?? mobile);
  const [invoiceDateValue, setInvoiceDateValue] = useState(initialBill?.invoiceDate ?? invoiceDate);
  const displayedInvoiceDate = todayOnlyInvoiceDate ? invoiceDate : invoiceDateValue;
  const taxInclusive = true;
  const [lines, setLines] = useState<Line[]>(() => [
    ...(initialBill?.items.map((item, index) => ({
      ...item,
      key: index + 1,
      quantity: String(item.quantity),
      feeInr: String(item.feeInr),
      discountValue: String(item.discountValue),
    })) ?? [lineFor(1, packages.find((item) => item.id === defaultPackageId) ?? packages[0])]),
  ]);
  const [payments, setPayments] = useState<PaymentRow[]>(() =>
    initialBill?.payments.length
      ? initialBill.payments.map((row, index) => ({ key: index + 1, mode: row.mode, amount: String(row.amountInr) }))
      : [{ key: 1, mode: "", amount: "" }],
  );
  const [discountReason, setDiscountReason] = useState(initialBill?.discountReason ?? "");
  const [customerNotes, setCustomerNotes] = useState(initialBill?.customerNotes ?? "");
  const [internalNotes, setInternalNotes] = useState(initialBill?.internalNotes ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  const [limitPopup, setLimitPopup] = useState<string | null>(null);
  useEffect(() => {
    if (error && /Minimum amount is exhausted|Maximum price for/.test(error)) setLimitPopup(error);
  }, [error]);
  const [employeeOn, setEmployeeOn] = useState(Boolean(initialBill?.employeeDiscountCode));
  const [employeeCode, setEmployeeCode] = useState(initialBill?.employeeDiscountCode ?? "");
  const [employee, setEmployee] = useState<EmployeeDiscountInfo | null>(initialEmployeeDiscount);
  const [employeeChecking, setEmployeeChecking] = useState(false);
  const [employeeError, setEmployeeError] = useState<string | null>(null);

  const totals = useMemo(
    () => totalsFor(lines, payments, taxInclusive, employee),
    [lines, payments, taxInclusive, employee],
  );

  const applyEmployeeCode = async () => {
    const code = employeeCode.trim();
    if (!code) return setEmployeeError("Enter the employee discount code.");
    setEmployeeChecking(true);
    setEmployeeError(null);
    try {
      setEmployee(await lookupEmployeeDiscount(code));
    } catch (lookupError) {
      setEmployee(null);
      setEmployeeError(lookupError instanceof Error ? lookupError.message : "This employee discount code is not valid.");
    } finally {
      setEmployeeChecking(false);
    }
  };
  const toggleEmployee = (on: boolean) => {
    setEmployeeOn(on);
    if (!on) {
      setEmployee(null);
      setEmployeeCode("");
      setEmployeeError(null);
    }
  };

  const patchLine = (key: number, patch: Partial<Line>) =>
    setLines((current) =>
      current.map((line) => {
        if (line.key !== key) return line;
        const next = { ...line, ...patch };
        if ("startDate" in patch) next.expiryDate = expiryFor(next.startDate, next.duration);
        return next;
      }),
    );
  const choosePackage = (key: number, value: string) => {
    const pkg = packages.find((item) => String(item.id) === value);
    setLines((current) =>
      current.map((line) =>
        line.key === key
          ? { ...lineFor(key, pkg), startDate: line.startDate, expiryDate: pkg ? expiryFor(line.startDate, pkg.duration) : "" }
          : line,
      ),
    );
  };
  const patchPayment = (key: number, patch: Partial<PaymentRow>) =>
    setPayments((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const submit = () => {
    setLocalError(null);
    if (lines.some((line) => !line.packageId)) return setLocalError("Choose a plan for every line.");
    if (lines.some((line) => !line.startDate)) return setLocalError("Enter a start date for every line.");
    if (minimumStartDate && lines.some((line) => line.startDate < minimumStartDate)) {
      return setLocalError("Membership start dates cannot be in the past.");
    }
    const filledPayments = payments.filter((row) => row.mode || num(row.amount) > 0);
    if (filledPayments.some((row) => !row.mode || num(row.amount) <= 0)) {
      return setLocalError("Each payment needs a mode and an amount.");
    }
    if (totals.paid > totals.total) return setLocalError("Payments cannot be more than the total due.");
    if (employeeOn && !employee) return setLocalError("Apply a valid employee discount code, or untick Employee Discount.");
    if (totals.discount > 0 && !employee && !discountReason.trim()) return setLocalError("Enter a discount reason.");
    for (const [index, line] of lines.entries()) {
      const pkg = packages.find((item) => item.id === line.packageId);
      if (!pkg) continue;
      const quantity = Math.max(1, Math.floor(num(line.quantity)) || 1);
      const unitNet = (num(line.feeInr) * quantity - (totals.lineDiscounts[index] ?? 0)) / quantity;
      if (pkg.minPriceInr != null && unitNet + 0.005 < pkg.minPriceInr) {
        const message = `Minimum amount is exhausted for ${pkg.name}. The price cannot go below ₹${pkg.minPriceInr.toLocaleString("en-IN")}.`;
        setLimitPopup(message);
        return setLocalError(message);
      }
      if (pkg.maxPriceInr != null && num(line.feeInr) > pkg.maxPriceInr + 0.005) {
        const message = `Maximum price for ${pkg.name} is ₹${pkg.maxPriceInr.toLocaleString("en-IN")}. Lower the service fee.`;
        setLimitPopup(message);
        return setLocalError(message);
      }
    }
    onSave({
      billType,
      invoiceDate: displayedInvoiceDate,
      salesRep: rep,
      memberName: memberNameValue.trim(),
      mobile: mobileValue.replace(/\D/g, ""),
      taxInclusive,
      items: lines.map(({ key: _key, ...line }) => ({
        ...line,
        quantity: Math.max(1, Math.floor(num(line.quantity)) || 1),
        feeInr: num(line.feeInr),
        discountValue: num(line.discountValue),
      })),
      payments: filledPayments.map((row) => ({ mode: row.mode as PaymentMode, amountInr: num(row.amount) })),
      discountReason: discountReason.trim(),
      customerNotes: customerNotes.trim(),
      internalNotes: internalNotes.trim(),
      employeeDiscountCode: employee?.code ?? "",
    });
  };

  const repOptions = rep && !salesRepOptions.includes(rep) ? [rep, ...salesRepOptions] : salesRepOptions;
  const shownError = localError ?? error;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white" data-testid="member-bill-step">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 text-[13px] text-zinc-800 sm:px-6">
        <div className="mb-4 flex flex-wrap gap-5" role="radiogroup" aria-label="Bill type">
          {(["service", "package", "deal"] as const).map((type) => (
            <label key={type} className="flex items-center gap-1.5 capitalize">
              <input type="radio" name="member-bill-type" checked={billType === type} onChange={() => setBillType(type)} className="h-4 w-4 accent-[#38bdf8]" />
              {type}
            </label>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <p className="text-[15px] font-bold text-zinc-900">{BILLING_COMPANY_NAME}</p>
            <p className="text-xs text-zinc-600">GSTIN: {BILLING_GSTIN}</p>
            {branch && <p className="text-zinc-700">{branch.name}{branch.address ? `, ${branch.address}` : ""}</p>}
            <div className="grid grid-cols-[110px_minmax(0,200px)] items-center gap-2 pt-2">
              {initialBill ? (
                <>
                  <label htmlFor="edit-member-name">Member name</label>
                  <input id="edit-member-name" className={input} value={memberNameValue} maxLength={120} onChange={(event) => setMemberNameValue(event.target.value)} />
                  <label htmlFor="edit-member-mobile">Mobile number</label>
                  <input id="edit-member-mobile" className={input} value={mobileValue} maxLength={20} onChange={(event) => setMobileValue(event.target.value)} />
                </>
              ) : (
                <>
                  <span>Name/Mobile Number</span>
                  <input className={`${input} bg-zinc-50`} value={`${memberName} · ${mobile}`} readOnly />
                </>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-[15px] font-bold text-zinc-900">Pro Forma Invoice</p>
            <div className="grid grid-cols-[110px_minmax(0,200px)] items-center gap-2">
              <span>Invoice Date</span>
              <input
                type={initialBill && !todayOnlyInvoiceDate ? "date" : "text"}
                aria-label="Invoice Date"
                className={`${input} ${initialBill && !todayOnlyInvoiceDate ? "" : "bg-zinc-50"}`}
                value={initialBill && !todayOnlyInvoiceDate ? displayedInvoiceDate : displayedInvoiceDate.split("-").reverse().join("-")}
                readOnly={todayOnlyInvoiceDate || !initialBill}
                onChange={(event) => setInvoiceDateValue(event.target.value)}
              />
              <span>Sales Rep</span>
              <select aria-label="Sales Rep" className={input} value={rep} onChange={(event) => setRep(event.target.value)}>
                <option value="">Select</option>
                {repOptions.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse">
            <thead className="bg-zinc-100 text-[12px] font-bold uppercase text-zinc-700">
              <tr>
                <th className={`${cell} w-12`}>S.No</th>
                <th className={cell}>Description</th>
                <th className={`${cell} w-36`}>Duration</th>
                <th className={`${cell} w-24`}>Quantity</th>
                <th className={`${cell} w-48`}>Service Fee</th>
                <th className={`${cell} w-10`}>
                  <button type="button" aria-label="Add line" onClick={() => setLines((current) => [...current, lineFor(Math.max(...current.map((line) => line.key)) + 1, packages[0])])} className="rounded p-0.5 hover:bg-zinc-200">
                    <Plus className="h-4 w-4" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={line.key}>
                  <td className={`${cell} text-center`}>{index + 1}</td>
                  <td className={cell}>
                    <select aria-label="Description" className={input} value={line.packageId || ""} onChange={(event) => choosePackage(line.key, event.target.value)}>
                      <option value="">Select a plan</option>
                      {packages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.name}</option>)}
                      {line.packageId !== 0 && !packages.some((pkg) => pkg.id === line.packageId) && (
                        <option value={line.packageId}>{line.description}</option>
                      )}
                    </select>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span>Start date :</span>
                      <input
                        type="date"
                        aria-label="Start date"
                        className={`${input} w-[140px]`}
                        value={line.startDate}
                        min={minimumStartDate}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (!minimumStartDate || value >= minimumStartDate) patchLine(line.key, { startDate: value });
                        }}
                      />
                      <span>Expiry date :</span>
                      <input type="date" aria-label="Expiry date" className={`${input} w-[140px]`} value={line.expiryDate} onChange={(event) => patchLine(line.key, { expiryDate: event.target.value })} />
                    </div>
                    {line.serviceName === "Transfer Fee" ? null : (
                      <p className="mt-2">Number of sessions : {line.sessions ?? "Unlimited"}</p>
                    )}
                    {line.serviceName && <p className="text-zinc-500">{line.serviceName}</p>}
                  </td>
                  <td className={cell}><input className={`${input} bg-zinc-50`} value={line.duration} readOnly aria-label="Duration" /></td>
                  <td className={cell}><input className={input} inputMode="numeric" aria-label="Quantity" value={line.quantity} onChange={(event) => patchLine(line.key, { quantity: event.target.value.replace(/\D/g, "").slice(0, 3) })} /></td>
                  <td className={`${cell} space-y-2`}>
                    <input className={input} inputMode="decimal" aria-label="Service fee" value={line.feeInr} onChange={(event) => patchLine(line.key, { feeInr: event.target.value.replace(/[^\d.]/g, "") })} />
                    <div className="flex items-center gap-1">
                      <span>Discount:</span>
                      <input disabled={!!employee} className={`${input} w-16 disabled:bg-zinc-100`} inputMode="decimal" aria-label="Discount" value={employee ? "" : line.discountValue} onChange={(event) => patchLine(line.key, { discountValue: event.target.value.replace(/[^\d.]/g, "") })} />
                      <select disabled={!!employee} aria-label="Discount type" className={`${input} w-14 px-1 disabled:bg-zinc-100`} value={line.discountType} onChange={(event) => patchLine(line.key, { discountType: event.target.value as Line["discountType"] })}>
                        <option value="percent">%</option>
                        <option value="flat">₹</option>
                      </select>
                    </div>
                    <p>Tax : GST {GST_RATE}% (included)</p>
                    <input className={readOnly} readOnly aria-label="Line total" value={fixed(totals.perLine[index] ?? 0)} />
                  </td>
                  <td className={`${cell} text-center`}>
                    {lines.length > 1 && (
                      <button type="button" aria-label="Remove line" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))} className="rounded p-0.5 text-zinc-500 hover:bg-zinc-100 hover:text-red-600">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-0 flex justify-end">
          <table className="w-full max-w-[460px] border-collapse">
            <tbody>
              <tr><td className={cell}>Sub Total</td><td className={cell}><input className={readOnly} readOnly value={fixed(totals.subtotal)} /></td></tr>
              <tr>
                <td className={cell}>
                  <p>Base fee is Including Tax</p>
                  <p className="mt-1">Tax due (GST {GST_RATE}%)</p>
                </td>
                <td className={cell}><input className={readOnly} readOnly value={fixed(totals.tax)} /></td>
              </tr>
              <tr><td className={cell}>Total Due</td><td className={cell}><input className={readOnly} readOnly value={fixed(totals.total)} /></td></tr>
              <tr><td className={cell}>Rounding</td><td className={cell}><input className={readOnly} readOnly value={fixed(totals.rounding)} /></td></tr>
              <tr>
                <td className={cell} colSpan={2}>
                  <p className="mb-2 text-center font-bold">MODE OF PAYMENT</p>
                  <div className="space-y-2">
                    {payments.map((row, index) => (
                      <div key={row.key} className="flex items-center gap-2">
                        <select aria-label="Payment mode" className={`${input} w-40`} value={row.mode} onChange={(event) => patchPayment(row.key, { mode: event.target.value as PaymentMode | "" })}>
                          <option value="">Select</option>
                          {PAYMENT_MODES.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
                        </select>
                        <input className={input} inputMode="decimal" aria-label="Payment amount" placeholder="0" value={row.amount} onChange={(event) => patchPayment(row.key, { amount: event.target.value.replace(/[^\d.]/g, "") })} />
                        {index === payments.length - 1 ? (
                          <button type="button" aria-label="Add payment mode" onClick={() => setPayments((current) => [...current, { key: row.key + 1, mode: "", amount: "" }])} className="rounded p-1 hover:bg-zinc-100"><Plus className="h-4 w-4" /></button>
                        ) : (
                          <button type="button" aria-label="Remove payment mode" onClick={() => setPayments((current) => current.filter((item) => item.key !== row.key))} className="rounded p-1 text-zinc-500 hover:bg-zinc-100 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                        )}
                      </div>
                    ))}
                  </div>
                </td>
              </tr>
              <tr><td className={cell}>Pending</td><td className={cell}><input className={readOnly} readOnly value={fixed(totals.pending)} /></td></tr>
              <tr>
                <td className={cell}>
                  <label className="flex items-center gap-2 font-medium">
                    <input type="checkbox" checked={employeeOn} onChange={(event) => toggleEmployee(event.target.checked)} className="h-4 w-4 accent-[#38bdf8]" data-testid="checkbox-employee-discount" />
                    Employee Discount
                  </label>
                </td>
                <td className={cell}>
                  {employeeOn ? (
                    <div className="space-y-1">
                      <div className="flex gap-2">
                        <input
                          className={input}
                          aria-label="Employee discount code"
                          placeholder="Discount code"
                          value={employeeCode}
                          onChange={(event) => { setEmployeeCode(event.target.value.toUpperCase()); setEmployee(null); }}
                          data-testid="input-employee-discount-code"
                        />
                        <button type="button" onClick={() => void applyEmployeeCode()} disabled={employeeChecking} className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded bg-[#38bdf8] px-3 text-[12px] font-semibold text-white hover:bg-[#0ea5e9] disabled:opacity-60" data-testid="button-apply-employee-discount">
                          {employeeChecking && <Loader2 className="h-3 w-3 animate-spin" />}Apply
                        </button>
                      </div>
                      {employee && (
                        <p className="text-[12px] text-emerald-700">
                          {employee.employeeName} · {employee.discountType === "percent" ? `${employee.discountValue}% off` : `₹${employee.discountValue} off`} (replaces line discounts)
                        </p>
                      )}
                      {employeeError && <p className="text-[12px] text-red-600">{employeeError}</p>}
                    </div>
                  ) : (
                    <span className="text-zinc-500">Not applied</span>
                  )}
                </td>
              </tr>
              <tr><td className={cell}>Discount Reason</td><td className={cell}><input className={input} maxLength={300} placeholder={employee ? "Employee discount (auto)" : ""} value={discountReason} onChange={(event) => setDiscountReason(event.target.value)} /></td></tr>
              <tr><td className={cell}>Notes for Customer: (This will appear in the invoice copy after admin approval)</td><td className={cell}><textarea className={`${input} h-14 py-1`} maxLength={1000} placeholder="Maximum 1000 characters" value={customerNotes} onChange={(event) => setCustomerNotes(event.target.value)} /></td></tr>
              <tr><td className={cell}>Internal Notes:</td><td className={cell}><textarea className={`${input} h-14 py-1`} maxLength={1000} placeholder="Maximum 1000 characters" value={internalNotes} onChange={(event) => setInternalNotes(event.target.value)} /></td></tr>
            </tbody>
          </table>
        </div>

        <div className="mt-4 border border-zinc-200">
          <p className="bg-zinc-100 px-3 py-2 text-[12px] font-bold uppercase">Terms and Conditions</p>
          <p className="max-h-48 overflow-y-auto whitespace-pre-wrap px-3 py-2 text-[12px] leading-relaxed">{ICONIC_TERMS}</p>
        </div>
      </div>

      {limitPopup && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setLimitPopup(null); }}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="price-limit-title" className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl" data-testid="dialog-price-limit">
            <h3 id="price-limit-title" className="text-[15px] font-semibold text-red-700">Price limit reached</h3>
            <p className="mt-2 text-[13px] text-zinc-700">{limitPopup}</p>
            <div className="mt-4 flex justify-end">
              <button type="button" autoFocus onClick={() => setLimitPopup(null)} data-testid="button-close-price-limit" className="inline-flex h-9 items-center rounded bg-[#ff6933] px-4 text-[13px] font-medium text-white hover:bg-[#e85a28]">OK</button>
            </div>
          </div>
        </div>
      )}
      <div className="shrink-0 border-t border-zinc-200 bg-white px-4 py-3">
        {shownError && <p role="alert" className="mb-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{shownError}</p>}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button type="button" onClick={onBack} disabled={saving} className="inline-flex h-10 items-center rounded border border-zinc-300 px-5 text-[13px] hover:bg-zinc-50 disabled:opacity-60">{cancelLabel}</button>
          <button type="button" onClick={submit} disabled={saving} data-testid="button-save-member-bill" className="inline-flex h-10 items-center justify-center gap-2 rounded bg-[#ff6933] px-5 text-[13px] font-medium text-white shadow-sm hover:bg-[#e85a28] disabled:opacity-60">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ? "Saving…" : saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
