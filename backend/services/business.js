const {randomUUID,createHash}=require("node:crypto");
const catalogue=require("./catalogue");
const {CatalogueError}=catalogue;
const fail=(status,message)=>{throw new CatalogueError(status,message);};
const today=()=>new Date().toISOString().slice(0,10);
function context(auth,management=false){
 if(!auth?.workspace?.id||!auth?.membershipId||!auth?.user?.id)fail(401,"Sign in first.");
 if(!(management?["owner","manager"]:["owner","manager","staff"]).includes(auth.user.role))fail(403,"Access denied.");
 return auth.workspace.id;
}
const isStaff=auth=>auth.user.role==="staff";
function txt(v,label,max=120,min=0){if(typeof v!=="string"||v.trim().length<min||v.trim().length>max)fail(400,"Invalid "+label+".");return v.trim();}
function int(v,min,max,label){if(!Number.isSafeInteger(v)||v<min||v>max)fail(400,"Invalid "+label+".");return v;}
function date(v){if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+"T00:00:00Z"))||new Date(v+"T00:00:00Z").toISOString().slice(0,10)!==v)fail(400,"Invalid date.");return v;}
function period(q={}){
 const to=date(q.to||today()),from=date(q.from||to.slice(0,7)+"-01");
 if(from>to||to>today()||(Date.parse(to)-Date.parse(from))/86400000>365)fail(400,"Choose a valid period of up to 366 days, ending today or earlier.");
 return {from,to};
}
function unit(db,w){return db.prepare("SELECT currency FROM workspace_settings WHERE workspace_id=?").get(w)?.currency||"GHS";}
function tx(db,fn){db.exec("BEGIN IMMEDIATE");try{const result=fn();db.exec("COMMIT");return result;}catch(e){db.exec("ROLLBACK");throw e;}}
function invoice(db,auth,id){
 const w=context(auth);
 const s=db.prepare("SELECT id,invoice,customer,payment,currency,subtotal_minor,discount_minor,total_minor,cash_received_minor,change_minor,created_at,actor_name,actor_employee_id,cost_minor FROM business_sales WHERE workspace_id=? AND id=? AND (?=0 OR actor_membership_id=?)").get(w,id,+isStaff(auth),auth.membershipId);
 if(!s)fail(404,"Sale not found.");
 const lines=db.prepare("SELECT id,name,sku,quantity,unit_price_minor,cost_minor FROM business_sale_lines WHERE workspace_id=? AND sale_id=? ORDER BY rowid").all(w,id);
 if(isStaff(auth)){delete s.cost_minor;lines.forEach(l=>delete l.cost_minor);}
 const refund=db.prepare("SELECT id,actor_name,actor_employee_id,reason,created_at,stock_returned FROM business_refunds WHERE workspace_id=? AND sale_id=?").get(w,id)||null;
 return {sale:s,refund,lines:lines.map(l=>({...l,picks:db.prepare("SELECT expiry_date,quantity FROM business_sale_picks WHERE line_id=? ORDER BY rowid").all(l.id)}))};
}
function checkout(db,auth,body){
 const w=context(auth),requestId=txt(body.requestId,"request ID",80,12);
 if(body.confirmed!==true)fail(400,"Confirm the physical expiry dates first.");
 if(!Array.isArray(body.lines)||!body.lines.length||body.lines.length>50)fail(400,"Add between 1 and 50 different items.");
 const lines=body.lines.map(l=>{
  if(!l||!Array.isArray(l.picks)||!l.picks.length||l.picks.length>100)fail(400,"Check stock for all cart items.");
  return {itemId:txt(l.itemId,"item ID",100,1),quantity:int(l.quantity,1,100000,"quantity"),version:int(l.version,1,Number.MAX_SAFE_INTEGER,"item version"),unitPriceMinor:int(l.unitPriceMinor,0,1100000000,"unit price"),picks:l.picks.map(p=>({id:txt(p.id,"stock reference",100,1),quantity:int(p.quantity,1,100000,"pick quantity"),expiryDate:p.expiryDate===null?null:date(p.expiryDate)}))};
 });
 if(new Set(lines.map(l=>l.itemId)).size!==lines.length)fail(400,"Duplicate cart item.");
 const payment=txt(body.payment,"payment",20);
 if(!["Cash","Mobile money","Card","Other"].includes(payment))fail(400,"Choose a payment method.");
 const subtotal=lines.reduce((n,l)=>n+l.quantity*l.unitPriceMinor,0);
 int(subtotal,0,100000000000,"cart total");
 const legacy=body.checkoutVersion===undefined;
 if(!legacy&&![2,3].includes(body.checkoutVersion))fail(400,"Unsupported checkout version. Refresh Dosely.");
 let cashReceived=null,hash,customerId=null;
 if(legacy){
  // An already completed Phase 8 checkout may safely be retried after upgrading.
  // Never complete a new checkout with an outdated request format.
  const customer=txt(body.customer??"","customer",100),discount=catalogue.decimal(body.discount??"0",100000000000,"Discount");
  hash=createHash("sha256").update(JSON.stringify({lines,customer,payment,discount,actor:auth.membershipId})).digest("hex");
 }else{
  if((body.customer??"")!==""||(body.discount!==undefined&&body.discount!=="0"))fail(400,"Discounts and customer details are not used in the new checkout.");
  if(payment==="Cash"){
   cashReceived=catalogue.decimal(body.cashReceived,100000000000,"Cash received");
   if(cashReceived<subtotal)fail(400,"Cash received must cover the total.");
  }else if(body.cashReceived!==undefined&&body.cashReceived!==null)fail(400,"Cash received applies only to cash payments.");
  if(body.checkoutVersion===3)customerId=txt(body.customerId,"customer reference",100,1);
  else if(body.customerId!==undefined)fail(400,"Use the supported customer checkout format.");
  const hashed=body.checkoutVersion===3?{version:3,lines,payment,cashReceived,actor:auth.membershipId,customerId}:{version:2,lines,payment,cashReceived,actor:auth.membershipId};
  hash=createHash("sha256").update(JSON.stringify(hashed)).digest("hex");
 }
 return tx(db,()=>{
  const previous=db.prepare("SELECT id,request_hash FROM business_sales WHERE workspace_id=? AND request_id=?").get(w,requestId);
  if(previous){if(previous.request_hash!==hash)fail(409,"This checkout reference is already used. Check your sales history.");return invoice(db,auth,previous.id);}
  if(legacy)fail(400,"Older checkout was not recorded. Start a new sale with the updated checkout.");
  if(customerId){
   if(!require("./sharedSecurity").access(db,auth).includes("customerLink"))fail(403,"Customer linking is restricted. Ask the owner.");
   require("./operations").validateCustomer(db,w,customerId);
  }
  const id=randomUUID(),reference="DS-"+id.toUpperCase(),stamp=new Date().toISOString();
  const taken=lines.map(l=>catalogue.consumeSale(db,auth,l,reference));
  const cost=taken.some(l=>l.cost===null)?null:taken.reduce((n,l)=>n+l.cost,0);
  if(cost!==null)int(cost,0,Number.MAX_SAFE_INTEGER,"cost total");
  db.prepare("INSERT INTO business_sales(id,workspace_id,request_id,request_hash,invoice,actor_membership_id,actor_name,actor_employee_id,customer,payment,currency,subtotal_minor,discount_minor,total_minor,cost_minor,created_at,cash_received_minor,change_minor) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id,w,requestId,hash,reference,auth.membershipId,auth.user.fullName,auth.user.employeeId,"",payment,unit(db,w),subtotal,0,subtotal,cost,stamp,cashReceived,cashReceived===null?null:cashReceived-subtotal);
  if(customerId)db.prepare("INSERT INTO customer_sale_links VALUES(?,?,?,?)").run(w,id,customerId,stamp);
  for(let i=0;i<taken.length;i++){
   const l=taken[i],lineId=randomUUID();
   db.prepare("INSERT INTO business_sale_lines VALUES(?,?,?,?,?,?,?,?,?)").run(lineId,w,id,lines[i].itemId,l.name,l.sku,l.quantity,l.unitPriceMinor,l.cost);
   for(const p of l.picks)db.prepare("INSERT INTO business_sale_picks VALUES(?,?,?,?,?,?)").run(randomUUID(),lineId,p.id,p.expiry_date,p.quantity,p.unit_cost_minor);
  }
  return invoice(db,auth,id);
 });
}
function sales(db,auth,q={}){
 const w=context(auth),{from,to}=period(q),staff=isStaff(auth),page=int(Number(q.page??1),1,100000,"page"),limit=20,search=txt(q.search??"","search",100);
 const payment=q.payment||"",status=q.status||"all";
 if(payment&&!["Cash","Mobile money","Card","Other"].includes(payment))fail(400,"Invalid payment filter.");
 if(!["all","completed","refunded"].includes(status))fail(400,"Invalid status filter.");
 const args=[w,from,to,+staff,auth.membershipId,payment,payment,status,status,search,search,search,search,search,search];
 const where="s.workspace_id=? AND substr(s.created_at,1,10) BETWEEN ? AND ? AND (?=0 OR s.actor_membership_id=?) AND (?='' OR s.payment=?) AND (?='all' OR (?='refunded')=(r.id IS NOT NULL)) AND (instr(lower(s.invoice),lower(?))>0 OR instr(lower(s.customer),lower(?))>0 OR instr(lower(s.actor_name),lower(?))>0 OR instr(lower(s.actor_employee_id),lower(?))>0 OR EXISTS(SELECT 1 FROM business_sale_lines l WHERE l.workspace_id=s.workspace_id AND l.sale_id=s.id AND (instr(lower(l.name),lower(?))>0 OR instr(lower(l.sku),lower(?))>0)))";
 const join=" FROM business_sales s LEFT JOIN business_refunds r ON r.workspace_id=s.workspace_id AND r.sale_id=s.id WHERE ";
 const count=db.prepare("SELECT COUNT(*) AS n"+join+where).get(...args).n;
 const rows=db.prepare("SELECT s.id,s.invoice,s.customer,s.payment,s.currency,s.total_minor,s.created_at,s.actor_name,s.actor_employee_id,r.created_at AS refunded_at,r.stock_returned"+join+where+" ORDER BY s.created_at DESC,s.id DESC LIMIT ? OFFSET ?").all(...args,limit,(page-1)*limit);
 const lines=db.prepare("SELECT name,sku,quantity FROM business_sale_lines WHERE workspace_id=? AND sale_id=? ORDER BY rowid");
 return {rows:rows.map(r=>({...r,products:lines.all(w,r.id)})),count,page,pages:Math.max(1,Math.ceil(count/limit)),from,to};
}
function refundSale(db,auth,id,body){
 const w=context(auth,true),reason=txt(body.reason,"refund reason",500,3);
 if(body.confirmed!==true)fail(400,"Confirm the full refund was issued through the original payment method.");
 return tx(db,()=>{
  const original=invoice(db,auth,id);
  if(original.refund)return original; // Retry does not create a second refund.
  const returnStock=body.returnToStock===true;
  if(body.returnToStock!==undefined&&typeof body.returnToStock!=="boolean")fail(400,"Invalid stock return choice.");
  if(returnStock){
   if(body.stockConfirmed!==true)fail(400,"Confirm that all items are verified and eligible for resale.");
   const perms=require("./sharedSecurity").access(db,auth);
   if(!perms.includes("inventory")||!perms.includes("stock"))fail(403,"Stock return permission required. Ask the owner.");
   const lines=db.prepare("SELECT id,item_id,quantity FROM business_sale_lines WHERE workspace_id=? AND sale_id=? ORDER BY rowid").all(w,id);
   if(!lines.length)fail(409,"Original sale items are unavailable. Record a refund only.");
   const picks=db.prepare("SELECT stock_id,expiry_date,quantity,unit_cost_minor FROM business_sale_picks WHERE line_id=? ORDER BY rowid");
   for(const line of lines)catalogue.restoreRefundStock(db,auth,line,picks.all(line.id),original.sale.invoice);
  }
  db.prepare("INSERT INTO business_refunds(id,workspace_id,sale_id,actor_membership_id,actor_name,actor_employee_id,reason,created_at,stock_returned) VALUES(?,?,?,?,?,?,?,?,?)").run(randomUUID(),w,id,auth.membershipId,auth.user.fullName,auth.user.employeeId,reason,new Date().toISOString(),+returnStock);
  return invoice(db,auth,id);
 });
}
function cashFigures(db,w,day){
 const cash_sales_minor=db.prepare("SELECT COALESCE(SUM(total_minor),0) AS n FROM business_sales WHERE workspace_id=? AND payment='Cash' AND substr(created_at,1,10)=?").get(w,day).n;
 const cash_refunds_minor=db.prepare("SELECT COALESCE(SUM(s.total_minor),0) AS n FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND s.payment='Cash' AND substr(r.created_at,1,10)=?").get(w,day).n;
 return {cash_sales_minor,cash_refunds_minor};
}
function dayFor(v){const d=date(v||today());if(d>today())fail(400,"Choose today or an earlier date.");return d;}
function cashCounts(db,auth,q={}){
 const w=context(auth,true),day=dayFor(q.day);
 const figures=cashFigures(db,w,day);
 const counts=db.prepare("SELECT *,opening_minor+cash_sales_minor-cash_refunds_minor+other_in_minor-other_out_minor AS expected_minor,counted_minor-(opening_minor+cash_sales_minor-cash_refunds_minor+other_in_minor-other_out_minor) AS variance_minor FROM business_cash_counts WHERE workspace_id=? AND business_day=? ORDER BY created_at DESC,rowid DESC LIMIT 100").all(w,day);
 return {day,currency:unit(db,w),...figures,counts};
}
function recordCashCount(db,auth,body){
 const w=context(auth,true),day=dayFor(body.day),opening=catalogue.decimal(body.opening,100000000000,"Opening float"),otherIn=catalogue.decimal(body.otherIn,100000000000,"Other cash in"),otherOut=catalogue.decimal(body.otherOut,100000000000,"Other cash out"),counted=catalogue.decimal(body.counted,100000000000,"Counted cash"),notes=txt(body.notes??"","notes",500);
 const id=txt(body.requestId,"count reference",80,12);
 return tx(db,()=>{
  const existing=db.prepare("SELECT * FROM business_cash_counts WHERE id=?").get(id);
  if(existing){
   if(existing.workspace_id!==w||existing.actor_membership_id!==auth.membershipId||existing.business_day!==day||existing.opening_minor!==opening||existing.other_in_minor!==otherIn||existing.other_out_minor!==otherOut||existing.counted_minor!==counted||existing.notes!==notes)fail(409,"This cash count reference is already used.");
   return cashCounts(db,auth,{day});
  }
  const f=cashFigures(db,w,day),expected=opening+f.cash_sales_minor-f.cash_refunds_minor+otherIn-otherOut;
  if(body.salesMinor!==f.cash_sales_minor||body.refundsMinor!==f.cash_refunds_minor)fail(409,"Sales changed since you opened the count. Refresh and recheck the figures.");
  if((otherIn||otherOut||expected!==counted)&&notes.length<3)fail(400,"Add a reason for other cash movements or a difference.");
  db.prepare("INSERT INTO business_cash_counts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id,w,day,auth.membershipId,auth.user.fullName,auth.user.employeeId,opening,f.cash_sales_minor,f.cash_refunds_minor,otherIn,otherOut,counted,notes,new Date().toISOString());
  return cashCounts(db,auth,{day});
 });
}
function dailySales(db,auth,q={}){
 const w=context(auth,true),day=dayFor(q.day);
 const sales=db.prepare("SELECT actor_name,actor_employee_id,payment,COUNT(*) AS transactions,SUM(total_minor) AS gross FROM business_sales WHERE workspace_id=? AND substr(created_at,1,10)=? GROUP BY actor_name,actor_employee_id,payment ORDER BY actor_employee_id,payment").all(w,day);
 const refunds=db.prepare("SELECT r.actor_name,r.actor_employee_id,s.payment,COUNT(*) AS transactions,SUM(s.total_minor) AS amount FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND substr(r.created_at,1,10)=? GROUP BY r.actor_name,r.actor_employee_id,s.payment ORDER BY r.actor_employee_id,s.payment").all(w,day);
 return {day,currency:unit(db,w),sales,refunds};
}
function expenses(db,auth,q={}){
 const w=context(auth,true),{from,to}=period(q);
 const page=int(Number(q.page??1),1,100000,"page"),count=db.prepare("SELECT COUNT(*) AS n FROM all_business_expenses WHERE workspace_id=? AND expense_date BETWEEN ? AND ?").get(w,from,to).n;
 const rows=db.prepare("SELECT * FROM all_business_expenses WHERE workspace_id=? AND expense_date BETWEEN ? AND ? ORDER BY expense_date DESC,created_at DESC LIMIT 20 OFFSET ?").all(w,from,to,(page-1)*20);
 const totals=db.prepare("SELECT COALESCE(SUM(amount_minor),0) AS total,COALESCE(SUM(CASE WHEN source='inventory' THEN amount_minor ELSE 0 END),0) AS supplier FROM all_business_expenses WHERE workspace_id=? AND expense_date BETWEEN ? AND ?").get(w,from,to);
 return {rows,count,page,pages:Math.max(1,Math.ceil(count/20)),currency:unit(db,w),totals};
}
function addExpense(db,auth,body){
 const w=context(auth,true),category=txt(body.category,"expense category",50,1),description=txt(body.description,"description",250,3),day=date(body.date),amount=catalogue.decimal(body.amount,1000000000,"Expense");
 if(!["Rent","Utilities","Salaries","Transport","Maintenance","Supplies","Other operating costs"].includes(category)||amount===0||day>today())fail(400,"Choose an operating expense, positive amount and valid past or current date.");
 const requestId=body.requestId===undefined?randomUUID():txt(body.requestId,"expense request ID",80,12);
 const hash=createHash("sha256").update(JSON.stringify({actor:auth.membershipId,category,description,amount,day})).digest("hex");
 return tx(db,()=>{
  const existing=db.prepare("SELECT expense_id,request_hash FROM expense_request_refs WHERE workspace_id=? AND request_id=?").get(w,requestId);
  if(existing){if(existing.request_hash!==hash)fail(409,"Expense reference was used with different details. Review the expense history.");return {id:existing.expense_id};}
  const id=randomUUID();
  db.prepare("INSERT INTO business_expenses VALUES(?,?,?,?,?,?,?,?,?,?)").run(id,w,auth.membershipId,auth.user.fullName,auth.user.employeeId,category,description,amount,day,new Date().toISOString());
  db.prepare("INSERT INTO expense_request_refs VALUES(?,?,?,?)").run(w,requestId,hash,id);
  return {id};
 });
}
function summary(db,auth,q={}){
 const w=context(auth),{from,to}=period(q),staff=isStaff(auth);
 const salesWhere="workspace_id=? AND substr(created_at,1,10) BETWEEN ? AND ? AND (?=0 OR actor_membership_id=?)";
 const args=[w,from,to,+staff,auth.membershipId];
 const gross=db.prepare("SELECT COUNT(*) AS transactions,COALESCE(SUM(total_minor),0) AS revenue,COALESCE(SUM(discount_minor),0) AS discount,COALESCE(SUM(cost_minor),0) AS known_cost,COUNT(*)-COUNT(cost_minor) AS unknown_cost FROM business_sales WHERE "+salesWhere).get(...args);
 const daily=db.prepare("SELECT substr(created_at,1,10) AS day,SUM(total_minor) AS revenue,COUNT(*) AS transactions FROM business_sales WHERE "+salesWhere+" GROUP BY day ORDER BY day").all(...args);
 const todaySales=db.prepare("SELECT COALESCE(SUM(total_minor),0) AS total,COUNT(*) AS transactions FROM business_sales WHERE "+salesWhere).get(w,today(),today(),+staff,auth.membershipId);
 const methods=db.prepare("SELECT payment,COUNT(*) AS transactions,SUM(total_minor) AS total FROM business_sales WHERE "+salesWhere+" GROUP BY payment").all(...args);
 const refundsWhere="r.workspace_id=? AND substr(r.created_at,1,10) BETWEEN ? AND ? AND (?=0 OR s.actor_membership_id=?)";
 const refundJoin=" FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE "+refundsWhere;
 const refundTotal=db.prepare("SELECT COALESCE(SUM(s.total_minor),0) AS n,COUNT(*) AS count,COALESCE(SUM(CASE WHEN r.stock_returned=1 THEN COALESCE(s.cost_minor,0) ELSE 0 END),0) AS returned_cost,COALESCE(SUM(CASE WHEN r.stock_returned=1 AND s.cost_minor IS NULL THEN 1 ELSE 0 END),0) AS unknown_returned_cost"+refundJoin).get(...args);
 const refundToday=db.prepare("SELECT COALESCE(SUM(s.total_minor),0) AS n"+refundJoin).get(w,today(),today(),+staff,auth.membershipId).n;
 const refundDaily=db.prepare("SELECT substr(r.created_at,1,10) AS day,SUM(s.total_minor) AS amount"+refundJoin+" GROUP BY day").all(...args);
 const refundMethods=db.prepare("SELECT s.payment,SUM(s.total_minor) AS amount"+refundJoin+" GROUP BY s.payment").all(...args);
 for(const r of refundDaily){let d=daily.find(v=>v.day===r.day);if(!d){d={day:r.day,revenue:0,transactions:0};daily.push(d);}d.revenue-=r.amount;d.refunds=r.amount;}
 daily.sort((a,b)=>a.day.localeCompare(b.day));
 for(const r of refundMethods){let m=methods.find(v=>v.payment===r.payment);if(!m){m={payment:r.payment,total:0,transactions:0};methods.push(m);}m.total-=r.amount;m.refunds=r.amount;}
 const result={from,to,currency:unit(db,w),today:{...todaySales,total:todaySales.total-refundToday},grossRevenue:gross.revenue,revenue:gross.revenue-refundTotal.n,refunds:refundTotal.n,refundCount:refundTotal.count,transactions:gross.transactions,discount:gross.discount,daily,methods};
 if(!staff){
  const spend=db.prepare("SELECT COALESCE(SUM(amount_minor),0) AS total FROM business_expenses WHERE workspace_id=? AND expense_date BETWEEN ? AND ?").get(w,from,to).total;
  const supplierSpend=db.prepare("SELECT COALESCE(SUM(amount_minor),0) AS total FROM all_supplier_spending WHERE workspace_id=? AND expense_date BETWEEN ? AND ?").get(w,from,to).total;
  const expDaily=db.prepare("SELECT expense_date AS day,SUM(amount_minor) AS expenses FROM all_business_expenses WHERE workspace_id=? AND expense_date BETWEEN ? AND ? GROUP BY day").all(w,from,to);
  const data=catalogue.list(db,auth),items=data.items.filter(i=>!i.deleted&&!i.product_deleted&&!i.category_deleted&&!i.archived&&!i.category_archived);
  const low=items.filter(i=>i.available!==null&&i.sellable<=i.low_stock_threshold).map(i=>({id:i.id,name:i.product_name+(i.variant?" · "+i.variant:""),sku:i.sku,quantity:i.sellable,threshold:i.low_stock_threshold}));
  const expiry=items.filter(i=>i.expired||i.unverified||i.batches?.some(b=>b.quantity>0&&b.status==="expiring")).map(i=>({name:i.product_name+(i.variant?" · "+i.variant:""),expired:i.expired,unverified:i.unverified,next_expiry:i.next_expiry}));
  const unknown=gross.unknown_cost+refundTotal.unknown_returned_cost,cost=gross.known_cost-refundTotal.returned_cost;
  Object.assign(result,{expenses:spend+supplierSpend,operating_expenses:spend,supplier_spending:supplierSpend,cost:unknown?null:cost,unknown_cost:unknown,gross_profit:unknown?null:result.revenue-cost,net_profit:unknown?null:result.revenue-cost-spend,expenseDaily:expDaily,low,expiry,inventory:{items:items.length,quantity:items.reduce((n,i)=>n+i.sellable,0),sellable_value:items.reduce((n,i)=>n+i.sellable*i.price_minor,0)}});
 }
 return result;
}
module.exports={checkout,sales,invoice,expenses,addExpense,summary,refundSale,cashCounts,recordCashCount,dailySales};
