import { sql } from "drizzle-orm";
import { boolean, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { gymsTable } from "./gyms";

export const staffTable = pgTable("staff", {
  journeyGymIds: integer("journey_gym_ids").array().notNull().default([]),
  journeyRole: text("journey_role"),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  username: text("username").unique(),
  whatsappMobile: text("whatsapp_mobile"),
  // Nullable for legacy staff until an admin explicitly classifies them.
  staffCategory: text("staff_category"),
  employeeCode: text("employee_code"),
  incentiveRatePct: integer("incentive_rate_pct"),
  gymId: integer("gym_id").references(() => gymsTable.id, {
    onDelete: "restrict",
  }),
  yoactivStaffId: text("yoactiv_staff_id").unique(),
  passwordHash: text("password_hash").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  permissions: text("permissions")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}, (t) => [
  uniqueIndex("staff_employee_code_unique")
    .on(t.employeeCode)
    .where(sql`${t.employeeCode} IS NOT NULL`),
  uniqueIndex("staff_whatsapp_mobile_unique")
    .on(t.whatsappMobile)
    .where(sql`${t.whatsappMobile} IS NOT NULL AND ${t.whatsappMobile} <> ''`),
]);
