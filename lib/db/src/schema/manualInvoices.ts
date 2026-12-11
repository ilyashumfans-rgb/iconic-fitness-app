import { createInsertSchema } from "drizzle-zod";
import { boolean, index, integer, jsonb, pgTable, real, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export type ManualInvoiceLineItem = {
  description: string;
  qty: number;
  unitPriceInr: number;
};

export const manualInvoicesTable = pgTable(
  "manual_invoices",
  {
    id: serial("id").primaryKey(),
    invoiceNumber: text("invoice_number").notNull(),
    customerName: text("customer_name").notNull(),
    customerEmail: text("customer_email").notNull().default(""),
    customerPhone: text("customer_phone").notNull().default(""),
    billingAddress: text("billing_address").notNull().default(""),
    items: jsonb("items").$type<ManualInvoiceLineItem[]>().notNull(),
    subtotalInr: integer("subtotal_inr").notNull(),
    cgstRate: real("cgst_rate").notNull().default(0),
    sgstRate: real("sgst_rate").notNull().default(0),
    cgstInr: integer("cgst_inr").notNull().default(0),
    sgstInr: integer("sgst_inr").notNull().default(0),
    shippingInr: integer("shipping_inr").notNull().default(0),
    discountInr: integer("discount_inr").notNull().default(0),
    totalInr: integer("total_inr").notNull(),
    paymentStatus: text("payment_status").notNull().default("paid"),
    paymentMethod: text("payment_method").notNull().default("Cash"),
    paymentReference: text("payment_reference").notNull().default(""),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    whatsappConsent: boolean("whatsapp_consent").notNull().default(false),
    emailStatus: text("email_status").notNull().default("not_requested"),
    whatsappStatus: text("whatsapp_status").notNull().default("not_requested"),
    emailError: text("email_error"),
    whatsappError: text("whatsapp_error"),
    emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
    whatsappSentAt: timestamp("whatsapp_sent_at", { withTimezone: true }),
    emailAttempts: integer("email_attempts").notNull().default(0),
    whatsappAttempts: integer("whatsapp_attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("manual_invoices_invoice_number_unique").on(t.invoiceNumber),
    index("manual_invoices_created_at_idx").on(t.createdAt),
  ],
);

export const insertManualInvoiceSchema = createInsertSchema(manualInvoicesTable)
  .omit({
    id: true,
    emailStatus: true,
    whatsappStatus: true,
    emailError: true,
    whatsappError: true,
    emailSentAt: true,
    whatsappSentAt: true,
    emailAttempts: true,
    whatsappAttempts: true,
    createdAt: true,
  })
  .extend({
    items: z.array(
      z.object({
        description: z.string().min(1).max(200),
        qty: z.number().int().min(1).max(9999),
        unitPriceInr: z.number().int().min(0).max(100_000_000),
      }),
    ).min(1).max(50),
  });

export type InsertManualInvoice = z.infer<typeof insertManualInvoiceSchema>;
export type ManualInvoice = typeof manualInvoicesTable.$inferSelect;
