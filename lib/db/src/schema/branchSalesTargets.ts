import { integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

// Monthly branch sales target and incentive rate, configured by an admin.
export const branchSalesTargetsTable = pgTable(
  "branch_sales_targets",
  {
    id: serial("id").primaryKey(),
    gymId: integer("gym_id").notNull(),
    month: text("month").notNull(), // YYYY-MM
    targetInr: integer("target_inr").notNull(),
    incentiveRatePct: integer("incentive_rate_pct").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex("branch_sales_targets_gym_month_unique").on(t.gymId, t.month)],
);
