import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { pool } from "@workspace/db";
import { pickCurrentMembership } from "./yoactiv";

test("installed-app membership sync uses saved branch evidence without requiring YoActiv", async () => {
  const q = await pool.connect();
  const symbol = Symbol.for("savedMemberSyncTest");
  const state = { calls:0, configured:true, fail:false, result:null as unknown };
  (globalThis as any)[symbol] = { pool:{query:q.query.bind(q)},state };
  try {
    await q.query(`CREATE TEMP TABLE gyms(id integer,name text,yoactiv_branch_id integer,yoactiv_pt_branch_id integer);
      CREATE TEMP TABLE branch_member_directory(
        branch_id integer,member_id bigint,name text,email text,normalized_mobile text,photo_url text,memberships jsonb);
      INSERT INTO gyms VALUES(1,'Saved Branch',101,201);
      INSERT INTO branch_member_directory VALUES
        (101,41,'Saved Member','member@example.test','9000000001',NULL,'[]'),
        (101,42,'No Plan Yet','','9000000002',NULL,'[]'),
        (201,43,'PT Member','','9000000003',NULL,'[]'),
        (101,44,'Expired Member','','9000000004',NULL,'[]');`);
    const plan = {
      branchId:101,branchName:"Saved Branch",planName:"Annual Gym",serviceName:"Membership",
      status:"active",startDate:"2020-01-01",expiryDate:"2099-01-01",
      sessionsTotal:null,sessionsUsed:null,billId:"receipt-41",invoiceDate:"2020-01-01",amountInr:1000,discountInr:0,
    };
    await q.query("UPDATE branch_member_directory SET memberships=$1::jsonb WHERE member_id=41",[JSON.stringify([plan])]);
    await q.query("UPDATE branch_member_directory SET memberships=$1::jsonb WHERE member_id=44",[JSON.stringify([{...plan,expiryDate:"2020-12-31"}])]);
    const ptPlan = {...plan,branchId:201,planName:"Personal Training 12 Sessions",serviceName:"PT",startDate:"2026-07-27",expiryDate:"2027-02-26"};
    await q.query("UPDATE branch_member_directory SET memberships=$1::jsonb WHERE member_id=43",[JSON.stringify([ptPlan])]);
    await q.query(`INSERT INTO branch_member_directory VALUES(201,51,'Saved Member','member@example.test','9000000001',NULL,$1::jsonb)`,[JSON.stringify([ptPlan])]);
    const output = await build({
      entryPoints:[new URL("./memberSyncProfile.ts",import.meta.url).pathname],
      bundle:true,write:false,format:"esm",platform:"node",
      plugins:[{name:"saved-sync-boundaries",setup(builder){
        builder.onResolve({filter:/^@workspace\/db$|^\.\/yoactiv$/},args=>({path:args.path,namespace:"saved-sync-test"}));
        builder.onLoad({filter:/.*/,namespace:"saved-sync-test"},args=>({
          loader:"js",contents:args.path==="@workspace/db"
            ? 'export const pool=globalThis[Symbol.for("savedMemberSyncTest")].pool;'
            : `const h=globalThis[Symbol.for("savedMemberSyncTest")];
               export const normalizeMobile=value=>{const phone=String(value??"").replace(/\\D/g,"").slice(-10);return /^\\d{10}$/.test(phone)?phone:null;};
               export const yoactivConfigured=()=>h.state.configured;
               export const fetchYoactivMemberByMobile=async()=>{h.state.calls++;if(h.state.fail)throw new Error("Provider unavailable");return h.state.result;};`,
        }));
      }}],
    });
    const {fetchMemberSyncProfile:read} = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString("base64")}`);
    state.fail=true;
    const saved = await read("+91 90000 00001",{requireComplete:true,throwOnError:true});
    assert.equal(saved.memberId,41);
    assert.equal(saved.source,"local");
    assert.equal(saved.memberships[0].planName,"Annual Gym");
    assert.equal(saved.savedBranchName,"Saved Branch");
    assert.equal(state.calls,0);
    assert.equal(saved.branchCount,1,"the PT sales mapping is the same physical gym, not an extra gym");
    assert.equal(pickCurrentMembership(saved)?.membership.status,"active");
    assert.equal(saved.memberships.length,1,"PT terms must not replace or extend gym membership dates");
    const savedPt = await read("9000000001",{kind:"pt"});
    assert.equal(savedPt.memberId,41,"membership and PT views keep a stable account-link identity");
    assert.equal(savedPt.memberships.length,1);
    assert.equal(savedPt.memberships[0].startDate,"2026-07-27");
    assert.equal(savedPt.memberships[0].expiryDate,"2027-02-26");
    assert.equal(savedPt.memberships[0].branchId,201);
    const missingPlan = await read("9000000002");
    assert.equal(missingPlan.memberId,42);
    assert.equal(missingPlan.memberships.length,0);
    assert.equal(pickCurrentMembership(missingPlan),null,"a directory record alone must never invent an entitlement");
    assert.equal((await read("9000000004")).memberships[0].status,"expired");
    state.fail=false;
    assert.equal((await read("9000000003")).memberships.length,0,"a PT-sales identity must not masquerade as a gym membership");
    assert.equal((await read("9000000003",{kind:"pt"})).memberships[0].planName,ptPlan.planName);
    assert.equal(state.calls,0);
    state.configured=false;
    assert.equal(await read("9000000005"),null);
    assert.equal((await read("9000000001")).memberId,41,"saved members work without configured upstream credentials");
    await q.query(`INSERT INTO branch_member_directory VALUES(101,45,'Different Person','other@example.test','9000000001',NULL,'[]')`);
    assert.equal((await read("9000000001")).memberId,41,"records sharing a verified mobile are shown together, never rejected");
    await q.query("DELETE FROM branch_member_directory WHERE member_id=45");
    await q.query("UPDATE branch_member_directory SET memberships=$1::jsonb WHERE member_id=42",[JSON.stringify([{...plan,startDate:"2098-01-01"}])]);
    const future = await read("9000000002");
    assert.equal(pickCurrentMembership(future)?.notStarted,true);
    assert.equal(future.memberships.length,1,"a later import becomes visible without an app update or stale cache");
    await q.query("UPDATE branch_member_directory SET memberships=$1::jsonb WHERE member_id=43",[JSON.stringify([{...ptPlan,startDate:"2098-01-01",expiryDate:"2099-01-01"}])]);
    const futurePt = await read("9000000003",{kind:"pt"});
    assert.equal(futurePt.memberships[0].status,"paused","a future PT term is not active before its saved start date");
    assert.equal(futurePt.memberships[0].startDate,"2098-01-01");
    state.configured=true;state.fail=true;
    assert.equal(await read("9000000005",{requireComplete:true,throwOnError:true}),null,"YoActiv is never consulted for member reads");
    assert.equal(state.calls,0);
  } finally {
    await q.query("DISCARD TEMP");
    q.release();
    delete (globalThis as any)[symbol];
    await pool.end();
  }
});
