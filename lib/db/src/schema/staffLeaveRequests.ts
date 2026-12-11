import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const staffLeaveRequestsTable = pgTable(
  "staff_leave_requests",
  {
    id: serial("id").primaryKey(),
    staffId: integer("staff_id").notNull(),
    staffName: text("staff_name").notNull(),
    staffCategory: text("staff_category"),
    gymId: integer("gym_id"),
    gymName: text("gym_name"),
    leaveDate: date("leave_date", { mode: "string" }).notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("pending"),
    reviewerNote: text("reviewer_note"),
    reviewedByAdminId: integer("reviewed_by_admin_id"),
    reviewedByStaffId: integer("reviewed_by_staff_id"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "staff_leave_requests_status_check",
      sql`${table.status} IN ('pending', 'approved', 'rejected')`,
    ),
    uniqueIndex("staff_leave_requests_active_day_unique")
      .on(table.staffId, table.leaveDate)
      .where(sql`${table.status} IN ('pending', 'approved')`),
    index("staff_leave_requests_status_date_idx").on(
      table.status,
      table.leaveDate,
      table.createdAt,
    ),
    index("staff_leave_requests_staff_date_idx").on(
      table.staffId,
      table.leaveDate,
    ),
  ],
);

export type StaffLeaveRequest = typeof staffLeaveRequestsTable.$inferSelect;
