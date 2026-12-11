import { randomInt, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  codeMatches,
  keyedHash,
  normalizeOtpPhone,
  OtpError,
  sendWhatsappOtp,
} from "./whatsappOtp";

export type StaffWhatsappOtpDependencies = {
  pool: Pool;
  secret: string;
  send: (phone: string, code: string) => Promise<void>;
  findStaffId: (
    normalizedPhone: string,
    client: PoolClient,
  ) => Promise<number | null>;
};

const invalidCode = () =>
  new OtpError(401, "Code is invalid or expired. Please request a new code.");

export class StaffWhatsappOtpService {
  constructor(private readonly deps: StaffWhatsappOtpDependencies) {}

  private hash(scope: string, value: string): string {
    return keyedHash(this.deps.secret, `staff:${scope}`, value);
  }

  private async transaction<T>(
    run: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.deps.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async lock(client: PoolClient, key: string): Promise<void> {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`staff-whatsapp:${key}`],
    );
  }

  async request(mobile: string, ip: string) {
    const phone = normalizeOtpPhone(mobile);
    if (!phone) {
      throw new OtpError(400, "Enter a valid 10-digit Indian mobile number.");
    }

    const challengeId = randomUUID();
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const ipBudgetKey = `staff-ip:${this.hash("ip", ip)}`;
    const phoneBudgetKey = `staff-phone:${this.hash("phone", phone)}`;

    const staffId = await this.transaction(async (client) => {
      const keys = [ipBudgetKey, phoneBudgetKey].sort();
      for (const key of keys) await this.lock(client, key);

      for (const key of keys) {
        const result = await client.query(
          "SELECT *, clock_timestamp() AS now FROM whatsapp_otp_budgets WHERE key=$1 FOR UPDATE",
          [key],
        );
        const budget = result.rows[0];
        const isPhoneBudget = key === phoneBudgetKey;
        const now = budget ? new Date(budget.now).getTime() : Date.now();
        const active =
          budget && now - new Date(budget.window_start).getTime() < 3_600_000;
        if (
          (isPhoneBudget &&
            budget &&
            now - new Date(budget.last_sent_at).getTime() < 60_000) ||
          (active && budget.count >= (isPhoneBudget ? 5 : 20))
        ) {
          throw new OtpError(
            429,
            "Too many code requests. Please wait before trying again.",
          );
        }
        await client.query(
          `INSERT INTO whatsapp_otp_budgets(key,window_start,count,last_sent_at)
           VALUES($1,clock_timestamp(),1,clock_timestamp())
           ON CONFLICT(key) DO UPDATE SET
             window_start=CASE WHEN $2 THEN whatsapp_otp_budgets.window_start ELSE clock_timestamp() END,
             count=CASE WHEN $2 THEN whatsapp_otp_budgets.count+1 ELSE 1 END,
             last_sent_at=clock_timestamp()`,
          [key, Boolean(active)],
        );
      }

      const matchedStaffId = await this.deps.findStaffId(phone, client);
      if (matchedStaffId === null) return null;

      await client.query(
        `UPDATE staff_whatsapp_otp_challenges
         SET state='superseded'
         WHERE phone=$1 AND state IN ('pending','active')`,
        [phone],
      );
      await client.query(
        `INSERT INTO staff_whatsapp_otp_challenges
          (id,phone,staff_id,code_hash,state,expires_at)
         VALUES($1,$2,$3,$4,'pending',clock_timestamp()+interval '10 minutes')`,
        [challengeId, phone, matchedStaffId, this.hash(`code:${challengeId}`, code)],
      );
      return matchedStaffId;
    });

    if (staffId === null) {
      throw new OtpError(403, "You are not staff.");
    }

    try {
      await this.deps.send(phone, code);
    } catch (error) {
      await this.deps.pool.query(
        "UPDATE staff_whatsapp_otp_challenges SET state='failed' WHERE id=$1 AND state='pending'",
        [challengeId],
      );
      throw error instanceof OtpError
        ? error
        : new OtpError(
            502,
            "WhatsApp could not send your code. Please wait a minute and try again.",
          );
    }

    const activated = await this.deps.pool.query(
      `UPDATE staff_whatsapp_otp_challenges
       SET state='active'
       WHERE id=$1 AND state='pending' AND expires_at>clock_timestamp()
       RETURNING id`,
      [challengeId],
    );
    if (!activated.rowCount) {
      throw new OtpError(
        409,
        "A newer code was requested. Please use the latest code.",
      );
    }

    return {
      challengeId,
      expiresInSeconds: 600 as const,
      resendAfterSeconds: 60 as const,
      message: "Check WhatsApp for your staff sign-in code.",
    };
  }

  async verify(
    challengeId: string,
    code: string,
  ): Promise<{ phone: string; staffId: number }> {
    const verified = await this.transaction(async (client) => {
      const lookup = await client.query(
        "SELECT phone FROM staff_whatsapp_otp_challenges WHERE id=$1",
        [challengeId],
      );
      if (!lookup.rows[0]) return null;
      const phone = lookup.rows[0].phone as string;
      await this.lock(client, `phone:${phone}`);
      const result = await client.query(
        `SELECT *,expires_at>clock_timestamp() AS valid
         FROM staff_whatsapp_otp_challenges WHERE id=$1 FOR UPDATE`,
        [challengeId],
      );
      const challenge = result.rows[0];
      if (
        !challenge ||
        challenge.state !== "active" ||
        !challenge.valid ||
        challenge.attempts >= 5
      ) {
        return null;
      }
      if (
        !codeMatches(
          challenge.code_hash as string,
          this.hash(`code:${challengeId}`, code),
        )
      ) {
        await client.query(
          "UPDATE staff_whatsapp_otp_challenges SET attempts=attempts+1 WHERE id=$1",
          [challengeId],
        );
        return null;
      }
      await client.query(
        "UPDATE staff_whatsapp_otp_challenges SET state='consumed' WHERE id=$1",
        [challengeId],
      );
      return {
        phone,
        staffId:
          challenge.staff_id === null ? null : Number(challenge.staff_id),
      };
    });

    if (!verified) throw invalidCode();
    const newer = await this.deps.pool.query(
      `SELECT 1 FROM staff_whatsapp_otp_challenges
       WHERE phone=$1 AND created_at>
         (SELECT created_at FROM staff_whatsapp_otp_challenges WHERE id=$2)
       LIMIT 1`,
      [verified.phone, challengeId],
    );
    if (newer.rowCount || verified.staffId === null) throw invalidCode();
    return { phone: verified.phone, staffId: verified.staffId };
  }
}

export function createStaffWhatsappOtpService(
  findStaffId: StaffWhatsappOtpDependencies["findStaffId"],
  pool: Pool,
): StaffWhatsappOtpService {
  const secret =
    process.env.WHATSAPP_OTP_HASH_SECRET ?? process.env.W4U_API_SECRET;
  if (!secret || secret.length < 16) {
    throw new OtpError(
      503,
      "WhatsApp sign-in is temporarily unavailable.",
    );
  }
  return new StaffWhatsappOtpService({
    pool,
    secret,
    send: sendWhatsappOtp,
    findStaffId,
  });
}
