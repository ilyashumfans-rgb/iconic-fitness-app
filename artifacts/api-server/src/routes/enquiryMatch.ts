import { Router, type IRouter, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import {
  LookupPartnerMemberAcrossBranchesBody,
  LookupPartnerMemberAcrossBranchesResponse,
  MatchStaffEnquiryByMobileBody,
  MatchStaffEnquiryByMobileResponse,
} from "@workspace/api-zod";
import { ensureMemberBillsTable } from "../lib/memberBills";
import { ensureSalesMemberProfilesTable } from "../lib/salesMemberProfiles";
import { requirePartner, requirePartnerOwner, requirePartnerPerm } from "../lib/partnerAuth";
import { loadStaffOrUnauthorized, requireStaffPermission } from "../lib/staffAuth";
import { fetchYoactivMemberByMobile } from "../lib/yoactiv";

const router: IRouter = Router();

type EnquiryMatchRow = {
  name: string;
  email: string;
  countryCode: string;
  gender: "Male" | "Female" | null;
  locality: string;
  salesRep: string;
};

type PartnerMemberLookupRow = {
  kind: "member" | "enquiry";
  name: string;
  branchName: string;
  followedBy: string;
  gymId: number | null;
  leadId: number | null;
  yoactivBranchId: number | null;
};

async function lookupEnquiryMatch(req: Request, res: Response): Promise<void> {
  const parsed = MatchStaffEnquiryByMobileBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
    return;
  }

  const result = await pool.query<EnquiryMatchRow>(
    `SELECT
       l.name,
       l.email,
       COALESCE(NULLIF(trim(l.partner_enquiry->>'countryCode'), ''), '+91') AS "countryCode",
       CASE lower(trim(l.partner_enquiry->>'gender'))
         WHEN 'male' THEN 'Male'
         WHEN 'female' THEN 'Female'
         ELSE NULL
       END AS gender,
       COALESCE(NULLIF(trim(l.partner_enquiry->>'locality'), ''), '') AS locality,
       COALESCE(
         NULLIF(trim(s.name), ''),
         NULLIF(trim(l.assigned_to), ''),
         NULLIF(trim(l.partner_enquiry->>'assignee'), ''),
         ''
       ) AS "salesRep"
     FROM leads l
     LEFT JOIN staff s ON s.id = l.assigned_staff_id
     WHERE right(regexp_replace(l.phone, '[^0-9]', '', 'g'), 10) = $1
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT 1`,
    [parsed.data.mobile],
  );

  res.json(MatchStaffEnquiryByMobileResponse.parse({ match: result.rows[0] ?? null }));
}

async function lookupPartnerMemberAcrossBranches(
  req: Request,
  res: Response,
): Promise<void> {
  const parsed = LookupPartnerMemberAcrossBranchesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
    return;
  }

  const yoactivLookupPromise = fetchYoactivMemberByMobile(parsed.data.mobile, {
    throwOnError: true,
  })
    .then((profile) => ({ profile, unavailable: false }))
    .catch(() => ({ profile: null, unavailable: true }));
  await Promise.all([ensureMemberBillsTable(), ensureSalesMemberProfilesTable()]);

  const resultPromise = pool.query<PartnerMemberLookupRow>(
    `WITH profile_candidates AS (
       SELECT
         p.gym_id,
         COALESCE(NULLIF(trim(p.profile->>'name'), ''), 'Member') AS name,
         COALESCE(NULLIF(trim(g.name), ''), 'Branch not recorded') AS "branchName",
         COALESCE(
           NULLIF(trim(latest_enquiry.followed_by), ''),
           NULLIF(trim(p.profile->>'salesRep'), ''),
           'Not assigned'
         ) AS "followedBy",
         GREATEST(p.updated_at, COALESCE(latest_enquiry.created_at, p.updated_at)) AS matched_at,
         1 AS source_priority,
         g.yoactiv_branch_id AS "yoactivBranchId"
       FROM sales_member_profiles p
       LEFT JOIN gyms g ON g.id = p.gym_id
       LEFT JOIN LATERAL (
         SELECT
           COALESCE(
             NULLIF(trim(s.name), ''),
             NULLIF(trim(l.assigned_to), ''),
             NULLIF(trim(l.partner_enquiry->>'assignee'), ''),
             ''
           ) AS followed_by,
           l.created_at
         FROM leads l
         LEFT JOIN staff s ON s.id = l.assigned_staff_id
         WHERE l.gym_id = p.gym_id
           AND right(regexp_replace(l.phone, '[^0-9]', '', 'g'), 10) = $1
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT 1
       ) latest_enquiry ON true
       WHERE right(regexp_replace(p.mobile, '[^0-9]', '', 'g'), 10) = $1
     ),
     bill_candidates AS (
       SELECT
         b.gym_id,
         COALESCE(NULLIF(trim(b.member_name), ''), 'Member') AS name,
         COALESCE(NULLIF(trim(g.name), ''), 'Branch not recorded') AS "branchName",
         COALESCE(
           NULLIF(trim(b.sales_rep), ''),
           NULLIF(trim(p.profile->>'salesRep'), ''),
           'Not assigned'
         ) AS "followedBy",
         b.created_at AS matched_at,
         2 AS source_priority,
         g.yoactiv_branch_id AS "yoactivBranchId"
       FROM member_bills b
       JOIN gyms g ON g.id = b.gym_id
       LEFT JOIN sales_member_profiles p
         ON p.gym_id = b.gym_id
         AND right(regexp_replace(p.mobile, '[^0-9]', '', 'g'), 10) = $1
       WHERE right(regexp_replace(b.mobile, '[^0-9]', '', 'g'), 10) = $1
         AND b.paid_inr > 0
     ),
     booking_candidates AS (
       SELECT
         b.gym_id,
         COALESCE(NULLIF(trim(b.member_name), ''), 'Member') AS name,
         COALESCE(NULLIF(trim(g.name), ''), 'Branch not recorded') AS "branchName",
         COALESCE(
           NULLIF(trim(s.name), ''),
           NULLIF(trim(p.profile->>'salesRep'), ''),
           'Not assigned'
         ) AS "followedBy",
         COALESCE(b.paid_at, b.created_at) AS matched_at,
         3 AS source_priority,
         g.yoactiv_branch_id AS "yoactivBranchId"
       FROM package_bookings b
       JOIN gyms g ON g.id = b.gym_id
       LEFT JOIN staff s ON s.id = b.incentive_staff_id
       LEFT JOIN sales_member_profiles p
         ON p.gym_id = b.gym_id
         AND right(regexp_replace(p.mobile, '[^0-9]', '', 'g'), 10) = $1
       WHERE right(regexp_replace(b.mobile, '[^0-9]', '', 'g'), 10) = $1
         AND b.status = 'paid'
     ),
     member_candidates AS (
       SELECT * FROM profile_candidates
       UNION ALL
       SELECT * FROM bill_candidates
       UNION ALL
       SELECT * FROM booking_candidates
     ),
     member_matches AS (
       SELECT
         'member'::text AS kind,
         name,
         "branchName",
         "followedBy",
         matched_at,
         gym_id,
         "yoactivBranchId"
       FROM (
         SELECT *,
           row_number() OVER (
             PARTITION BY gym_id
             ORDER BY matched_at DESC, source_priority
           ) AS match_rank
         FROM member_candidates
       ) ranked_members
       WHERE match_rank = 1
     ),
     ranked_enquiries AS (
       SELECT
         'enquiry'::text AS kind,
         COALESCE(NULLIF(trim(l.name), ''), 'Enquiry') AS name,
         COALESCE(
           NULLIF(trim(g.name), ''),
           NULLIF(trim(l.gym_name), ''),
           'Branch not recorded'
         ) AS "branchName",
         COALESCE(
           NULLIF(trim(s.name), ''),
           NULLIF(trim(l.assigned_to), ''),
           NULLIF(trim(l.partner_enquiry->>'assignee'), ''),
           'Not assigned'
         ) AS "followedBy",
         l.created_at AS matched_at,
         COALESCE(l.gym_id, 0) AS gym_id,
         l.id AS lead_id,
         g.yoactiv_branch_id AS "yoactivBranchId",
         row_number() OVER (
           PARTITION BY COALESCE(l.gym_id, 0)
           ORDER BY l.created_at DESC, l.id DESC
         ) AS match_rank
       FROM leads l
       LEFT JOIN gyms g ON g.id = l.gym_id
       LEFT JOIN staff s ON s.id = l.assigned_staff_id
       WHERE right(regexp_replace(l.phone, '[^0-9]', '', 'g'), 10) = $1
     ),
     enquiry_matches AS (
        SELECT kind, name, "branchName", "followedBy", matched_at, gym_id, "yoactivBranchId", lead_id
       FROM ranked_enquiries
       WHERE match_rank = 1
     )
      SELECT kind, name, "branchName", "followedBy", gym_id AS "gymId", lead_id AS "leadId", "yoactivBranchId"
     FROM (
        SELECT kind, name, "branchName", "followedBy", matched_at, gym_id, "yoactivBranchId", NULL::integer AS lead_id
        FROM member_matches
       UNION ALL
        SELECT kind, name, "branchName", "followedBy", matched_at, gym_id, "yoactivBranchId", lead_id
        FROM enquiry_matches
     ) matches
     ORDER BY matched_at DESC, "branchName", kind
     LIMIT 64`,
    [parsed.data.mobile],
  );

  const [result, yoactivLookup] = await Promise.all([
    resultPromise,
    yoactivLookupPromise,
  ]);
  const yoactivMembershipBranches = new Map<number, string>();
  for (const membership of yoactivLookup.profile?.memberships ?? []) {
    if (!yoactivMembershipBranches.has(membership.branchId)) {
      yoactivMembershipBranches.set(
        membership.branchId,
        membership.branchName.trim(),
      );
    }
  }
  const yoactivBranchIds = new Set(yoactivMembershipBranches.keys());
  const mappedGyms = yoactivBranchIds.size
    ? await pool.query<{ id: number; branchId: number }>(
        `SELECT id, yoactiv_branch_id AS "branchId"
         FROM gyms
         WHERE yoactiv_branch_id = ANY($1::int[])
         ORDER BY id`,
        [[...yoactivBranchIds]],
      )
    : { rows: [] as { id: number; branchId: number }[] };
  const gymIdByYoactivBranch = new Map<number, number>();
  for (const gym of mappedGyms.rows) {
    if (!gymIdByYoactivBranch.has(gym.branchId)) gymIdByYoactivBranch.set(gym.branchId, gym.id);
  }
  const yoactivMemberMatches = [...yoactivMembershipBranches].map(
    ([branchId, externalBranchName]) => {
      const localBranchMatches = result.rows.filter(
        (row) => row.yoactivBranchId === branchId,
      );
      const localMember = localBranchMatches.find((row) => row.kind === "member");
      const localEnquiry = localBranchMatches.find((row) => row.kind === "enquiry");
      const localBranchName = localBranchMatches[0]?.branchName;
      const assignedOwner =
        localBranchMatches.find(
          (row) => row.followedBy && row.followedBy !== "Not assigned",
        )?.followedBy ??
        localMember?.followedBy ??
        localEnquiry?.followedBy ??
        "Not assigned";
      return {
        kind: "member" as const,
        name: yoactivLookup.profile?.name.trim() || localMember?.name || "Member",
        branchName: localBranchName || externalBranchName || "Branch not recorded",
        followedBy: assignedOwner,
        gymId: localMember?.gymId ?? gymIdByYoactivBranch.get(branchId) ?? null,
        leadId: null,
      };
    },
  );
  const localMatches = result.rows
    .filter(
      (row) =>
        row.kind === "enquiry" ||
        row.yoactivBranchId === null ||
        !yoactivBranchIds.has(row.yoactivBranchId),
    )
    .map(({ kind, name, branchName, followedBy, gymId, leadId }) => ({
      kind,
      name,
      branchName,
      followedBy,
      gymId,
      leadId,
    }));

  res.json(
    LookupPartnerMemberAcrossBranchesResponse.parse({
      matches: [...yoactivMemberMatches, ...localMatches].slice(0, 64),
      yoactivLookupUnavailable: yoactivLookup.unavailable,
    }),
  );
}

async function lookupStaffMemberInOwnBranch(
  req: Request,
  res: Response,
): Promise<void> {
  const parsed = LookupPartnerMemberAcrossBranchesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
    return;
  }
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return;
  if (!staff.gymId) {
    res.status(403).json({ error: "An admin must assign a branch first." });
    return;
  }

  const branchResult = await pool.query<{ id: number; name: string; yoactivBranchId: number | null }>(
    `SELECT id, name, yoactiv_branch_id AS "yoactivBranchId"
     FROM gyms
     WHERE id = $1`,
    [staff.gymId],
  );
  const branch = branchResult.rows[0];
  if (!branch) {
    res.status(403).json({ error: "The assigned branch could not be found." });
    return;
  }

  const yoactivLookupPromise = branch.yoactivBranchId
    ? fetchYoactivMemberByMobile(parsed.data.mobile, { throwOnError: true })
        .then((profile) => ({ profile, unavailable: false }))
        .catch(() => ({ profile: null, unavailable: true }))
    : Promise.resolve({ profile: null, unavailable: true });
  await Promise.all([ensureMemberBillsTable(), ensureSalesMemberProfilesTable()]);

  const resultPromise = pool.query<PartnerMemberLookupRow>(
    `WITH candidates AS (
       SELECT
         'member'::text AS kind,
         COALESCE(NULLIF(trim(p.profile->>'name'), ''), 'Member') AS name,
         COALESCE(NULLIF(trim(p.profile->>'salesRep'), ''), 'Not assigned') AS "followedBy",
         p.updated_at AS matched_at,
         1 AS source_priority,
         NULL::integer AS lead_id
       FROM sales_member_profiles p
       WHERE p.gym_id = $2
         AND right(regexp_replace(p.mobile, '[^0-9]', '', 'g'), 10) = $1
       UNION ALL
       SELECT
         'member'::text,
         COALESCE(NULLIF(trim(b.member_name), ''), 'Member'),
         COALESCE(NULLIF(trim(b.sales_rep), ''), 'Not assigned'),
         b.created_at,
         2,
         NULL::integer
       FROM member_bills b
       WHERE b.gym_id = $2
         AND b.paid_inr > 0
         AND right(regexp_replace(b.mobile, '[^0-9]', '', 'g'), 10) = $1
       UNION ALL
       SELECT
         'member'::text,
         COALESCE(NULLIF(trim(b.member_name), ''), 'Member'),
         COALESCE(NULLIF(trim(s.name), ''), 'Not assigned'),
         COALESCE(b.paid_at, b.created_at),
         3,
         NULL::integer
       FROM package_bookings b
       LEFT JOIN staff s ON s.id = b.incentive_staff_id
       WHERE b.gym_id = $2
         AND b.status = 'paid'
         AND right(regexp_replace(b.mobile, '[^0-9]', '', 'g'), 10) = $1
       UNION ALL
       SELECT
         'enquiry'::text,
         COALESCE(NULLIF(trim(l.name), ''), 'Enquiry'),
         COALESCE(
           NULLIF(trim(s.name), ''),
           NULLIF(trim(l.assigned_to), ''),
           NULLIF(trim(l.partner_enquiry->>'assignee'), ''),
           'Not assigned'
         ),
         l.created_at,
         1,
         l.id
       FROM leads l
       LEFT JOIN staff s ON s.id = l.assigned_staff_id
       WHERE l.gym_id = $2
         AND right(regexp_replace(l.phone, '[^0-9]', '', 'g'), 10) = $1
     ),
     ranked AS (
       SELECT *,
         row_number() OVER (
           PARTITION BY kind
           ORDER BY matched_at DESC, source_priority
         ) AS match_rank
       FROM candidates
     )
     SELECT kind, name, $3::text AS "branchName", "followedBy", $2::integer AS "gymId", lead_id AS "leadId", NULL::integer AS "yoactivBranchId"
     FROM ranked
     WHERE match_rank = 1
     ORDER BY kind`,
    [parsed.data.mobile, branch.id, branch.name],
  );

  const [result, yoactivLookup] = await Promise.all([
    resultPromise,
    yoactivLookupPromise,
  ]);
  const savedMember = result.rows.find((row) => row.kind === "member");
  const enquiry = result.rows.find((row) => row.kind === "enquiry");
  const liveMembership = yoactivLookup.profile?.memberships?.find(
    (membership) => membership.branchId === branch.yoactivBranchId,
  );
  const matches: Array<{ kind: "member" | "enquiry"; name: string; branchName: string; followedBy: string; gymId: number; leadId: number | null }> = [];
  if (liveMembership || savedMember) {
    matches.push({
      kind: "member",
      name: yoactivLookup.profile?.name.trim() || savedMember?.name || "Member",
      branchName: branch.name,
      followedBy: savedMember?.followedBy || "Not assigned",
      gymId: branch.id,
      leadId: null,
    });
  }
  if (enquiry) {
    matches.push({
      kind: "enquiry",
      name: enquiry.name,
      branchName: branch.name,
      followedBy: enquiry.followedBy,
      gymId: branch.id,
      leadId: enquiry.leadId,
    });
  }

  res.json(
    LookupPartnerMemberAcrossBranchesResponse.parse({
      matches,
      yoactivLookupUnavailable: yoactivLookup.unavailable,
    }),
  );
}

router.post(
  "/staff/enquiry-match",
  requireStaffPermission("enquiry.manage"),
  lookupEnquiryMatch,
);

router.post(
  "/partner/enquiry-match",
  requirePartner,
  requirePartnerOwner,
  lookupEnquiryMatch,
);

router.post(
  "/partner/member-lookup",
  requirePartner,
  requirePartnerPerm("members.view"),
  lookupPartnerMemberAcrossBranches,
);

router.post(
  "/staff/member-lookup",
  requireStaffPermission("clients.manage"),
  lookupStaffMemberInOwnBranch,
);

export default router;
