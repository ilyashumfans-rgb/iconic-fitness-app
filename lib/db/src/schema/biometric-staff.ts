import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { check, index, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { biometricDevicesTable, biometricMappingsTable } from "./biometric-devices";
import { staffTable } from "./staff";

// Staff punches stay separate from member attendance. Rows with no staffId are
// deliberately unassigned punches from a staff-enabled device.
export const biometricStaffEventsTable = pgTable("biometric_staff_events", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").notNull().references(() => biometricDevicesTable.id),
  gymId: integer("gym_id").notNull(),
  deviceCode: text("device_code").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  direction: text("direction").notNull(),
  punchCode: text("punch_code").notNull(),
  verificationMethod: text("verification_method"),
  dedupKey: text("dedup_key").notNull(),
  mappingId: integer("mapping_id").references(() => biometricMappingsTable.id, { onDelete: "restrict" }),
  staffId: integer("staff_id").references(() => staffTable.id, { onDelete: "restrict" }),
  staffName: text("staff_name"),
}, (t) => [
  uniqueIndex("biometric_staff_events_dedup").on(t.dedupKey),
  index("biometric_staff_events_branch_time").on(t.gymId, t.occurredAt),
  index("biometric_staff_events_device_time").on(t.deviceId, t.occurredAt),
  index("biometric_staff_events_unmapped").on(t.deviceId, t.occurredAt).where(sql`${t.staffId} IS NULL`),
  check("biometric_staff_events_identity_check", sql`
    (${t.mappingId} IS NULL AND ${t.staffId} IS NULL AND ${t.staffName} IS NULL)
    OR
    (${t.mappingId} IS NOT NULL AND ${t.staffId} IS NOT NULL AND ${t.staffName} IS NOT NULL)
  `),
]);
export const insertBiometricStaffEventSchema = createInsertSchema(biometricStaffEventsTable).omit({ id: true, receivedAt: true });
export type BiometricStaffEvent = typeof biometricStaffEventsTable.$inferSelect;

// Immutable administrator audit trail. Effective time is distinct from the
// server-recorded action time so backdated corrections remain transparent.
export const biometricStaffMappingAuditTable = pgTable("biometric_staff_mapping_audit", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").notNull().references(() => biometricDevicesTable.id),
  deviceCode: text("device_code").notNull(),
  action: text("action").notNull(),
  actorAdminId: integer("actor_admin_id").notNull(),
  actorAdminName: text("actor_admin_name").notNull(),
  previousStaffId: integer("previous_staff_id"),
  previousStaffName: text("previous_staff_name"),
  newStaffId: integer("new_staff_id"),
  newStaffName: text("new_staff_name"),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("biometric_staff_mapping_audit_device_time").on(t.deviceId, t.recordedAt, t.id),
  check("biometric_staff_mapping_audit_action_check", sql`${t.action} IN ('created', 'changed', 'deactivated')`),
]);
export const insertBiometricStaffMappingAuditSchema = createInsertSchema(biometricStaffMappingAuditTable).omit({ id: true, recordedAt: true });
export type BiometricStaffMappingAudit = typeof biometricStaffMappingAuditTable.$inferSelect;
