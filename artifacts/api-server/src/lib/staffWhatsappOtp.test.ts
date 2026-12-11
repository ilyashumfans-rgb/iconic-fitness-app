import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { keyedHash, OtpError } from "./whatsappOtp";
import { StaffWhatsappOtpService } from "./staffWhatsappOtp";

const testSecret = "staff-otp-test-secret-with-enough-entropy";

test(
  "staff WhatsApp OTP is isolated, rate-limited, single-use, and bound to exactly one active staff match",
  { skip: !process.env.DATABASE_URL || process.env.NODE_ENV !== "development" },
  async (t) => {
    const schema = `staff_otp_test_${randomUUID().replaceAll("-", "")}`;
    const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      options: `-c search_path=${schema}`,
      max: 8,
    });
    const activeStaff = new Map<string, number>([
      ["919876543210", 41],
      ["919876543211", 42],
    ]);
    const sent = new Map<string, string>();
    const service = new StaffWhatsappOtpService({
      pool,
      secret: testSecret,
      send: async (phone, code) => {
        sent.set(phone, code);
      },
      findStaffId: async (phone) => activeStaff.get(phone) ?? null,
    });

    try {
      await pool.query(`
        CREATE TABLE whatsapp_otp_budgets(
          key text PRIMARY KEY,
          window_start timestamptz NOT NULL,
          count integer NOT NULL,
          last_sent_at timestamptz NOT NULL
        );
        CREATE TABLE staff_whatsapp_otp_challenges(
          id uuid PRIMARY KEY,
          phone text NOT NULL,
          staff_id integer,
          code_hash text NOT NULL,
          state text NOT NULL,
          attempts integer NOT NULL DEFAULT 0,
          created_at timestamptz NOT NULL DEFAULT now(),
          expires_at timestamptz NOT NULL
        );
      `);

      await t.test("valid code returns only the matched staff identity once", async () => {
        await pool.query("TRUNCATE staff_whatsapp_otp_challenges, whatsapp_otp_budgets");
        const requested = await service.request("9876543210", randomUUID());
        assert.equal(requested.message, "Check WhatsApp for your staff sign-in code.");
        assert.equal(sent.get("919876543210")?.length, 6);
        assert.deepEqual(
          await service.verify(requested.challengeId, sent.get("919876543210")!),
          { phone: "919876543210", staffId: 41 },
        );
        await assert.rejects(
          service.verify(requested.challengeId, sent.get("919876543210")!),
          (error: unknown) => error instanceof OtpError && error.status === 401,
        );
      });

      await t.test("unmatched numbers receive no code and create no challenge", async () => {
        await pool.query("TRUNCATE staff_whatsapp_otp_challenges, whatsapp_otp_budgets");
        const sendCount = sent.size;
        for (const mobile of ["9876543219", "9876543218", "9876543217"]) {
          await assert.rejects(
            service.request(mobile, randomUUID()),
            (error: unknown) =>
              error instanceof OtpError &&
              error.status === 403 &&
              error.message === "You are not staff.",
          );
        }
        assert.equal(sent.size, sendCount);
        const stored = await pool.query(
          "SELECT count(*)::int AS count FROM staff_whatsapp_otp_challenges",
        );
        assert.equal(stored.rows[0]?.count, 0);
      });

      await t.test("wrong codes count toward the five-attempt limit", async () => {
        await pool.query("TRUNCATE staff_whatsapp_otp_challenges, whatsapp_otp_budgets");
        const requested = await service.request("9876543211", randomUUID());
        const validCode = sent.get("919876543211")!;
        const wrongCode = validCode === "000000" ? "000001" : "000000";
        for (let index = 0; index < 5; index++) {
          await assert.rejects(
            service.verify(requested.challengeId, wrongCode),
            (error: unknown) => error instanceof OtpError && error.status === 401,
          );
        }
        await assert.rejects(
          service.verify(requested.challengeId, validCode),
          (error: unknown) => error instanceof OtpError && error.status === 401,
        );
      });

      await t.test("phone cooldown rejects repeated sends", async () => {
        await pool.query("TRUNCATE staff_whatsapp_otp_challenges, whatsapp_otp_budgets");
        const requested = await service.request("9876543210", randomUUID());
        const firstCode = sent.get("919876543210")!;
        await assert.rejects(
          service.request("9876543210", randomUUID()),
          (error: unknown) => error instanceof OtpError && error.status === 429,
        );
        assert.equal(sent.get("919876543210")?.length, 6);
        await pool.query(
          "UPDATE whatsapp_otp_budgets SET last_sent_at=now()-interval '61 seconds' WHERE key=$1",
          [
            `staff-phone:${keyedHash(
              testSecret,
              "staff:phone",
              "919876543210",
            )}`,
          ],
        );
        const next = await service.request("9876543210", randomUUID());
        const secondCode = sent.get("919876543210")!;
        await assert.rejects(
          service.verify(requested.challengeId, firstCode),
          (error: unknown) => error instanceof OtpError && error.status === 401,
        );
        assert.deepEqual(await service.verify(next.challengeId, secondCode), {
          phone: "919876543210",
          staffId: 41,
        });
      });

      await t.test("expired challenges and invalid phone input fail closed", async () => {
        await pool.query("TRUNCATE staff_whatsapp_otp_challenges, whatsapp_otp_budgets");
        const requested = await service.request("9876543211", randomUUID());
        await pool.query(
          "UPDATE staff_whatsapp_otp_challenges SET expires_at=now()-interval '1 second' WHERE id=$1",
          [requested.challengeId],
        );
        await assert.rejects(
          service.verify(requested.challengeId, sent.get("919876543211")!),
          (error: unknown) => error instanceof OtpError && error.status === 401,
        );
        await assert.rejects(
          service.request("+449876543210", randomUUID()),
          (error: unknown) => error instanceof OtpError && error.status === 400,
        );
      });
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      await admin.end();
    }
  },
);
