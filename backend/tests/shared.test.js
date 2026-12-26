const {test}=require("node:test"),assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite"),{randomUUID}=require("node:crypto"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const b=require("../services/backup"),security=require("../services/sharedSecurity"),catalogue=require("../services/catalogue"),business=require("../services/business"),{prepareRestore}=require("../services/restore"),{config,guard}=require("../services/sharedConfig");
const migrations=path.join(__dirname,"../migrations"),expected=b.canonicalSchema(migrations);
const now=()=>Date.now(),day=()=>new Date().toISOString().slice(0,10),future=()=>new Date(now()+30*86400000).toISOString().slice(0,10);
function dbFor(t,legacy=false,file=":memory:"){
 const db=new DatabaseSync(file);t.after(()=>{try{db.close();}catch{}});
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
 for(const n of (legacy?b.canonicalSchema(migrations,12):expected).files){db.exec(fs.readFileSync(path.join(migrations,n),"utf8"));db.prepare("INSERT INTO schema_migrations(name) VALUES(?)").run(n);}
 const actors={};
 for(const w of ["a","b"]){
  db.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").run(w,"Test "+w);
  for(const role of ["owner","manager","staff"]){
   const id=w+role;
   db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(?,?,?,?)").run(id,id,id+"@example.test","test");
   db.prepare("INSERT INTO memberships(id,workspace_id,user_id,employee_id,role,last_online_verified_at) VALUES(?,?,?,?,?,?)").run(id,w,id,id,role,now());
   actors[id]={membershipId:id,workspace:{id:w},user:{id,role,fullName:id,employeeId:id}};
  }
  if(legacy)break;
 }
 return {db,actors};
}
test("custom permission reductions are scoped, role-bounded, versioned and audited",t=>{
 const {db,actors:a}=dbFor(t);
 assert(security.access(db,a.amanager).includes("refunds"));
 assert.deepEqual(security.access(db,a.astaff),["pos","sales","customerLink"]);
 assert.throws(()=>security.setAccess(db,a.amanager,"astaff",{allowed:[],version:0,reason:"test"}),{status:403});
 assert.throws(()=>security.setAccess(db,a.aowner,"bstaff",{allowed:[],version:0,reason:"test"}),{status:404});
 assert.throws(()=>security.setAccess(db,a.aowner,"astaff",{allowed:["finance"],version:0,reason:"test"}),{status:400});
 assert.throws(()=>security.setAccess(db,a.aowner,"aowner",{allowed:[],version:0,reason:"test"}),{status:404});
 security.setAccess(db,a.aowner,"amanager",{allowed:["pos","sales"],version:0,reason:"Cashier only"});
 assert.deepEqual(security.access(db,a.amanager),["pos","sales"]);assert(security.access(db,a.bmanager).includes("refunds"));
 assert.throws(()=>security.setAccess(db,a.aowner,"amanager",{allowed:[],version:0,reason:"test"}),{status:409});
 assert.equal(security.review(db,a.aowner).events.length,1);
 assert.throws(()=>db.exec("DELETE FROM security_events"),/append only/);
});
test("server route checks reject direct restricted calls and coalesce repeated attempts",t=>{
 const {db,actors:a}=dbFor(t);
 security.setAccess(db,a.aowner,"amanager",{allowed:["pos","sales"],version:0,reason:"Limit money access"});
 function run(path,method,auth){let status=200,called=false;const res={status(v){status=v;return this;},json(){return this;}};security.gate(db)({path,method,auth},res,()=>{called=true;});return {status,called};}
 for(const [p,m] of [["/api/business/sales/abc/refund","POST"],["/api/business/summary","GET"],["/api/business/expenses","GET"],["/api/catalogue/items/x/stock","POST"],["/api/procurement/suppliers/x/spending","POST"]])assert.deepEqual(run(p,m,a.amanager),{status:403,called:false});
 assert.deepEqual(run("/api/business/sales","POST",a.amanager),{status:200,called:true});
 assert.deepEqual(run("/api/catalogue/pick-plan/item","POST",a.amanager),{status:200,called:true});
 run("/api/business/summary","GET",a.amanager);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM security_events WHERE event_type='access_denied' AND subject='finance'").get().n,1);
 assert.equal(security.review(db,a.aowner).denied[0].actor_name,"amanager");
 assert.equal(security.review(db,a.bowner).events.length,0);
});
test("two cashiers racing for the last unit: one succeeds; revision and retry are safe",t=>{
 const {db,actors:a}=dbFor(t),rev=()=>db.prepare("SELECT revision FROM workspace_revision WHERE workspace_id='a'").get().revision;
 const c=catalogue.category(db,a.aowner,{name:"Medicines",reason:"New category"}).categories[0];
 const item=catalogue.createItem(db,a.aowner,{productName:"Test item",categoryId:c.id,cost:"5",markup:"20",pricingMode:"auto",openingQuantity:1,expiryPolicy:"dated",expiryDate:future(),lowStockThreshold:1,reason:"Opening stock"}).items[0];
 const plan=catalogue.pickPlan(db,a.astaff,item.id,1);
 const payload={requestId:randomUUID(),checkoutVersion:2,confirmed:true,payment:"Card",lines:[{itemId:item.id,quantity:1,version:plan.item.version,unitPriceMinor:plan.item.price_minor,picks:plan.picks.map(x=>({id:x.id,quantity:x.quantity,expiryDate:x.expiry_date}))}]};
 const before=rev(),sale=business.checkout(db,a.astaff,payload),after=rev();assert(after>before);
 assert.throws(()=>business.checkout(db,a.amanager,{...payload,requestId:randomUUID()}),{status:409});
 assert.equal(rev(),after);
 assert.equal(business.checkout(db,a.astaff,payload).sale.id,sale.sale.id);assert.equal(rev(),after);
 assert.equal(catalogue.pickItems(db,a.astaff).items[0].sellable,0);
});
test("expense retry cannot double count, different content conflicts",t=>{
 const {db,actors:a}=dbFor(t);
 const p={category:"Rent",amount:"20",description:"Test rent",date:day(),requestId:randomUUID()};
 const e=business.addExpense(db,a.amanager,p);
 assert.equal(business.addExpense(db,a.amanager,p).id,e.id);
 assert.throws(()=>business.addExpense(db,a.amanager,{...p,amount:"30"}),{status:409});
 assert.equal(business.expenses(db,a.aowner).count,1);
});
test("existing Phase 13 backup is verifiable and upgrades only on staged restore",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dosely14-test-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const {db}=dbFor(t,true,path.join(dir,"old.sqlite"));
 const backupDir=path.join(dir,"backups"),record=b.createSnapshot(db,backupDir,b.canonicalSchema(migrations,12));
 const source=path.join(backupDir,record.id),original=fs.readFileSync(source);
 assert.equal(b.inspectSnapshot(source,expected).schemaVersion,"12");
 const dataDir=path.join(dir,"restored"),plan=prepareRestore({source,dataDir,backupDir,expected});plan.apply();plan.close();
 assert(fs.readFileSync(source).equals(original));const restored=new DatabaseSync(path.join(dataDir,"dosely.sqlite"));
 try{b.verifySchema(restored,expected);assert.equal(restored.prepare("SELECT COUNT(*) n FROM employee_permissions").get().n,2);}finally{restored.close();}
});
test("shared host requires exact HTTPS origin, designated workspace and protected transport",()=>{
 assert.equal(config({}).mode,"local");assert.throws(()=>config({DOSELY_PUBLIC_ORIGIN:"http://localhost"}),/HTTPS/);
 const env={DOSELY_PUBLIC_ORIGIN:"https://pharmacy.example.test",DOSELY_WORKSPACE_ID:"11111111-1111-4111-8111-111111111111",DOSELY_TRUST_LOCAL_PROXY:"1"};
 const cfg=config(env);assert.equal(cfg.host,"127.0.0.1");
 assert.throws(()=>config({...env,DOSELY_TRUST_LOCAL_PROXY:"0"}),/TLS/);
 function tryGuard(headers,method="POST",ip="127.0.0.1"){let n=403;const res={set(){},status(x){n=x;return this;},json(){}};guard(cfg)({path:"/api/business/sales",method,socket:{remoteAddress:ip},get:k=>headers[k]},res,()=>n=200);return n;}
 const headers={host:"pharmacy.example.test",origin:"https://pharmacy.example.test","x-forwarded-proto":"https"};
 assert.equal(tryGuard(headers),200);assert.equal(tryGuard({...headers,origin:"https://evil.example"}),403);assert.equal(tryGuard({...headers,origin:undefined}),403);assert.equal(tryGuard({...headers,"x-forwarded-proto":"http"}),403);assert.equal(tryGuard(headers,"POST","10.0.0.5"),403);
});
