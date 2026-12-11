import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

export const invoiceDocumentSnapshotsTable = pgTable("invoice_document_snapshots", {
  id: uuid("id").primaryKey(),
  snapshot: jsonb("snapshot").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("invoice_document_snapshots_expiry_idx").on(t.expiresAt)]);

export const memberBillPaymentNoticesTable = pgTable("member_bill_payment_notices", {
  billId: integer("bill_id").notNull(),
  paymentRevision: integer("payment_revision").notNull(),
  gymId: integer("gym_id").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  publicOrigin: text("public_origin").notNull().default(""),
  emailStatus: text("email_status").notNull().default("pending"),
  emailError: text("email_error"),
  emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
  emailAttempts: integer("email_attempts").notNull().default(0),
  whatsappStatus: text("whatsapp_status").notNull().default("pending"),
  whatsappError: text("whatsapp_error"),
  whatsappSentAt: timestamp("whatsapp_sent_at", { withTimezone: true }),
  whatsappAttempts: integer("whatsapp_attempts").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.billId, t.paymentRevision] })]);

export const insertInvoiceDocumentSnapshotSchema = createInsertSchema(invoiceDocumentSnapshotsTable);
export const insertMemberBillPaymentNoticeSchema = createInsertSchema(memberBillPaymentNoticesTable);
export type InvoiceDocumentSnapshot = typeof invoiceDocumentSnapshotsTable.$inferSelect;
export type MemberBillPaymentNotice = typeof memberBillPaymentNoticesTable.$inferSelect;
