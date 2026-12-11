import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

/**
 * Durable snapshot of YoActiv staff/trainer rosters. Keep the upstream
 * branch/source IDs and staff ID so trainer identity never depends on names.
 * Historical rows are retained when a person disappears upstream.
 */
export const yoactivTrainerDirectoryTable = pgTable(
  "yoactiv_trainer_directory",
  {
    id: serial("id").primaryKey(),
    gymId: integer("gym_id").notNull(),
    branchId: integer("branch_id").notNull(),
    sourceBranchId: integer("source_branch_id").notNull(),
    yoactivTrainerId: text("yoactiv_trainer_id").notNull(),
    name: text("name").notNull(),
    mobile: text("mobile").notNull().default(""),
    role: text("role").notNull().default("trainer"),
    isCurrent: boolean("is_current").notNull().default(true),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("yoactiv_trainer_directory_source_identity_uq").on(
      t.gymId,
      t.sourceBranchId,
      t.yoactivTrainerId,
    ),
    index("yoactiv_trainer_directory_branch_current_idx").on(
      t.gymId,
      t.isCurrent,
    ),
    index("yoactiv_trainer_directory_stable_id_idx").on(t.yoactivTrainerId),
  ],
);
