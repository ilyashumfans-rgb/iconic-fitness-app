import { integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

// Admin-managed monthly sales goal for one staff member.
export const staffSalesTargetsTable = pgTable(
  "staff_sales_targets",
  {
    id: serial("id").primaryKey(),
    staffId: integer("staff_id").notNull(),
    month: text("month").notNull(), // YYYY-MM
    targetInr: integer("target_inr").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex("staff_sales_targets_staff_month_unique").on(t.staffId, t.month)],
);
