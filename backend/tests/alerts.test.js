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
const {getAlerts}=require("../services/alerts");
const inDays=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
test("alerts include actual empty stock, remaining expiry dates through day 14, and exclude depleted, archived, uncounted and other pharmacies",t=>{
 const {db,actors:a}=dbFor(t),owner=a.aowner;
 const zero=makeItem(db,owner,"Empty",0),soon=makeItem(db,owner,"Soon",3,inDays(14)),later=makeItem(db,owner,"Later",4,inDays(15)),expired=makeItem(db,owner,"Expired",2,inDays(-1));
 const today=makeItem(db,owner,"Today",1,inDays(0)),depleted=makeItem(db,owner,"Depleted",1,inDays(2)),archived=makeItem(db,owner,"Archived",0),other=makeItem(db,a.bowner,"Other Pharmacy",1,inDays(3));
 const cat=soon.category_id;
 // A legacy item without an opening count is unknown, rather than confirmed empty.
 db.prepare("INSERT INTO catalogue_products(id,workspace_id,category_id,name) VALUES(?,?,?,?)").run("unknown-p","a",cat,"Uncounted");
 db.prepare("INSERT INTO catalogue_items(id,workspace_id,product_id,sku,cost_minor,markup_bps,low_stock_threshold,pricing_mode) VALUES(?,?,?,?,?,?,?,?)").run("unknown","a","unknown-p","UNKNOWN",100,2000,5,"auto");
 db.prepare("UPDATE catalogue_items SET archived=1 WHERE id=?").run(archived.id);
 business.checkout(db,a.astaff,checkout(db,a.astaff,depleted));
 const r=getAlerts(db,a.astaff,{kind:"expiry"});
 assert.deepEqual(r.counts,{expiry:3,stock:2,refunds:0});
 assert.deepEqual(r.rows.map(x=>x.id),[expired.id,today.id,soon.id]);assert.equal(r.rows[2].expiry,inDays(14));assert.equal(r.rows[2].quantity,3);
 assert.deepEqual(getAlerts(db,owner,{kind:"stock"}).rows.map(x=>x.id),[depleted.id,zero.id]);
 assert.equal(getAlerts(db,a.bstaff,{kind:"expiry"}).rows[0].id,other.id);
 assert.equal(getAlerts(db,a.amanager).counts.expiry,3);
 // Restock clears zero-stock alert, while a new expiry never overwrites the old delivery.
 catalogue.stock(db,owner,zero.id,{kind:"receipt",quantity:5,unitCost:"5",expiryPolicy:"dated",expiryDate:inDays(30),version:zero.version,reason:"New stock"});
 catalogue.stock(db,owner,soon.id,{kind:"receipt",quantity:7,unitCost:"5",expiryPolicy:"dated",expiryDate:inDays(40),version:soon.version,reason:"New stock"});
 assert.equal(getAlerts(db,a.astaff).counts.stock,1);
 assert.equal(getAlerts(db,a.astaff,{kind:"expiry"}).rows.find(x=>x.id===soon.id).quantity,3);
 assert.throws(()=>getAlerts(db,null),{status:401});
 assert.throws(()=>getAlerts(db,owner,{kind:"private"}),{status:400});
});
test("refund feed is idempotent, date bounded, shared across roles without financial or customer data",t=>{
 const {db,actors:a}=dbFor(t),i=makeItem(db,a.aowner,"Medicine"),j=makeItem(db,a.bowner,"Other medicine");
 const s=business.checkout(db,a.astaff,checkout(db,a.astaff,i)).sale;
 const bSale=business.checkout(db,a.bstaff,checkout(db,a.bstaff,j)).sale;
 business.refundSale(db,a.amanager,s.id,{reason:"Private reason",confirmed:true});
 business.refundSale(db,a.amanager,s.id,{reason:"Retry request",confirmed:true});
 business.refundSale(db,a.bowner,bSale.id,{reason:"Other refund",confirmed:true});
 const read=getAlerts(db,a.astaff,{kind:"refunds"});
 assert.equal(read.counts.refunds,1);assert.equal(read.rows[0].invoice,s.invoice);
 assert.deepEqual(Object.keys(read.rows[0]),["id","invoice","created_at","actor_name","actor_employee_id","stock_returned"]);
 assert.equal(getAlerts(db,a.bstaff,{kind:"refunds"}).rows[0].invoice,bSale.invoice);
 assert.equal(getAlerts(db,a.astaff,{kind:"refunds"},Date.now()+14*86400000).counts.refunds,0);
});
