import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Trash2, UserPlus } from "lucide-react";
import type {
  ManualInvoice,
  ManualInvoiceCustomer,
  ManualInvoiceInput,
} from "@workspace/api-client-react";
import { adminApi } from "@/lib/adminApi";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const money = (amount: number) => `₹${Math.round(amount).toLocaleString("en-IN")}`;
const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INITIAL_FORM: ManualInvoiceInput = {
  customerName: "",
  customerEmail: "",
  customerPhone: "",
  billingAddress: "",
  items: [{ description: "", qty: 1, unitPriceInr: 0 }],
  cgstRate: 0,
  sgstRate: 0,
  shippingInr: 0,
  discountInr: 0,
  paymentStatus: "paid",
  paymentMethod: "Cash",
  paymentReference: "",
  whatsappConsent: false,
  sendEmail: false,
  sendWhatsapp: false,
};

export function ManualInvoiceFormDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (invoice: ManualInvoice) => void;
}) {
  const [form, setForm] = useState<ManualInvoiceInput>(() => ({
    ...INITIAL_FORM,
    items: INITIAL_FORM.items.map((item) => ({ ...item })),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [customerMatches, setCustomerMatches] = useState<ManualInvoiceCustomer[]>([]);
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false);
  const [customerSearchError, setCustomerSearchError] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteFeedback, setInviteFeedback] = useState("");
  const [inviteError, setInviteError] = useState("");

  useEffect(() => {
    if (!open || !customerPickerOpen) return;
    let active = true;
    setCustomerSearchLoading(true);
    setCustomerSearchError("");
    const timer = window.setTimeout(() => {
      void adminApi.manualInvoices
        .searchCustomers(form.customerName.trim())
        .then((matches) => {
          if (active) setCustomerMatches(matches);
        })
        .catch((cause) => {
          if (active) {
            setCustomerSearchError(
              cause instanceof Error
                ? cause.message
                : "Member search could not be loaded.",
            );
          }
        })
        .finally(() => {
          if (active) setCustomerSearchLoading(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, customerPickerOpen, form.customerName]);

  const totals = useMemo(() => {
    const subtotal = form.items.reduce(
      (sum, item) => sum + item.qty * item.unitPriceInr,
      0,
    );
    const cgst = Math.round((subtotal * form.cgstRate) / 100);
    const sgst = Math.round((subtotal * form.sgstRate) / 100);
    return {
      subtotal,
      cgst,
      sgst,
      total:
        subtotal +
        cgst +
        sgst +
        form.shippingInr -
        Math.min(form.discountInr, subtotal + cgst + sgst + form.shippingInr),
    };
  }, [form]);

  const setField = <K extends keyof ManualInvoiceInput>(
    key: K,
    value: ManualInvoiceInput[K],
  ) => setForm((current) => ({ ...current, [key]: value }));

  const selectCustomer = (customer: ManualInvoiceCustomer) => {
    setField("customerName", customer.name);
    setField("customerEmail", customer.email);
    setField("customerPhone", customer.mobile);
    setCustomerPickerOpen(false);
    setCustomerSearchError("");
    setInviteFeedback("");
    setInviteError("");
  };

  const inviteCustomer = async () => {
    const email = form.customerEmail?.trim() ?? "";
    if (!validEmail.test(email)) {
      setInviteError("Enter the customer's email first.");
      return;
    }
    setInviteBusy(true);
    setInviteError("");
    setInviteFeedback("");
    try {
      const result = await adminApi.manualInvoices.inviteCustomer({ email });
      setInviteFeedback(
        `Account invitation sent to ${result.email}. They can sign in after accepting it.`,
      );
      setCustomerPickerOpen(false);
    } catch (cause) {
      setInviteError(
        cause instanceof Error
          ? cause.message
          : "The account invitation could not be sent.",
      );
    } finally {
      setInviteBusy(false);
    }
  };

  const invitationEmail = form.customerEmail?.trim() ?? "";
  const existingAccountForEmail = customerMatches.some(
    (customer) =>
      customer.clerkLinked &&
      customer.email.trim().toLowerCase() === invitationEmail.toLowerCase(),
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const invoice = await adminApi.manualInvoices.create(form);
      onSaved(invoice);
      setForm({
        ...INITIAL_FORM,
        items: INITIAL_FORM.items.map((item) => ({ ...item })),
      });
      setCustomerPickerOpen(false);
      setCustomerMatches([]);
      setInviteFeedback("");
      setInviteError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invoice could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy && !inviteBusy) {
          setError("");
          if (!nextOpen) {
            setCustomerPickerOpen(false);
            setCustomerMatches([]);
            setInviteError("");
          }
          onOpenChange(nextOpen);
        }
      }}
    >
      <DialogContent className="max-h-[94dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create invoice</DialogTitle>
          <DialogDescription>
            Save a standalone invoice. Email contains the invoice details; WhatsApp uses the configured approved billing template.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          <section className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium">Customer name *</span>
              <div className="relative">
                <input
                  required
                  maxLength={160}
                  value={form.customerName}
                  onFocus={() => setCustomerPickerOpen(true)}
                  onBlur={() => {
                    window.setTimeout(() => setCustomerPickerOpen(false), 150);
                  }}
                  onChange={(event) => {
                    setField("customerName", event.target.value);
                    setInviteFeedback("");
                    setInviteError("");
                  }}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                  autoComplete="off"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={customerPickerOpen}
                  aria-controls="invoice-customer-options"
                />
                {customerPickerOpen && (
                  <div
                    id="invoice-customer-options"
                    role="listbox"
                    className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg"
                  >
                    {customerSearchLoading && (
                      <p className="px-3 py-2 text-xs text-slate-500">Searching customers…</p>
                    )}
                    {!customerSearchLoading && customerSearchError && (
                      <p role="alert" className="px-3 py-2 text-xs text-red-600">
                        {customerSearchError}
                      </p>
                    )}
                    {!customerSearchLoading && !customerSearchError && customerMatches.length === 0 && (
                      <p className="px-3 py-2 text-xs text-slate-500">
                        No matching app users. Enter an email to invite a new user.
                      </p>
                    )}
                    {customerMatches.map((customer) => (
                      <button
                        key={customer.id}
                        type="button"
                        role="option"
                        aria-selected="false"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => selectCustomer(customer)}
                        className="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 text-left last:border-0 hover:bg-lime-50"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-slate-800">
                            {customer.name}
                          </span>
                          <span className="block truncate text-xs text-slate-500">
                            {[customer.email, customer.mobile].filter(Boolean).join(" · ") || "No email or phone"}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {customer.clerkLinked ? "App account" : "Profile only"}
                        </span>
                      </button>
                    ))}
                    <div className="border-t border-slate-200 p-2">
                      <button
                        type="button"
                        disabled={
                          inviteBusy ||
                          !form.customerName.trim() ||
                          !validEmail.test(invitationEmail) ||
                          existingAccountForEmail
                        }
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => void inviteCustomer()}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <UserPlus className="h-4 w-4" />
                        {inviteBusy ? "Sending account invitation…" : "Invite as a new app user"}
                      </button>
                      <p className="px-2 pb-1 text-[11px] text-slate-500">
                        {existingAccountForEmail
                          ? "This email already has an app account. Select that customer above."
                          : "They’ll receive an email link to finish signing up."}
                      </p>
                    </div>
                  </div>
                )}
              </div>
              <span className="block text-[11px] text-slate-500">
                Search by name, email, or phone. Selecting a member fills their saved contact details.
              </span>
              {inviteFeedback && (
                <span role="status" className="block text-xs text-emerald-700">
                  {inviteFeedback}
                </span>
              )}
              {inviteError && (
                <span role="alert" className="block text-xs text-red-600">
                  {inviteError}
                </span>
              )}
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Email</span>
              <input
                type="email"
                maxLength={254}
                value={form.customerEmail ?? ""}
                onChange={(event) => setField("customerEmail", event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                autoComplete="email"
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Phone</span>
              <input
                type="tel"
                maxLength={40}
                value={form.customerPhone ?? ""}
                onChange={(event) => setField("customerPhone", event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                autoComplete="tel"
              />
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className="font-medium">Billing address</span>
              <textarea
                maxLength={1000}
                rows={2}
                value={form.billingAddress ?? ""}
                onChange={(event) => setField("billingAddress", event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                autoComplete="street-address"
              />
            </label>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Items</h3>
              <button
                type="button"
                onClick={() =>
                  setField("items", [
                    ...form.items,
                    { description: "", qty: 1, unitPriceInr: 0 },
                  ])
                }
                disabled={form.items.length >= 50}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add item
              </button>
            </div>
            <div className="space-y-2">
              {form.items.map((item, index) => (
                <div
                  key={index}
                  className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[minmax(0,1fr)_90px_130px_36px]"
                >
                  <label className="space-y-1 text-xs font-medium">
                    <span>Description</span>
                    <input
                      required
                      maxLength={200}
                      value={item.description}
                      onChange={(event) =>
                        setField(
                          "items",
                          form.items.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, description: event.target.value }
                              : row,
                          ),
                        )
                      }
                      className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-sm font-normal"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium">
                    <span>Qty</span>
                    <input
                      required
                      type="number"
                      min={1}
                      max={9999}
                      step={1}
                      value={item.qty}
                      onChange={(event) =>
                        setField(
                          "items",
                          form.items.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, qty: Number(event.target.value) || 1 }
                              : row,
                          ),
                        )
                      }
                      className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-sm font-normal"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium">
                    <span>Unit price (₹)</span>
                    <input
                      required
                      type="number"
                      min={0}
                      max={100000000}
                      step={1}
                      value={item.unitPriceInr}
                      onChange={(event) =>
                        setField(
                          "items",
                          form.items.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, unitPriceInr: Number(event.target.value) || 0 }
                              : row,
                          ),
                        )
                      }
                      className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-sm font-normal"
                    />
                  </label>
                  <button
                    type="button"
                    title="Remove item"
                    aria-label={`Remove item ${index + 1}`}
                    disabled={form.items.length === 1}
                    onClick={() =>
                      setField(
                        "items",
                        form.items.filter((_, rowIndex) => rowIndex !== index),
                      )
                    }
                    className="mt-5 flex h-9 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {([
              ["cgstRate", "CGST %", 0.1],
              ["sgstRate", "SGST %", 0.1],
              ["shippingInr", "Shipping ₹", 1],
              ["discountInr", "Discount ₹", 1],
            ] as const).map(([key, label, step]) => (
              <label key={key} className="space-y-1 text-sm">
                <span className="font-medium">{label}</span>
                <input
                  type="number"
                  min={0}
                  max={key.endsWith("Rate") ? 100 : 100000000}
                  step={step}
                  value={form[key]}
                  onChange={(event) =>
                    setField(key, Number(event.target.value) || 0)
                  }
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </label>
            ))}
          </section>
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            <div className="flex justify-between"><span>Subtotal</span><span>{money(totals.subtotal)}</span></div>
            {form.cgstRate > 0 && <div className="flex justify-between text-slate-600"><span>CGST ({form.cgstRate}%)</span><span>{money(totals.cgst)}</span></div>}
            {form.sgstRate > 0 && <div className="flex justify-between text-slate-600"><span>SGST ({form.sgstRate}%)</span><span>{money(totals.sgst)}</span></div>}
            {form.shippingInr > 0 && <div className="flex justify-between text-slate-600"><span>Shipping</span><span>{money(form.shippingInr)}</span></div>}
            {form.discountInr > 0 && <div className="flex justify-between text-slate-600"><span>Discount</span><span>−{money(form.discountInr)}</span></div>}
            <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 font-semibold"><span>Total</span><span>{money(totals.total)}</span></div>
          </div>

          <section className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium">Payment status</span>
              <select
                value={form.paymentStatus}
                onChange={(event) => {
                  const paymentStatus = event.target.value as ManualInvoiceInput["paymentStatus"];
                  setField("paymentStatus", paymentStatus);
                  if (paymentStatus !== "paid") setField("sendWhatsapp", false);
                }}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
              >
                <option value="paid">Paid</option>
                <option value="unpaid">Unpaid</option>
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Payment method</span>
              <input
                required
                maxLength={80}
                value={form.paymentMethod}
                onChange={(event) => setField("paymentMethod", event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                placeholder="Cash, UPI, card..."
              />
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className="font-medium">Payment reference</span>
              <input
                maxLength={160}
                value={form.paymentReference ?? ""}
                onChange={(event) => setField("paymentReference", event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                placeholder="Optional transaction or receipt reference"
              />
            </label>
          </section>

          <section className="space-y-2 rounded-lg border border-slate-200 p-3">
            <h3 className="text-sm font-semibold">Delivery</h3>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.sendEmail}
                onChange={(event) => setField("sendEmail", event.target.checked)}
                className="mt-0.5"
              />
              <span>Send invoice by email now</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.whatsappConsent}
                onChange={(event) => {
                  setField("whatsappConsent", event.target.checked);
                  if (!event.target.checked) setField("sendWhatsapp", false);
                }}
                className="mt-0.5"
              />
              <span>I confirm the customer has opted in to WhatsApp invoice and payment messages.</span>
            </label>
            <label className={`flex items-start gap-2 text-sm ${form.whatsappConsent && form.paymentStatus === "paid" ? "" : "text-slate-400"}`}>
              <input
                type="checkbox"
                checked={form.sendWhatsapp}
                disabled={!form.whatsappConsent || form.paymentStatus !== "paid"}
                onChange={(event) => setField("sendWhatsapp", event.target.checked)}
                className="mt-0.5"
              />
              <span>Send WhatsApp payment confirmation now</span>
            </label>
            <p className="text-xs text-slate-500">
              WhatsApp confirmation is available for paid invoices with recorded customer consent.
            </p>
          </section>

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <DialogFooter>
            <button
              type="button"
              disabled={busy}
              onClick={() => onOpenChange(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !form.customerName.trim() || !form.items.length}
              className="rounded-lg bg-lime-600 px-4 py-2 text-sm font-semibold text-white hover:bg-lime-700 disabled:opacity-50"
            >
              {busy
                ? "Saving…"
                : form.sendEmail || form.sendWhatsapp
                  ? "Save and send"
                  : "Save invoice"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
