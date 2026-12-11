import { useEffect, useState } from "react";
import { AdminLayout, AdminCard } from "@/components/admin/AdminLayout";
import { adminApi } from "@/lib/adminApi";
import { FileText, Plus, RefreshCw, Search, ShoppingBag } from "lucide-react";
import { OrderInvoicePreview } from "@/components/admin/OrderInvoicePreview";
import { ManualInvoiceFormDialog } from "@/components/admin/ManualInvoiceFormDialog";
import type { ManualInvoice } from "@workspace/api-client-react";
import type { StoreOrderInvoiceData } from "@/lib/storeOrderInvoiceHtml";

type OrderItem = {
  id: number;
  productId: number;
  vendorPartnerId: number;
  productName: string;
  unitPriceInr: number;
  qty: number;
};
type Order = {
  id: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  shippingPincode: string;
  totalInr: number;
  pointsRedeemedInr?: number;
  subtotalInr?: number;
  cgstInr?: number;
  sgstInr?: number;
  shippingInr?: number;
  paymentMethod: string;
  status: string;
  paidAt?: string | null;
  createdAt: string;
  items: OrderItem[];
};

const STATUSES = [
  "payment_pending",
  "payment_failed",
  "placed",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
];

const STATUS_LABELS: Record<string, string> = {
  payment_pending: "Payment pending",
  payment_failed: "Payment failed",
  placed: "Placed",
  confirmed: "Confirmed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const STATUS_TONES: Record<string, string> = {
  payment_pending: "border-amber-200 bg-amber-50 text-amber-800",
  payment_failed: "border-red-200 bg-red-50 text-red-700",
  placed: "border-blue-200 bg-blue-50 text-blue-800",
  confirmed: "border-indigo-200 bg-indigo-50 text-indigo-800",
  shipped: "border-violet-200 bg-violet-50 text-violet-800",
  delivered: "border-emerald-200 bg-emerald-50 text-emerald-800",
  cancelled: "border-slate-200 bg-slate-100 text-slate-700",
};

const money = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
const formatStatus = (status: string) =>
  STATUS_LABELS[status] ?? status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

function toInvoiceDocument(invoice: ManualInvoice): StoreOrderInvoiceData {
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    customerName: invoice.customerName,
    customerEmail: invoice.customerEmail,
    customerPhone: invoice.customerPhone,
    shippingAddress: invoice.billingAddress,
    shippingCity: "",
    shippingPincode: "",
    totalInr: invoice.totalInr,
    subtotalInr: invoice.subtotalInr,
    cgstInr: invoice.cgstInr,
    sgstInr: invoice.sgstInr,
    shippingInr: invoice.shippingInr,
    discountInr: invoice.discountInr,
    paymentMethod: invoice.paymentMethod,
    paymentReference: invoice.paymentReference,
    status: invoice.paymentStatus,
    paidAt: invoice.paidAt,
    createdAt: invoice.createdAt,
    items: invoice.items.map((item) => ({
      productName: item.description,
      qty: item.qty,
      unitPriceInr: item.unitPriceInr,
    })),
  };
}

const dateLabel = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export default function AdminOrders() {
  const [rows, setRows] = useState<Order[]>([]);
  const [invoices, setInvoices] = useState<ManualInvoice[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [activeTab, setActiveTab] = useState<"orders" | "invoices">("orders");
  const [invoiceDocument, setInvoiceDocument] = useState<StoreOrderInvoiceData | null>(null);
  const [createInvoiceOpen, setCreateInvoiceOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [deliveryBusy, setDeliveryBusy] = useState("");

  const load = async () => {
    setLoading(true);
    setPageError("");
    try {
      const [ordersResult, invoicesResult] = await Promise.all([
        adminApi.orders.list(),
        adminApi.manualInvoices.list(),
      ]);
      setRows(ordersResult as Order[]);
      setInvoices(invoicesResult);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Orders could not be loaded.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const updateStatus = async (id: number, status: string) => {
    await adminApi.orders.update(id, { status });
    void load();
  };

  const deliverChannel = async (invoice: ManualInvoice, channel: "email" | "whatsapp") => {
    setDeliveryBusy(`${invoice.id}:${channel}`);
    setPageError("");
    try {
      await adminApi.manualInvoices.deliver(invoice.id, { channels: [channel] });
      const updatedInvoices = await adminApi.manualInvoices.list();
      setInvoices(updatedInvoices);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Delivery could not be retried.");
    } finally {
      setDeliveryBusy("");
    }
  };

  const markInvoicePaid = async (invoice: ManualInvoice) => {
    if (!window.confirm(`Mark ${invoice.invoiceNumber} as paid?`)) return;
    setDeliveryBusy(`${invoice.id}:payment`);
    setPageError("");
    try {
      await adminApi.manualInvoices.markPaid(invoice.id, {
        paymentMethod: invoice.paymentMethod,
        paymentReference: invoice.paymentReference,
      });
      setInvoices(await adminApi.manualInvoices.list());
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Payment could not be recorded.");
    } finally {
      setDeliveryBusy("");
    }
  };

  const paymentMethods = Array.from(new Set(rows.map((order) => order.paymentMethod).filter(Boolean)));
  const normalizedSearch = search.trim().toLowerCase();
  const filteredRows = rows.filter((order) => {
    const searchable = [
      order.id,
      order.customerName,
      order.customerEmail,
      order.customerPhone,
      order.shippingCity,
      ...order.items.map((item) => item.productName),
    ].join(" ").toLowerCase();

    return (
      (!normalizedSearch || searchable.includes(normalizedSearch)) &&
      (statusFilter === "all" || order.status === statusFilter) &&
      (paymentFilter === "all" || order.paymentMethod === paymentFilter)
    );
  });
  const filteredInvoices = invoices.filter((invoice) => {
    const searchable = [
      invoice.invoiceNumber,
      invoice.customerName,
      invoice.customerEmail,
      invoice.customerPhone,
      ...invoice.items.map((item) => item.description),
    ].join(" ").toLowerCase();
    return !normalizedSearch || searchable.includes(normalizedSearch);
  });

  return (
    <AdminLayout
      title="Orders"
      actions={
        <button
          type="button"
          onClick={() => setCreateInvoiceOpen(true)}
          data-testid="button-create-standalone-invoice"
          className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-lime-500 to-lime-600 px-3 py-1.5 text-sm font-medium text-white shadow"
        >
          <Plus className="h-3.5 w-3.5" />
          Create invoice
        </button>
      }
    >
      <div className="space-y-4">
        <div className="flex gap-2 border-b border-slate-200">
          {([
            ["orders", `Orders (${rows.length})`],
            ["invoices", `Saved invoices (${invoices.length})`],
          ] as const).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              aria-pressed={activeTab === tab}
              data-testid={`tab-admin-${tab}`}
              className={`border-b-2 px-3 py-2 text-sm font-medium ${
                activeTab === tab
                  ? "border-lime-600 text-lime-700"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <AdminCard className="grid gap-2.5 p-3 sm:grid-cols-[minmax(220px,1fr)_175px_190px]">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={activeTab === "orders" ? "Search order, customer, phone, or item" : "Search invoice, customer, phone, or item"}
              aria-label={activeTab === "orders" ? "Search orders" : "Search invoices"}
              data-testid={`input-search-${activeTab}`}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-lime-500 focus:ring-2 focus:ring-lime-500/20"
            />
          </label>
          {activeTab === "orders" ? (
            <>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                aria-label="Filter by order status"
                data-testid="select-filter-order-status"
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-lime-500 focus:ring-2 focus:ring-lime-500/20"
              >
                <option value="all">All statuses</option>
                {STATUSES.map((status) => (
                  <option key={status} value={status}>{formatStatus(status)}</option>
                ))}
              </select>
              <select
                value={paymentFilter}
                onChange={(event) => setPaymentFilter(event.target.value)}
                aria-label="Filter by payment method"
                data-testid="select-filter-payment-method"
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-lime-500 focus:ring-2 focus:ring-lime-500/20"
              >
                <option value="all">All payment methods</option>
                {paymentMethods.map((method) => (
                  <option key={method} value={method}>{formatStatus(method)}</option>
                ))}
              </select>
            </>
          ) : (
            <div className="flex h-9 items-center text-xs text-slate-500">
              Invoices are saved separately from store orders.
            </div>
          )}
        </AdminCard>

        {pageError && <p role="alert" className="text-sm text-red-600">{pageError}</p>}
        {activeTab === "orders" && (
          <div className="flex min-h-5 items-center justify-between text-xs text-slate-500">
            <span>{loading ? "Loading orders…" : `Showing ${filteredRows.length} of ${rows.length} orders`}</span>
            {(search || statusFilter !== "all" || paymentFilter !== "all") && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
                setPaymentFilter("all");
              }}
              data-testid="button-clear-order-filters"
              className="font-medium text-lime-700 hover:underline"
            >
              Clear filters
            </button>
          )}
          </div>
        )}

        {activeTab === "orders" ? (
          <AdminCard className="overflow-hidden">
            {loading ? (
              <div className="px-5 py-12 text-center text-slate-500">Loading orders…</div>
            ) : rows.length === 0 ? (
              <div className="px-5 py-12 text-center text-slate-500">
                <ShoppingBag className="mx-auto mb-2 h-8 w-8 opacity-40" />
                No orders yet.
              </div>
            ) : filteredRows.length === 0 ? (
              <div className="px-5 py-12 text-center text-slate-500">
                <Search className="mx-auto mb-2 h-7 w-7 opacity-40" />
                No matching orders. Try changing your search or filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[850px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-3 font-semibold">Order</th>
                    <th className="px-3 py-3 font-semibold">Customer</th>
                    <th className="px-3 py-3 font-semibold">Items</th>
                    <th className="px-3 py-3 text-right font-semibold">Total</th>
                    <th className="px-3 py-3 font-semibold">Status</th>
                    <th className="px-3 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((order) => (
                    <tr
                      key={order.id}
                      data-testid={`row-order-${order.id}`}
                      className="border-b border-slate-200/80 last:border-0 hover:bg-slate-50/80"
                    >
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="font-medium text-slate-800">#{order.id}</div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(order.createdAt).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          })}
                        </div>
                      </td>
                      <td className="max-w-[210px] px-3 py-2.5">
                        <div className="truncate font-medium text-slate-800">{order.customerName}</div>
                        <div className="truncate text-[11px] text-slate-500">{order.customerPhone} · {order.customerEmail}</div>
                        <div className="truncate text-[11px] text-slate-400" title={`${order.shippingAddress}, ${order.shippingCity} — ${order.shippingPincode}`}>
                          {order.shippingCity} · {order.shippingPincode}
                        </div>
                      </td>
                      <td className="max-w-[220px] px-3 py-2.5">
                        <div className="line-clamp-2 text-xs leading-5 text-slate-700" title={order.items.map((item) => `${item.productName} × ${item.qty}`).join(", ")}>
                          {order.items.map((item) => `${item.productName} × ${item.qty}`).join(", ")}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="font-semibold tabular-nums text-slate-800">{money(order.totalInr)}</div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400">{formatStatus(order.paymentMethod)}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <select
                          value={order.status}
                          onChange={(event) => updateStatus(order.id, event.target.value)}
                          aria-label={`Update status for order ${order.id}`}
                          data-testid={`select-order-status-${order.id}`}
                          className={`max-w-[145px] rounded-full border px-2 py-1 text-[10px] font-medium outline-none ${STATUS_TONES[order.status] ?? "border-slate-200 bg-slate-50 text-slate-700"}`}
                        >
                          {STATUSES.map((status) => (
                            <option key={status} value={status}>{formatStatus(status)}</option>
                          ))}
                        </select>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setInvoiceDocument(order)}
                          data-testid={`button-create-invoice-${order.id}`}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-lime-500 hover:text-lime-700"
                        >
                          <FileText className="h-3 w-3" />
                          Create invoice
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        ) : (
          <AdminCard className="overflow-hidden">
            {loading ? (
              <div className="px-5 py-12 text-center text-slate-500">Loading invoices…</div>
            ) : invoices.length === 0 ? (
              <div className="px-5 py-12 text-center text-slate-500">
                <FileText className="mx-auto mb-2 h-8 w-8 opacity-40" />
                No standalone invoices saved yet.
              </div>
            ) : filteredInvoices.length === 0 ? (
              <div className="px-5 py-12 text-center text-slate-500">No matching invoices.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1050px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-3 font-semibold">Invoice</th>
                      <th className="px-3 py-3 font-semibold">Customer</th>
                      <th className="px-3 py-3 font-semibold">Items</th>
                      <th className="px-3 py-3 text-right font-semibold">Total</th>
                      <th className="px-3 py-3 font-semibold">Payment</th>
                      <th className="px-3 py-3 font-semibold">Email</th>
                      <th className="px-3 py-3 font-semibold">WhatsApp</th>
                      <th className="px-3 py-3 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredInvoices.map((invoice) => (
                      <tr key={invoice.id} data-testid={`row-manual-invoice-${invoice.id}`} className="border-b border-slate-200/80 last:border-0 hover:bg-slate-50/80">
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <div className="font-medium text-slate-800">{invoice.invoiceNumber}</div>
                          <div className="text-[11px] text-slate-400">{dateLabel(invoice.createdAt)}</div>
                        </td>
                        <td className="max-w-[190px] px-3 py-2.5">
                          <div className="truncate font-medium text-slate-800">{invoice.customerName}</div>
                          <div className="truncate text-[11px] text-slate-500">{invoice.customerPhone || invoice.customerEmail || "—"}</div>
                        </td>
                        <td className="max-w-[190px] px-3 py-2.5 text-xs text-slate-700">
                          <div className="line-clamp-2">{invoice.items.map((item) => `${item.description} × ${item.qty}`).join(", ")}</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{money(invoice.totalInr)}</td>
                        <td className="px-3 py-2.5">
                          <div className={invoice.paymentStatus === "paid" ? "font-medium text-emerald-700" : "font-medium text-amber-700"}>
                            {formatStatus(invoice.paymentStatus)}
                          </div>
                          <div className="text-[11px] text-slate-500">{formatStatus(invoice.paymentMethod)}</div>
                          {invoice.paymentStatus === "unpaid" && (
                            <button
                              type="button"
                              disabled={deliveryBusy === `${invoice.id}:payment`}
                              onClick={() => void markInvoicePaid(invoice)}
                              data-testid={`button-mark-invoice-paid-${invoice.id}`}
                              className="mt-1 text-[10px] font-medium text-lime-700 hover:underline disabled:opacity-50"
                            >
                              Mark paid
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="text-xs">{formatStatus(invoice.emailStatus)}</div>
                          {invoice.emailError && <div className="max-w-[140px] truncate text-[10px] text-red-600" title={invoice.emailError}>{invoice.emailError}</div>}
                          {(invoice.emailStatus === "failed" ||
                            invoice.emailStatus === "needs_setup" ||
                            (invoice.emailStatus === "not_requested" && !!invoice.customerEmail)) && (
                            <button
                              type="button"
                              disabled={deliveryBusy === `${invoice.id}:email`}
                              onClick={() => void deliverChannel(invoice, "email")}
                              className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-lime-700 hover:underline disabled:opacity-50"
                            >
                              {invoice.emailStatus === "not_requested"
                                ? <><FileText className="h-3 w-3" /> Send</>
                                : <><RefreshCw className="h-3 w-3" /> Retry</>}
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="text-xs">{formatStatus(invoice.whatsappStatus)}</div>
                          {invoice.whatsappError && <div className="max-w-[140px] truncate text-[10px] text-red-600" title={invoice.whatsappError}>{invoice.whatsappError}</div>}
                          {(invoice.whatsappStatus === "failed" ||
                            invoice.whatsappStatus === "needs_setup" ||
                            (invoice.whatsappStatus === "not_requested" &&
                              invoice.paymentStatus === "paid" &&
                              invoice.whatsappConsent)) && (
                            <button
                              type="button"
                              disabled={deliveryBusy === `${invoice.id}:whatsapp`}
                              onClick={() => void deliverChannel(invoice, "whatsapp")}
                              className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-lime-700 hover:underline disabled:opacity-50"
                            >
                              {invoice.whatsappStatus === "not_requested"
                                ? <><FileText className="h-3 w-3" /> Send payment message</>
                                : <><RefreshCw className="h-3 w-3" /> Retry</>}
                            </button>
                          )}
                          {invoice.whatsappStatus === "not_requested" &&
                            invoice.paymentStatus !== "paid" && (
                              <div className="mt-1 text-[10px] text-slate-400">After payment</div>
                            )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setInvoiceDocument(toInvoiceDocument(invoice))}
                            data-testid={`button-view-manual-invoice-${invoice.id}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-lime-500 hover:text-lime-700"
                          >
                            <FileText className="h-3 w-3" /> View / print
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        )}
        <ManualInvoiceFormDialog
          open={createInvoiceOpen}
          onOpenChange={setCreateInvoiceOpen}
          onSaved={(invoice) => {
            setCreateInvoiceOpen(false);
            setActiveTab("invoices");
            setInvoices((current) => [invoice, ...current.filter((row) => row.id !== invoice.id)]);
            setInvoiceDocument(toInvoiceDocument(invoice));
            void load();
          }}
        />
        <OrderInvoicePreview
          order={invoiceDocument}
          onClose={() => setInvoiceDocument(null)}
        />
      </div>
    </AdminLayout>
  );
}
