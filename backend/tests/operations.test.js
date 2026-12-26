const {test}=require("node:test"),assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite"),{randomUUID}=require("node:crypto"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const b=require("../services/backup"),security=require("../services/sharedSecurity"),catalogue=require("../services/catalogue"),business=require("../services/business"),{prepareRestore}=require("../services/restore"),{config,guard}=require("../services/sharedConfig");
const migrations=path.join(__dirname,"../migrations"),expected=b.canonicalSchema(migrations);
const now=()=>Date.now(),day=()=>new Date().toISOString().slice(0,10),future=()=>new Date(now()+30*86400000).toISOString().slice(0,10);
function dbFor(t,legacy=false,file=":memory:",single=false){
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
 for(const n of (legacy===13?b.canonicalSchema(migrations,13):legacy?b.canonicalSchema(migrations,12):expected).files){db.exec(fs.readFileSync(path.join(migrations,n),"utf8"));db.prepare("INSERT INTO schema_migrations(name) VALUES(?)").run(n);}
 const actors={};
 for(const w of ["a","b"]){
  db.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").run(w,"Test "+w);
  for(const role of ["owner","manager","staff"]){
   const id=w+role;
   db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(?,?,?,?)").run(id,id,id+"@example.test","test");
   db.prepare("INSERT INTO memberships(id,workspace_id,user_id,employee_id,role,last_online_verified_at) VALUES(?,?,?,?,?,?)").run(id,w,id,id,role,now());
   actors[id]={membershipId:id,workspace:{id:w},user:{id,role,fullName:id,employeeId:id}};
  }
  if(legacy||single)break;
 }
 return {db,actors};
}
const ops=require("../services/operations");
function makeItem(db,a,name,qty=5,expiry=future()){
 let category=catalogue.list(db,a).categories[0];
 if(!category)category=catalogue.category(db,a,{name:"Medicines",reason:"New category"}).categories[0];
 return catalogue.createItem(db,a,{productName:name,categoryId:category.id,cost:"5",markup:"20",pricingMode:"auto",openingQuantity:qty,expiryPolicy:"dated",expiryDate:expiry,lowStockThreshold:2,reason:"Opening stock"}).items.find(i=>i.product_name===name);
}
function checkout(db,a,item,customerId){
 const plan=catalogue.pickPlan(db,a,item.id,1);
 return {requestId:randomUUID(),checkoutVersion:customerId?3:2,...(customerId?{customerId}:{}),confirmed:true,payment:"Card",lines:[{itemId:item.id,quantity:1,version:plan.item.version,unitPriceMinor:plan.item.price_minor,picks:plan.picks.map(x=>({id:x.id,quantity:x.quantity,expiryDate:x.expiry_date}))}]};
}
function register(db,a){return ops.saveCustomer(db,a,{name:"Test Customer",phone:"0240000000",reason:"Consent received",archived:false}).customer;}
test("customer management, exact lookup, role and tenant isolation, versioned archive",t=>{
 const {db,actors:a}=dbFor(t),c=register(db,a.aowner);
 assert.match(c.code,/^CU-[A-F0-9]{12}$/);
 assert.equal(ops.customers(db,a.amanager,{search:"Test"}).count,1);
 assert.throws(()=>ops.customers(db,a.astaff),{status:403});
 assert.deepEqual(Object.keys(ops.lookupCustomer(db,a.astaff,c.code).customer),["id","code","name"]);
 assert.throws(()=>ops.lookupCustomer(db,a.bstaff,c.code),{status:404});
 assert.throws(()=>ops.customerHistory(db,a.bowner,c.id),{status:404});
 const archived=ops.saveCustomer(db,a.aowner,{...c,archived:true,reason:"Customer request"},c.id).customer;
 assert.equal(archived.archived,1);
 assert.throws(()=>ops.lookupCustomer(db,a.astaff,c.code),{status:404});
 assert.throws(()=>ops.saveCustomer(db,a.aowner,{...c,archived:false,reason:"Stale edit"},c.id),{status:409});
 ops.saveCustomer(db,a.aowner,{...archived,archived:false,reason:"Restore customer"},c.id);
 assert.equal(ops.customerHistory(db,a.aowner,c.id).events.length,3);
 assert.throws(()=>db.exec("DELETE FROM operations_events"),/append only/);
});
test("barcode mapping preserves leading zeros, unique per workspace, versioned removal",t=>{
 const {db,actors:a}=dbFor(t),one=makeItem(db,a.aowner,"One"),two=makeItem(db,a.aowner,"Two"),other=makeItem(db,a.bowner,"Other");
 const save=(who,id,barcode,version=0)=>ops.saveBarcode(db,who,id,{barcode,version,reason:"Barcode mapped"});
 assert.equal(save(a.aowner,one.id,"001234").barcode,"001234");
 assert.equal(ops.scan(db,a.astaff,"001234").item.id,one.id);
 assert.equal(ops.scan(db,a.astaff,one.sku).item.id,one.id);
 assert.throws(()=>save(a.aowner,two.id,"001234"),{status:409});
 assert.throws(()=>save(a.aowner,two.id,one.sku),{status:409});
 assert.throws(()=>ops.scan(db,a.bstaff,"001234"),{status:404});
 save(a.bowner,other.id,"001234");assert.equal(ops.scan(db,a.bstaff,"001234").item.id,other.id);
 assert.throws(()=>save(a.astaff,one.id,"ABC",1),{status:403});
 assert.throws(()=>save(a.aowner,one.id,"ABC",0),{status:409});
 assert.equal(save(a.aowner,one.id,"",1).version,2);
 assert.throws(()=>ops.scan(db,a.astaff,"001234"),{status:404});
 save(a.aowner,two.id,"001234");assert.equal(ops.scan(db,a.astaff,"001234").item.id,two.id);
 assert.equal(ops.productBarcode(db,a.aowner,one.id).events.length,2);
});
test("customer checkout atomic, idempotent, refund link, anonymous checkout unaffected",t=>{
 const {db,actors:a}=dbFor(t),c=register(db,a.aowner),item=makeItem(db,a.aowner,"Test stock");
 const payload=checkout(db,a.astaff,item,c.id),sale=business.checkout(db,a.astaff,payload);
 assert.equal(business.checkout(db,a.astaff,payload).sale.id,sale.sale.id);
 assert.equal(ops.customerHistory(db,a.aowner,c.id).count,1);
 assert.equal(sale.sale.customer,"");
 const anonymous=business.checkout(db,a.astaff,checkout(db,a.astaff,item));assert.notEqual(anonymous.sale.id,sale.sale.id);
 assert.equal(ops.customerHistory(db,a.aowner,c.id).count,1);
 business.refundSale(db,a.amanager,sale.sale.id,{reason:"Test refund",confirmed:true});
 const h=ops.customerHistory(db,a.aowner,c.id);
 assert.equal(h.totals[0].gross,h.totals[0].refunds);assert(h.rows[0].refunded_at);
 assert.equal(catalogue.pickItems(db,a.astaff).items[0].sellable,3);
 const p=checkout(db,a.astaff,item,c.id);
 ops.saveCustomer(db,a.aowner,{...c,archived:true,reason:"Customer request"},c.id);
 assert.throws(()=>business.checkout(db,a.astaff,p),{status:409});
 assert.equal(business.checkout(db,a.astaff,payload).sale.id,sale.sale.id);
 assert.equal(catalogue.pickItems(db,a.astaff).items[0].sellable,3);
});
test("direct customer checkout is denied when restricted or cross workspace",t=>{
 const {db,actors:a}=dbFor(t),c=register(db,a.aowner),item=makeItem(db,a.aowner,"Test stock");
 const other=register(db,a.bowner);
 assert.throws(()=>business.checkout(db,a.astaff,checkout(db,a.astaff,item,other.id)),{status:404});
 security.setAccess(db,a.aowner,"astaff",{allowed:["pos","sales"],version:0,reason:"No customer lookup"});
 assert.throws(()=>business.checkout(db,a.astaff,checkout(db,a.astaff,item,c.id)),{status:403});
 assert.equal(catalogue.pickItems(db,a.astaff).items[0].sellable,5);
 assert.deepEqual(security.needs("/api/operations/customer-lookup","POST"),["pos","customerLink"]);
 assert.deepEqual(security.needs("/api/operations/customers","GET"),["customers"]);
 assert.deepEqual(security.needs("/api/operations/reports","GET"),["finance"]);
});
test("reports use actual transactions, refund date and actor, isolate other businesses",t=>{
 const {db,actors:a}=dbFor(t),item=makeItem(db,a.aowner,"Test stock"),other=makeItem(db,a.bowner,"Other");
 const s=business.checkout(db,a.astaff,checkout(db,a.astaff,item));
 business.checkout(db,a.astaff,checkout(db,a.astaff,item));
 business.checkout(db,a.bstaff,checkout(db,a.bstaff,other));
 business.refundSale(db,a.amanager,s.sale.id,{reason:"Test refund",confirmed:true});
 const r=ops.reports(db,a.aowner,{from:day(),to:day()});
 assert.equal(r.totals[0].sales,2);assert.equal(r.totals[0].gross,1200);assert.equal(r.totals[0].net,600);
 assert.equal(r.products[0].units,2);assert.equal(r.products[0].refunded_units,1);
 assert.equal(r.employee[0].id,"astaff");assert.equal(r.employee[0].net,600);
 assert.equal(r.refundActors[0].id,"amanager");assert.equal(r.hourly.reduce((n,x)=>n+x.sales,0),2);
 assert.throws(()=>ops.reports(db,a.astaff),{status:403});
});
test("stock alert period, expired stock exclusion and low stock",t=>{
 const {db,actors:a}=dbFor(t),i=makeItem(db,a.aowner,"Test stock",2);
 const r=ops.alerts(db,a.aowner,{days:60});
 assert.equal(r.counts.soon,1);assert.equal(r.counts.low,1);assert.equal(r.rows[0].soon,2);
 assert.equal(ops.alerts(db,a.aowner,{days:10,kind:"soon"}).count,0);
 // Simulate passage of time on a test receipt, never modify actual stock history.
 db.prepare("UPDATE catalogue_batches SET expiry_date=? WHERE item_id=?").run("2000-01-01",i.id);
 const expired=ops.alerts(db,a.aowner,{kind:"expired"}).rows[0];
 assert.equal(expired.expired,2);assert.equal(expired.sellable,0);
 assert.equal(catalogue.pickPlan(db,a.astaff,i.id,1).can_fulfil,false);
 assert.equal(ops.alerts(db,a.bowner).count,0);
});
test("Phase 14 backup upgrades on restore; customer records survive new backup",t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),"dosely15-test-"));t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const {db,actors:a}=dbFor(t,false,path.join(folder,"source.sqlite"),true);register(db,a.aowner);
 const old=dbFor(t,13,path.join(folder,"old.sqlite")).db;
 const oldDir=path.join(folder,"old-backups"),oldSnap=b.createSnapshot(old,oldDir,b.canonicalSchema(migrations,13));
 const oldPath=path.join(oldDir,oldSnap.id);
 assert.equal(b.inspectSnapshot(oldPath,expected).schemaVersion,"13");
 const oldPlan=prepareRestore({source:oldPath,dataDir:path.join(folder,"old-restored"),backupDir:oldDir,expected});oldPlan.apply();oldPlan.close();
 const oldRestored=new DatabaseSync(path.join(folder,"old-restored","dosely.sqlite"));
 try{b.verifySchema(oldRestored,expected);assert.equal(oldRestored.prepare("SELECT COUNT(*) n FROM business_customers").get().n,0);}finally{oldRestored.close();}
 const backupDir=path.join(folder,"backups"),snap=b.createSnapshot(db,backupDir,expected);
 assert.equal(b.inspectSnapshot(path.join(backupDir,snap.id),expected).schemaVersion,"16");
 const restoredDir=path.join(folder,"restored"),plan=prepareRestore({source:path.join(backupDir,snap.id),dataDir:restoredDir,backupDir,expected});
 plan.apply();plan.close();const restored=new DatabaseSync(path.join(restoredDir,"dosely.sqlite"));try{assert.equal(restored.prepare("SELECT COUNT(*) n FROM business_customers").get().n,1);b.verifySchema(restored,expected);}finally{restored.close();}
});
