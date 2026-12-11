import { pool } from "@workspace/db";
import type { PoolClient } from "pg";
import { ensureMemberBillsTable } from "./memberBills";
import { ensureSalesMemberProfilesTable } from "./salesMemberProfiles";

type Queryable = Pick<PoolClient, "query">;
export const GT_CATEGORIES = ["general_trainer", "pt_trainer", "self_experts"];
const GT_HANDOFF_CATEGORIES = ["general_trainer", "self_experts"];
export class GtOnboardingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

let schemaPromise: Promise<void> | null = null;
export function ensureGtOnboardingSchema(): Promise<void> {
  if (!schemaPromise) schemaPromise = createGtOnboardingSchema().catch(error => { schemaPromise = null; throw error; });
  return schemaPromise;
}
async function createGtOnboardingSchema() {
  await Promise.all([ensureMemberBillsTable(), ensureSalesMemberProfilesTable()]);
  await pool.query(`CREATE TABLE IF NOT EXISTS gt_onboarding (
    source text NOT NULL, source_id integer NOT NULL, gym_id integer NOT NULL,
    mobile text NOT NULL, user_id integer, trainer_id integer NOT NULL,
    assigned_by text NOT NULL, assigned_at timestamptz NOT NULL DEFAULT now(),
    approved_by text, started_at timestamptz, version integer NOT NULL DEFAULT 1,
    assigned_notified_version integer NOT NULL DEFAULT 0,
    started_notified_version integer NOT NULL DEFAULT 0,
    history jsonb NOT NULL DEFAULT '[]',
    PRIMARY KEY(source,source_id)
  )`);
}

// Every paid membership purchase (new, renewal or upgrade) is listed (user decision 2026-12-09).
// GYMCO member profiles are included only while that member has no paid purchase at the branch,
// unless the profile row already carries a GT/PT assignment.
export const newJoinersSql = `
WITH purchases AS (
  SELECT 'bill'::text source, b.id source_id,b.gym_id,b.mobile,b.member_name,
    COALESCE((SELECT string_agg(i->>'description',', ') FROM jsonb_array_elements(b.items) i),'Membership') package_name,
    b.paid_inr::float8 amount_inr,b.created_at joined_at,NULL::integer user_id,
    NULLIF(b.invoice_date,'')::date membership_date
  FROM member_bills b
  WHERE b.paid_inr>0 AND EXISTS(
    SELECT 1 FROM jsonb_array_elements(b.items) i
    WHERE COALESCE(NULLIF(i->>'serviceName',''),i->>'description','') ~* '(\\mgym\\M|\\mmembership\\M)'
      AND COALESCE(i->>'description','') !~* '(\\mpt\\M|personal[ _-]*train|transfer[ _-]*fee)'
      AND COALESCE((i->>'totalInr')::numeric,0)>0)
  UNION ALL
  SELECT 'booking',b.id,b.gym_id,b.mobile,b.member_name,b.package_name,b.amount_inr::float8,
    COALESCE(b.paid_at,b.created_at),b.user_id,NULLIF(b.start_date,'')::date
  FROM package_bookings b WHERE b.status='paid' AND b.amount_inr>0
), ranked AS (
  SELECT p.*,right(regexp_replace(p.mobile,'[^0-9]','','g'),10) phone
  FROM purchases p
), paid_joiners AS (
  SELECT r.source,r.source_id,r.gym_id,g.name AS gym_name,r.member_name,r.phone,
    r.package_name,r.amount_inr,r.joined_at,a.trainer_id,s.name AS trainer_name,
    s.staff_category AS trainer_category,a.assigned_at,a.started_at,
    COALESCE(a.version,0) AS version,COALESCE(a.user_id,r.user_id) AS user_id,
    (COALESCE(a.user_id,r.user_id) IS NOT NULL) AS member_linked
  FROM ranked r
  JOIN gyms g ON g.id=r.gym_id
  LEFT JOIN gt_onboarding a ON a.source=r.source AND a.source_id=r.source_id
  LEFT JOIN staff s ON s.id=a.trainer_id
  WHERE length(r.phone)=10
), profile_joiners AS (
  SELECT 'profile'::text AS source,p.id::integer AS source_id,p.gym_id,g.name AS gym_name,
    COALESCE(NULLIF(p.profile->>'name',''),'New member') AS member_name,
    right(regexp_replace(p.mobile,'[^0-9]','','g'),10) AS phone,
    COALESCE(
      NULLIF(p.profile #>> '{serviceCard,packageName}',''),
      NULLIF(p.profile #>> '{serviceCard,serviceName}',''),
      'Member profile'
    ) AS package_name,
    CASE
      WHEN COALESCE(p.profile #>> '{serviceCard,amountInr}','') ~ '^[0-9]+([.][0-9]+)?$'
        THEN (p.profile #>> '{serviceCard,amountInr}')::float8
      ELSE 0::float8
    END AS amount_inr,
    p.created_at AS joined_at,a.trainer_id,s.name AS trainer_name,
    s.staff_category AS trainer_category,a.assigned_at,a.started_at,
    COALESCE(a.version,0) AS version,a.user_id,
    (a.user_id IS NOT NULL) AS member_linked
  FROM sales_member_profiles p
  JOIN gyms g ON g.id=p.gym_id
  LEFT JOIN gt_onboarding a ON a.source='profile' AND a.source_id=p.id
  LEFT JOIN staff s ON s.id=a.trainer_id
  WHERE length(right(regexp_replace(p.mobile,'[^0-9]','','g'),10))=10
), candidates AS (
  SELECT * FROM paid_joiners
  UNION ALL
  SELECT * FROM profile_joiners
), ranked_candidates AS (
  SELECT c.*,
    CASE WHEN c.source<>'profile' OR c.trainer_id IS NOT NULL OR NOT EXISTS(
      SELECT 1 FROM paid_joiners pj WHERE pj.gym_id=c.gym_id AND pj.phone=c.phone
    ) THEN 1 ELSE 0 END AS candidate_rank
  FROM candidates c
)
SELECT source,source_id AS "sourceId",gym_id AS "gymId",gym_name AS "gymName",
  member_name AS "memberName",phone AS mobile,package_name AS "packageName",
  amount_inr AS "amountInr",joined_at AS "joinedAt",trainer_id AS "trainerId",
  trainer_name AS "trainerName",trainer_category AS "trainerCategory",
  assigned_at AS "assignedAt",started_at AS "startedAt",version,user_id AS "userId",
  member_linked AS "memberLinked"
FROM ranked_candidates
WHERE candidate_rank=1 AND gym_id=ANY($1::integer[])
ORDER BY joined_at DESC`;

export async function gtOverview(gyms: number[], q: Queryable = pool) {
  const [members, trainers] = await Promise.all([
    q.query(newJoinersSql, [gyms]),
    q.query(`SELECT id,name,gym_id AS "gymId",staff_category AS category FROM staff
      WHERE gym_id=ANY($1::integer[]) AND is_active AND archived_at IS NULL
        AND staff_category=ANY($2::text[]) ORDER BY name`, [gyms, GT_CATEGORIES]),
  ]);
  return {
    members: members.rows.map(({ userId: _userId, ...row }) => ({
      ...row, joinedAt: new Date(row.joinedAt).toISOString(),
      assignedAt: row.assignedAt ? new Date(row.assignedAt).toISOString() : null,
      startedAt: row.startedAt ? new Date(row.startedAt).toISOString() : null,
    })),
    trainers: trainers.rows,
  };
}

async function notify(q: Queryable, row: any, options: { handedOff?: boolean } = {}) {
  const handedOff = options.handedOff ??
    (Array.isArray(row.history) && row.history.some((event: { action?: string; version?: number }) =>
      event.action === "handoff" && event.version === row.version));
  if (!row.user_id) return;
  const trainer = (await q.query("SELECT name,staff_category AS category FROM staff WHERE id=$1", [row.trainer_id])).rows[0];
  const trainerType = trainer.category === "general_trainer"
    ? "General Trainer"
    : trainer.category === "pt_trainer"
      ? "Personal Trainer"
      : "GT/PT trainer";
  if (row.assigned_notified_version < row.version) {
    await q.query(`INSERT INTO notifications(recipient_type,recipient_id,title,body,link,batch_id)
      VALUES('user',$1,$2,$3,'/fitness-journey',$4)`, [
      row.user_id,
      handedOff ? "Your assigned trainer changed" : `Your ${trainerType} is assigned`,
      handedOff
        ? `${trainer.name} is now your assigned ${trainerType}. Your branch transferred your onboarding to this trainer.`
        : `${trainer.name} is your assigned ${trainerType}. Assigned ${new Date(row.assigned_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST. Your branch will confirm when onboarding starts.`,
      `gt:${row.source}:${row.source_id}:${row.version}:${handedOff ? "handoff" : "assigned"}`,
    ]);
    await q.query("UPDATE gt_onboarding SET assigned_notified_version=version WHERE source=$1 AND source_id=$2", [row.source,row.source_id]);
  }
  if (row.started_at && row.started_notified_version < row.version) {
    if (handedOff) {
      await q.query("UPDATE gt_onboarding SET started_notified_version=version WHERE source=$1 AND source_id=$2", [row.source,row.source_id]);
      return;
    }
    await q.query(`INSERT INTO notifications(recipient_type,recipient_id,title,body,link,batch_id)
      VALUES('user',$1,'Your onboarding has started',$2,'/fitness-journey',$3)`, [
      row.user_id, `Your branch approved ${trainer.name} as your assigned ${trainerType}. Onboarding started ${new Date(row.started_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST.`,
      `gt:${row.source}:${row.source_id}:${row.version}:started`,
    ]);
    await q.query("UPDATE gt_onboarding SET started_notified_version=version WHERE source=$1 AND source_id=$2", [row.source,row.source_id]);
  }
}

export async function changeGtAssignment(
  gyms: number[], actor: string,
  input: { source: string; sourceId: number; version: number; trainerId?: number },
  options: { handoffByStaffId?: number; allowInitialAssignment?: boolean } = {},
) {
  const q = await pool.connect();
  try {
    await q.query("BEGIN");
    await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`gt:${input.source}:${input.sourceId}`]);
    const member = (await q.query(newJoinersSql, [gyms])).rows.find(r => r.source === input.source && r.sourceId === input.sourceId);
    if (!member) throw new GtOnboardingError(404, "New joiner not found in your branch.");
    const previous = (await q.query("SELECT * FROM gt_onboarding WHERE source=$1 AND source_id=$2 FOR UPDATE", [input.source,input.sourceId])).rows[0];
    if ((previous?.version ?? 0) !== input.version) throw new GtOnboardingError(409, "Assignment changed. Refresh before continuing.");
    if (input.trainerId !== undefined) {
      const handedOff = Boolean(previous?.started_at);
      if (handedOff && !options.handoffByStaffId) {
        throw new GtOnboardingError(409, "Onboarding has already started. Only its assigned GT/PT can hand it off.");
      }
      if (handedOff && previous.trainer_id !== options.handoffByStaffId) {
        throw new GtOnboardingError(403, "Only the GT/PT currently assigned to this member can hand off an active onboarding.");
      }
      if (!handedOff && options.allowInitialAssignment === false) {
        throw new GtOnboardingError(403, "GT handoff access only applies to onboarding already assigned to you.");
      }
      const targetCategories = handedOff ? GT_HANDOFF_CATEGORIES : GT_CATEGORIES;
      const trainer = (await q.query(`SELECT id FROM staff WHERE id=$1 AND gym_id=$2
        AND is_active AND archived_at IS NULL AND staff_category=ANY($3::text[]) FOR SHARE`,
      [input.trainerId,member.gymId,targetCategories])).rows[0];
      if (!trainer) {
        throw new GtOnboardingError(
          400,
          handedOff
            ? "Select an active GT or GT/PT dashboard user from this member's branch."
            : "Select an active GT or PT from this member's branch.",
        );
      }
      if (previous?.trainer_id === input.trainerId) {
        await q.query("COMMIT");
        return;
      }
      await q.query(`INSERT INTO gt_onboarding(source,source_id,gym_id,mobile,user_id,trainer_id,assigned_by)
        VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(source,source_id) DO UPDATE SET trainer_id=$6,assigned_by=$7,assigned_at=now(),version=gt_onboarding.version+1`,
      [input.source,input.sourceId,member.gymId,member.mobile,member.userId,input.trainerId,actor]);
      await q.query(`UPDATE gt_onboarding SET history=history||jsonb_build_array(jsonb_build_object(
        'action',$4::text,'actor',$3::text,'previousTrainerId',$5::integer,'trainerId',trainer_id,'at',now(),'version',version))
        WHERE source=$1 AND source_id=$2`, [input.source,input.sourceId,actor,handedOff ? "handoff" : "assign",previous?.trainer_id ?? null]);
      await q.query(`INSERT INTO notifications(recipient_type,recipient_id,title,body,link,batch_id)
        VALUES('staff',$1,$2,$3,'/staff-home',$4)`,
      [input.trainerId, handedOff ? "Member handed off to you" : "New member assigned to you",
        handedOff
          ? `${member.memberName} has been reassigned to you at ${member.gymName}. Open your GT/PT workspace to review the assignment.`
          : `${member.memberName} has joined ${member.gymName}. You are their assigned GT. Branch approval will confirm the onboarding start.`,
        `gt:${input.source}:${input.sourceId}:${input.version+1}:${handedOff ? "handoff" : "staff"}`]);
    } else {
      if (!previous) throw new GtOnboardingError(409, "Assign a GT before approval.");
      if (!previous.started_at) {
        const trainer = (await q.query(`SELECT id FROM staff WHERE id=$1 AND gym_id=$2 AND is_active
          AND archived_at IS NULL AND staff_category=ANY($3::text[]) FOR SHARE`,
        [previous.trainer_id,member.gymId,GT_CATEGORIES])).rows[0];
        if (!trainer) throw new GtOnboardingError(409, "The assigned GT is no longer active in this branch. Reassign before approval.");
        await q.query("UPDATE gt_onboarding SET approved_by=$3,started_at=now() WHERE source=$1 AND source_id=$2", [input.source,input.sourceId,actor]);
        await q.query(`UPDATE gt_onboarding SET history=history||jsonb_build_array(jsonb_build_object(
          'action','approve_and_start','actor',$3::text,'trainerId',trainer_id,'at',now(),'version',version))
          WHERE source=$1 AND source_id=$2`, [input.source,input.sourceId,actor]);
      }
    }
    const updated = (await q.query("SELECT * FROM gt_onboarding WHERE source=$1 AND source_id=$2", [input.source,input.sourceId])).rows[0];
    await notify(q, updated, { handedOff: input.trainerId !== undefined && Boolean(previous?.started_at) });
    await q.query("COMMIT");
  } catch (error) {
    await q.query("ROLLBACK");
    throw error;
  } finally { q.release(); }
}

export async function gtOverviewForTrainer(gyms: number[], trainerId: number) {
  const overview = await gtOverview(gyms);
  return {
    ...overview,
    members: overview.members.filter((member) => member.trainerId === trainerId && member.startedAt !== null),
  };
}

/** Link only after the app has confirmed the member's identity AND branch association. */
export async function syncGtMemberNotifications(userId: number) {
  await ensureGtOnboardingSchema();
  const q = await pool.connect();
  try {
    await q.query("BEGIN");
    const rows = await q.query(`SELECT a.* FROM gt_onboarding a
      JOIN users u ON u.id=$1
      WHERE (a.user_id=$1 OR (a.user_id IS NULL
        AND a.mobile=right(regexp_replace(u.mobile,'[^0-9]','','g'),10)
        AND EXISTS(SELECT 1 FROM member_journey_branch_links l WHERE l.user_id=u.id AND l.gym_id=a.gym_id)
        AND (SELECT count(*) FROM users u2 WHERE right(regexp_replace(u2.mobile,'[^0-9]','','g'),10)=a.mobile)=1))
        AND (a.assigned_notified_version<a.version OR (a.started_at IS NOT NULL AND a.started_notified_version<a.version))
      FOR UPDATE OF a`, [userId]);
    for (const row of rows.rows) {
      if (!row.user_id) {
        await q.query("UPDATE gt_onboarding SET user_id=$3 WHERE source=$1 AND source_id=$2 AND user_id IS NULL", [row.source,row.source_id,userId]);
        row.user_id = userId;
      }
      await notify(q, row);
    }
    await q.query("COMMIT");
  } catch (error) { await q.query("ROLLBACK"); throw error; }
  finally { q.release(); }
}
