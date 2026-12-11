import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const branchMemberDirectoryTable = pgTable(
  "branch_member_directory",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    branchId: integer("branch_id").notNull(),
    memberId: bigint("member_id", { mode: "number" }).notNull(),
    name: text("name").notNull().default(""),
    mobile: text("mobile").notNull().default(""),
    normalizedMobile: text("normalized_mobile").notNull().default(""),
    email: text("email").notNull().default(""),
    status: text("status").notNull().default("Unknown"),
    photoUrl: text("photo_url"),
    memberships: jsonb("memberships").notNull().default([]),
    source: text("source").notNull().default("yoactiv"),
    lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("branch_member_directory_branch_member_unique").on(
      table.branchId,
      table.memberId,
    ),
    index("branch_member_directory_branch_name_idx").on(
      table.branchId,
      sql`lower(${table.name})`,
    ),
    index("branch_member_directory_branch_mobile_idx").on(
      table.branchId,
      table.normalizedMobile,
    ),
  ],
);
