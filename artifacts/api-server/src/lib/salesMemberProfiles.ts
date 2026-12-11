import { pool } from "@workspace/db";

let ensurePromise: Promise<void> | null = null;

export async function ensureSalesMemberProfilesTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = pool
      .query(`
        CREATE TABLE IF NOT EXISTS sales_member_profiles (
          id serial PRIMARY KEY,
          gym_id integer NOT NULL,
          mobile text NOT NULL,
          profile jsonb NOT NULL,
          updated_by_staff_id integer NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT sales_member_profiles_gym_mobile_unique UNIQUE (gym_id, mobile)
        )
      `)
      .then(() =>
        pool.query(`
          ALTER TABLE sales_member_profiles
            ALTER COLUMN updated_by_staff_id DROP NOT NULL,
            ADD COLUMN IF NOT EXISTS updated_by_partner_id integer
        `),
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        ensurePromise = null;
        throw error;
      });
  }
  await ensurePromise;
}

/**
 * A bill can be saved directly from an imported/online member's CRM page,
 * without going through Add Member. Record the same new-profile preferences
 * on that path before automatic delivery, without changing existing choices.
 */
export async function ensureBillRecipientProfile(input: {
  gymId: number;
  mobile: string;
  name: string;
  staffId?: number | null;
  partnerId?: number | null;
}): Promise<void> {
  await ensureSalesMemberProfilesTable();
  await pool.query(
    `INSERT INTO sales_member_profiles
      (gym_id,mobile,profile,updated_by_staff_id,updated_by_partner_id)
     SELECT $1,$2,jsonb_build_object(
       'name',$3::text,'mobile',$2::text,'countryCode','+91',
       'email',COALESCE((
         SELECT min(lower(trim(contact.email))) FROM (
           SELECT d.email FROM branch_member_directory d
             JOIN gyms g ON g.yoactiv_branch_id=d.branch_id
             WHERE g.id=$1 AND right(regexp_replace(d.mobile,'[^0-9]','','g'),10)=$2
           UNION ALL
           SELECT b.email FROM package_bookings b
             WHERE b.gym_id=$1 AND right(regexp_replace(b.mobile,'[^0-9]','','g'),10)=$2
         ) contact WHERE NULLIF(trim(contact.email),'') IS NOT NULL
         HAVING count(DISTINCT lower(trim(contact.email)))=1
       ),''),
       'sms',true,'mail',true,'pushNotification',true,'whatsapp',true
     ),$4,$5
     ON CONFLICT (gym_id,mobile) DO NOTHING`,
    [input.gymId,input.mobile,input.name,input.staffId ?? null,input.partnerId ?? null],
  );
}
