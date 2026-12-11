import {
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { leadsTable } from "./leads";

export const enquiryCallTasksTable = pgTable(
  "enquiry_call_tasks",
  {
    id: serial("id").primaryKey(),
    leadId: integer("lead_id")
      .notNull()
      .references(() => leadsTable.id, { onDelete: "cascade" }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    callType: text("call_type").notNull(),
    status: text("status").notNull().default("scheduled"),
    assignedTo: text("assigned_to").notNull().default(""),
    outcome: text("outcome").notNull().default(""),
    notes: text("notes").notNull().default(""),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }),
    createdByRole: text("created_by_role").notNull(),
    createdById: integer("created_by_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("enquiry_call_tasks_scheduled_at_idx").on(t.scheduledAt),
    index("enquiry_call_tasks_lead_id_idx").on(t.leadId),
    index("enquiry_call_tasks_status_idx").on(t.status),
  ],
);

export const insertEnquiryCallTaskSchema = createInsertSchema(
  enquiryCallTasksTable,
).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertEnquiryCallTask = z.infer<typeof insertEnquiryCallTaskSchema>;
export type EnquiryCallTaskRow = typeof enquiryCallTasksTable.$inferSelect;
