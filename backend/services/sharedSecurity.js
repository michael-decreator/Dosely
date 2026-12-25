"use strict";
const {randomUUID}=require("node:crypto");
const {CatalogueError}=require("./catalogue");
const fail=(status,message)=>{throw new CatalogueError(status,message);};
const permissions={
 pos:"Complete sales",sales:"View sales and receipts",refunds:"Record refunds",inventory:"View and edit catalogue",stock:"Receive or correct stock",suppliers:"Manage suppliers and purchases",supplierPayments:"Record supplier payments",expenses:"View and record expenses",finance:"Financial reports and cash reconciliation",customers:"Manage customer directory and purchase history",customerLink:"Link a registered customer to a sale"
};
const defaults={owner:Object.keys(permissions),manager:Object.keys(permissions),staff:["pos","sales","customerLink"]};
function access(db,auth){
 const base=defaults[auth.user.role]||[];
 if(auth.user.role==="owner")return base;
 const row=db.prepare("SELECT denied_json FROM employee_permissions WHERE workspace_id=? AND membership_id=?").get(auth.workspace.id,auth.membershipId);
 let denied=[];if(row){try{denied=JSON.parse(row.denied_json);if(!Array.isArray(denied))denied=base;}catch{denied=base;}}
 return base.filter(p=>!denied.includes(p));
}
function needs(path,method,role){
 if(path.startsWith("/api/operations")){
  const p=path.slice("/api/operations".length);
  if(p==="/scan")return ["pos"];
  if(p==="/customer-lookup")return ["pos","customerLink"];
  if(p==="/customers"||/^\/customers\/[^/]+$/.test(p))return ["customers"];
  if(/^\/barcodes\/[^/]+$/.test(p))return method==="GET"?["inventory"]:["inventory","stock"];
  if(p==="/alerts")return ["inventory"];
  if(p==="/reports")return ["finance"];
  return ["__unknown"];
 }
 if(path.startsWith("/api/catalogue")){
  const p=path.slice("/api/catalogue".length);
  if(p==="/pick-items"||/^\/pick-plan\/[^/]+$/.test(p))return ["pos"];
  if(/^\/items\/[^/]+\/stock$/.test(p)||/^\/items\/[^/]+\/reconcile$/.test(p))return ["inventory","stock"];
  if(/^\/items\/[^/]+$/.test(p)||p==="/items")return method==="GET"?["inventory"]:["inventory","stock"];
  return ["inventory"];
 }
 if(path.startsWith("/api/business")){
  const p=path.slice("/api/business".length);
  if(p==="/sales"&&method==="POST")return ["pos"];
  if(/^\/sales\/[^/]+\/refund$/.test(p))return ["sales","refunds"];
  if(p==="/sales"||/^\/sales\/[^/]+$/.test(p))return ["sales"];
  if(p==="/summary")return [role==="staff"?"sales":"finance"];
  if(p==="/expenses")return ["expenses"];
  return ["finance"];
 }
 if(path.startsWith("/api/procurement")){
  const p=path.slice("/api/procurement".length);
  if(p==="/supplier-options")return ["stock"];
  if(/^\/suppliers\/[^/]+\/spending$/.test(p)&&method!=="GET"||/^\/purchases\/[^/]+\/payments$/.test(p))return ["suppliers","supplierPayments"];
  if(p==="/purchases"&&method==="POST")return ["suppliers","stock","inventory"];
  return ["suppliers"];
 }
 return [];
}
function event(db,auth,type,subject,details){
 db.prepare("INSERT INTO security_events VALUES(?,?,?,?,?,?,?,?,?)").run(randomUUID(),auth.workspace.id,auth.membershipId,auth.user.fullName||"",auth.user.employeeId||"",type,subject,details,new Date().toISOString());
}
function gate(db){return (req,res,next)=>{
 const needed=needs(req.path,req.method,req.auth.user.role);
 if(needed.every(p=>access(db,req.auth).includes(p)))return next();
 const subject=needed.join(", ");
 // At most one audit event for this actor/action per minute; never log request bodies.
 const recent=db.prepare("SELECT 1 FROM security_events WHERE workspace_id=? AND actor_membership_id=? AND event_type='access_denied' AND subject=? AND created_at>=? LIMIT 1").get(req.auth.workspace.id,req.auth.membershipId,subject,new Date(Date.now()-60000).toISOString());
 if(!recent)event(db,req.auth,"access_denied",subject,"Attempted restricted operation");
 return res.status(403).json({status:"error",message:"Your owner has restricted this operation. Ask the owner to review your access."});
};}
function directory(db,auth){
 if(auth.user.role!=="owner")fail(403,"Only the owner may manage permissions.");
 return db.prepare("SELECT m.id,m.employee_id,m.role,m.status,u.full_name,p.denied_json,p.version FROM memberships m JOIN users u ON u.id=m.user_id LEFT JOIN employee_permissions p ON p.workspace_id=m.workspace_id AND p.membership_id=m.id WHERE m.workspace_id=? AND m.role<>'owner' ORDER BY m.employee_id").all(auth.workspace.id).map(r=>({id:r.id,employeeId:r.employee_id,role:r.role,status:r.status,name:r.full_name,allowed:defaults[r.role].filter(p=>!JSON.parse(r.denied_json||"[]").includes(p)),eligible:defaults[r.role],version:r.version||0}));
}
function setAccess(db,auth,id,body){
 if(auth.user.role!=="owner")fail(403,"Only the owner may manage permissions.");
 const reason=typeof body.reason==="string"?body.reason.trim():"";
 if(reason.length<3||reason.length>250||!Array.isArray(body.allowed)||!Number.isSafeInteger(body.version))fail(400,"Choose permissions and a reason.");
 db.exec("BEGIN IMMEDIATE");try{
  const employee=directory(db,auth).find(r=>r.id===id);
  if(!employee||employee.status!=="active")fail(404,"Active employee not found on this server. Ask them to sign in online first.");
  if(employee.version!==body.version)fail(409,"Permissions changed. Reload and review them again.");
  if(new Set(body.allowed).size!==body.allowed.length||!body.allowed.every(p=>employee.eligible.includes(p)))fail(400,"Cannot grant permissions beyond the assigned role.");
  // Deny reductions only; store all denied capability names, including those not
  // in the current role, so a later role promotion never silently grants access.
  const denied=Object.keys(permissions).filter(p=>!body.allowed.includes(p));
  db.prepare("INSERT INTO employee_permissions VALUES(?,?,?,?,?) ON CONFLICT(workspace_id,membership_id) DO UPDATE SET denied_json=excluded.denied_json,version=excluded.version,updated_at=excluded.updated_at").run(auth.workspace.id,id,JSON.stringify(denied),employee.version+1,new Date().toISOString());
  event(db,auth,"permission_changed",employee.employeeId,JSON.stringify({before:employee.allowed,after:body.allowed,reason}));
  db.exec("COMMIT");return directory(db,auth);
 }catch(e){db.exec("ROLLBACK");throw e;}
}
function review(db,auth){
 if(auth.user.role!=="owner")fail(403,"Only the owner may review security activity.");
 const w=auth.workspace.id,since=new Date(Date.now()-7*86400000).toISOString();
 const events=db.prepare("SELECT actor_name,actor_employee_id,event_type,subject,details,created_at FROM security_events WHERE workspace_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100").all(w);
 const refunds=db.prepare("SELECT actor_name,actor_employee_id,COUNT(*) AS count FROM business_refunds WHERE workspace_id=? AND created_at>=? GROUP BY actor_membership_id,actor_name,actor_employee_id HAVING COUNT(*)>=3 ORDER BY count DESC LIMIT 30").all(w,since);
 const differences=db.prepare("SELECT actor_name,actor_employee_id,business_day,counted_minor-(opening_minor+cash_sales_minor-cash_refunds_minor+other_in_minor-other_out_minor) AS variance,created_at FROM business_cash_counts WHERE workspace_id=? AND created_at>=? AND counted_minor<>(opening_minor+cash_sales_minor-cash_refunds_minor+other_in_minor-other_out_minor) ORDER BY created_at DESC LIMIT 50").all(w,since);
 const denied=db.prepare("SELECT actor_name,actor_employee_id,COUNT(*) AS count FROM security_events WHERE workspace_id=? AND event_type='access_denied' AND created_at>=? GROUP BY actor_membership_id,actor_name,actor_employee_id HAVING COUNT(*)>=3 ORDER BY count DESC LIMIT 30").all(w,since);
 return {events,refunds,differences,denied,since};
}
module.exports={permissions,access,needs,gate,directory,setAccess,review};
