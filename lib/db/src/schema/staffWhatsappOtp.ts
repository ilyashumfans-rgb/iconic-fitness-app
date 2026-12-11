import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const staffWhatsappOtpChallengesTable = pgTable(
  "staff_whatsapp_otp_challenges",
  {
    id: uuid("id").primaryKey(),
    phone: text("phone").notNull(),
    staffId: integer("staff_id"),
    codeHash: text("code_hash").notNull(),
    state: text("state").notNull(),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("staff_whatsapp_otp_phone_created_idx").on(
      table.phone,
      table.createdAt,
    ),
  ],
);
