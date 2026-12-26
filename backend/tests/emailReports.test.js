"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{DatabaseSync}=require("node:sqlite"),{randomUUID}=require("node:crypto"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const r=require("../services/emailReports"),mail=require("../services/emailTransport"),b=require("../services/backup"),{prepareRestore}=require("../services/restore");
const migrations=path.join(__dirname,"../migrations"),schema=b.canonicalSchema(migrations);
const at=s=>Date.parse(s),ownerEmail="owner@example.test",cfg={ready:true,from:"reports@example.test",key:"fake-test-only"};
function fixture(t,file=":memory:",target=schema,single=false){
 const db=new DatabaseSync(file);t.after(()=>{try{db.close()}catch{}});
 db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS app_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY NOT NULL,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO app_metadata(key,value) VALUES('schema_version','1');`);
 // Match the canonical CREATE statements for backup-specific tests.
 for(const n of target.files){db.exec(fs.readFileSync(path.join(migrations,n),"utf8"));db.prepare("INSERT INTO schema_migrations(name) VALUES(?)").run(n);}
 const add=(w,m,role,email)=>{db.prepare("INSERT OR IGNORE INTO workspaces(id,name) VALUES(?,?)").run(w,w==="w"?"Test & <Pharmacy>":"Other business");db.prepare("INSERT INTO users(id,email,full_name,password_hash) VALUES(?,?,?,?)").run(m,email,m,"fixture");db.prepare("INSERT INTO memberships(id,workspace_id,user_id,employee_id,role) VALUES(?,?,?,?,?)").run(m,w,m,m,role);return {workspace:{id:w},membershipId:m,user:{id:m,role,fullName:m,employeeId:m,email}}};
 const a=add("w","owner","owner",ownerEmail),staff=add("w","staff","staff","staff@example.test"),other=single?null:add("other","other-owner","owner","other@example.test");
 return {db,a,staff,other};
}
const options={version:0,active:true,daily_enabled:true,weekly_enabled:true,daily_time:"23:30",weekly_time:"23:30",weekly_day:0};
const rows=db=>db.prepare("SELECT * FROM email_report_jobs ORDER BY kind,period_end").all();
test("Ghana cutoff and Sunday rollover, including exact boundary",()=>{
 assert.equal(r.nextCutoff(at("2026-12-25T23:29:59Z"),"23:30"),"2026-12-25T23:30:00.000Z");
 assert.equal(r.nextCutoff(at("2026-12-25T23:30:00Z"),"23:30"),"2026-12-26T23:30:00.000Z");
 assert.equal(r.nextCutoff(at("2026-12-27T23:30:00Z"),"23:30",0),"2027-01-03T23:30:00.000Z");
});
test("owner verified mailbox only, opt-in and per-workspace settings isolation",t=>{
 const {db,a,staff,other}=fixture(t);
 assert.equal(r.getSettings(db,a).settings.active,0);assert.throws(()=>r.getSettings(db,staff),{status:403});
 assert.throws(()=>r.save(db,a,options,"stranger@example.test"),{status:403});
 const result=r.save(db,a,options,ownerEmail,at("2026-12-26T23:00:00Z"));
 assert.equal(result.settings.daily_next,"2026-12-26T23:30:00.000Z");
 assert.equal(result.settings.weekly_next,"2026-12-27T23:30:00.000Z");
 assert.equal(r.getSettings(db,other).settings.active,0);
 assert.throws(()=>r.save(db,a,options,ownerEmail),{status:409});
});
test("catch up daily and weekly without duplicate jobs or missing periods",async t=>{
 const {db,a}=fixture(t),start=at("2026-12-26T23:00:00Z"),finish=at("2026-12-28T23:31:00Z");
 r.save(db,a,options,ownerEmail,start);r.enqueueDue(db,finish);r.enqueueDue(db,finish);
 assert.equal(rows(db).length,4);assert.equal(rows(db).filter(x=>x.kind==="weekly").length,1);
 const daily=rows(db).filter(x=>x.kind==="daily");assert.equal(daily[1].period_start,daily[0].period_end);
 let sent=0;await r.runOnce(db,{now:finish,cfg,send:async()=>{sent++;return "provider-"+sent;}});
 assert.equal(sent,4);await r.runOnce(db,{now:finish,cfg,send:async()=>{throw Error("duplicate");}});
 assert(rows(db).every(x=>x.status==="accepted"&&x.payload_json===null));
});
test("retry preserves exact payload and id, stops after uncertain 23-hour window",async t=>{
 const {db,a}=fixture(t),start=at("2026-12-25T23:00:00Z"),now=at("2026-12-25T23:31:00Z");
 r.save(db,a,{...options,weekly_enabled:false},ownerEmail,start);
 const calls=[];const send=async(p,id)=>{calls.push({p,id});throw new mail.MailError("Network or provider timeout",true);};
 await r.runOnce(db,{now,cfg,send});
 assert.equal(rows(db)[0].status,"pending");assert(rows(db)[0].payload_json);
 db.prepare("UPDATE workspaces SET name='Renamed' WHERE id='w'").run();
 await r.runOnce(db,{now:now+120000,cfg,send});assert.deepEqual(calls[1],calls[0]);
 await r.runOnce(db,{now:now+23*3600000,cfg,send});
 assert.equal(calls.length,2);assert.equal(rows(db)[0].status,"review");assert.equal(rows(db)[0].payload_json,null);
});
test("pausing cancels queued schedules; changed owner address blocks old jobs",async t=>{
 const {db,a}=fixture(t),start=at("2026-12-25T23:00:00Z"),now=at("2026-12-25T23:31:00Z");
 r.save(db,a,options,ownerEmail,start);r.enqueueDue(db,now);
 r.save(db,a,{...options,version:1,active:false},ownerEmail,now);
 assert.equal(rows(db)[0].status,"cancelled");
 r.save(db,a,{...options,version:2},ownerEmail,now);
 db.prepare("UPDATE users SET email='new@example.test' WHERE id='owner'").run();
 await r.runOnce(db,{now:now+86400000,cfg,send:async()=>assert.fail("old email")});
 assert.equal(r.getSettings(db,a).emailChanged,true);assert(rows(db).every(x=>x.status==="cancelled"));
});
test("reports isolate workspace, correct cutoff and refunds, no customer or secret data",t=>{
 const {db,a}=fixture(t),start="2026-12-25T23:30:00.000Z",end="2026-12-26T23:30:00.000Z";
 const insert=db.prepare("INSERT INTO business_sales(id,workspace_id,request_id,request_hash,invoice,actor_membership_id,actor_name,actor_employee_id,customer,payment,currency,subtotal_minor,discount_minor,total_minor,cost_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
 insert.run("s","w","r","h","invoice-1","staff","Seller","EMP002","","Card","GHS",5000,0,5000,2000,start);
 insert.run("s2","w","r2","h","invoice-2","staff","Seller","EMP002","","Card","GHS",900000,0,900000,2000,end);
 insert.run("s3","other","r3","h","invoice-3","other-owner","Other","EMP003","","Card","GHS",999999,0,999999,0,start);
 db.prepare("INSERT INTO business_customers(id,workspace_id,code,name,phone,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run("c","w","CU-TEST","SECRET CUSTOMER","0123456789",start,start);
 db.prepare("INSERT INTO customer_sale_links VALUES(?,?,?,?)").run("w","s","c",start);
 db.prepare("INSERT INTO business_refunds(id,workspace_id,sale_id,actor_membership_id,actor_name,actor_employee_id,reason,created_at) VALUES(?,?,?,?,?,?,?,?)").run("refund","w","s","owner","Owner","EMP001","Refund",start);
 db.prepare("INSERT INTO business_expenses VALUES(?,?,?,?,?,?,?,?,?,?)").run("e","w","owner","Owner","EMP001","Other","PRIVATE NOTES",1000,"2026-12-26",start);
 r.save(db,a,{...options,weekly_enabled:false},ownerEmail,at("2026-12-25T23:31:00Z"));r.enqueueDue(db,at(end));
 const p=r.report(db,rows(db)[0],{workspace_name:"Test & <Pharmacy>",user_id:"owner",full_name:"Owner",employee_id:"EMP001"},cfg);
 assert.match(p.text,/Sales revenue: GHS 50.00/);assert.match(p.text,/Refunds: GHS 50.00/);assert.match(p.text,/Net sales: GHS 0.00/);assert.match(p.text,/Operating expenses: GHS 10.00/);assert.match(p.text,/Estimated net profit: GHS -30.00/);assert(!p.text.includes("SECRET CUSTOMER"));assert(!p.text.includes("PRIVATE NOTES"));assert(!p.text.includes("9000"));assert(p.html.includes("Test &amp; &lt;Pharmacy&gt;"));
});
test("transport uses idempotency, rejects errors safely, not configured by default",async()=>{
 assert.equal(mail.config({}).ready,false);let captured;
 const id=await mail.send({to:["owner@example.test"]},"stable",cfg,async(url,opts)=>{captured={url,opts};return new Response(JSON.stringify({id:"test"}));});
 assert.equal(id,"test");assert.equal(captured.url,"https://api.resend.com/emails");assert.equal(captured.opts.headers["Idempotency-Key"],"dosely-stable");
 await assert.rejects(mail.send({},"id",cfg,async()=>new Response("private provider detail",{status:429})),e=>e.retry&&e.code==="Email provider HTTP 429");
});
test("restore of Phase 15 database upgrades schema, new settings begin paused",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dosely16-")),dataDir=path.join(dir,"data"),backupDir=path.join(dir,"backup");
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));fs.mkdirSync(dataDir);
 const {db}=fixture(t,path.join(dataDir,"dosely.sqlite"),b.canonicalSchema(migrations,14),true);
 // One-workspace snapshots; remove the second test workspace and its membership.

 const snap=b.createSnapshot(db,backupDir,b.canonicalSchema(migrations,14)),source=path.join(backupDir,snap.id);db.close();
 const restore=prepareRestore({source,dataDir,backupDir,expected:schema});try{restore.apply();}finally{restore.close();}
 const restored=new DatabaseSync(path.join(dataDir,"dosely.sqlite"));try{assert.equal(restored.prepare("SELECT value FROM app_metadata WHERE key='schema_version'").get().value,"16");assert.equal(restored.prepare("SELECT COUNT(*) n FROM email_report_settings").get().n,0);}finally{restored.close();}
});
test("restoring active current backup pauses scheduling and never replays pending emails",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dosely16-")),dataDir=path.join(dir,"data"),backupDir=path.join(dir,"backup");
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));fs.mkdirSync(dataDir);
 const {db,a}=fixture(t,path.join(dataDir,"dosely.sqlite"),schema,true);

 r.save(db,a,options,ownerEmail,at("2026-12-25T23:00:00Z"));r.enqueueDue(db,at("2026-12-25T23:31:00Z"));
 const snap=b.createSnapshot(db,backupDir,schema),source=path.join(backupDir,snap.id);db.close();
 const restore=prepareRestore({source,dataDir,backupDir,expected:schema});try{restore.apply();}finally{restore.close();}
 const restored=new DatabaseSync(path.join(dataDir,"dosely.sqlite"));try{assert.equal(restored.prepare("SELECT active FROM email_report_settings").get().active,0);assert.equal(rows(restored)[0].status,"cancelled");}finally{restored.close();}
});

test("changing a schedule while another email submits does not send cancelled queued jobs",async t=>{
 const {db,a}=fixture(t),start=at("2026-12-25T23:00:00Z"),now=at("2026-12-27T23:31:00Z");
 r.save(db,a,{...options,weekly_enabled:false},ownerEmail,start);
 let submitted=0;
 await r.runOnce(db,{now,cfg,send:async()=>{submitted++;r.save(db,a,{...options,version:1,daily_time:"22:30",weekly_enabled:false},ownerEmail,now);return "provider-id";}});
 assert.equal(submitted,1);assert.equal(rows(db).filter(j=>j.status==="cancelled").length,2);assert.equal(rows(db).filter(j=>j.status==="review").length,1);
});

test("emailed summary reverses original cost for a verified stock return",t=>{
 const {db,a}=fixture(t),start="2026-12-25T23:30:00.000Z",end="2026-12-26T23:30:00.000Z";
 db.prepare("INSERT INTO business_sales(id,workspace_id,request_id,request_hash,invoice,actor_membership_id,actor_name,actor_employee_id,customer,payment,currency,subtotal_minor,discount_minor,total_minor,cost_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("s","w","r","h","invoice-1","staff","Seller","EMP002","","Card","GHS",5000,0,5000,2000,start);
 db.prepare("INSERT INTO business_refunds(id,workspace_id,sale_id,actor_membership_id,actor_name,actor_employee_id,reason,created_at,stock_returned) VALUES(?,?,?,?,?,?,?,?,1)").run("refund","w","s","owner","Owner","EMP001","Verified return",start);
 r.save(db,a,{...options,weekly_enabled:false},ownerEmail,at("2026-12-25T23:31:00Z"));r.enqueueDue(db,at(end));
 const p=r.report(db,rows(db)[0],{workspace_name:"Test Pharmacy",user_id:"owner",full_name:"Owner",employee_id:"EMP001"},cfg);
 assert.match(p.text,/Recorded cost of goods sold: GHS 0.00/);
 assert.match(p.text,/Estimated net profit: GHS 0.00/);
});

test("email history is replaced by one private status; old terminal jobs purge even when transport is offline",async t=>{
 const {db,a,other}=fixture(t),base=at("2026-12-15T23:00:00Z"),now=base+10*86400000;
 r.save(db,a,{...options,weekly_enabled:false},ownerEmail,base);
 r.enqueueDue(db,base+31*60000);
 r.save(db,other,{...options,weekly_enabled:false},"other@example.test",base);
 r.enqueueDue(db,base+31*60000);
 await r.runOnce(db,{now:base+31*60000,cfg,send:async()=>"provider"});
 db.prepare("UPDATE email_report_jobs SET payload_json='old report body' WHERE workspace_id='w'").run();
 r.enqueueDue(db,now);
 const oldAccepted=rows(db).filter(j=>j.status==="accepted");
 assert.equal(oldAccepted.length,2);
 const recent=rows(db).find(j=>j.status==="pending"&&j.workspace_id==="w");
 db.prepare("UPDATE email_report_jobs SET status='failed',payload_json='sensitive report body' WHERE id=?").run(recent.id);
 const retry=rows(db).find(j=>j.status==="pending"&&j.workspace_id==="w");
 db.prepare("UPDATE email_report_jobs SET payload_json='retry body' WHERE id=?").run(retry.id);
 await r.runOnce(db,{now,cfg:{ready:false}});
 assert.equal(rows(db).filter(j=>j.status==="accepted").length,0);
 assert.equal(db.prepare("SELECT payload_json FROM email_report_jobs WHERE id=?").get(recent.id).payload_json,null);
 assert.equal(db.prepare("SELECT payload_json FROM email_report_jobs WHERE id=?").get(retry.id).payload_json,"retry body");
 const result=r.getSettings(db,a),second=r.getSettings(db,other);
 assert(!Object.hasOwn(result,"history"));
 assert(!Array.isArray(result.latestDelivery));
 assert.equal(second.latestDelivery.status,"pending");
 assert(!Object.hasOwn(result.latestDelivery,"payload_json"));
 assert(!Object.hasOwn(result.latestDelivery,"provider_id"));
 const n=rows(db).length;r.enqueueDue(db,now);assert.equal(rows(db).length,n);
});
