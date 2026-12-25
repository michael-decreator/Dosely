const {randomUUID,createHash}=require("node:crypto");
const catalogue=require("./catalogue");
const {CatalogueError}=catalogue;
const fail=(status,message)=>{throw new CatalogueError(status,message);};
const stamp=()=>new Date().toISOString(), today=()=>stamp().slice(0,10);
const methods=["Cash","Mobile money","Card","Bank transfer","Other"];
function context(auth){
 if(!auth?.workspace?.id||!auth?.membershipId||!auth?.user?.id)fail(401,"Sign in first.");
 if(!["owner","manager"].includes(auth.user.role))fail(403,"Access denied.");
 return auth.workspace.id;
}
function txt(v,label,min=0,max=120){if(typeof v!=="string"||v.trim().length<min||v.trim().length>max)fail(400,label+" is invalid.");return v.trim();}
function int(v,min,max,label){if(!Number.isSafeInteger(v)||v<min||v>max)fail(400,label+" is invalid.");return v;}
function date(v,label){if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+"T00:00:00Z"))||new Date(v+"T00:00:00Z").toISOString().slice(0,10)!==v)fail(400,"Enter a valid "+label+".");return v;}
function tx(db,fn){db.exec("BEGIN IMMEDIATE");try{const result=fn();db.exec("COMMIT");return result;}catch(e){db.exec("ROLLBACK");throw e;}}
const money=(v,label)=>catalogue.decimal(v,100000000000,label);
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const currency=(db,w)=>db.prepare("SELECT currency FROM workspace_settings WHERE workspace_id=?").get(w)?.currency||"GHS";
const actor=a=>[a.membershipId,a.user.fullName,a.user.employeeId];
function getSupplier(db,w,id){
 const s=db.prepare("SELECT * FROM procurement_suppliers WHERE workspace_id=? AND id=?").get(w,id);
 if(!s)fail(404,"Supplier not found.");return s;
}
function suppliers(db,auth,q={}){
 const w=context(auth),s=txt(q.search??"","Search",0,100),status=q.status||"active";
 if(!["all","active","archived"].includes(status))fail(400,"Invalid supplier filter.");
 const page=int(Number(q.page??1),1,100000,"Page"),limit=20;
 const where="WHERE s.workspace_id=? AND (?='all' OR s.archived=(?='archived')) AND (instr(lower(s.name),lower(?))>0 OR instr(lower(s.phone),lower(?))>0 OR instr(lower(s.email),lower(?))>0)";
 const args=[w,status,status,s,s,s],count=db.prepare("SELECT COUNT(*) AS n FROM procurement_suppliers s "+where).get(...args).n;
 const rows=db.prepare(`SELECT s.*,
 COALESCE((SELECT SUM(t.amount_minor) FROM all_supplier_spending t WHERE t.workspace_id=s.workspace_id AND t.supplier_id=s.id),0) AS spent_minor,
 COALESCE((SELECT SUM(i.total_minor) FROM procurement_invoices i WHERE i.workspace_id=s.workspace_id AND i.supplier_id=s.id),0) AS purchased_minor,
 COALESCE((SELECT SUM(p.amount_minor) FROM procurement_payments p JOIN procurement_invoices i ON i.workspace_id=p.workspace_id AND i.id=p.invoice_id WHERE i.workspace_id=s.workspace_id AND i.supplier_id=s.id),0) AS paid_minor
 FROM procurement_suppliers s ${where} ORDER BY s.name,s.id LIMIT ? OFFSET ?`).all(...args,limit,(page-1)*limit).map(s=>({...s,balance_minor:s.purchased_minor-s.paid_minor}));
 const totals=db.prepare("SELECT COUNT(*) AS active FROM procurement_suppliers WHERE workspace_id=? AND archived=0").get(w);
 const purchases=db.prepare("SELECT COALESCE(SUM(total_minor),0) AS total FROM procurement_invoices WHERE workspace_id=?").get(w).total;
 const paid=db.prepare("SELECT COALESCE(SUM(amount_minor),0) AS total FROM procurement_payments WHERE workspace_id=?").get(w).total;
 const spent=db.prepare("SELECT COALESCE(SUM(amount_minor),0) AS n FROM all_supplier_spending WHERE workspace_id=?").get(w).n;
 return {rows,count,page,pages:Math.max(1,Math.ceil(count/limit)),currency:currency(db,w),totals:{...totals,purchases,paid,balance:purchases-paid,spent}};
}
function saveSupplier(db,auth,body,id=null){
 const w=context(auth),name=txt(body.name,"Supplier name",2,120),phone=txt(body.phone??"","Phone",0,50),email=txt(body.email??"","Email",0,120),address=txt(body.address??"","Address",0,250),notes=txt(body.notes??"","Notes",0,500),reason=txt(body.reason,"Reason",3,500);
 if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,"Enter a valid email or leave it blank.");
 const archived=id?int(body.archived,0,1,"Status"):0;
 return tx(db,()=>{
  const old=id?getSupplier(db,w,id):null;
  if(old&&old.version!==body.version)fail(409,"Supplier changed. Refresh and try again.");
  if(db.prepare("SELECT 1 FROM procurement_suppliers WHERE workspace_id=? AND name=? COLLATE NOCASE AND id<>?").get(w,name,id||""))fail(409,"A supplier with this name already exists.");
  if(old){db.prepare("UPDATE procurement_suppliers SET name=?,phone=?,email=?,address=?,notes=?,archived=?,version=version+1,updated_at=? WHERE workspace_id=? AND id=?").run(name,phone,email,address,notes,archived,stamp(),w,id);}
  else{id=randomUUID();db.prepare("INSERT INTO procurement_suppliers(id,workspace_id,name,phone,email,address,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(id,w,name,phone,email,address,notes,stamp(),stamp());}
  const supplier=getSupplier(db,w,id);
  db.prepare("INSERT INTO procurement_supplier_events VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(randomUUID(),w,id,...actor(auth),old?"updated":"created",reason,old?JSON.stringify(old):null,JSON.stringify(supplier),stamp());
  return {supplier};
 });
}
function supplierDetails(db,auth,id){
 const w=context(auth),supplier=getSupplier(db,w,id);
 const events=db.prepare("SELECT action,reason,actor_name,actor_employee_id,created_at FROM procurement_supplier_events WHERE workspace_id=? AND supplier_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100").all(w,id);
 return {supplier,events,...spending(db,auth,id)};
}
function supplierOptions(db,auth){
 const w=context(auth);
 return {suppliers:db.prepare("SELECT id,name FROM procurement_suppliers WHERE workspace_id=? AND archived=0 ORDER BY name,id").all(w)};
}
function spending(db,auth,id,q={}){
 const w=context(auth);getSupplier(db,w,id);
 const page=int(Number(q.page??1),1,100000,"Page"),limit=10;
 const totals=db.prepare("SELECT COUNT(*) AS count,COALESCE(SUM(amount_minor),0) AS spent FROM all_supplier_spending WHERE workspace_id=? AND supplier_id=?").get(w,id);
 const records=db.prepare("SELECT * FROM all_supplier_spending WHERE workspace_id=? AND supplier_id=? ORDER BY expense_date DESC,created_at DESC,id DESC LIMIT ? OFFSET ?").all(w,id,limit,(page-1)*limit);
 return {records,...totals,page,pages:Math.max(1,Math.ceil(totals.count/limit)),currency:currency(db,w)};
}
function recordSpending(db,auth,id,body){
 const w=context(auth),requestId=txt(body.requestId,"Request reference",12,80),amount=money(body.amount,"Amount"),day=date(body.date,"payment date"),notes=txt(body.notes??"","Notes",0,250);
 if(!amount||day>today())fail(400,"Enter a positive amount and today's or an earlier date.");
 const requestHash=hash({id,amount,day,notes});
 return tx(db,()=>{
  const existing=db.prepare("SELECT * FROM supplier_spending WHERE workspace_id=? AND request_id=?").get(w,requestId);
  if(existing){if(existing.request_hash!==requestHash||existing.actor_membership_id!==auth.membershipId)fail(409,"This spending reference has already been used.");return {id:existing.id};}
  const supplier=getSupplier(db,w,id);if(supplier.archived)fail(409,"Restore this supplier before recording new spending.");
  const recordId=randomUUID();
  db.prepare("INSERT INTO supplier_spending VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(recordId,w,id,supplier.name,requestId,requestHash,amount,day,notes,...actor(auth),stamp());
  return {id:recordId};
 });
}
const balanceQuery=`SELECT i.*,COALESCE((SELECT SUM(p.amount_minor) FROM procurement_payments p WHERE p.workspace_id=i.workspace_id AND p.invoice_id=i.id),0) AS paid_minor FROM procurement_invoices i`;
function withBalance(i){return {...i,balance_minor:i.total_minor-i.paid_minor};}
function invoice(db,auth,id){
 const w=context(auth),i=db.prepare(balanceQuery+" WHERE i.workspace_id=? AND i.id=?").get(w,id);
 if(!i)fail(404,"Purchase not found.");
 const lines=db.prepare("SELECT id,item_id,item_name,sku,quantity,expiry_kind,expiry_date,unit_cost_minor FROM procurement_lines WHERE workspace_id=? AND invoice_id=? ORDER BY rowid").all(w,id);
 const payments=db.prepare("SELECT id,amount_minor,payment_method,payment_date,reference,notes,actor_name,actor_employee_id,created_at FROM procurement_payments WHERE workspace_id=? AND invoice_id=? ORDER BY created_at,rowid").all(w,id);
 return {invoice:withBalance(i),lines,payments};
}
function purchases(db,auth,q={}){
 const w=context(auth),search=txt(q.search??"","Search",0,100),supplier=txt(q.supplierId??"","Supplier",0,80),status=q.status||"all";
 if(!["all","paid","unpaid","overdue"].includes(status))fail(400,"Invalid purchase filter.");
 let from=q.from?date(q.from,"start date"):"1900-01-01",to=q.to?date(q.to,"end date"):today();
 if(from>to||to>today())fail(400,"Choose valid invoice dates.");
 const page=int(Number(q.page??1),1,100000,"Page"),limit=20;
 const args=[w,from,to,supplier,supplier,search,search,search];
 const query=`WITH records AS (${balanceQuery} WHERE i.workspace_id=? AND i.invoice_date BETWEEN ? AND ? AND (?='' OR i.supplier_id=?) AND (instr(lower(i.reference),lower(?))>0 OR instr(lower(i.supplier_name),lower(?))>0 OR EXISTS(SELECT 1 FROM procurement_lines l WHERE l.workspace_id=i.workspace_id AND l.invoice_id=i.id AND instr(lower(l.item_name),lower(?))>0)))`;
 const filter=" WHERE (?='all' OR (?='paid' AND paid_minor=total_minor) OR (?='unpaid' AND paid_minor<total_minor) OR (?='overdue' AND paid_minor<total_minor AND due_date<?))"; 
 // Keep filter placeholder count explicit.
 const binds=[...args,status,status,status,status,today()];
 const count=db.prepare(query+" SELECT COUNT(*) AS n FROM records"+filter).get(...binds).n;
 const rows=db.prepare(query+" SELECT * FROM records"+filter+" ORDER BY invoice_date DESC,created_at DESC,id LIMIT ? OFFSET ?").all(...binds,limit,(page-1)*limit).map(withBalance);
 return {rows,count,page,pages:Math.max(1,Math.ceil(count/limit)),currency:currency(db,w)};
}
function makePayment(db,auth,i,body,requestId,requestHash){
 const w=auth.workspace.id,amount=money(body.amount,"Payment amount"),method=body.method,day=date(body.paymentDate,"payment date"),ref=txt(body.reference??"","Payment reference",0,120),notes=txt(body.notes??"","Payment notes",0,500);
 if(!methods.includes(method)||day>today()||day<i.invoice_date||amount<=0)fail(400,"Choose a positive payment and a date between invoice date and today.");
 if(body.confirmed!==true)fail(400,"Confirm the actual supplier payment has been made.");
 if(amount>i.balance_minor)fail(409,"Payment exceeds the outstanding balance.");
 db.prepare("INSERT INTO procurement_payments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(randomUUID(),w,i.id,requestId,requestHash,amount,method,day,ref,notes,...actor(auth),stamp());
}
function receive(db,auth,body){
 const w=context(auth),requestId=txt(body.requestId,"Request reference",12,80),supplierId=txt(body.supplierId,"Supplier",1,80),reference=txt(body.reference,"Supplier invoice reference",1,120),day=date(body.invoiceDate,"invoice date"),due=body.dueDate?date(body.dueDate,"due date"):null,notes=txt(body.notes??"","Invoice notes",0,500);
 if(day>today()||(due&&due<day))fail(400,"Invoice or due date is invalid.");
 if(body.confirmed!==true)fail(400,"Confirm the stock has been physically received and expiry dates checked.");
 if(!Array.isArray(body.lines)||!body.lines.length||body.lines.length>50)fail(400,"Add between 1 and 50 stock lines.");
 if(body.lines.some(l=>!l||typeof l!=="object"||Array.isArray(l)))fail(400,"Invalid stock line.");
 const lines=body.lines.map(l=>({itemId:txt(l.itemId,"Item",1,80),version:int(l.version,0,1000000000,"Item version"),quantity:int(l.quantity,1,100000000,"Quantity"),unitCost:txt(l.unitCost,"Unit cost",1,14),expiryPolicy:l.expiryPolicy,expiryDate:l.expiryDate||"",shelfLocation:txt(l.shelfLocation??"","Shelf location",0,100)}));
 if(body.payment&&(typeof body.payment!=="object"||Array.isArray(body.payment)))fail(400,"Invalid payment details.");
 const requestHash=hash({supplierId,reference,day,due,notes,lines,payment:body.payment??null});
 let total=0;for(const l of lines){total+=l.quantity*catalogue.decimal(l.unitCost,100000000,"Purchase unit cost");if(!Number.isSafeInteger(total)||total>100000000000)fail(400,"Purchase total exceeds supported range.");}
 return tx(db,()=>{
  const old=db.prepare("SELECT id,request_hash,actor_membership_id FROM procurement_invoices WHERE workspace_id=? AND request_id=?").get(w,requestId);
  if(old){if(old.request_hash!==requestHash||old.actor_membership_id!==auth.membershipId)fail(409,"This purchase reference has already been used.");return invoice(db,auth,old.id);}
  const supplier=getSupplier(db,w,supplierId);if(supplier.archived)fail(409,"Restore the supplier before receiving stock.");
  if(db.prepare("SELECT 1 FROM procurement_invoices WHERE workspace_id=? AND supplier_id=? AND reference=? COLLATE NOCASE").get(w,supplierId,reference))fail(409,"That supplier invoice was already recorded. Open it in Purchase history.");
  // Check all original versions before any receipt. Repeated items with different expiries are allowed.
  const versions=new Map();
  for(const l of lines){const row=db.prepare("SELECT version FROM catalogue_items WHERE workspace_id=? AND id=? AND deleted=0").get(w,l.itemId);if(!row)fail(404,"Product not found.");if(row.version!==l.version)fail(409,"Inventory changed. Refresh and reselect the product.");versions.set(l.itemId,row.version);}
  const id=randomUUID(),reason="Received supplier invoice "+reference+" ("+id+")";
  db.prepare("INSERT INTO procurement_invoices VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id,w,supplierId,supplier.name,reference,requestId,requestHash,day,due,notes,currency(db,w),total,...actor(auth),stamp());
  for(const l of lines){
   const r=catalogue.receivePurchaseLine(db,auth,l.itemId,{...l,version:versions.get(l.itemId),reason,supplierId});
   versions.set(l.itemId,versions.get(l.itemId)+1);
   db.prepare("INSERT INTO procurement_lines VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(randomUUID(),w,id,l.itemId,r.batch.id,r.name,r.sku,r.quantity,r.batch.expiry_kind,r.batch.expiry_date,r.cost);
  }
  if(body.payment)makePayment(db,auth,invoice(db,auth,id).invoice,body.payment,"initial:"+requestId,hash(body.payment));
  return invoice(db,auth,id);
 });
}
function pay(db,auth,id,body){
 const w=context(auth),requestId=txt(body.requestId,"Request reference",12,80);
 if(requestId.startsWith("initial:"))fail(400,"Invalid payment reference.");
 const requestHash=hash({id,amount:body.amount,method:body.method,paymentDate:body.paymentDate,reference:body.reference??"",notes:body.notes??"",confirmed:body.confirmed});
 return tx(db,()=>{
  const old=db.prepare("SELECT * FROM procurement_payments WHERE workspace_id=? AND request_id=?").get(w,requestId);
  if(old){if(old.request_hash!==requestHash||old.invoice_id!==id||old.actor_membership_id!==auth.membershipId)fail(409,"This payment request was already used.");return invoice(db,auth,id);}
  makePayment(db,auth,invoice(db,auth,id).invoice,body,requestId,requestHash);return invoice(db,auth,id);
 });
}
module.exports={suppliers,saveSupplier,supplierDetails,supplierOptions,spending,recordSpending,purchases,invoice,receive,pay};
