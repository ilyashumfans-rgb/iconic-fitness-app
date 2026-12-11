import { pool } from "@workspace/db";

/**
 * Unified "payment collections" list: paid online membership purchases
 * (package_bookings) plus paid desk bills (member_bills), each with a Finance
 * approval status. Finance approval is recorded in `sales_collection_approvals`
 * (no row = pending). Branch scoping is always applied by the caller's gym.
 */
export type CollectionKind = "booking" | "bill";
export type FinanceStatus = "pending" | "approved";
export type PaymentCollection = {
  kind: CollectionKind;
  id: number;
  memberName: string;
  mobile: string;
  branchName: string;
  packageName: string;
  paymentModes: string[];
  amountInr: number;
  paidAt: string;
  salesExecutive: string;
  incentiveInr: number | null;
  financeStatus: FinanceStatus;
  approvedBy: string | null;
  approvedAt: string | null;
};

let schemaPromise: Promise<void> | null = null;
export function ensureCollectionApprovalsSchema(): Promise<void> {
  schemaPromise ??= pool.query(`CREATE TABLE IF NOT EXISTS sales_collection_approvals (
      kind text NOT NULL,
      ref_id integer NOT NULL,
      gym_id integer NOT NULL,
      status text NOT NULL DEFAULT 'approved',
      decided_by_staff_id integer,
      decided_by_name text NOT NULL DEFAULT '',
      decided_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (kind, ref_id)
    )`).then(() => undefined).catch((error) => { schemaPromise = null; throw error; });
  return schemaPromise;
}

const COLLECTIONS_SQL = `
WITH rows AS (
  SELECT 'booking'::text AS kind, b.id, b.member_name, b.mobile, b.gym_id,
         b.package_name, b.amount_inr::float8 AS amount, b.paid_at AS paid_at,
         CASE WHEN b.airpay_txn_id IS NOT NULL THEN ARRAY['Airpay'] ELSE ARRAY['Online'] END AS modes,
         COALESCE(b.incentive_staff_id, b.enrolled_by_staff_id) AS exec_id, ''::text AS exec_text,
         b.enrolled_by_staff_id AS creator_id
    FROM package_bookings b
   WHERE b.status = 'paid' AND b.paid_at IS NOT NULL AND b.gym_id = $1
     AND ($2::integer IS NULL OR b.enrolled_by_staff_id = $2 OR b.incentive_staff_id = $2)
  UNION ALL
  SELECT 'bill', m.id, m.member_name, m.mobile, m.gym_id,
         COALESCE((SELECT string_agg(i->>'description', ', ') FROM jsonb_array_elements(m.items) i), initcap(m.bill_type)),
         m.paid_inr::float8, m.created_at,
         COALESCE(ARRAY(SELECT DISTINCT p->>'mode' FROM jsonb_array_elements(m.payments) p WHERE COALESCE(p->>'mode','') <> ''), ARRAY[]::text[]),
         m.created_by_staff_id, COALESCE(m.sales_rep, ''), m.created_by_staff_id
    FROM member_bills m
   WHERE m.paid_inr > 0 AND m.gym_id = $1
     AND ($2::integer IS NULL OR m.created_by_staff_id = $2)
)
SELECT r.kind, r.id, r.member_name AS "memberName", COALESCE(r.mobile, '') AS mobile, g.name AS "branchName",
       r.package_name AS "packageName", r.modes AS "paymentModes", r.amount AS "amountInr", r.paid_at AS "paidAt",
       COALESCE(NULLIF(s.name, ''), NULLIF(r.exec_text, ''), '—') AS "salesExecutive",
       s.incentive_rate_pct AS "ratePct",
       COALESCE(a.status, 'pending') AS "financeStatus",
       CASE WHEN a.status = 'approved' THEN a.decided_by_name END AS "approvedBy",
       CASE WHEN a.status = 'approved' THEN a.decided_at END AS "approvedAt"
  FROM rows r
  JOIN gyms g ON g.id = r.gym_id
  LEFT JOIN staff s ON s.id = r.exec_id
  LEFT JOIN sales_collection_approvals a ON a.kind = r.kind AND a.ref_id = r.id
 WHERE ($3::text IS NULL OR COALESCE(a.status, 'pending') = $3)
 ORDER BY r.paid_at DESC, r.id DESC
 LIMIT $4`;

export async function listPaymentCollections(opts: {
  gymId: number;
  /** Only rows this staff member sold (Sales 360). Null = whole branch (Finance). */
  staffId: number | null;
  status?: FinanceStatus | null;
  limit: number;
  /** Hide incentive amounts when the viewer may not see incentives. */
  showIncentive: boolean;
}): Promise<PaymentCollection[]> {
  await ensureCollectionApprovalsSchema();
  const { rows } = await pool.query(COLLECTIONS_SQL, [opts.gymId, opts.staffId, opts.status ?? null, opts.limit]);
  return rows.map((row) => {
    const amountInr = Math.round(Number(row.amountInr) || 0);
    const rate = row.ratePct === null || row.ratePct === undefined ? null : Number(row.ratePct);
    return {
      kind: row.kind,
      id: row.id,
      memberName: row.memberName,
      mobile: row.mobile,
      branchName: row.branchName,
      packageName: row.packageName,
      paymentModes: Array.isArray(row.paymentModes) ? row.paymentModes : [],
      amountInr,
      paidAt: new Date(row.paidAt).toISOString(),
      salesExecutive: row.salesExecutive,
      incentiveInr: opts.showIncentive && rate !== null ? Math.round((amountInr * rate) / 100) : null,
      financeStatus: row.financeStatus === "approved" ? "approved" : "pending",
      approvedBy: row.approvedBy ?? null,
      approvedAt: row.approvedAt ? new Date(row.approvedAt).toISOString() : null,
    };
  });
}

/** Finance decision for one collection in the given branch. Returns false when not found. */
export async function setCollectionFinanceStatus(input: {
  gymId: number;
  kind: CollectionKind;
  id: number;
  status: FinanceStatus;
  staffId: number;
  staffName: string;
}): Promise<boolean> {
  await ensureCollectionApprovalsSchema();
  const exists = input.kind === "booking"
    ? await pool.query(`SELECT 1 FROM package_bookings WHERE id=$1 AND gym_id=$2 AND status='paid'`, [input.id, input.gymId])
    : await pool.query(`SELECT 1 FROM member_bills WHERE id=$1 AND gym_id=$2 AND paid_inr > 0`, [input.id, input.gymId]);
  if (!exists.rowCount) return false;
  await pool.query(`INSERT INTO sales_collection_approvals (kind, ref_id, gym_id, status, decided_by_staff_id, decided_by_name, decided_at)
    VALUES ($1,$2,$3,$4,$5,$6,now())
    ON CONFLICT (kind, ref_id) DO UPDATE SET status=EXCLUDED.status, decided_by_staff_id=EXCLUDED.decided_by_staff_id,
      decided_by_name=EXCLUDED.decided_by_name, decided_at=now()`,
  [input.kind, input.id, input.gymId, input.status, input.staffId, input.staffName]);
  return true;
}
