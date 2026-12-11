import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import {
  bigserial,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const hrEmployeeProfilesTable = pgTable("hr_employee_profiles", {
  staffId: integer("staff_id").primaryKey(),
  department: text("department").notNull().default(""),
  designation: text("designation").notNull().default(""),
  employmentType: text("employment_type").notNull().default("full_time"),
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  address: text("address").notNull().default(""),
  emergencyContactName: text("emergency_contact_name").notNull().default(""),
  emergencyContactPhone: text("emergency_contact_phone").notNull().default(""),
  joiningDate: date("joining_date", { mode: "string" }),
  probationEndDate: date("probation_end_date", { mode: "string" }),
  notes: text("notes").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const hrCandidatesTable = pgTable("hr_candidates", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull(),
  position: text("position").notNull(),
  branchId: integer("branch_id"),
  source: text("source").notNull().default(""),
  stage: text("stage").notNull().default("hr_screening"),
  hrDecision: text("hr_decision").notNull().default("pending"),
  departmentDecision: text("department_decision").notNull().default("pending"),
  cooDecision: text("coo_decision").notNull().default("pending"),
  mdDecision: text("md_decision").notNull().default("pending"),
  cfoBudgetDecision: text("cfo_budget_decision").notNull().default("pending"),
  hrNote: text("hr_note").notNull().default(""),
  departmentNote: text("department_note").notNull().default(""),
  cooNote: text("coo_note").notNull().default(""),
  mdNote: text("md_note").notNull().default(""),
  cfoBudgetNote: text("cfo_budget_note").notNull().default(""),
  departmentInterviewAt: timestamp("department_interview_at", { withTimezone: true }),
  cooInterviewAt: timestamp("coo_interview_at", { withTimezone: true }),
  mdInterviewAt: timestamp("md_interview_at", { withTimezone: true }),
  interviewLocation: text("interview_location").notNull().default("Corporate Office"),
  linkedStaffId: integer("linked_staff_id"),
  expectedSalary: integer("expected_salary"),
  offerStatus: text("offer_status").notNull().default("not_ready"),
  offeredSalary: integer("offered_salary"),
  createdByKind: text("created_by_kind").notNull(),
  createdById: integer("created_by_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("hr_candidates_branch_created_idx").on(table.branchId, table.createdAt),
  index("hr_candidates_stage_idx").on(table.stage, table.cfoBudgetDecision),
  uniqueIndex("hr_candidates_linked_staff_unique")
    .on(table.linkedStaffId)
    .where(sql`${table.linkedStaffId} IS NOT NULL`),
]);

export const hrWorkforceRecordsTable = pgTable("hr_workforce_records", {
  id: serial("id").primaryKey(),
  module: text("module").notNull(),
  employeeId: integer("employee_id").notNull(),
  branchId: integer("branch_id"),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  status: text("status").notNull().default("open"),
  entryDate: date("entry_date", { mode: "string" }),
  amount: integer("amount"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdByKind: text("created_by_kind").notNull(),
  createdById: integer("created_by_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("hr_workforce_records_module_branch_idx").on(table.module, table.branchId, table.createdAt),
  index("hr_workforce_records_employee_idx").on(table.employeeId, table.module, table.createdAt),
]);

export const hrmsAuditLogsTable = pgTable("hrms_audit_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  actorKind: text("actor_kind").notNull(),
  actorId: integer("actor_id").notNull(),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: integer("entity_id").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("hrms_audit_entity_idx").on(table.entityType, table.entityId, table.createdAt),
]);

export const insertHrEmployeeProfileSchema = createInsertSchema(hrEmployeeProfilesTable).omit({
  createdAt: true,
  updatedAt: true,
});
export const insertHrCandidateSchema = createInsertSchema(hrCandidatesTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const insertHrWorkforceRecordSchema = createInsertSchema(hrWorkforceRecordsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const insertHrmsAuditLogSchema = createInsertSchema(hrmsAuditLogsTable).omit({
  id: true,
  createdAt: true,
});

export const hrEmployeeProfileValidationSchema = insertHrEmployeeProfileSchema.extend({
  staffId: z.number().int().positive(),
});
export type HrEmployeeProfile = typeof hrEmployeeProfilesTable.$inferSelect;
export type InsertHrEmployeeProfile = z.infer<typeof hrEmployeeProfileValidationSchema>;
export type HrCandidate = typeof hrCandidatesTable.$inferSelect;
export type InsertHrCandidate = z.infer<typeof insertHrCandidateSchema>;
export type HrWorkforceRecord = typeof hrWorkforceRecordsTable.$inferSelect;
export type InsertHrWorkforceRecord = z.infer<typeof insertHrWorkforceRecordSchema>;
export type HrmsAuditLog = typeof hrmsAuditLogsTable.$inferSelect;
export type InsertHrmsAuditLog = z.infer<typeof insertHrmsAuditLogSchema>;
