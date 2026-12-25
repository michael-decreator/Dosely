const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const sqlite = require("node:sqlite");
const { cacheDirectory, readDirectory } = require("../services/employeeDirectory");

function fixture() {
    const Database = sqlite.Database || sqlite.DatabaseSync;
    const db = new Database(":memory:");
    db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE app_metadata(key TEXT PRIMARY KEY,value TEXT); INSERT INTO app_metadata VALUES ('schema_version','1');`);
    for (const name of ["002_account_foundation.sql","003_local_sessions.sql","004_employee_directory.sql"]) {
        db.exec(readFileSync(path.join(__dirname,"../migrations",name),"utf8"));
    }
    db.exec(`
      INSERT INTO workspaces(id,name) VALUES ('w1','First'),('w2','Second');
      INSERT INTO users(id,full_name,email,password_hash) VALUES
      ('u1','Test Owner','owner@example.test','test-only-hash'),
      ('u2','Test Employee','employee@example.test','test-only-hash'),
      ('u3','Other Owner','other@example.test','test-only-hash');
      INSERT INTO memberships(id,workspace_id,user_id,employee_id,role,status,last_online_verified_at) VALUES
      ('m1','w1','u1','EMP001','owner','active',1000),
      ('m2','w1','u2','EMP002','staff','active',1000),
      ('m3','w2','u3','EMP001','owner','active',1000);
      INSERT INTO sessions VALUES ('test-session-1','m1',1000,9000000000000),
      ('test-session-2','m2',1000,9000000000000),('test-session-3','m3',1000,9000000000000);
    `);
    return db;
}

function snapshot(status="active",role="staff",version=1) {
    return {workspaceId:"w1",version,generatedAt:new Date().toISOString(),
        employees:[{id:"m1",userId:"u1",fullName:"Test Owner",role:"owner",status:"active"},
            {id:"m2",userId:"u2",fullName:"Updated Employee",role,status}],
        invitations:[],activity:[]};
}

test("no cached directory before first successful download",t=>{
    const db=fixture();t.after(()=>db.close());
    assert.deepEqual(readDirectory(db,"w1"),{snapshot:null,refreshedAt:null});
    assert.equal(db.prepare("SELECT value FROM app_metadata WHERE key='schema_version'").get().value,"4");
});
test("directory updates revoke the affected local session but not unrelated sessions",t=>{
    const db=fixture();t.after(()=>db.close());
    cacheDirectory(db,"w1",snapshot("suspended"));
    assert.equal(db.prepare("SELECT status FROM memberships WHERE id='m2'").get().status,"suspended");
    assert.equal(db.prepare("SELECT last_online_verified_at FROM memberships WHERE id='m2'").get().last_online_verified_at,null);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sessions WHERE membership_id='m2'").get().n,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get().n,2);
    assert.equal(db.prepare("SELECT full_name FROM users WHERE id='u2'").get().full_name,"Updated Employee");
    assert.equal(db.prepare("SELECT password_hash FROM users WHERE id='u2'").get().password_hash,"test-only-hash");
});
test("cache is workspace-isolated",t=>{
    const db=fixture();t.after(()=>db.close());
    cacheDirectory(db,"w1",snapshot());
    assert.equal(readDirectory(db,"w1").snapshot.workspaceId,"w1");
    assert.equal(readDirectory(db,"w2").snapshot,null);
    assert.throws(()=>cacheDirectory(db,"w2",snapshot()),/Invalid directory snapshot/);
});
test("out-of-order directory responses cannot reinstate permissions",t=>{
    const db=fixture();t.after(()=>db.close());
    cacheDirectory(db,"w1",snapshot("suspended","staff",2));
    cacheDirectory(db,"w1",snapshot("active","manager",1));
    assert.equal(db.prepare("SELECT status FROM memberships WHERE id='m2'").get().status,"suspended");
    assert.equal(readDirectory(db,"w1").snapshot.version,2);
});
test("role changes revoke existing sessions and reactivation requires new online verification",t=>{
    const db=fixture();t.after(()=>db.close());
    cacheDirectory(db,"w1",snapshot("active","manager",1));
    assert.equal(db.prepare("SELECT role FROM memberships WHERE id='m2'").get().role,"manager");
    cacheDirectory(db,"w1",snapshot("suspended","manager",2));
    cacheDirectory(db,"w1",snapshot("active","manager",3));
    assert.equal(db.prepare("SELECT last_online_verified_at FROM memberships WHERE id='m2'").get().last_online_verified_at,null);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sessions WHERE membership_id='m2'").get().n,0);
});
test("snapshot never creates a local login for an employee who has not logged in",t=>{
    const db=fixture();t.after(()=>db.close());
    const snap=snapshot();snap.employees.push({id:"m4",userId:"u4",fullName:"New Staff",role:"staff",status:"active"});
    cacheDirectory(db,"w1",snap);
    assert.equal(db.prepare("SELECT count(*) AS n FROM users WHERE id='u4'").get().n,0);
    assert.equal(readDirectory(db,"w1").snapshot.employees.length,3);
});
