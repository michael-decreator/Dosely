const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {readFileSync,readdirSync}=require("node:fs");
const path=require("node:path");
const catalogue=require("../services/catalogue");
const migrationDir=path.join(__dirname,"../migrations");
const migrations=readdirSync(migrationDir).filter(n=>n.endsWith(".sql")).sort();
const migrate=(db,file)=>db.exec(readFileSync(path.join(migrationDir,file),"utf8"));
function fixture(t,{legacy=false,priorStock=false}={}){
 const db=new DatabaseSync(":memory:");t.after(()=>db.close());
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE app_metadata(key TEXT PRIMARY KEY,value TEXT); INSERT INTO app_metadata VALUES('schema_version','1');");
 for(const name of migrations.filter(n=>!n.startsWith("006")&&!n.startsWith("007")&&!n.startsWith("008")&&!n.startsWith("009")&&!n.startsWith("010")&&!n.startsWith("011")&&!n.startsWith("012")&&!n.startsWith("013")&&!n.startsWith("014")&&!n.startsWith("015")&&!n.startsWith("016")))migrate(db,name);
 const create=(w,role,id,employeeId)=>{
  db.prepare("INSERT OR IGNORE INTO workspaces(id,name) VALUES(?,?)").run(w,w);
  db.prepare("INSERT INTO users(id,full_name,email,password_hash) VALUES(?,?,?,?)").run(id,role,id+"@example.test","fixture");
  const membershipId="m-"+id;
  db.prepare("INSERT INTO memberships(id,workspace_id,user_id,employee_id,role,last_online_verified_at) VALUES(?,?,?,?,?,?)").run(membershipId,w,id,employeeId,role,Date.now());
  return {workspace:{id:w},user:{id,role,fullName:role,employeeId},membershipId};
 };
 const owner=create("w1","owner","u1","EMP001"),manager=create("w1","manager","u2","EMP002"),staff=create("w1","staff","u3","EMP003"),other=create("w2","owner","u4","EMP001");
 if(legacy){
  db.exec(`INSERT INTO catalogue_categories(id,workspace_id,name) VALUES('c0','w1','Legacy');
   INSERT INTO catalogue_products(id,workspace_id,category_id,name) VALUES('p0','w1','c0','Hand cream');
   INSERT INTO catalogue_items(id,workspace_id,product_id,variant,sku,cost_minor,markup_bps,low_stock_threshold) VALUES('i0','w1','p0','300mL','OLD123',4000,2450,5);
   INSERT INTO catalogue_audit(id,workspace_id,actor_user_id,actor_membership_id,actor_name,actor_employee_id,actor_role,entity_type,entity_id,action,reason,created_at)
   VALUES('a0','w1','u1','m-u1','owner','EMP001','owner','item','i0','item_created','Before migration','2026-01-01');`);
 }
 db.exec("BEGIN IMMEDIATE");try{migrate(db,migrations.find(n=>n.startsWith("006")));db.exec("COMMIT");}catch(e){db.exec("ROLLBACK");throw e;}
 if(priorStock){
   db.exec(`INSERT INTO catalogue_categories(id,workspace_id,name) VALUES('c0','w1','Legacy');
     INSERT INTO catalogue_products(id,workspace_id,category_id,name) VALUES('p0','w1','c0','Hand cream');
     INSERT INTO catalogue_items(id,workspace_id,product_id,variant,sku,cost_minor,markup_bps,low_stock_threshold,pricing_mode,manual_price_minor) VALUES('i0','w1','p0','300mL','OLD123',4000,2450,5,'manual',4980);
     INSERT INTO catalogue_stock_movements(id,workspace_id,item_id,kind,delta,unit_cost_minor,actor_membership_id,reason,created_at) VALUES('s0','w1','i0','opening',40,4000,'m-u1','Before upgrade','2026-01-01');`);
 }
 migrate(db,migrations.find(n=>n.startsWith("007")));
 const c=catalogue.category(db,owner,{name:"Cosmetics",reason:"Initial category"}).categories.find(c=>c.name==="Cosmetics");
 const categoryId=c.id;
 const product={productName:"Hand wash",categoryId,variant:"",cost:"20",markup:"25",pricingMode:"auto",manualPrice:"",openingQuantity:10,expiryPolicy:"none",lowStockThreshold:5,reason:"Initial product"};
 const add=(overrides={},actor=owner)=>catalogue.createItem(db,actor,{...product,...overrides});
 const update=(i,overrides={},actor=owner)=>catalogue.updateItem(db,actor,i.id,{...product,productName:i.product_name,categoryId:i.category_id,variant:i.variant,cost:(i.cost_minor/100).toFixed(2),markup:(i.markup_bps/100).toFixed(2),pricingMode:i.pricing_mode,manualPrice:(i.price_minor/100).toFixed(2),lowStockThreshold:i.low_stock_threshold,archived:i.archived,version:i.version,productVersion:i.product_version,reason:"Test update",...overrides});
 const stock=(i,kind,quantity,actor=owner,unitCost="20",extra={})=>catalogue.stock(db,actor,i.id,{kind,quantity,unitCost,version:i.version,reason:"Stock test",expiryPolicy:i.expiry_policy==="unclassified"?"none":i.expiry_policy,batchId:i.batches?.[0]?.id,...extra});
 const remove=(type,i,deleted,actor=owner)=>catalogue.remove(db,actor,type,i.id,{deleted,version:i.version,productVersion:i.product_version,reason:"Deletion test"});
 return {db,owner,manager,staff,other,c,product,add,update,stock,remove};
}
test("upgrade preserves legacy price, SKU, records and audit; quantity unknown",t=>{
 const f=fixture(t,{legacy:true});assert.equal(f.db.prepare("SELECT value FROM app_metadata").get().value,"7");
 const old=catalogue.list(f.db,f.owner).items.find(i=>i.id==="i0");
 assert.equal(old.sku,"OLD123");assert.equal(old.price_minor,4980);assert.equal(old.pricing_mode,"manual");assert.equal(old.available,null);
 assert(catalogue.audit(f.db,f.owner).some(e=>e.id==="a0"));
 assert.equal(f.stock(old,"opening",12).items.find(i=>i.id==="i0").available,12);
});
test("ceil automatic prices to whole cedi, never round whole up again",t=>{
 const f=fixture(t);
 const a=f.add({cost:"49.80",markup:"0"}).items[0]; assert.equal(a.price_minor,5000);
 const b=f.add({productName:"Other",cost:"10",markup:"25"}).items.find(i=>i.product_name==="Other");assert.equal(b.price_minor,1300);
 const c=f.add({productName:"Whole",cost:"40",markup:"25"}).items.find(i=>i.product_name==="Whole");assert.equal(c.price_minor,5000);
 const d=f.add({productName:"Small",cost:"0.01",markup:"0"}).items.find(i=>i.product_name==="Small");assert.equal(d.price_minor,100);
 const e=f.add({productName:"Free",cost:"0",markup:"0"}).items.find(i=>i.product_name==="Free");assert.equal(e.price_minor,0);
});
test("manual exact price and generated unique stable codes, client code ignored",t=>{
 const f=fixture(t);const a=f.add({pricingMode:"manual",manualPrice:"12.50",sku:"ATTACK"}).items[0];
 assert.equal(a.price_minor,1250);assert.match(a.sku,/^DS-[0-9A-F]{12}$/);
 const b=f.add({productId:a.product_id,productVersion:a.product_version,variant:"Lavender",sku:a.sku}).items.find(i=>i.variant==="Lavender");
 assert.notEqual(b.sku,a.sku);assert.equal(b.product_id,a.product_id);assert.equal(b.available,10);
 const changed=f.update(a,{pricingMode:"auto",markup:"25",sku:"CHANGED"}).items.find(i=>i.id===a.id);
 assert.equal(changed.sku,a.sku);assert.equal(changed.price_minor,2500);
});
test("owner-only default markup, version and audit, does not reprice existing item",t=>{
 const f=fixture(t);const item=f.add().items[0];const body={defaultMarkup:"60",version:0,reason:"Set target markup"};
 assert.equal(catalogue.list(f.db,f.owner).preferences.default_markup_bps,null);
 assert.throws(()=>catalogue.setPreferences(f.db,f.manager,body),{status:403});
 const data=catalogue.setPreferences(f.db,f.owner,body);assert.equal(data.preferences.default_markup_bps,6000);assert.equal(data.items[0].price_minor,item.price_minor);
 assert.throws(()=>catalogue.setPreferences(f.db,f.owner,{...body,defaultMarkup:"50"}),{status:409});
 assert(catalogue.audit(f.db,f.owner).some(e=>e.action==="default_markup_updated"));
});
test("stock receipts and corrections use item-specific ledger, version checks and audit",t=>{
 const f=fixture(t);const a=f.add().items[0];
 const b=f.add({productId:a.product_id,productVersion:a.product_version,variant:"Large",openingQuantity:4}).items.find(i=>i.variant==="Large");
 const next=f.stock(a,"receipt",15,f.manager,"18.75");assert.equal(next.items.find(i=>i.id===a.id).available,25);assert.equal(next.items.find(i=>i.id===b.id).available,4);
 const updated=next.items.find(i=>i.id===a.id);
 assert.throws(()=>f.stock(a,"receipt",15),{status:409});
 assert.throws(()=>f.stock(updated,"adjustment",20,f.manager),{status:403});
 const corrected=f.stock(updated,"adjustment",5,f.owner,"20",{batchId:a.batches[0].id}).items.find(i=>i.id===a.id);assert.equal(corrected.available,20);
 assert.equal(corrected.cost_minor,2000);assert.equal(f.db.prepare("SELECT unit_cost_minor FROM catalogue_stock_movements WHERE kind='receipt'").get().unit_cost_minor,1875);
 assert(catalogue.audit(f.db,f.owner).some(e=>e.action==="stock_receipt"&&e.actor_employee_id==="EMP002"&&e.before.available===10&&e.after.available===25));
 assert.throws(()=>f.db.exec("DELETE FROM catalogue_stock_movements"),/append only/);
});
test("duplicate opening count and invalid negative stock, manual price and markup blocked",t=>{
 const f=fixture(t);const a=f.add().items[0];
 assert.throws(()=>f.stock(a,"opening",2),{status:409});
 for(const body of [{openingQuantity:-1},{cost:"-1"},{markup:"1000.01"},{pricingMode:"manual",manualPrice:"-1"},{openingQuantity:1.5},{reason:" "}])assert.throws(()=>f.add(body),{status:400});
 assert.throws(()=>f.stock(a,"receipt",0),{status:400});
});
test("workspace isolation, staff block, owner audit only and manager deletion denied",t=>{
 const f=fixture(t);const i=f.add().items[0];
 assert.equal(catalogue.list(f.db,f.other).items.length,0);
 assert.throws(()=>f.add({},f.other),{status:404});
 assert.throws(()=>f.update(i,{},f.other),{status:404});
 assert.throws(()=>f.stock(i,"receipt",2,f.other),{status:404});
 assert.throws(()=>f.remove("item",i,1,f.other),{status:404});
 assert.throws(()=>f.remove("item",i,1,f.manager),{status:403});
 assert.throws(()=>catalogue.list(f.db,f.staff),{status:403});
 assert.throws(()=>catalogue.audit(f.db,f.manager),{status:403});
});
test("owner deletes and restores group or variant safely, blocked while stock remains",t=>{
 const f=fixture(t);const a=f.add().items[0];
 const d=f.add({productId:a.product_id,productVersion:a.product_version,variant:"Large",openingQuantity:0});
 const b=d.items.find(i=>i.variant==="Large"),p=d.products.find(p=>p.id===a.product_id);
 assert.throws(()=>f.remove("product",p,1),{status:409});
 assert.throws(()=>f.remove("category",f.c,1),{status:409});
 let next=f.remove("item",b,1);assert.equal(next.items.find(i=>i.id===b.id).deleted,1);assert.equal(catalogue.list(f.db,f.manager).items.length,1);
 assert.throws(()=>f.remove("item",a,1),{status:409});
 const a0=f.stock(a,"adjustment",0).items.find(i=>i.id===a.id);
 next=f.remove("product",p,1);assert.equal(catalogue.list(f.db,f.manager).items.length,0);
 const removedP=next.products.find(el=>el.id===p.id);assert.equal(removedP.deleted,1);
 const removedC=f.remove("category",f.c,1).categories.find(c=>c.id===f.c.id);assert.equal(removedC.deleted,1);
 assert.throws(()=>f.remove("product",removedP,0),{status:404});
 f.remove("category",removedC,0);
 next=f.remove("product",removedP,0);assert.equal(next.items.find(i=>i.id===a0.id).product_deleted,0);
 assert.equal(catalogue.list(f.db,f.manager).items.length,1);assert.equal(next.items.find(i=>i.id===b.id).deleted,1);
 next=f.remove("item",next.items.find(i=>i.id===b.id),0);
 assert.equal(catalogue.list(f.db,f.manager).items.length,2);
});
test("archive and shared group edits retained, append-only audit",t=>{
 const f=fixture(t);const a=f.add().items[0];f.add({productId:a.product_id,productVersion:a.product_version,variant:"Large",openingQuantity:0});
 const next=f.update(a,{productName:"New name",cost:"22"},f.manager);
 assert(next.items.every(i=>i.product_name==="New name"));assert.throws(()=>f.update(a,{cost:"23"}),{status:409});
 assert.throws(()=>f.db.exec("DELETE FROM catalogue_audit"),/append only/);
 assert.equal(catalogue.audit(f.db,f.other).length,0);
});

// Use relative dates so expiry tests remain valid after the year changes.
const offsetDay=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
test("FEFO uses expiry not receipt order; picks exact split; no mutation",t=>{
 const f=fixture(t);
 const a=f.add({expiryPolicy:"dated",lotNumber:"A-OLD",expiryDate:offsetDay(10),openingQuantity:50,shelfLocation:"A1"}).items[0];
 let next=f.stock(a,"adjustment",10).items[0]; // simulated physical count after earlier unrecorded usage
 next=f.stock(next,"receipt",30,f.manager,"22",{lotNumber:"B-NEW",expiryDate:offsetDay(60),shelfLocation:"A2"}).items[0];
 assert.equal(next.available,40);assert.equal(next.batches.length,2);
 const plan=catalogue.pickPlan(f.db,f.staff,a.id,15);
 assert.equal(plan.can_fulfil,true);assert.deepEqual(plan.picks.map(b=>[b.quantity,b.expiry_date]),[[10,offsetDay(10)],[5,offsetDay(60)]]);
 assert.equal(catalogue.list(f.db,f.owner).items[0].available,40);
 const urgent=f.stock(next,"receipt",3,f.manager,"22",{lotNumber:"C-LATER-RECEIVED",expiryDate:offsetDay(5)}).items[0];
 assert.equal(catalogue.pickPlan(f.db,f.staff,a.id,1).picks[0].expiry_date,offsetDay(5));
 assert.equal(urgent.next_expiry,offsetDay(5));
 assert.throws(()=>catalogue.pickPlan(f.db,f.other,a.id,1),{status:404});
});
test("expired, due-today and unknown stock excluded; insufficient plan rejected",t=>{
 const f=fixture(t,{priorStock:true});
 const expired=f.add({expiryPolicy:"dated",lotNumber:"EXPIRED",expiryDate:offsetDay(-1),openingQuantity:9}).items.find(i=>i.product_name==="Hand wash");
 assert.equal(expired.expired,9);assert.equal(expired.sellable,0);
 assert.equal(catalogue.pickPlan(f.db,f.staff,expired.id,1).can_fulfil,false);
 assert.throws(()=>f.stock(expired,"receipt",2,f.manager,"1",{lotNumber:"TODAY",expiryDate:offsetDay(0)}),{status:409});
 const legacy=catalogue.list(f.db,f.owner).items.find(i=>i.id==="i0");
 assert.equal(legacy.available,40);assert.equal(legacy.unverified,40);assert.equal(legacy.sellable,0);
 assert.equal(catalogue.pickPlan(f.db,f.staff,legacy.id,1).can_fulfil,false);
 const today=f.add({productName:"Today item",expiryPolicy:"dated",lotNumber:"TODAY",expiryDate:offsetDay(0)}).items.find(i=>i.product_name==="Today item");
 assert.equal(today.expired,10);
});
test("legacy stock is reconciled by count into multiple lots without changing total",t=>{
 const f=fixture(t,{priorStock:true});
 let i=catalogue.list(f.db,f.owner).items.find(i=>i.id==="i0");
 assert.equal(i.available,40);const batchId=i.batches[0].id;
 assert.throws(()=>f.stock(i,"reconcile",10,f.manager,"20",{batchId,expiryPolicy:"dated",lotNumber:"A",expiryDate:offsetDay(20)}),{status:403});
 i=f.stock(i,"reconcile",10,f.owner,"20",{batchId,expiryPolicy:"dated",lotNumber:"A",expiryDate:offsetDay(20)}).items.find(i=>i.id==="i0");
 assert.equal(i.available,40);assert.equal(i.unverified,30);assert.equal(i.sellable,10);
 i=f.stock(i,"reconcile",30,f.owner,"20",{batchId,expiryPolicy:"dated",lotNumber:"B",expiryDate:offsetDay(100)}).items.find(i=>i.id==="i0");
 assert.equal(i.available,40);assert.equal(i.sellable,40);assert.equal(i.unverified,0);
 assert.equal(i.expiry_policy,"dated");
 assert.equal(f.db.prepare("SELECT SUM(delta) AS n FROM catalogue_stock_movements WHERE item_id='i0'").get().n,40);
 assert(catalogue.audit(f.db,f.owner).some(e=>e.action==="batch_reconciled_transfer"));
});
test("expiry validation and legacy lot consistency; rollback invalid batch; no stock mutation",t=>{
 const f=fixture(t);
 for(const body of [{expiryPolicy:"dated",expiryDate:"2027-02-30",lotNumber:"A"},{expiryPolicy:"none",expiryDate:offsetDay(10)},{expiryPolicy:"unclassified"}])
   assert.throws(()=>f.add(body),{status:400});
 const a=f.add({expiryPolicy:"dated",lotNumber:"A",expiryDate:offsetDay(30)}).items[0];
 assert.throws(()=>f.stock(a,"receipt",10,f.owner,"10",{lotNumber:"A",expiryDate:offsetDay(31)}),{status:409});
 assert.throws(()=>f.stock(a,"receipt",10,f.owner,"10",{expiryPolicy:"none",lotNumber:"A"}),{status:409});
 assert.equal(catalogue.list(f.db,f.owner).items[0].available,10);
});
test("owner can correct one verified batch's details without changing another batch or stock",t=>{
 const f=fixture(t);let i=f.add({expiryPolicy:"dated",lotNumber:"A",expiryDate:offsetDay(30)}).items[0];
 const first=i.batches[0].id;
 i=f.stock(i,"receipt",5,f.manager,"20",{lotNumber:"B",expiryDate:offsetDay(60)}).items[0];
 const body={batchId:first,lotNumber:"A",expiryDate:offsetDay(20),shelfLocation:"Shelf 3"};
 assert.throws(()=>f.stock(i,"metadata",10,f.manager,"20",body),{status:403});
 i=f.stock(i,"metadata",10,f.owner,"20",body).items[0];
 assert.equal(i.available,15);assert.equal(i.batches.find(b=>b.id===first).expiry_date,offsetDay(20));assert.equal(i.batches.find(b=>b.lot_number==="B").expiry_date,offsetDay(60));
 assert(catalogue.audit(f.db,f.owner).some(e=>e.action==="batch_details_corrected"));
});

test("per-item history records creator, restocker, quantities and individual expiry dates",t=>{
 const f=fixture(t);
 const first=f.add({productName:"Paracetamol",expiryPolicy:"dated",openingQuantity:10,lotNumber:"LOT-A",expiryDate:"2090-06-30"},f.owner).items[0];
 const second=f.stock(first,"receipt",30,f.manager,"20",{lotNumber:"LOT-B",expiryDate:"2091-01-01"}).items[0];
 assert.equal(second.available,40);assert.equal(second.next_expiry,"2090-06-30");
 const h=catalogue.itemHistory(f.db,f.manager,first.id);
 assert.equal(h.created.actor_employee_id,"EMP001");
 assert.equal(h.lastRestock.actor_employee_id,"EMP002");
 assert.equal(h.lastRestock.after.quantity_change,30);
 assert.equal(h.lastRestock.after.expiry_date,"2091-01-01");
 assert(h.events.some(e=>e.action==="stock_opening"&&e.after.expiry_date==="2090-06-30"&&e.after.quantity_change===10));
 assert.equal(h.events.filter(e=>e.action==="stock_receipt").length,1);
 assert.deepEqual(catalogue.pickPlan(f.db,f.staff,first.id,15).picks.map(b=>[b.expiry_date,b.quantity]),[["2090-06-30",10],["2091-01-01",5]]);
 assert.throws(()=>catalogue.itemHistory(f.db,f.staff,first.id),{status:403});
 assert.throws(()=>catalogue.itemHistory(f.db,f.other,first.id),{status:404});
 const another=f.add({productName:"Separate product"}).items.find(i=>i.product_name==="Separate product");
 assert(!catalogue.itemHistory(f.db,f.owner,another.id).events.some(e=>e.after?.item_id===first.id));
});
test("history preserves original creator and last restock even after 200 other events",t=>{
 const f=fixture(t,{legacy:true});let i=f.add({productName:"Test product",openingQuantity:1}).items.find(i=>i.product_name==="Test product");
 i=f.stock(i,"receipt",1,f.manager).items.find(x=>x.id===i.id);
 for(let n=0;n<201;n++)i=f.update(i,{lowStockThreshold:n+20}).items.find(x=>x.id===i.id);
 const h=catalogue.itemHistory(f.db,f.owner,i.id);
 assert.equal(h.events.length,200);assert.equal(h.created.actor_employee_id,"EMP001");assert.equal(h.lastRestock.actor_employee_id,"EMP002");
 assert.equal(catalogue.itemHistory(f.db,f.owner,"i0").created.id,"a0");
});

test("new dated product and restock need no lot number",t=>{
 const f=fixture(t);let i=f.add({expiryPolicy:"dated",expiryDate:offsetDay(20),openingQuantity:10}).items[0];
 i=f.stock(i,"receipt",3,f.manager,"20",{expiryDate:offsetDay(30)}).items[0];
 assert.equal(i.available,13);assert.equal(i.batches.length,2);assert.notEqual(i.batches[0].lot_number,i.batches[1].lot_number);
 assert.equal(catalogue.pickPlan(f.db,f.staff,i.id,1).picks[0].lot_number,undefined);
});
