import assert from "node:assert/strict";
import test from "node:test";
import { pool } from "@workspace/db";
import { ensureBillRecipientProfile } from "./salesMemberProfiles";

test("direct CRM bill delivery records default preferences without overwriting saved choices", async () => {
  const client = await pool.connect();
  const originalQuery = pool.query.bind(pool);
  await client.query("BEGIN");
  (pool as any).query = client.query.bind(client);
  try {
    await client.query(`
      CREATE TEMP TABLE sales_member_profiles(
        id serial PRIMARY KEY,gym_id integer,mobile text,profile jsonb,
        updated_by_staff_id integer,updated_by_partner_id integer,
        UNIQUE(gym_id,mobile)
      ) ON COMMIT DROP;
      CREATE TEMP TABLE gyms(id integer,yoactiv_branch_id integer) ON COMMIT DROP;
      CREATE TEMP TABLE branch_member_directory(branch_id integer,mobile text,email text) ON COMMIT DROP;
      CREATE TEMP TABLE package_bookings(gym_id integer,mobile text,email text) ON COMMIT DROP;
      INSERT INTO gyms VALUES(3,103),(4,104);
      INSERT INTO branch_member_directory VALUES(104,'9000000001','other-branch@example.test'),
        (103,'+91 9000000002','directory@example.test');
      INSERT INTO package_bookings VALUES(3,'+91 9000000001','online@example.test');
    `);
    await ensureBillRecipientProfile({gymId:3,mobile:"9000000001",name:"CRM Member",partnerId:8});
    const first = (await client.query("SELECT * FROM sales_member_profiles WHERE gym_id=3 AND mobile='9000000001'")).rows[0];
    assert.equal(first.profile.email,"online@example.test", "use the existing same-branch booking email");
    assert.equal(first.profile.whatsapp,true);
    assert.equal(first.profile.mail,true);
    assert.equal(first.updated_by_partner_id,8);
    assert.equal(first.profile.name,"CRM Member");

    await ensureBillRecipientProfile({gymId:3,mobile:"9000000002",name:"Directory Member",staffId:9});
    const directory = (await client.query("SELECT * FROM sales_member_profiles WHERE mobile='9000000002'")).rows[0];
    assert.equal(directory.profile.email,"directory@example.test");
    assert.equal(directory.updated_by_staff_id,9);

    await client.query(`UPDATE sales_member_profiles SET profile=profile||'{"whatsapp":false,"mail":false,"email":"saved@example.test"}'
      WHERE gym_id=3 AND mobile='9000000001'`);
    await ensureBillRecipientProfile({gymId:3,mobile:"9000000001",name:"Do not overwrite",staffId:99});
    const saved = (await client.query("SELECT * FROM sales_member_profiles WHERE mobile='9000000001'")).rows[0];
    assert.equal(saved.profile.whatsapp,false);
    assert.equal(saved.profile.mail,false);
    assert.equal(saved.profile.email,"saved@example.test");
    assert.equal(saved.profile.name,"CRM Member");
    assert.equal(saved.updated_by_partner_id,8);

    await client.query(`INSERT INTO package_bookings VALUES
      (3,'9000000003','first@example.test'),(3,'9000000003','second@example.test')`);
    await ensureBillRecipientProfile({gymId:3,mobile:"9000000003",name:"Ambiguous Contact",staffId:9});
    const ambiguous = (await client.query("SELECT profile FROM sales_member_profiles WHERE mobile='9000000003'")).rows[0];
    assert.equal(ambiguous.profile.email,"", "never guess between different email recipients");
  } finally {
    (pool as any).query = originalQuery;
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
