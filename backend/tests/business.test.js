const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {readFileSync,readdirSync}=require("node:fs");
const path=require("node:path");
const catalogue=require("../services/catalogue");
const business=require("../services/business");
const {randomUUID,createHash}=require("node:crypto");
const migrationDir=path.join(__dirname,"../migrations");
const migrations=readdirSync(migrationDir).filter(n=>n.endsWith(".sql")).sort();
const migrate=(db,file)=>db.exec(readFileSync(path.join(migrationDir,file),"utf8"));
function fixture(t,{legacy=false,priorStock=false,legacySales=false}={}){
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
 migrate(db,migrations.find(n=>n.startsWith("008")));
 if(!legacySales){migrate(db,migrations.find(n=>n.startsWith("009")));migrate(db,migrations.find(n=>n.startsWith("010")));migrate(db,migrations.find(n=>n.startsWith("011")));migrate(db,migrations.find(n=>n.startsWith("012")));migrate(db,migrations.find(n=>n.startsWith("013")));migrate(db,migrations.find(n=>n.startsWith("014")));migrate(db,migrations.find(n=>n.startsWith("015")));migrate(db,migrations.find(n=>n.startsWith("016")));}
 const c=catalogue.category(db,owner,{name:"Cosmetics",reason:"Initial category"}).categories.find(c=>c.name==="Cosmetics");
 const categoryId=c.id;
 const product={productName:"Hand wash",categoryId,variant:"",cost:"20",markup:"25",pricingMode:"auto",manualPrice:"",openingQuantity:10,expiryPolicy:"none",lowStockThreshold:5,reason:"Initial product"};
 const add=(overrides={},actor=owner)=>catalogue.createItem(db,actor,{...product,...overrides});
 const update=(i,overrides={},actor=owner)=>catalogue.updateItem(db,actor,i.id,{...product,productName:i.product_name,categoryId:i.category_id,variant:i.variant,cost:(i.cost_minor/100).toFixed(2),markup:(i.markup_bps/100).toFixed(2),pricingMode:i.pricing_mode,manualPrice:(i.price_minor/100).toFixed(2),lowStockThreshold:i.low_stock_threshold,archived:i.archived,version:i.version,productVersion:i.product_version,reason:"Test update",...overrides});
 const stock=(i,kind,quantity,actor=owner,unitCost="20",extra={})=>catalogue.stock(db,actor,i.id,{kind,quantity,unitCost,version:i.version,reason:"Stock test",expiryPolicy:i.expiry_policy==="unclassified"?"none":i.expiry_policy,batchId:i.batches?.[0]?.id,...extra});
 const remove=(type,i,deleted,actor=owner)=>catalogue.remove(db,actor,type,i.id,{deleted,version:i.version,productVersion:i.product_version,reason:"Deletion test"});
 return {db,owner,manager,staff,other,c,product,add,update,stock,remove};
}

const future=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
function line(f,i,qty,actor=f.staff){const plan=catalogue.pickPlan(f.db,actor,i.id,qty);return {itemId:i.id,quantity:qty,version:plan.item.version,unitPriceMinor:plan.item.price_minor,picks:plan.picks.map(p=>({id:p.id,quantity:p.quantity,expiryDate:p.expiry_date}))};}
const body=lines=>({requestId:randomUUID(),lines,checkoutVersion:2,confirmed:true,payment:"Cash",cashReceived:"10000"});
test("checkout deducts oldest expiry first, snapshots exact receipt cost and records audit; retry is idempotent",t=>{
 const f=fixture(t);let i=f.add({expiryPolicy:"dated",expiryDate:future(30),openingQuantity:10}).items[0];
 i=f.stock(i,"receipt",30,f.manager,"22",{expiryDate:future(60)}).items[0];
 const b={...body([line(f,i,15)]),cashReceived:"400"};
 const r=business.checkout(f.db,f.staff,b);assert.equal(r.sale.total_minor,37500);assert.equal(r.sale.cost_minor,undefined);assert.equal(r.sale.cash_received_minor,40000);assert.equal(r.sale.change_minor,2500);assert.equal(r.sale.discount_minor,0);assert.equal(r.sale.customer,"");
 assert.deepEqual(r.lines[0].picks.map(p=>p.quantity),[10,5]);
 const after=catalogue.list(f.db,f.owner).items.find(x=>x.id===i.id);assert.equal(after.available,25);assert.deepEqual(after.batches.map(b=>b.quantity),[0,25]);
 assert.equal(business.checkout(f.db,f.staff,b).sale.id,r.sale.id);
 assert.equal(catalogue.list(f.db,f.owner).items[0].available,25);
 assert.equal(business.invoice(f.db,f.owner,r.sale.id).sale.cost_minor,31000);
 assert.equal(catalogue.itemHistory(f.db,f.owner,i.id).events.filter(e=>e.action==="stock_sale").length,2);
 assert.throws(()=>business.checkout(f.db,f.staff,{...b,cashReceived:"401"}),{status:409});
});
test("cart cannot sell expired stock or altered price, and full multi-line checkout rolls back",t=>{
 const f=fixture(t);const a=f.add().items[0];const expired=f.add({productName:"Expired",expiryPolicy:"dated",expiryDate:future(-1)}).items.find(i=>i.product_name==="Expired");
 assert.equal(catalogue.pickPlan(f.db,f.staff,expired.id,1).can_fulfil,false);
 const l=line(f,a,1),fake={...l,itemId:expired.id};
 assert.throws(()=>business.checkout(f.db,f.staff,body([l,fake])),{status:409});
 assert.equal(catalogue.list(f.db,f.owner).items.find(i=>i.id===a.id).available,10);
 assert.throws(()=>business.checkout(f.db,f.staff,body([{...l,unitPriceMinor:1}])),{status:409});
 assert.throws(()=>business.checkout(f.db,f.staff,body([{...l,picks:[{...l.picks[0],quantity:2}]}])),{status:409});
 assert.throws(()=>business.checkout(f.db,f.staff,{...body([l]),confirmed:false}),{status:400});
 assert.equal(business.sales(f.db,f.owner).count,0);
});
test("owner and manager financial report includes real costs and expenses; staff has own receipts only; workspaces isolated",t=>{
 const f=fixture(t);const i=f.add().items[0];const r=business.checkout(f.db,f.staff,body([line(f,i,2)]));
 const fresh=catalogue.list(f.db,f.owner).items[0];business.checkout(f.db,f.owner,body([line(f,fresh,1,f.owner)]));
 business.addExpense(f.db,f.manager,{category:"Rent",amount:"4.00",description:"Daily rent",date:future(0)});
 const d=business.summary(f.db,f.manager);assert.equal(d.revenue,7500);assert.equal(d.cost,6000);assert.equal(d.gross_profit,1500);assert.equal(d.expenses,400);assert.equal(d.net_profit,1100);
 assert.equal(business.summary(f.db,f.staff).revenue,5000);assert.equal(business.summary(f.db,f.staff).net_profit,undefined);assert.equal(business.sales(f.db,f.staff).count,1);
 assert.equal(business.sales(f.db,f.other).count,0);assert.throws(()=>business.invoice(f.db,f.other,r.sale.id),{status:404});assert.throws(()=>business.expenses(f.db,f.staff),{status:403});
 assert.equal(business.expenses(f.db,f.owner).count,1);assert.throws(()=>f.db.exec("DELETE FROM business_sales"),/append only/);
});
test("count correction groups matching expiry dates and preserves distinct dates",t=>{
 const f=fixture(t);let i=f.add({expiryPolicy:"dated",expiryDate:future(30),openingQuantity:10}).items[0];
 i=f.stock(i,"receipt",30,f.manager,"22",{expiryDate:future(30)}).items[0];
 i=f.stock(i,"receipt",3,f.manager,"22",{expiryDate:future(60)}).items[0];
 const b={version:i.version,expiryKind:"dated",expiryDate:future(30),count:25,reason:"Physical shelf count"};
 assert.throws(()=>catalogue.reconcileCount(f.db,f.manager,i.id,b),{status:403});
 assert.throws(()=>catalogue.reconcileCount(f.db,f.owner,i.id,{...b,count:50}),{status:409});
 const a=catalogue.reconcileCount(f.db,f.owner,i.id,b).items[0];assert.equal(a.available,28);assert.deepEqual(a.batches.map(x=>x.quantity),[0,25,3]);
 assert.throws(()=>catalogue.reconcileCount(f.db,f.owner,i.id,b),{status:409});
});
test("unknown legacy cost is not invented in profit report",t=>{
 const f=fixture(t,{priorStock:true});let i=catalogue.list(f.db,f.owner).items.find(x=>x.id==="i0");i=f.stock(i,"reconcile",10,f.owner,"20",{expiryPolicy:"dated",expiryDate:future(30)}).items.find(x=>x.id==="i0");
 business.checkout(f.db,f.staff,body([line(f,i,1)]));assert.equal(business.summary(f.db,f.owner).net_profit,null);
});

test("physical count increases only for verified date with unambiguous purchase cost",t=>{
 const f=fixture(t);const i=f.add({expiryPolicy:"dated",expiryDate:future(30),openingQuantity:10}).items[0];
 const after=catalogue.reconcileCount(f.db,f.owner,i.id,{version:i.version,expiryKind:"dated",expiryDate:future(30),count:12,reason:"Two units overlooked"}).items[0];
 assert.equal(after.available,12);assert.equal(after.batches[0].received_quantity,10);assert.equal(after.batches[0].unit_cost_minor,2000);
});

test("cash checkout rejects missing, invalid and insufficient tender without deducting stock",t=>{
 const f=fixture(t),i=f.add().items[0],l=line(f,i,1);
 for(const cashReceived of [undefined,"","24.99","-5","25.001",25,"NaN"]){
  assert.throws(()=>business.checkout(f.db,f.staff,{...body([l]),cashReceived}),{status:400});
 }
 assert.throws(()=>business.checkout(f.db,f.staff,{...body([l]),discount:"1"}),{status:400});
 assert.throws(()=>business.checkout(f.db,f.staff,{...body([l]),customer:"Example"}),{status:400});
 assert.equal(business.sales(f.db,f.owner).count,0);
 assert.equal(catalogue.list(f.db,f.owner).items[0].available,10);
 const r=business.checkout(f.db,f.staff,{...body([l]),cashReceived:"25"});
 assert.equal(r.sale.change_minor,0);
});
test("noncash payments never record cash received or change",t=>{
 const f=fixture(t),i=f.add().items[0];
 for(const payment of ["Mobile money","Card","Other"]){
  const fresh=catalogue.list(f.db,f.owner).items.find(x=>x.id===i.id);
  const b={...body([line(f,fresh,1)]),payment};
  assert.throws(()=>business.checkout(f.db,f.staff,b),{status:400});
  delete b.cashReceived;
  const r=business.checkout(f.db,f.staff,b);
  assert.equal(r.sale.total_minor,2500);assert.equal(r.sale.cash_received_minor,null);assert.equal(r.sale.change_minor,null);
 }
 assert.equal(business.summary(f.db,f.owner).revenue,7500);
});
test("migration preserves historical discount and customer, never invents old tender, and safely retries Phase 8 receipt",t=>{
 const f=fixture(t,{legacySales:true}),i=f.add().items[0],lines=[line(f,i,1)];
 const b={requestId:randomUUID(),lines,confirmed:true,payment:"Cash",discount:"5",customer:"Historical customer"};
 const hash=createHash("sha256").update(JSON.stringify({lines,customer:b.customer,payment:b.payment,discount:500,actor:f.staff.membershipId})).digest("hex");
 f.db.prepare("INSERT INTO business_sales VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("old","w1",b.requestId,hash,"OLD-INVOICE",f.staff.membershipId,"staff","EMP003",b.customer,b.payment,"GHS",2500,500,2000,2000,new Date().toISOString());
 migrate(f.db,migrations.find(n=>n.startsWith("009")));migrate(f.db,migrations.find(n=>n.startsWith("010")));migrate(f.db,migrations.find(n=>n.startsWith("011")));migrate(f.db,migrations.find(n=>n.startsWith("012")));migrate(f.db,migrations.find(n=>n.startsWith("013")));migrate(f.db,migrations.find(n=>n.startsWith("014")));migrate(f.db,migrations.find(n=>n.startsWith("015")));migrate(f.db,migrations.find(n=>n.startsWith("016")));
 const r=business.checkout(f.db,f.staff,b);
 assert.equal(r.sale.id,"old");assert.equal(r.sale.discount_minor,500);assert.equal(r.sale.customer,b.customer);
 assert.equal(r.sale.cash_received_minor,null);assert.equal(r.sale.change_minor,null);assert.equal(r.sale.total_minor,2000);
 assert.equal(business.summary(f.db,f.owner).revenue,2000);
 assert.throws(()=>business.checkout(f.db,f.staff,{...b,requestId:randomUUID()}),{status:400});
 assert.equal(business.sales(f.db,f.owner).count,1);
 assert.equal(catalogue.list(f.db,f.owner).items[0].available,10);
 assert.throws(()=>f.db.prepare("UPDATE business_sales SET cash_received_minor=3000 WHERE id=?").run("old"),/append only/);
});
test("database guard rejects incorrect change and new nonzero discounts",t=>{
 const f=fixture(t);
 const insert=f.db.prepare("INSERT INTO business_sales(id,workspace_id,request_id,request_hash,invoice,actor_membership_id,actor_name,actor_employee_id,customer,payment,currency,subtotal_minor,discount_minor,total_minor,cost_minor,created_at,cash_received_minor,change_minor) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
 const args=(payment,discount,cash,change)=>[randomUUID(),"w1",randomUUID(),"hash",randomUUID(),f.staff.membershipId,"staff","EMP003","",payment,"GHS",2500,discount,2500-discount,2000,new Date().toISOString(),cash,change];
 assert.throws(()=>insert.run(...args("Cash",0,3500,999)),/Invalid cash checkout/);
 assert.throws(()=>insert.run(...args("Cash",0,null,null)),/Invalid cash checkout/);
 assert.throws(()=>insert.run(...args("Cash",500,3000,1000)),/Invalid cash checkout/);
 assert.throws(()=>insert.run(...args("Card",0,2500,0)),/Invalid cash checkout/);
});

test("full refund is authorized, append-only, idempotent, and does not restore products",t=>{
 const f=fixture(t),i=f.add().items[0],r=business.checkout(f.db,f.staff,body([line(f,i,1)]));
 assert.throws(()=>business.refundSale(f.db,f.staff,r.sale.id,{reason:"Returned item",confirmed:true}),{status:403});
 assert.throws(()=>business.refundSale(f.db,f.other,r.sale.id,{reason:"Returned item",confirmed:true}),{status:404});
 assert.throws(()=>business.refundSale(f.db,f.manager,r.sale.id,{reason:"Returned item",confirmed:false}),{status:400});
 const refunded=business.refundSale(f.db,f.manager,r.sale.id,{reason:"Returned item",confirmed:true});
 assert.equal(refunded.refund.actor_employee_id,"EMP002");assert.equal(refunded.sale.total_minor,2500);
 assert.equal(business.refundSale(f.db,f.manager,r.sale.id,{reason:"Returned item",confirmed:true}).refund.id,refunded.refund.id);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM business_refunds").get().n,1);
 assert.equal(catalogue.list(f.db,f.owner).items[0].available,9);
 assert.equal(business.invoice(f.db,f.staff,r.sale.id).refund.id,refunded.refund.id);
 assert.throws(()=>f.db.exec("DELETE FROM business_refunds"),/append only/);
 const summary=business.summary(f.db,f.owner);assert.equal(summary.revenue,0);assert.equal(summary.grossRevenue,2500);assert.equal(summary.refunds,2500);assert.equal(summary.cost,2000);assert.equal(summary.net_profit,-2000);
 assert.equal(summary.today.total,0);assert.equal(summary.methods[0].total,0);
 assert.equal(business.summary(f.db,f.staff).revenue,0);
 assert.equal(business.sales(f.db,f.owner,{status:"refunded",search:"Hand wash",payment:"Cash"}).count,1);
 assert.equal(business.sales(f.db,f.owner,{status:"completed"}).count,0);
 assert.equal(business.sales(f.db,f.other,{status:"refunded"}).count,0);
});
test("cash count uses net cash not tender, excludes card, records difference and detects stale figures",t=>{
 const f=fixture(t),i=f.add().items[0],cash=business.checkout(f.db,f.staff,{...body([line(f,i,1)]),cashReceived:"100"});
 const fresh=()=>catalogue.list(f.db,f.owner).items[0];
 const card={...body([line(f,fresh(),1)]),payment:"Card"};delete card.cashReceived;business.checkout(f.db,f.staff,card);
 business.refundSale(f.db,f.manager,cash.sale.id,{reason:"Return",confirmed:true});
 const figures=business.cashCounts(f.db,f.owner);assert.equal(figures.cash_sales_minor,2500);assert.equal(figures.cash_refunds_minor,2500);
 assert.throws(()=>business.cashCounts(f.db,f.staff),{status:403});
 const b={requestId:randomUUID(),day:future(0),opening:"100",otherIn:"10",otherOut:"5",counted:"103",notes:"Counted cash short",salesMinor:2500,refundsMinor:2500};
 assert.throws(()=>business.recordCashCount(f.db,f.staff,b),{status:403});
 assert.throws(()=>business.recordCashCount(f.db,f.owner,{...b,notes:""}),{status:400});
 assert.throws(()=>business.recordCashCount(f.db,f.owner,{...b,salesMinor:0}),{status:409});
 const count=business.recordCashCount(f.db,f.owner,b).counts[0];assert.equal(count.expected_minor,10500);assert.equal(count.variance_minor,-200);assert.equal(count.actor_employee_id,"EMP001");
 assert.equal(business.recordCashCount(f.db,f.owner,b).counts.length,1);
 assert.throws(()=>business.recordCashCount(f.db,f.owner,{...b,counted:"104"}),{status:409});
 assert.equal(business.cashCounts(f.db,f.other).counts.length,0);
 assert.throws(()=>f.db.exec("DELETE FROM business_cash_counts"),/append only/);
 const daily=business.dailySales(f.db,f.manager);assert.equal(daily.sales.length,2);assert.equal(daily.refunds.length,1);assert.equal(daily.refunds[0].actor_employee_id,"EMP002");assert.throws(()=>business.dailySales(f.db,f.staff),{status:403});
});
test("refunds of older sales reduce only the period of refund",t=>{
 const f=fixture(t,{legacySales:true}),i=f.add().items[0],lines=[line(f,i,1)],requestId=randomUUID();
 f.db.prepare("INSERT INTO business_sales VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("old-day","w1",requestId,"hash","OLD-DAY",f.staff.membershipId,"staff","EMP003","","Cash","GHS",2500,0,2500,2000,future(-2)+"T12:00:00.000Z");
 migrate(f.db,migrations.find(n=>n.startsWith("009")));migrate(f.db,migrations.find(n=>n.startsWith("010")));migrate(f.db,migrations.find(n=>n.startsWith("011")));migrate(f.db,migrations.find(n=>n.startsWith("012")));migrate(f.db,migrations.find(n=>n.startsWith("013")));migrate(f.db,migrations.find(n=>n.startsWith("014")));migrate(f.db,migrations.find(n=>n.startsWith("015")));migrate(f.db,migrations.find(n=>n.startsWith("016")));
 business.refundSale(f.db,f.manager,"old-day",{reason:"Returned later",confirmed:true});
 const prior=business.summary(f.db,f.owner,{from:future(-2),to:future(-2)}),now=business.summary(f.db,f.owner,{from:future(0),to:future(0)});
 assert.equal(prior.revenue,2500);assert.equal(prior.refunds,0);assert.equal(now.revenue,-2500);assert.equal(now.refunds,2500);assert.equal(now.daily[0].revenue,-2500);assert.equal(now.cost,0);
});

test("verified refund restores exact expiring stock, clears empty alert, reverses cost, and cannot duplicate",t=>{
 const f=fixture(t);let a=f.add({expiryPolicy:"dated",expiryDate:future(7),openingQuantity:4}).items[0];
 a=f.stock(a,"receipt",6,f.owner,"22",{expiryDate:future(60)}).items[0];
 const b=f.add({productName:"Soap",openingQuantity:3}).items.find(i=>i.product_name==="Soap");
 const s=business.checkout(f.db,f.staff,body([line(f,a,10),line(f,b,3)]));
 const current=()=>catalogue.list(f.db,f.owner).items.find(i=>i.id===a.id);
 const alerts=require("../services/alerts").getAlerts;
 assert.equal(current().available,0);
 assert.equal(alerts(f.db,f.staff,{kind:"stock"}).counts.stock,2);
 const history=business.sales(f.db,f.staff,{search:"Soap"}).rows[0];
 assert.deepEqual(history.products.map(p=>[p.name,p.quantity]),[["Hand wash",10],["Soap",3]]);
 assert.equal(business.sales(f.db,f.other).rows.length,0);
 assert.equal(business.sales(f.db,f.staff,{search:a.sku}).count,1);
 const payload={reason:"Cancelled at counter",confirmed:true,returnToStock:true,stockConfirmed:true};
 assert.throws(()=>business.refundSale(f.db,f.manager,s.sale.id,{...payload,stockConfirmed:false}),{status:400});
 assert.throws(()=>business.refundSale(f.db,f.staff,s.sale.id,payload),{status:403});
 assert.throws(()=>business.refundSale(f.db,f.other,s.sale.id,payload),{status:404});
 const r=business.refundSale(f.db,f.manager,s.sale.id,payload);
 assert.equal(r.refund.stock_returned,1);
 assert.deepEqual(current().batches.map(b=>[b.quantity,b.received_quantity,b.expiry_date,b.unit_cost_minor]),[[4,4,future(7),2000],[6,6,future(60),2200]]);
 assert.equal(current().available,10);
 assert.equal(alerts(f.db,f.staff,{kind:"stock"}).counts.stock,0);
 assert.equal(alerts(f.db,f.staff,{kind:"expiry"}).rows[0].quantity,4);
 assert.equal(alerts(f.db,f.staff,{kind:"refunds"}).rows[0].stock_returned,1);
 assert.equal(business.sales(f.db,f.owner).rows[0].stock_returned,1);
 assert.equal(business.summary(f.db,f.owner).cost,0);assert.equal(business.summary(f.db,f.owner).net_profit,0);
 assert.equal(catalogue.itemHistory(f.db,f.owner,a.id).events.filter(e=>e.action==="stock_refund_return").length,2);
 assert.equal(business.refundSale(f.db,f.manager,s.sale.id,payload).refund.id,r.refund.id);
 assert.equal(current().available,10);
});
test("ineligible stock cannot be restored; full rollback and refund-only still works",t=>{
 const f=fixture(t),a=f.add().items[0],b=f.add({productName:"Soap"}).items.find(i=>i.product_name==="Soap");
 const s=business.checkout(f.db,f.staff,body([line(f,a,2),line(f,b,1)]));
 const stock=()=>catalogue.list(f.db,f.owner).items.find(i=>i.id===a.id).available;
 f.db.prepare("UPDATE catalogue_items SET archived=1 WHERE id=?").run(b.id);
 const payload={reason:"Cancelled sale",confirmed:true,returnToStock:true,stockConfirmed:true};
 assert.throws(()=>business.refundSale(f.db,f.owner,s.sale.id,payload),{status:409});
 assert.equal(stock(),8);assert.equal(business.invoice(f.db,f.owner,s.sale.id).refund,null);
 const r=business.refundSale(f.db,f.owner,s.sale.id,{...payload,returnToStock:false});
 assert.equal(r.refund.stock_returned,0);assert.equal(stock(),8);
 assert.equal(business.refundSale(f.db,f.owner,s.sale.id,payload).refund.stock_returned,0);
 assert.equal(stock(),8);
});
test("manager denied stock permission cannot restore stock through refunds",t=>{
 const f=fixture(t),i=f.add().items[0],s=business.checkout(f.db,f.staff,body([line(f,i,2)]));
 f.db.prepare("INSERT INTO employee_permissions(workspace_id,membership_id,denied_json,version,updated_at) VALUES(?,?,?,1,?)").run(f.owner.workspace.id,f.manager.membershipId,'["stock"]',new Date().toISOString());
 const payload={reason:"Cancelled sale",confirmed:true,returnToStock:true,stockConfirmed:true};
 assert.throws(()=>business.refundSale(f.db,f.manager,s.sale.id,payload),{status:403});
 assert.equal(business.refundSale(f.db,f.manager,s.sale.id,{...payload,returnToStock:false}).refund.stock_returned,0);
});
test("old refund records survive migration without silently restocking past sales",t=>{
 const f=fixture(t,{legacySales:true});
 for(const n of migrations.filter(n=>Number(n.slice(0,3))>=9&&Number(n.slice(0,3))<=15))migrate(f.db,n);
 const i=f.add().items[0];
 // Genuine historic rows, created before the new refund stock column existed.
 const id=randomUUID(),stamp=new Date().toISOString();
 f.db.prepare("INSERT INTO business_sales(id,workspace_id,request_id,request_hash,invoice,actor_membership_id,actor_name,actor_employee_id,customer,payment,currency,subtotal_minor,discount_minor,total_minor,cost_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id,"w1","request-"+id,"hash","OLD-"+id,f.staff.membershipId,"staff","EMP003","","Card","GHS",2500,0,2500,2000,stamp);
 f.db.prepare("INSERT INTO business_refunds(id,workspace_id,sale_id,actor_membership_id,actor_name,actor_employee_id,reason,created_at) VALUES(?,?,?,?,?,?,?,?)").run(randomUUID(),"w1",id,f.owner.membershipId,"owner","EMP001","Historical refund",stamp);
 migrate(f.db,migrations.find(n=>n.startsWith("016")));
 assert.equal(business.invoice(f.db,f.owner,id).refund.stock_returned,0);
 assert.equal(catalogue.list(f.db,f.owner).items[0].available,i.available);
 assert.equal(business.summary(f.db,f.owner).cost,2000);
 assert.throws(()=>f.db.prepare("UPDATE business_refunds SET stock_returned=1").run(),/append only/);
});
test("a product that expires after checkout cannot be returned to sellable stock",t=>{
 const f=fixture(t),i=f.add({expiryPolicy:"dated",expiryDate:future(1)}).items[0];
 const s=business.checkout(f.db,f.staff,body([line(f,i,3)]));
 t.mock.timers.enable({apis:["Date"],now:Date.now()+2*86400000});
 const payload={reason:"Late return",confirmed:true,returnToStock:true,stockConfirmed:true};
 assert.throws(()=>business.refundSale(f.db,f.owner,s.sale.id,payload),{status:409});
 assert.equal(business.invoice(f.db,f.owner,s.sale.id).refund,null);
 const item=catalogue.list(f.db,f.owner).items[0];assert.equal(item.available,7);assert.equal(item.sellable,0);
 assert.equal(business.refundSale(f.db,f.owner,s.sale.id,{...payload,returnToStock:false}).refund.stock_returned,0);
});
