const {test}=require("node:test"),assert=require("node:assert/strict"),{DatabaseSync}=require("node:sqlite"),{randomUUID}=require("node:crypto");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const b=require("../services/backup"),{prepareRestore}=require("../services/restore"),{acquireDeviceLock}=require("../services/deviceLock");
const catalogue=require("../services/catalogue"),procurement=require("../services/procurement"),business=require("../services/business");
const migrations=path.join(__dirname,"../migrations"),expected=b.canonicalSchema(migrations);
const today=()=>new Date().toISOString().slice(0,10),future=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
function makeDb(file,w="w1"){
 const db=new DatabaseSync(file);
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
 for(const f of expected.files){db.exec(fs.readFileSync(path.join(migrations,f),"utf8"));db.prepare("INSERT INTO schema_migrations(name) VALUES(?)").run(f);}
 db.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").run(w,"Test Pharmacy");
 db.exec("INSERT INTO users(id,email,full_name,password_hash) VALUES('u1','owner@example.test','Test owner','TEST_SECRET_PASSWORD_HASH');");
 db.prepare("INSERT INTO memberships(id,workspace_id,user_id,employee_id,role,last_online_verified_at) VALUES('m1',?,'u1','EMP001','owner',?)").run(w,Date.now());
 db.prepare("INSERT INTO sessions VALUES('testsession','m1',?,?)").run(Date.now(),Date.now()+100000);
 db.prepare("INSERT INTO employee_directory_cache VALUES(?,1,?,'{}')").run(w,Date.now());
 const auth={workspace:{id:w},user:{id:"u1",role:"owner",fullName:"Test owner",employeeId:"EMP001"},membershipId:"m1"};
 const category=catalogue.category(db,auth,{name:"Pharmacy",reason:"Create category"}).categories[0];
 const item=catalogue.createItem(db,auth,{productName:"Paracetamol",categoryId:category.id,cost:"5",markup:"25",pricingMode:"auto",openingQuantity:10,expiryPolicy:"dated",expiryDate:future(20),lowStockThreshold:5,reason:"Opening stock"}).items[0];
 const supplier=procurement.saveSupplier(db,auth,{name:"Test supplier",reason:"Create supplier"}).supplier;
 procurement.recordSpending(db,auth,supplier.id,{requestId:randomUUID(),date:today(),amount:"150"});
 const p=catalogue.pickPlan(db,auth,item.id,2);
 const sale=business.checkout(db,auth,{requestId:randomUUID(),checkoutVersion:2,confirmed:true,payment:"Card",lines:[{itemId:item.id,quantity:2,version:p.item.version,unitPriceMinor:p.item.price_minor,picks:p.picks.map(x=>({id:x.id,quantity:x.quantity,expiryDate:x.expiry_date}))}]});
 business.refundSale(db,auth,sale.sale.id,{reason:"Test refund",confirmed:true});
 return {db,auth,item};
}
function fixture(t,w="w1"){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dosely-backup-test-")),dataDir=path.join(dir,"data"),backupDir=path.join(dir,"backups");
 fs.mkdirSync(dataDir);const file=path.join(dataDir,"dosely.sqlite");
 const f=makeDb(file,w);let closed=false;const close=()=>{if(!closed){f.db.close();closed=true;}};
 t.after(()=>{close();fs.rmSync(dir,{recursive:true,force:true});});
 return {...f,close,dir,dataDir,backupDir,file};
}
test("consistent backup preserves sales/refunds/stock/expenses and strips login secrets",t=>{
 const f=fixture(t),r=b.createSnapshot(f.db,f.backupDir,expected),file=path.join(f.backupDir,r.id);
 assert.equal(b.records(f.backupDir,f.auth.workspace)[0].createdAt,r.createdAt);
 assert.equal(r.summary.sales,1);assert.equal(r.summary.items,1);assert.equal(r.summary.expenses,1);
 const snap=new DatabaseSync(file,{readOnly:true});
 try{assert.equal(snap.prepare("SELECT COUNT(*) n FROM business_refunds").get().n,1);assert.equal(snap.prepare("SELECT quantity FROM catalogue_batches").get().quantity,8);assert.equal(snap.prepare("SELECT COUNT(*) n FROM sessions").get().n,0);assert.equal(snap.prepare("SELECT password_hash FROM users").get().password_hash,"ONLINE_LOGIN_REQUIRED");assert.equal(snap.prepare("SELECT last_online_verified_at FROM memberships").get().last_online_verified_at,null);}finally{snap.close();}
 assert.equal(f.db.prepare("SELECT COUNT(*) n FROM sessions").get().n,1);
 assert.equal(f.db.prepare("SELECT password_hash FROM users").get().password_hash,"TEST_SECRET_PASSWORD_HASH");
 assert(!fs.readFileSync(file).includes(Buffer.from("TEST_SECRET_PASSWORD_HASH")));
 assert.equal(fs.statSync(file).mode&0o777,0o600);
 assert.equal(b.inspectSnapshot(file,expected).workspace.id,"w1");
});
test("automatic backups: one per UTC day, latest 14 automatic copies, manual retained",t=>{
 const f=fixture(t),d=new Date("2026-01-01T03:00:00Z");
 const manual=b.createSnapshot(f.db,f.backupDir,expected,"manual",d);
 for(let i=0;i<16;i++){const now=new Date(d.getTime()+i*86400000);assert(b.autoBackup(f.db,f.backupDir,expected,now));assert.equal(b.autoBackup(f.db,f.backupDir,expected,now),null);}
 const rows=b.records(f.backupDir,f.auth.workspace);assert.equal(rows.filter(r=>r.kind==="auto").length,14);assert(rows.some(r=>r.id===manual.id));assert.equal(rows[0].createdAt,"2026-01-16T03:00:00.000Z");
});
test("encrypted portable backup authenticates passphrase and rejects tamper",t=>{
 const f=fixture(t),r=b.createSnapshot(f.db,f.backupDir,expected),file=path.join(f.backupDir,r.id),enc=path.join(f.dir,"download.doselybackup"),out=path.join(f.dir,"decrypted.sqlite");
 const pass="correct horse backup passphrase";fs.writeFileSync(enc,b.encryptFile(file,pass));
 assert(b.isEncrypted(enc));assert.throws(()=>b.decryptFile(enc,"wrong backup phrase",out),/Wrong backup passphrase/);assert(!fs.existsSync(out));
 b.decryptFile(enc,pass,out);assert(fs.readFileSync(file).equals(fs.readFileSync(out)));assert.equal(b.inspectSnapshot(out,expected).sales,1);
 const bytes=fs.readFileSync(enc);bytes[bytes.length-10]^=2;fs.writeFileSync(enc,bytes);assert.throws(()=>b.decryptFile(enc,pass,path.join(f.dir,"bad.sqlite")),/Wrong backup passphrase/);
 assert.throws(()=>b.encryptFile(file,"short"),{status:400});
});
test("restore to earlier data is atomic, retains a pre-restore copy and clears sessions",t=>{
 const f=fixture(t),r=b.createSnapshot(f.db,f.backupDir,expected),source=path.join(f.backupDir,r.id);
 business.addExpense(f.db,f.auth,{category:"Rent",description:"Later expense",amount:"20",date:today()});f.close();
 const opts={source,dataDir:f.dataDir,backupDir:f.backupDir,expected};let plan=prepareRestore(opts);assert.equal(plan.summary.expenses,1);plan.close(); // cancellation has no effect
 let live=new DatabaseSync(f.file,{readOnly:true});assert.equal(live.prepare("SELECT COUNT(*) n FROM all_business_expenses").get().n,2);live.close();
 plan=prepareRestore(opts);const result=plan.apply();plan.close();assert(result.safety);
 assert.equal(b.inspectSnapshot(result.safety,expected).expenses,2);
 live=new DatabaseSync(f.file,{readOnly:true});assert.equal(live.prepare("SELECT COUNT(*) n FROM all_business_expenses").get().n,1);assert.equal(live.prepare("SELECT COUNT(*) n FROM sessions").get().n,0);live.close();
});
test("restore onto fresh computer and reject other workspace / modified schema / corrupt backup",t=>{
 const f=fixture(t),other=fixture(t,"w2"),r=b.createSnapshot(f.db,f.backupDir,expected),source=path.join(f.backupDir,r.id);other.close();
 assert.throws(()=>prepareRestore({source,dataDir:other.dataDir,backupDir:other.backupDir,expected}),/different business/);
 const fresh=path.join(f.dir,"fresh"),newBackups=path.join(f.dir,"fresh-backups");
 const plan=prepareRestore({source,dataDir:fresh,backupDir:newBackups,expected});assert.equal(plan.current,null);plan.apply();plan.close();const restored=new DatabaseSync(path.join(fresh,"dosely.sqlite"),{readOnly:true});assert.equal(b.workspace(restored).id,"w1");assert(restored.prepare("SELECT value FROM app_metadata WHERE key='restore_generation'").get().value);restored.close();
 const corrupt=path.join(f.dir,"corrupt.sqlite");fs.writeFileSync(corrupt,"not sqlite");assert.throws(()=>prepareRestore({source:corrupt,dataDir:fresh,backupDir:newBackups,expected}));
 const changed=path.join(f.dir,"changed.sqlite");fs.copyFileSync(source,changed);const db=new DatabaseSync(changed);db.exec("CREATE TABLE unexpected(x)");db.close();assert.throws(()=>prepareRestore({source:changed,dataDir:fresh,backupDir:newBackups,expected}),/schema/);
});
test("wrong workspace and manager cannot access full backup; report CSV remains workspace scoped and escapes formulas",t=>{
 const f=fixture(t);
 assert.throws(()=>b.ownerWorkspace(f.db,{...f.auth,user:{role:"manager"}}),{status:403});
 assert.throws(()=>b.ownerWorkspace(f.db,{...f.auth,workspace:{id:"other"}}),{status:403});
 f.db.exec("INSERT INTO workspaces(id,name) VALUES('w2','Other');");
 assert.throws(()=>b.createSnapshot(f.db,f.backupDir,expected),{status:409});assert.throws(()=>b.ownerWorkspace(f.db,f.auth),{status:409});
 assert.equal(b.csvCell("=SUM(1)"),'"\'=SUM(1)"');
 assert.equal(b.csvCell('has "quotes"'),'"has ""quotes"""');
 assert(b.exportCsv(f.db,f.auth,"stock").includes("Paracetamol"));
 assert(!b.exportCsv(f.db,{...f.auth,workspace:{id:"w2"}},"stock").includes("Paracetamol"));
 for(const name of ["sales","stock","expenses","suppliers"])assert(b.exportCsv(f.db,f.auth,name).includes("\r\n"));
 assert.throws(()=>b.exportCsv(f.db,{...f.auth,user:{role:"staff"}},"sales"),{status:403});
});
test("exclusive lock and sidecar guard prevent restore while in use",t=>{
 const f=fixture(t),release=acquireDeviceLock(f.dataDir);assert.throws(()=>acquireDeviceLock(f.dataDir),/running/);release();acquireDeviceLock(f.dataDir)();
 const r=b.createSnapshot(f.db,f.backupDir,expected),source=path.join(f.backupDir,r.id);f.close();
 fs.writeFileSync(f.file+"-wal","leave alone");
 assert.throws(()=>prepareRestore({source,dataDir:f.dataDir,backupDir:f.backupDir,expected}),/recovery files/);
 assert.equal(fs.readFileSync(f.file+"-wal","utf8"),"leave alone");
});
