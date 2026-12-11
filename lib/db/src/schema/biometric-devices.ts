import { boolean, check, date, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import { staffTable } from "./staff";

export const biometricDevicesTable = pgTable("biometric_devices", {
  id: serial("id").primaryKey(),
  serialNumber: text("serial_number").notNull().unique(),
  gymId: integer("gym_id").notNull(),
  name: text("name").notNull(),
  model: text("model").notNull(),
  direction: text("direction").notNull().default("device"),
  importFromDate: date("import_from_date", { mode: "string" }),
  ignoredPunchCount: integer("ignored_punch_count").notNull().default(0),
  earliestIgnoredPunchDate: date("earliest_ignored_punch_date", { mode: "string" }),
  latestIgnoredPunchDate: date("latest_ignored_punch_date", { mode: "string" }),
  staffAttendanceEnabled: boolean("staff_attendance_enabled").notNull().default(false),
  enabled: boolean("enabled").notNull().default(true),
  keyHash: text("key_hash").notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const insertBiometricDeviceSchema = createInsertSchema(biometricDevicesTable).omit({ id: true, createdAt: true });
export type BiometricDevice = typeof biometricDevicesTable.$inferSelect;

export const biometricDeviceCutoffHistoryTable = pgTable("biometric_device_cutoff_history", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").notNull().references(() => biometricDevicesTable.id),
  previousImportFromDate: date("previous_import_from_date", { mode: "string" }),
  importFromDate: date("import_from_date", { mode: "string" }),
  changedByAdminId: integer("changed_by_admin_id").notNull(),
  changedByAdminName: text("changed_by_admin_name").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index("biometric_device_cutoff_history_device_time").on(t.deviceId, t.changedAt, t.id),
]);
export type BiometricDeviceCutoffHistory = typeof biometricDeviceCutoffHistoryTable.$inferSelect;

export const biometricDeviceAllHistoryApprovalsTable = pgTable("biometric_device_all_history_approvals", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").notNull().references(() => biometricDevicesTable.id),
  approvedByAdminId: integer("approved_by_admin_id").notNull(),
  approvedByAdminName: text("approved_by_admin_name").notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("biometric_device_all_history_approvals_device").on(t.deviceId),
  index("biometric_device_all_history_approvals_time").on(t.approvedAt, t.id),
]);
export type BiometricDeviceAllHistoryApproval = typeof biometricDeviceAllHistoryApprovalsTable.$inferSelect;

// Store only stable hashes for cutoff-excluded punches so retries cannot
// inflate a device's ignored count. Raw ignored attendance is not retained.
export const biometricIgnoredPunchesTable = pgTable("biometric_ignored_punches", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").notNull().references(() => biometricDevicesTable.id),
  dedupKey: text("dedup_key").notNull(),
}, t => [
  uniqueIndex("biometric_ignored_punches_dedup").on(t.dedupKey),
  index("biometric_ignored_punches_device").on(t.deviceId),
]);

// Versioned, explicit enrolment links. Never infer identity from equal codes.
export const biometricMappingsTable = pgTable("biometric_mappings", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").notNull().references(() => biometricDevicesTable.id),
  gymId: integer("gym_id").notNull(),
  memberCode: text("member_code").notNull(),
  identityType: text("identity_type").notNull().default("member"),
  userId: integer("user_id"),
  staffId: integer("staff_id").references(() => staffTable.id, { onDelete: "restrict" }),
  memberName: text("member_name"),
  memberReference: text("member_reference"),
  staffName: text("staff_name"),
  validFrom: timestamp("valid_from", { withTimezone: true }).notNull(),
  validTo: timestamp("valid_to", { withTimezone: true }),
  createdBy: integer("created_by").notNull(),
  endedBy: integer("ended_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
}, t => [
  uniqueIndex("biometric_mapping_active").on(t.deviceId, t.memberCode).where(sql`${t.validTo} IS NULL`),
  index("biometric_mapping_lookup").on(t.deviceId, t.memberCode, t.validFrom),
  check("biometric_mapping_identity_check", sql`
    (${t.identityType} = 'member' AND ${t.userId} IS NOT NULL AND ${t.staffId} IS NULL
      AND ${t.memberName} IS NOT NULL AND ${t.memberReference} IS NOT NULL AND ${t.staffName} IS NULL)
    OR
    (${t.identityType} = 'staff' AND ${t.userId} IS NULL AND ${t.staffId} IS NOT NULL
      AND ${t.memberName} IS NULL AND ${t.memberReference} IS NULL AND ${t.staffName} IS NOT NULL)
  `),
]);
export type BiometricMapping = typeof biometricMappingsTable.$inferSelect;

export const biometricEventsTable = pgTable("biometric_events", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").notNull().references(() => biometricDevicesTable.id),
  gymId: integer("gym_id").notNull(),
  memberCode: text("member_code").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  direction: text("direction").notNull(),
  punchCode: text("punch_code").notNull(),
  verificationMethod: text("verification_method"),
  dedupKey: text("dedup_key").notNull(),
  mappingId: integer("mapping_id").references(() => biometricMappingsTable.id),
  matchedUserId: integer("matched_user_id"),
  matchedMemberName: text("matched_member_name"),
  matchedMemberReference: text("matched_member_reference"),
}, t => [
  uniqueIndex("biometric_events_dedup").on(t.dedupKey),
  index("biometric_events_branch_time").on(t.gymId, t.occurredAt),
  index("biometric_events_device_time").on(t.deviceId, t.occurredAt),
]);
export const insertBiometricEventSchema = createInsertSchema(biometricEventsTable).omit({ id: true, receivedAt: true });
export type BiometricEvent = typeof biometricEventsTable.$inferSelect;

// Durable outbound delivery records. Each accepted punch gets one independent
// job per configured destination; the event's stable dedup key is also sent as
// the HTTP idempotency key so a lost response can be retried safely.
export const biometricDeliveryOutboxTable = pgTable("biometric_delivery_outbox", {
  id: serial("id").primaryKey(),
  eventId: integer("event_id").notNull().references(() => biometricEventsTable.id),
  destination: text("destination").notNull(),
  targetUrl: text("target_url").notNull(),
  dedupKey: text("dedup_key").notNull(),
  payload: jsonb("payload").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("biometric_delivery_event_destination").on(t.eventId, t.destination),
  index("biometric_delivery_ready").on(t.status, t.nextAttemptAt, t.id),
]);
export type BiometricDeliveryOutbox = typeof biometricDeliveryOutboxTable.$inferSelect;

// Append-only decisions about possible same-member, same-branch, same-day
// attendance overlaps. These records never modify either attendance source.
export const biometricOverlapReviewsTable = pgTable("biometric_overlap_reviews", {
  id: serial("id").primaryKey(),
  gymId: integer("gym_id").notNull(),
  reviewDate: date("review_date", { mode: "string" }).notNull(),
  userId: integer("user_id").notNull(),
  decision: text("decision").notNull(),
  note: text("note").notNull().default(""),
  reviewedByAdminId: integer("reviewed_by_admin_id").notNull(),
  reviewedByAdminName: text("reviewed_by_admin_name").notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index("biometric_overlap_reviews_candidate_time").on(t.gymId, t.reviewDate, t.userId, t.reviewedAt, t.id),
  check("biometric_overlap_reviews_decision_check", sql`${t.decision} IN ('duplicate', 'separate', 'follow_up')`),
]);
export type BiometricOverlapReview = typeof biometricOverlapReviewsTable.$inferSelect;
