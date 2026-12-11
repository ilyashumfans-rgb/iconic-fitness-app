import { pgTable, text, integer, timestamp, primaryKey, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

export const gtOnboardingTable = pgTable("gt_onboarding", {
  source: text("source").notNull(),
  sourceId: integer("source_id").notNull(),
  gymId: integer("gym_id").notNull(),
  mobile: text("mobile").notNull(),
  userId: integer("user_id"),
  trainerId: integer("trainer_id").notNull(),
  assignedBy: text("assigned_by").notNull(),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  approvedBy: text("approved_by"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
  assignedNotifiedVersion: integer("assigned_notified_version").notNull().default(0),
  startedNotifiedVersion: integer("started_notified_version").notNull().default(0),
  history: jsonb("history").notNull().default([]),
}, table => [primaryKey({ columns: [table.source, table.sourceId] })]);
export const insertGtOnboardingSchema = createInsertSchema(gtOnboardingTable);
export type GtOnboarding = typeof gtOnboardingTable.$inferSelect;
