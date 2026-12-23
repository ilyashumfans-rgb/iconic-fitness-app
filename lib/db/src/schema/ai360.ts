import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const ai360PilotEventsTable = pgTable(
  "ai360_pilot_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gymId: integer("gym_id").notNull(),
    eventType: text("event_type").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    actorAdminId: integer("actor_admin_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("ai360_pilot_events_gym_check", sql`${table.gymId} IN (15, 20)`),
    uniqueIndex("ai360_pilot_events_gym_event_dedupe_unique")
      .on(table.gymId, table.eventType, table.dedupeKey),
    index("ai360_pilot_events_gym_created_idx").on(table.gymId, table.createdAt),
  ],
);

export const ai360PilotSlotHoldsTable = pgTable(
  "ai360_pilot_slot_holds",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gymId: integer("gym_id").notNull(),
    service: text("service").notNull(),
    slotStart: timestamp("slot_start", { withTimezone: true }).notNull(),
    fixtureId: text("fixture_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("ai360_pilot_slot_holds_gym_check", sql`${table.gymId} IN (15, 20)`),
    check("ai360_pilot_slot_holds_service_check", sql`${table.service} IN ('consultation', 'trial')`),
    uniqueIndex("ai360_pilot_slot_holds_gym_slot_unique").on(table.gymId, table.slotStart),
  ],
);

export const ai360OperationalPilotControlsTable = pgTable(
  "ai360_operational_pilot_controls",
  {
    gymId: integer("gym_id").primaryKey(),
    monitoringEnabled: boolean("monitoring_enabled").notNull().default(true),
    outreachEnabled: boolean("outreach_enabled").notNull().default(false),
    emergencyStopped: boolean("emergency_stopped").notNull().default(true),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    updatedByAdminId: integer("updated_by_admin_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
    lastScanAt: timestamp("last_scan_at", { withTimezone: true }),
    lastError: text("last_error").notNull().default(""),
  },
  (table) => [
    check("ai360_operational_controls_gym_check", sql`${table.gymId} IN (15, 20)`),
  ],
);

export const ai360OperationalPilotQueueTable = pgTable(
  "ai360_operational_pilot_queue",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gymId: integer("gym_id").notNull(),
    agentId: text("agent_id").notNull(),
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    eventKey: text("event_key").notNull(),
    status: text("status").notNull().default("blocked"),
    detail: text("detail").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("ai360_operational_queue_gym_check", sql`${table.gymId} IN (15, 20)`),
    check("ai360_operational_queue_agent_check", sql`${table.agentId} IN ('ai_head', 'sales', 'renewal', 'dues', 'telecaller')`),
    check("ai360_operational_queue_status_check", sql`${table.status} IN ('dry_run', 'blocked', 'skipped')`),
    uniqueIndex("ai360_operational_queue_event_unique").on(table.eventKey),
    index("ai360_operational_queue_branch_time_idx").on(table.gymId, table.createdAt),
  ],
);

export const ai360OperationalPilotAuditTable = pgTable(
  "ai360_operational_pilot_audit",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gymId: integer("gym_id").notNull(),
    eventType: text("event_type").notNull(),
    actorType: text("actor_type").notNull(),
    actorAdminId: integer("actor_admin_id"),
    detail: text("detail").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("ai360_operational_audit_gym_check", sql`${table.gymId} IN (15, 20)`),
    index("ai360_operational_audit_branch_time_idx").on(table.gymId, table.createdAt),
  ],
);

export const insertAi360PilotEventSchema = createInsertSchema(ai360PilotEventsTable)
  .omit({ id: true, createdAt: true });
export type InsertAi360PilotEvent = z.infer<typeof insertAi360PilotEventSchema>;
export type Ai360PilotEvent = typeof ai360PilotEventsTable.$inferSelect;

export const insertAi360PilotSlotHoldSchema = createInsertSchema(ai360PilotSlotHoldsTable)
  .omit({ id: true, createdAt: true });
export type InsertAi360PilotSlotHold = z.infer<typeof insertAi360PilotSlotHoldSchema>;
export type Ai360PilotSlotHold = typeof ai360PilotSlotHoldsTable.$inferSelect;
