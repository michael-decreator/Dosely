"use strict";
const {randomUUID,randomBytes}=require("node:crypto"),catalogue=require("./catalogue");
const {CatalogueError}=catalogue;
const fail=(n,m)=>{throw new CatalogueError(n,m)};
const today=()=>new Date().toISOString().slice(0,10);
function workspace(auth,roles=["owner","manager"]){
 if(!auth?.workspace?.id||!auth?.membershipId||!auth?.user?.id)fail(401,"Sign in first.");
 if(!roles.includes(auth.user.role))fail(403,"Access denied.");
 return auth.workspace.id;
}
function text(x,label,min=0,max=100){
 if(typeof x!=="string"||x.trim().length<min||x.trim().length>max||/[\u0000-\u001f\u007f]/.test(x))fail(400,"Enter a valid "+label+".");
 return x.trim();
}
function number(x,min,max,label){if(!Number.isSafeInteger(x)||x<min||x>max)fail(400,"Invalid "+label+".");return x;}
function date(x){if(typeof x!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x+"T00:00:00Z"))||new Date(x+"T00:00:00Z").toISOString().slice(0,10)!==x)fail(400,"Invalid date.");return x;}
function period(q){const to=date(q.to||today()),from=date(q.from||to.slice(0,7)+"-01");if(to>today()||from>to||(Date.parse(to)-Date.parse(from))/86400000>365)fail(400,"Select a period of up to 366 days, ending today or earlier.");return {from,to};}
function pageFor(q){return number(Number(q.page??1),1,100000,"page");}
const paginate=(rows,count,page,limit=20)=>({rows,count,page,pages:Math.max(1,Math.ceil(count/limit))});
function tx(db,fn){db.exec("BEGIN IMMEDIATE");try{const r=fn();db.exec("COMMIT");return r;}catch(e){db.exec("ROLLBACK");throw e;}}
function audit(db,a,entity,id,action,reason){
 db.prepare("INSERT INTO operations_events VALUES(?,?,?,?,?,?,?,?,?,?)").run(randomUUID(),a.workspace.id,a.membershipId,a.user.fullName,a.user.employeeId,entity,id,action,reason,new Date().toISOString());
}
function events(db,a,entity,id){return db.prepare("SELECT actor_name,actor_employee_id,action,reason,created_at FROM operations_events WHERE workspace_id=? AND entity_type=? AND entity_id=? ORDER BY created_at DESC,rowid DESC LIMIT 30").all(a.workspace.id,entity,id);}
function customer(db,w,id){const r=db.prepare("SELECT id,code,name,phone,archived,version,created_at,updated_at FROM business_customers WHERE workspace_id=? AND id=?").get(w,id);if(!r)fail(404,"Customer not found.");return r;}
function customers(db,a,q={}){
 const w=workspace(a),page=pageFor(q),search=text(q.search??"","search",0,100),status=q.status||"active";if(!["active","archived","all"].includes(status))fail(400,"Invalid customer filter.");
 const args=[w,status,status,search,search,search],where="workspace_id=? AND (?='all' OR archived=(?='archived')) AND (instr(lower(name),lower(?))>0 OR instr(lower(code),lower(?))>0 OR instr(phone,?)>0)";
 const n=db.prepare("SELECT COUNT(*) n FROM business_customers WHERE "+where).get(...args).n;
 return paginate(db.prepare("SELECT id,code,name,phone,archived,version,created_at FROM business_customers WHERE "+where+" ORDER BY name COLLATE NOCASE,id LIMIT 20 OFFSET ?").all(...args,(page-1)*20),n,page);
}
function saveCustomer(db,a,body,id=null){
 const w=workspace(a),name=text(body.name,"customer name",1,100),phone=text(body.phone??"","phone",0,32),reason=text(body.reason??"","reason",3,250);
 if(phone&&!/^[+0-9() .-]{4,32}$/.test(phone))fail(400,"Use a phone number or leave it blank.");
 if(id===null&&(body.archived!==undefined&&body.archived!==false))fail(400,"New customers must be active.");
 return tx(db,()=>{
  const stamp=new Date().toISOString();
  if(id===null){
   id=randomUUID();const code="CU-"+randomBytes(6).toString("hex").toUpperCase();
   db.prepare("INSERT INTO business_customers(id,workspace_id,code,name,phone,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id,w,code,name,phone,stamp,stamp);audit(db,a,"customer",id,"Customer registered",reason);
  }else{
   const old=customer(db,w,id);if(old.version!==body.version)fail(409,"Customer changed. Refresh before editing.");
   if(typeof body.archived!=="boolean")fail(400,"Choose customer status.");
   db.prepare("UPDATE business_customers SET name=?,phone=?,archived=?,version=version+1,updated_at=? WHERE workspace_id=? AND id=?").run(name,phone,+body.archived,stamp,w,id);
   audit(db,a,"customer",id,old.archived!==+body.archived?(body.archived?"Customer archived":"Customer restored"):"Customer updated",reason);
  }
  return {customer:customer(db,w,id)};
 });
}
function lookupCustomer(db,a,code){
 const w=workspace(a,["owner","manager","staff"]),value=text(code,"customer code",3,40).toUpperCase();
 if(!/^CU-[A-F0-9]{12}$/.test(value))fail(404,"Active customer not found. Check the code.");
 const row=db.prepare("SELECT id,code,name FROM business_customers WHERE workspace_id=? AND code=? AND archived=0").get(w,value);
 if(!row)fail(404,"Active customer not found. Check the code.");
 return {customer:row}; // never provide contact details or purchase history to POS
}
function validateCustomer(db,w,id){
 const row=customer(db,w,id);if(row.archived)fail(409,"Customer is archived. Remove the customer link or ask a manager.");return row;
}
function customerHistory(db,a,id,q={}){
 const w=workspace(a),c=customer(db,w,id),page=pageFor(q),args=[w,id];
 const join=" FROM customer_sale_links l JOIN business_sales s ON s.workspace_id=l.workspace_id AND s.id=l.sale_id LEFT JOIN business_refunds r ON r.workspace_id=s.workspace_id AND r.sale_id=s.id WHERE l.workspace_id=? AND l.customer_id=?";
 const count=db.prepare("SELECT COUNT(*) n"+join).get(...args).n;
 const totals=db.prepare("SELECT s.currency,COUNT(*) transactions,COALESCE(SUM(s.total_minor),0) gross,COALESCE(SUM(CASE WHEN r.id IS NOT NULL THEN s.total_minor ELSE 0 END),0) refunds"+join+" GROUP BY s.currency").all(...args);
 const rows=db.prepare("SELECT s.id,s.invoice,s.created_at,s.currency,s.total_minor,s.payment,r.created_at refunded_at"+join+" ORDER BY s.created_at DESC,s.id DESC LIMIT 20 OFFSET ?").all(...args,(page-1)*20);
 return {customer:c,...paginate(rows,count,page),totals,events:events(db,a,"customer",id)};
}
function productBarcode(db,a,id){
 const w=workspace(a);
 const found=db.prepare("SELECT id FROM catalogue_items WHERE workspace_id=? AND id=? AND deleted=0").get(w,id);if(!found)fail(404,"Product not found.");
 const row=db.prepare("SELECT barcode,version,updated_at FROM catalogue_barcodes WHERE workspace_id=? AND item_id=?").get(w,id);
 return {barcode:row?.barcode||"",version:row?.version||0,events:events(db,a,"barcode",id)};
}
function barcodeValue(v){const code=text(v,"barcode",1,64);if(!/^[A-Za-z0-9._:+/-]+$/.test(code))fail(400,"Use a standard text barcode (letters, digits or . _ : + / -).");return code;}
function saveBarcode(db,a,id,body){
 const w=workspace(a),code=body.barcode===""?"":barcodeValue(body.barcode),reason=text(body.reason,"reason",3,250);
 return tx(db,()=>{
  const old=productBarcode(db,a,id);if(old.version!==body.version)fail(409,"Barcode changed. Refresh first.");
  // SQLite unique constraints allow multiple NULL values. Retain the version on removal.
  const normalized=code||null;
  if(code&&db.prepare("SELECT 1 FROM catalogue_items WHERE workspace_id=? AND sku=? COLLATE NOCASE AND id<>?").get(w,code,id))fail(409,"This barcode conflicts with another item code.");
  if(code&&db.prepare("SELECT 1 FROM catalogue_barcodes WHERE workspace_id=? AND barcode=? AND item_id<>?").get(w,code,id))fail(409,"This barcode already belongs to another item.");
  db.prepare("INSERT INTO catalogue_barcodes VALUES(?,?,?,?,?) ON CONFLICT(workspace_id,item_id) DO UPDATE SET barcode=excluded.barcode,version=excluded.version,updated_at=excluded.updated_at").run(w,id,normalized,old.version+1,new Date().toISOString());
  audit(db,a,"barcode",id,code?"Barcode saved":"Barcode removed",reason);
  return productBarcode(db,a,id);
 });
}
function scan(db,a,value){
 const w=workspace(a,["owner","manager","staff"]),code=barcodeValue(value);
 const alias=db.prepare("SELECT item_id FROM catalogue_barcodes WHERE workspace_id=? AND barcode=?").get(w,code);
 // SKU is a separate lookup fallback. If a barcode and item SKU collide,
 // registered barcode takes precedence, and barcode assignment rejects that ambiguity.
 const sku=db.prepare("SELECT id FROM catalogue_items WHERE workspace_id=? AND sku=? COLLATE NOCASE").get(w,code);
 if(alias&&sku&&alias.item_id!==sku.id)fail(409,"Barcode and item code conflict. Ask a manager to correct the mapping.");
 const id=alias?.item_id||sku?.id;
 if(!id)fail(404,"Barcode not found. Search by product name or ask a manager to assign it.");
 const item=catalogue.pickItems(db,a,id).items[0];
 if(!item)fail(404,"This product is unavailable or archived.");
 return {item};
}
function alerts(db,a,q={}){
 workspace(a);const days=number(Number(q.days??90),1,365,"alert window"),page=pageFor(q),kind=q.kind||"all",search=text(q.search??"","search",0,100).toLowerCase();if(!["all","expired","unverified","soon","low","uncounted"].includes(kind))fail(400,"Invalid alert filter.");
 const data=catalogue.list(db,a),items=data.items.filter(i=>!i.deleted&&!i.archived&&!i.product_deleted&&!i.category_deleted&&!i.category_archived);
 const rows=items.map(i=>{
  const relevant=(i.batches||[]).filter(b=>b.quantity>0&&(b.status==="expired"||b.status==="unverified"||(b.days_remaining>0&&b.days_remaining<=days)));
  const soon=relevant.filter(b=>b.days_remaining>0&&b.days_remaining<=days&&b.status!=="unverified").reduce((n,b)=>n+b.quantity,0);
  const low=i.available!==null&&i.sellable<=i.low_stock_threshold,uncounted=i.available===null;
  const flags={expired:i.expired,unverified:i.unverified,soon,low,uncounted};
  return {id:i.id,name:i.product_name+(i.variant?" · "+i.variant:""),sku:i.sku,category:i.category_name,quantity:i.available,sellable:i.sellable,threshold:i.low_stock_threshold,nextExpiry:i.next_expiry,...flags,attention:relevant.slice(0,10).map(b=>({id:b.id,expiry:b.expiry_date,quantity:b.quantity,status:b.status==="valid"?"expiring":b.status,shelf:b.shelf_location})),attentionCount:relevant.length};
 });
 const counts=Object.fromEntries(["expired","unverified","soon","low","uncounted"].map(k=>[k,rows.filter(x=>x[k]).length]));
 const matched=rows.filter(x=>(kind==="all"?x.expired||x.unverified||x.soon||x.low||x.uncounted:x[kind])&&[x.name,x.sku,x.category].some(v=>v.toLowerCase().includes(search))).sort((a,b)=>Number(!!b.expired)-Number(!!a.expired)||Number(!!b.unverified)-Number(!!a.unverified)||Number(!!b.low)-Number(!!a.low)||(a.nextExpiry||"9999").localeCompare(b.nextExpiry||"9999")||a.name.localeCompare(b.name));
 return {...paginate(matched.slice((page-1)*20,page*20),matched.length,page),counts,days,today:data.today};
}
function reports(db,a,q={}){
 const w=workspace(a),{from,to}=period(q),args=[w,from,to];
 // Attribute refunds to the original seller, on refund date; separate refund actors.
 const employee=db.prepare(`WITH events AS (
 SELECT actor_membership_id id,actor_name name,actor_employee_id employee, currency,1 sales,0 refunds,total_minor gross,0 refunded FROM business_sales WHERE workspace_id=? AND substr(created_at,1,10) BETWEEN ? AND ?
 UNION ALL SELECT s.actor_membership_id,s.actor_name,s.actor_employee_id,s.currency,0,1,0,s.total_minor FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND substr(r.created_at,1,10) BETWEEN ? AND ?
 ) SELECT id,name,employee,currency,SUM(sales) sales,SUM(refunds) refunds,SUM(gross) gross,SUM(refunded) refunded,SUM(gross-refunded) net FROM events GROUP BY id,currency ORDER BY net DESC,id LIMIT 100`).all(...args,...args);
 const refundActors=db.prepare("SELECT r.actor_membership_id id,r.actor_name name,r.actor_employee_id employee,s.currency,COUNT(*) refunds,SUM(s.total_minor) amount FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND substr(r.created_at,1,10) BETWEEN ? AND ? GROUP BY r.actor_membership_id,s.currency ORDER BY amount DESC LIMIT 100").all(...args);
 // Product lines have historical unit prices. Legacy discounts are sale-level;
 // report line revenue before discounts and separately show refunded line amounts.
 const products=db.prepare(`WITH events AS (
 SELECT l.item_id id,l.name name,l.sku,s.currency,l.quantity units,0 refunded_units,l.quantity*l.unit_price_minor gross,0 refunded FROM business_sale_lines l JOIN business_sales s ON s.workspace_id=l.workspace_id AND s.id=l.sale_id WHERE s.workspace_id=? AND substr(s.created_at,1,10) BETWEEN ? AND ?
 UNION ALL SELECT l.item_id,l.name,l.sku,s.currency,0,l.quantity,0,l.quantity*l.unit_price_minor FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id JOIN business_sale_lines l ON l.workspace_id=s.workspace_id AND l.sale_id=s.id WHERE r.workspace_id=? AND substr(r.created_at,1,10) BETWEEN ? AND ?
 ) SELECT id,name,sku,currency,SUM(units) units,SUM(refunded_units) refunded_units,SUM(gross) gross,SUM(refunded) refunded,SUM(gross-refunded) net FROM events GROUP BY id,currency ORDER BY gross DESC,id LIMIT 100`).all(...args,...args);
 const hourly=db.prepare("SELECT substr(created_at,12,2) hour,currency,COUNT(*) sales,SUM(total_minor) gross FROM business_sales WHERE workspace_id=? AND substr(created_at,1,10) BETWEEN ? AND ? GROUP BY hour,currency ORDER BY hour").all(...args);
 const totals=db.prepare(`WITH events AS (
 SELECT currency,1 sales,0 refunds,total_minor gross,0 refunded,discount_minor discount FROM business_sales WHERE workspace_id=? AND substr(created_at,1,10) BETWEEN ? AND ?
 UNION ALL SELECT s.currency,0,1,0,s.total_minor,0 FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND substr(r.created_at,1,10) BETWEEN ? AND ?
 ) SELECT currency,SUM(sales) sales,SUM(refunds) refunds,SUM(gross) gross,SUM(refunded) refunded,SUM(gross-refunded) net,SUM(discount) discount FROM events GROUP BY currency`).all(...args,...args);
 return {from,to,employee,refundActors,products,hourly,totals,limit:100};
}
module.exports={customers,saveCustomer,lookupCustomer,customerHistory,validateCustomer,productBarcode,saveBarcode,scan,alerts,reports};
