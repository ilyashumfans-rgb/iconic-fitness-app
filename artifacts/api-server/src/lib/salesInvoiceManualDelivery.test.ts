import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// Mock every external boundary: these tests never send real member messages.
test("online invoice channels allow only one successful manual resend independently of automatic sends", async () => {
  const state = {
    manual: { email: "pending", whatsapp: "pending" } as Record<string, string>,
    sends: [] as string[],
    fail: false,
    optedIn: true,
    locked: false,
  };
  const invoice = {
    billId: "ICF-198", planName: "Annual", serviceName: "Gym", branchName: "Branch",
    status: "active", invoiceDate: "2026-12-02", startDate: "2026-12-02",
    expiryDate: "2027-12-01", amountInr: 1000, discountInr: 0,
    memberName: "Test Member", memberMobile: "9000012345",
  };
  const harness = {
    async query(sql: string) {
      if (sql.includes("SELECT d.invoice_data")) {
        return { rows: [{ invoice_data: invoice, email: "test@example.test", whatsapp_opt_in: state.optedIn, profile: {} }] };
      }
      const channel = sql.includes("manual_email_status") ? "email" : "whatsapp";
      if (sql.includes("RETURNING package_booking_id")) {
        if (state.locked || ["sent", "sending"].includes(state.manual[channel])) return { rows: [] };
        state.manual[channel] = "sending";
        state.locked = true;
        return { rows: [{ package_booking_id: 198 }] };
      }
      if (sql.startsWith("UPDATE") && sql.includes("lease_until = NULL")) {
        state.manual[channel] = sql.includes("= 'failed'") ? "failed" : "sent";
        state.locked = false;
      }
      return { rows: [] };
    },
    async send(channel: string) {
      if (state.fail) throw new Error("Provider rejected message");
      state.sends.push(channel);
    },
  };
  const key = Symbol.for("salesInvoiceManualDeliveryTest");
  (globalThis as any)[key] = harness;
  const mocks: Record<string, string> = {
    "@workspace/db": `export const pool = { query: (...args) => globalThis[Symbol.for("salesInvoiceManualDeliveryTest")].query(...args) };`,
    "./yoactiv": "export const fetchYoactivBranchMemberDetail = async () => null;",
    "./messaging": "export const getMessagingConfig = async () => ({});",
    "./logger": "export const logger = { error() {}, warn() {}, info() {} };",
    "./salesMemberProfiles": "export const ensureSalesMemberProfilesTable = async () => {};",
    "./memberBillInvoicePdf": "export const renderInvoicePdf = async () => Buffer.from('test');",
    "./invoiceDocument": "export const createInvoiceDocumentUrl = async () => 'https://example.test/invoice.pdf';",
    "./invoiceDeliveryChannels": `
      const h = globalThis[Symbol.for("salesInvoiceManualDeliveryTest")];
      export const sendSmtpInvoiceEmail = async () => h.send("email");
      export const sendW4uInvoiceDocumentTemplate = async () => h.send("whatsapp");
    `,
  };
  try {
    const bundle = await build({
      entryPoints: ["src/lib/salesInvoiceDelivery.ts"], bundle: true, write: false,
      platform: "node", format: "esm",
      plugins: [{
        name: "mock-invoice-delivery",
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: "mock" } : undefined);
          builder.onLoad({ filter: /.*/, namespace: "mock" }, args => ({ contents: mocks[args.path], loader: "js" }));
        },
      }],
    });
    const { deliverPaidSalesInvoice } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
    for (const channel of ["email", "whatsapp"]) {
      const results = await Promise.all([
        deliverPaidSalesInvoice(198, channel, "https://example.test"),
        deliverPaidSalesInvoice(198, channel, "https://example.test"),
      ]);
      assert.equal(results.filter(result => result.status === "sent").length, 1);
      assert.equal(state.manual[channel], "sent");
      assert.equal((await deliverPaidSalesInvoice(198, channel, "https://example.test")).status, "skipped");
    }
    assert.deepEqual(state.sends, ["email", "whatsapp"]);
    state.manual.email = "pending";
    state.fail = true;
    assert.equal((await deliverPaidSalesInvoice(198, "email", "https://example.test")).status, "failed");
    assert.equal(state.manual.email, "failed");
    state.fail = false;
    assert.equal((await deliverPaidSalesInvoice(198, "email", "https://example.test")).status, "sent");
    state.manual.whatsapp = "pending";
    state.optedIn = false;
    assert.equal((await deliverPaidSalesInvoice(198, "whatsapp", "https://example.test")).status, "skipped");
    assert.equal(state.manual.whatsapp, "pending");
  } finally {
    delete (globalThis as any)[key];
  }
});
