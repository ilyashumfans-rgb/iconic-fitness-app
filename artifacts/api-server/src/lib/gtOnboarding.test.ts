import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { pool } from "@workspace/db";

test("GT onboarding isolates branches, includes renewals, excludes PT, and sends assignment/start notices once", async () => {
  const q = await pool.connect();
  const symbol = Symbol.for("gtOnboardingDatabaseTest");
  const testPool = {
    query: (sql: string, params?: unknown[]) => q.query(sql.replace("CREATE TABLE IF NOT EXISTS gt_onboarding","CREATE TEMP TABLE IF NOT EXISTS gt_onboarding"),params),
    connect: async () => ({ query: q.query.bind(q), release() {} }),
  };
  (globalThis as any)[symbol] = testPool;
  try {
    await q.query(`CREATE TEMP TABLE gyms(id integer,name text,yoactiv_branch_id integer);
      CREATE TEMP TABLE staff(id integer,name text,gym_id integer,is_active boolean,archived_at timestamptz,staff_category text);
      CREATE TEMP TABLE member_bills(id integer,gym_id integer,mobile text,member_name text,items jsonb,paid_inr numeric,created_at timestamptz,invoice_date text);
      CREATE TEMP TABLE package_bookings(id integer,gym_id integer,mobile text,member_name text,package_name text,amount_inr integer,paid_at timestamptz,created_at timestamptz,user_id integer,start_date text,status text);
      CREATE TEMP TABLE sales_member_profiles(id integer,gym_id integer,mobile text,profile jsonb,created_at timestamptz);
      CREATE TEMP TABLE branch_member_directory(branch_id integer,mobile text,memberships jsonb);
      CREATE TEMP TABLE users(id integer,mobile text);
      CREATE TEMP TABLE member_journey_branch_links(user_id integer,gym_id integer);
      CREATE TEMP TABLE notifications(recipient_type text,recipient_id integer,title text,body text,link text,batch_id text);
      INSERT INTO gyms VALUES(1,'Branch One',101),(2,'Branch Two',102);
      INSERT INTO staff VALUES(10,'Branch One GT',1,true,NULL,'general_trainer'),(11,'Branch Two GT',2,true,NULL,'general_trainer'),
        (12,'Inactive GT',1,false,NULL,'general_trainer'),(13,'Sales',1,true,NULL,'sales_experts'),
        (14,'Branch One PT',1,true,NULL,'pt_trainer'),(15,'Branch One GT/PT',1,true,NULL,'self_experts');
      INSERT INTO users VALUES(50,'9000000001'),(51,'9000000002');
      INSERT INTO member_journey_branch_links VALUES(51,1);
      INSERT INTO package_bookings VALUES(1,1,'9000000001','First Member','Annual',1000,'2026-12-01','2026-12-01',50,'2026-12-01','paid'),
        (2,1,'9000000001','First Member','Renewal',1000,'2026-12-02','2026-12-02',50,'2026-12-02','paid'),
        (3,2,'9000000003','Other Branch','Annual',1000,'2026-12-01','2026-12-01',NULL,'2026-12-01','paid');
      INSERT INTO sales_member_profiles VALUES
        (101,1,'9000000007','{"name":"New Profile Member","serviceCard":{"packageName":"Member profile","amountInr":0}}','2026-12-05'),
        (102,2,'9000000008','{"name":"Other Branch Profile"}','2026-12-05');
      INSERT INTO member_bills VALUES
        (1,1,'9000000002','Desk Member','[{"serviceName":"Gym","description":"Annual","totalInr":1000}]',1000,'2026-12-01','2026-12-01'),
        (2,1,'9000000004','PT Member','[{"serviceName":"PT","description":"PT","totalInr":1000}]',1000,'2026-12-01','2026-12-01'),
        (3,1,'9000000005','Historic Member','[{"serviceName":"Gym","description":"Annual","totalInr":1000}]',1000,'2026-12-01','2026-12-01'),
        (4,1,'9000000006','Service Only','[{"serviceName":"Registration fee","description":"Registration","totalInr":1000}]',1000,'2026-12-01','2026-12-01');
      INSERT INTO branch_member_directory VALUES(101,'9000000005','[{"startDate":"2025-01-01"}]');`);
    const bundle = await build({
      entryPoints: [new URL("./gtOnboarding.ts",import.meta.url).pathname],
      bundle: true, write: false, format: "esm", platform: "node",
      plugins: [{ name: "isolated-temp-database", setup(builder) {
        builder.onResolve({ filter: /^@workspace\/db$|^\.\/memberBills$|^\.\/salesMemberProfiles$/ }, args=>({path:args.path,namespace:"gt-test"}));
        builder.onLoad({filter:/.*/,namespace:"gt-test"},args=>({
          loader:"js",contents: args.path==="@workspace/db"
            ? 'export const pool=globalThis[Symbol.for("gtOnboardingDatabaseTest")];'
            : args.path==="./memberBills"
              ? "export const ensureMemberBillsTable=async()=>{};"
              : "export const ensureSalesMemberProfilesTable=async()=>{};",
        }));
      } }],
    });
    const service = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
    await service.ensureGtOnboardingSchema();
    const overview = await service.gtOverview([1]);
    assert.equal(overview.members.length,5);
    assert.equal(overview.members.some((row: any)=>row.source==="booking" && row.sourceId===2),true);
    assert.deepEqual(overview.trainers.map((row: any)=>row.id),[10,15,14]);
    assert.equal(overview.trainers.find((row: any)=>row.id===14).category,"pt_trainer");
    assert.equal(overview.members.some((row: any)=>row.source==="profile" && row.memberName==="New Profile Member"),true);
    assert.equal(overview.members.some((row: any)=>row.memberName==="Other Branch Profile"),false);
    assert.equal(overview.members.some((row: any)=>row.memberName==="PT Member"),false);
    assert.equal(overview.members.some((row: any)=>row.memberName==="Historic Member"),true);
    const assignment = {source:"booking",sourceId:1,version:0,trainerId:10};
    await assert.rejects(service.changeGtAssignment([2],"staff:22",assignment), /not found/);
    await assert.rejects(service.changeGtAssignment([1],"staff:21",{...assignment,trainerId:11}), /this member's branch/);
    await assert.rejects(service.changeGtAssignment([1],"staff:21",{...assignment,trainerId:12}), /active GT/);
    await assert.rejects(service.changeGtAssignment([1],"staff:21",{...assignment,trainerId:13}), /active GT or PT/);
    await service.changeGtAssignment([1],"staff:21",assignment);
    await service.changeGtAssignment([1],"staff:21",{source:"profile",sourceId:101,version:0,trainerId:14});
    const assignedProfile = (await service.gtOverview([1])).members.find((row: any)=>row.source==="profile");
    assert.equal(assignedProfile.trainerId,14);
    assert.equal(assignedProfile.trainerCategory,"pt_trainer");
    assert.equal((await q.query("SELECT * FROM notifications WHERE recipient_type='user'")).rows.length,1);
    await service.changeGtAssignment([1],"staff:21",{...assignment,version:1});
    await assert.rejects(service.changeGtAssignment([1],"staff:21",assignment), /Assignment changed/);
    await service.changeGtAssignment([1],"staff:22",{source:"booking",sourceId:1,version:1});
    await service.changeGtAssignment([1],"staff:22",{source:"booking",sourceId:1,version:1});
    const notices = (await q.query("SELECT * FROM notifications WHERE recipient_type='user'")).rows;
    assert.equal(notices.length,2);
    assert.match(notices[0].body,/Branch One GT/);
    assert.match(notices[1].body,/Onboarding started/);
    const row = (await q.query("SELECT * FROM gt_onboarding WHERE source='booking'")).rows[0];
    assert.equal(row.history.length,2);
    assert.equal(row.approved_by,"staff:22");
    assert.ok(row.started_at);
    await assert.rejects(service.changeGtAssignment([1],"staff:21",{...assignment,version:1}), /already started/);
    await assert.rejects(
      service.changeGtAssignment([1],"staff:10",{...assignment,version:0,trainerId:14},{handoffByStaffId:10,allowInitialAssignment:false}),
      /Assignment changed/,
    );
    await assert.rejects(
      service.changeGtAssignment([1],"staff:10",{...assignment,version:1,trainerId:14},{handoffByStaffId:10,allowInitialAssignment:false}),
      /GT\/PT dashboard user/,
    );
    const handoff = {source:"booking",sourceId:1,version:1,trainerId:15};
    await service.changeGtAssignment([1],"staff:10",handoff,{handoffByStaffId:10,allowInitialAssignment:false});
    await assert.rejects(
      service.changeGtAssignment([1],"staff:10",{...handoff,version:2,trainerId:10},{handoffByStaffId:10,allowInitialAssignment:false}),
      /currently assigned/,
    );
    assert.equal((await service.gtOverviewForTrainer([1],10)).members.some((member: any)=>member.source==="booking"),false);
    assert.equal((await service.gtOverviewForTrainer([1],15)).members.some((member: any)=>member.source==="booking"),true);
    const afterHandoff = (await q.query("SELECT * FROM gt_onboarding WHERE source='booking'")).rows[0];
    assert.equal(afterHandoff.version,2);
    assert.equal(afterHandoff.history.length,3);
    assert.equal(afterHandoff.history[2].action,"handoff");
    assert.equal(afterHandoff.trainer_id,15);
    assert.equal((await q.query("SELECT * FROM notifications WHERE recipient_type='staff' AND recipient_id=15 AND batch_id='gt:booking:1:2:handoff'")).rows.length,1);
    const afterHandoffNotices = (await q.query("SELECT * FROM notifications WHERE recipient_type='user'")).rows;
    assert.equal(afterHandoffNotices.length,3);
    assert.match(afterHandoffNotices[2].body,/transferred your onboarding/);
    await service.changeGtAssignment([1],"staff:21",{source:"profile",sourceId:101,version:1,trainerId:10});
    await service.changeGtAssignment([1],"staff:22",{source:"profile",sourceId:101,version:2});
    await service.changeGtAssignment(
      [1],"staff:10",{source:"profile",sourceId:101,version:2,trainerId:15},
      {handoffByStaffId:10,allowInitialAssignment:false},
    );
    await q.query("INSERT INTO users VALUES(52,'9000000007')");
    await q.query("INSERT INTO member_journey_branch_links VALUES(52,1)");
    await service.syncGtMemberNotifications(52);
    const linkedHandoffNotices = (await q.query("SELECT * FROM notifications WHERE recipient_type='user' AND recipient_id=52")).rows;
    assert.equal(linkedHandoffNotices.length,1);
    assert.equal(linkedHandoffNotices[0].title,"Your assigned trainer changed");
    await service.changeGtAssignment([1],"staff:21",{source:"bill",sourceId:1,version:0,trainerId:10});
    assert.equal((await q.query("SELECT * FROM notifications WHERE recipient_id=51")).rows.length,0);
    await q.query("INSERT INTO users VALUES(99,'9000000002')");
    await service.syncGtMemberNotifications(51);
    assert.equal((await q.query("SELECT * FROM notifications WHERE recipient_id=51")).rows.length,0);
    await q.query("DELETE FROM users WHERE id=99");
    await q.query("UPDATE member_journey_branch_links SET gym_id=2 WHERE user_id=51");
    await service.syncGtMemberNotifications(51);
    assert.equal((await q.query("SELECT * FROM notifications WHERE recipient_id=51")).rows.length,0);
    await q.query("UPDATE member_journey_branch_links SET gym_id=1 WHERE user_id=51");
    await service.syncGtMemberNotifications(51);
    await service.syncGtMemberNotifications(51);
    assert.equal((await q.query("SELECT * FROM notifications WHERE recipient_id=51")).rows.length,1);
  } finally {
    await q.query("ROLLBACK");
    await q.query("DISCARD TEMP");
    q.release();
    delete (globalThis as any)[symbol];
    await pool.end();
  }
});
