import {
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { staffTable } from "./staff";

export const leadsTable = pgTable(
  "leads",
  {
    id: serial("id").primaryKey(),
    partnerEnquiry: jsonb("partner_enquiry").$type<{
      requestId: string;
      countryCode: string;
      gender: "male" | "female";
      locality: string;
      enquiryDate: string;
      serviceName: string;
      enquiryType: string;
      trialType: "none" | "appointment" | "class" | "session";
      assignee: string | null;
      followUpAt: string | null;
      callTag: "cold" | "warm" | "hot" | null;
    }>(),
    kind: text("kind").notNull().default("class"),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email").notNull().default(""),
    city: text("city").notNull().default(""),
    classId: integer("class_id"),
    gymId: integer("gym_id"),
    planId: integer("plan_id"),
    className: text("class_name").notNull().default(""),
    gymName: text("gym_name").notNull().default(""),
    planName: text("plan_name").notNull().default(""),
    planPriceInr: integer("plan_price_inr").notNull().default(0),
    preferredDate: text("preferred_date").notNull().default(""),
    preferredTime: text("preferred_time").notNull().default(""),
    message: text("message").notNull().default(""),
    source: text("source").notNull().default("web"),
    status: text("status").notNull().default("new"),
    assignedTo: text("assigned_to").notNull().default(""),
    assignedStaffId: integer("assigned_staff_id").references(
      () => staffTable.id,
      { onDelete: "restrict" },
    ),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Admin/partner lead lists sort by newest and filter by branch (gym).
    index("leads_created_at_idx").on(t.createdAt),
    index("leads_gym_id_idx").on(t.gymId),
    index("leads_assigned_staff_id_idx").on(t.assignedStaffId),
    index("leads_assigned_at_idx").on(t.assignedAt),
    uniqueIndex("leads_partner_enquiry_request_idx")
      .on(sql`(${t.partnerEnquiry}->>'requestId')`)
      .where(sql`${t.partnerEnquiry} IS NOT NULL`),
  ],
);

export const leadAssignmentEventsTable = pgTable(
  "lead_assignment_events",
  {
    id: serial("id").primaryKey(),
    leadId: integer("lead_id")
      .notNull()
      .references(() => leadsTable.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    fromAssigneeType: text("from_assignee_type"),
    fromAssigneeId: integer("from_assignee_id"),
    fromAssigneeName: text("from_assignee_name"),
    toAssigneeType: text("to_assignee_type"),
    toAssigneeId: integer("to_assignee_id"),
    toAssigneeName: text("to_assignee_name"),
    actorType: text("actor_type").notNull(),
    actorId: integer("actor_id"),
    actorName: text("actor_name").notNull().default(""),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("lead_assignment_events_lead_time_idx").on(
      t.leadId,
      t.occurredAt,
      t.id,
    ),
  ],
);
