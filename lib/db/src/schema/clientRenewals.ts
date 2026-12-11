import { sql } from "drizzle-orm";
import {
  bigserial,
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const clientRenewalFollowupsTable = pgTable(
  "client_renewal_followups",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gymId: integer("gym_id").notNull(),
    clientKey: text("client_key").notNull(),
    memberId: bigint("member_id", { mode: "number" }),
    sourceBillId: text("source_bill_id").notNull().default(""),
    outcome: text("outcome").notNull(),
    note: text("note").notNull().default(""),
    nextFollowupAt: date("next_followup_at", { mode: "string" }),
    createdByRole: text("created_by_role").notNull(),
    createdById: integer("created_by_id").notNull(),
    employeeName: text("employee_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "client_renewal_followups_outcome_check",
      sql`${table.outcome} IN ('called_interested', 'called_not_interested', 'will_renew_later', 'payment_pending', 'follow_up_required', 'no_response', 'renewed', 'not_renewing')`,
    ),
    index("client_renewal_followups_client_created_idx").on(
      table.gymId,
      table.clientKey,
      table.createdAt,
    ),
    index("client_renewal_followups_due_idx").on(
      table.gymId,
      table.nextFollowupAt,
    ),
  ],
);

export const clientRenewalCheckoutsTable = pgTable(
  "client_renewal_checkouts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gymId: integer("gym_id").notNull(),
    clientKey: text("client_key").notNull(),
    memberId: bigint("member_id", { mode: "number" }),
    sourceBillId: text("source_bill_id").notNull(),
    sourceExpiryDate: date("source_expiry_date", { mode: "string" }).notNull(),
    packageBookingId: integer("package_booking_id"),
    packageId: text("package_id").notNull(),
    planName: text("plan_name").notNull(),
    durationDays: integer("duration_days").notNull(),
    listedPriceInr: integer("listed_price_inr").notNull(),
    discountInr: integer("discount_inr").notNull().default(0),
    amountInr: integer("amount_inr").notNull(),
    paymentMode: text("payment_mode").notNull(),
    paymentStatus: text("payment_status").notNull().default("creating"),
    paymentReference: text("payment_reference").notNull().default(""),
    paymentUrl: text("payment_url").notNull().default(""),
    newStartDate: date("new_start_date", { mode: "string" }).notNull(),
    newExpiryDate: date("new_expiry_date", { mode: "string" }).notNull(),
    createdByRole: text("created_by_role").notNull(),
    createdById: integer("created_by_id").notNull(),
    employeeName: text("employee_name").notNull(),
    remarks: text("remarks").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "client_renewal_checkouts_payment_mode_check",
      sql`${table.paymentMode} IN ('yoactiv_hosted', 'airpay_hosted')`,
    ),
    check(
      "client_renewal_checkouts_payment_status_check",
      sql`${table.paymentStatus} IN ('creating', 'pending', 'paid', 'failed')`,
    ),
    uniqueIndex("client_renewal_checkouts_booking_unique").on(
      table.packageBookingId,
    ),
    uniqueIndex("client_renewal_active_source_unique")
      .on(
        table.gymId,
        table.clientKey,
        table.sourceBillId,
        table.sourceExpiryDate,
      )
      .where(sql`${table.paymentStatus} IN ('creating', 'pending', 'paid')`),
    index("client_renewal_checkouts_gym_status_idx").on(
      table.gymId,
      table.paymentStatus,
      table.createdAt,
    ),
  ],
);

export const insertClientRenewalFollowupSchema = createInsertSchema(
  clientRenewalFollowupsTable,
).omit({ id: true, createdAt: true });
export type InsertClientRenewalFollowup = z.infer<
  typeof insertClientRenewalFollowupSchema
>;
export type ClientRenewalFollowupRow =
  typeof clientRenewalFollowupsTable.$inferSelect;

export const insertClientRenewalCheckoutSchema = createInsertSchema(
  clientRenewalCheckoutsTable,
).omit({ id: true, createdAt: true, updatedAt: true, paidAt: true });
export type InsertClientRenewalCheckout = z.infer<
  typeof insertClientRenewalCheckoutSchema
>;
export type ClientRenewalCheckoutRow =
  typeof clientRenewalCheckoutsTable.$inferSelect;
