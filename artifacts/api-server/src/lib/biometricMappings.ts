import { sql } from "drizzle-orm";
import { z } from "zod";
import { usersTable, type BiometricMapping } from "@workspace/db";

// Same explicit local branch associations used by member journeys. No phone,
// name, external ID or enrolment-code equality grants membership in a branch.
export function biometricMemberScope(gymId: number) {
  return sql`EXISTS (
    SELECT 1 FROM (
      SELECT user_id, gym_id FROM member_journeys
      UNION SELECT user_id, gym_id FROM member_journey_branch_links
      UNION SELECT user_id, gym_id FROM pt_programs WHERE user_id IS NOT NULL
      UNION SELECT user_id, gym_id FROM trainer_bookings WHERE status='paid'
      UNION SELECT user_id, gym_id FROM package_bookings WHERE status='paid'
    ) a WHERE a.user_id=${usersTable.id} AND a.gym_id=${gymId}
  )`;
}
export const enrolmentCode = z.string().min(1).max(64).regex(/^[^\u0000-\u001f\u007f]+$/).refine(v => v.trim().length > 0);
export const mappingInput = z.object({
  memberCode: enrolmentCode,
  userId: z.number().int().positive().max(2147483647).nullable(),
  expectedMappingId: z.number().int().positive().max(2147483647).nullable(),
}).strict();

export const staffMappingInput = z.object({
  deviceCode: enrolmentCode,
  staffId: z.number().int().positive().max(2147483647).nullable(),
  expectedMappingId: z.number().int().positive().max(2147483647).nullable(),
  effectiveAt: z.coerce.date().refine(value => Number.isFinite(value.getTime()), "Enter a valid effective time."),
}).strict();

export function matchBiometricIdentity(mappings: BiometricMapping[], deviceId: number, gymId: number, code: string, occurredAt: Date) {
  const matches = mappings.filter(m => m.deviceId === deviceId && m.gymId === gymId && m.memberCode === code
    && m.validFrom <= occurredAt && (!m.validTo || occurredAt < m.validTo));
  // Ambiguity fails closed; never select an arbitrary identity.
  const m = matches.length === 1 ? matches[0] : undefined;
  return {
    mappingId: m?.id ?? null,
    identityType: m?.identityType ?? null,
    matchedUserId: m?.userId ?? null,
    matchedMemberName: m?.memberName ?? null,
    matchedMemberReference: m?.memberReference ?? null,
    matchedStaffId: m?.staffId ?? null,
    matchedStaffName: m?.staffName ?? null,
  };
}
