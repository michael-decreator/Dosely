"use strict";
const mail=require("./emailTransport"),ops=require("./operations");
const {CatalogueError}=require("./catalogue");
const fail=(s,m)=>{throw new CatalogueError(s,m)};
const RETENTION_DAYS=7;
const TERMINAL_STATES=["accepted","failed","review","cancelled"];
const DAY=86400000,iso=n=>new Date(n).toISOString(),nowTime=()=>Date.now();
const fmt=s=>s.slice(0,10)+" "+s.slice(11,16)+" GMT";
const money=(n,c)=>c+" "+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
function nextCutoff(now,time,weekday=null){
 const day=iso(now).slice(0,10);let next=Date.parse(day+"T"+time+":00Z");
 if(weekday!==null){next+=((weekday-new Date(next).getUTCDay()+7)%7)*DAY;if(next<=now)next+=7*DAY;}
 else if(next<=now)next+=DAY;
 return iso(next);
}
function owner(db,w,m){
 return db.prepare("SELECT u.email,u.full_name,u.id user_id,m.employee_id,m.role,m.status,w.name workspace_name FROM memberships m JOIN users u ON u.id=m.user_id JOIN workspaces w ON w.id=m.workspace_id WHERE m.workspace_id=? AND m.id=? AND m.role='owner' AND m.status='active'").get(w,m);
}
function getSettings(db,a){
 const w=a.workspace.id,m=a.membershipId;if(a.user.role!=="owner")fail(403,"Only owners can manage report emails.");
 const o=owner(db,w,m);if(!o)fail(403,"Owner membership is not active.");
 const s=db.prepare("SELECT * FROM email_report_settings WHERE workspace_id=? AND membership_id=?").get(w,m);
 return {settings:s||{active:0,daily_enabled:1,weekly_enabled:1,daily_time:"23:30",weekly_time:"23:30",weekly_day:0,daily_next:null,weekly_next:null,version:0,email:o.email},ownerEmail:o.email,emailChanged:!!s&&s.email.toLowerCase()!==o.email.toLowerCase(),configured:mail.config().ready,latestDelivery:db.prepare("SELECT kind,status,error,updated_at FROM email_report_jobs WHERE workspace_id=? AND membership_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1").get(w,m)||null};
}
function save(db,a,input,verifiedEmail,now=nowTime()){
 const s=getSettings(db,a),old=s.settings,w=a.workspace.id,m=a.membershipId;
 if(!mail.validEmail(verifiedEmail)||verifiedEmail.toLowerCase()!==s.ownerEmail.toLowerCase())fail(403,"The confirmed email differs from your local account. Sign in online again.");
 if(input.version!==old.version)fail(409,"Settings have changed. Reload.");
 for(const key of ["active","daily_enabled","weekly_enabled"])if(typeof input[key]!=="boolean")fail(400,"Choose valid email settings.");
 for(const key of ["daily_time","weekly_time"])if(typeof input[key]!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(input[key]))fail(400,"Choose a valid time.");
 if(!Number.isInteger(input.weekly_day)||input.weekly_day<0||input.weekly_day>6)fail(400,"Choose a valid weekday.");
 if(input.active&&!input.daily_enabled&&!input.weekly_enabled)fail(400,"Choose at least one report or disable automatic emails.");
 const changedEmail=s.emailChanged;
 const dSame=old.active&&old.daily_enabled&&input.daily_enabled&&old.daily_time===input.daily_time&&!changedEmail;
 const wSame=old.active&&old.weekly_enabled&&input.weekly_enabled&&old.weekly_time===input.weekly_time&&old.weekly_day===input.weekly_day&&!changedEmail;
 const d=input.active&&input.daily_enabled?(dSame&&old.daily_next||nextCutoff(now,input.daily_time)):null;
 const k=input.active&&input.weekly_enabled?(wSame&&old.weekly_next||nextCutoff(now,input.weekly_time,input.weekly_day)):null;
 db.exec("BEGIN IMMEDIATE");
 try{
  db.prepare("INSERT INTO email_report_settings VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,membership_id) DO UPDATE SET email=excluded.email,active=excluded.active,daily_enabled=excluded.daily_enabled,weekly_enabled=excluded.weekly_enabled,daily_time=excluded.daily_time,weekly_time=excluded.weekly_time,weekly_day=excluded.weekly_day,daily_next=excluded.daily_next,weekly_next=excluded.weekly_next,version=excluded.version,updated_at=excluded.updated_at").run(w,m,verifiedEmail,+input.active,+input.daily_enabled,+input.weekly_enabled,input.daily_time,input.weekly_time,input.weekly_day,d,k,old.version+1,iso(now));
  // Never retry an old in-flight request after disabling or changing recipients/schedules.
  for(const kind of ["daily","weekly"]){
   if(!input.active||(kind==="daily"?!dSame:!wSame))db.prepare("UPDATE email_report_jobs SET status=CASE WHEN attempts>0 THEN 'review' ELSE 'cancelled' END,payload_json=NULL,error='Schedule changed; not retried',updated_at=? WHERE workspace_id=? AND membership_id=? AND kind=? AND status IN ('pending','sending')").run(iso(now),w,m,kind);
  }
  if(changedEmail)db.prepare("UPDATE email_report_jobs SET status=CASE WHEN attempts>0 THEN 'review' ELSE 'cancelled' END,payload_json=NULL,error='Recipient changed; not retried',updated_at=? WHERE workspace_id=? AND membership_id=? AND status IN ('pending','sending')").run(iso(now),w,m);
  db.exec("COMMIT");
 }catch(e){db.exec("ROLLBACK");throw e;}
 return getSettings(db,a);
}
function insertJob(db,s,kind,start,end,scheduled,id,now){
 db.prepare("INSERT OR IGNORE INTO email_report_jobs(id,workspace_id,membership_id,email,kind,period_start,period_end,scheduled_for,status,next_attempt_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'pending',?,?,?)").run(id,s.workspace_id,s.membership_id,s.email,kind,start,end,scheduled,iso(now),iso(now),iso(now));
}
function enqueueDue(db,now=nowTime()){
 db.exec("BEGIN IMMEDIATE");
 try{
  for(const s of db.prepare("SELECT * FROM email_report_settings WHERE active=1").all()){
   for(const kind of ["daily","weekly"]){
    const col=kind+"_next",n=kind==="daily"?1:7;let end=s[col];
    if(!s[kind+"_enabled"])continue;
    for(let i=0;i<31&&end&&Date.parse(end)<=now;i++){
     const start=iso(Date.parse(end)-n*DAY);
     insertJob(db,s,kind,start,end,end,mail.hash(JSON.stringify([s.workspace_id,s.membership_id,kind,end])),now);
     end=iso(Date.parse(end)+n*DAY);
    }
    if(end!==s[col])db.prepare("UPDATE email_report_settings SET "+col+"=? WHERE workspace_id=? AND membership_id=?").run(end,s.workspace_id,s.membership_id);
   }
  }
  db.exec("COMMIT");
 }catch(e){db.exec("ROLLBACK");throw e;}
}
function manual(db,a,kind,requestId,verifiedEmail,now=nowTime()){
 const s=getSettings(db,a);
 if(!["test","manual_daily","manual_weekly"].includes(kind)||typeof requestId!=="string"||! /^[a-f0-9-]{36}$/i.test(requestId))fail(400,"Invalid report request.");
 if(!mail.validEmail(verifiedEmail)||verifiedEmail.toLowerCase()!==s.ownerEmail.toLowerCase())fail(403,"Sign in online with your confirmed owner email.");
 if(!mail.config().ready)fail(503,"Configure the backend email provider first.");
 const w=a.workspace.id,m=a.membershipId,id=mail.hash(JSON.stringify([w,m,requestId]));
 if(db.prepare("SELECT id FROM email_report_jobs WHERE id=?").get(id))return id;
 if(db.prepare("SELECT count(*) n FROM email_report_jobs WHERE workspace_id=? AND membership_id=? AND kind LIKE 'manual_%' AND created_at>=?").get(w,m,iso(now-600000)).n>=3)fail(429,"Wait ten minutes before requesting another report.");
 if(kind==="test"&&db.prepare("SELECT 1 FROM email_report_jobs WHERE workspace_id=? AND membership_id=? AND kind='test' AND created_at>=?").get(w,m,iso(now-60000)))fail(429,"Wait one minute before sending another test.");
 insertJob(db,{workspace_id:w,membership_id:m,email:verifiedEmail},kind,iso(now-(kind==="manual_weekly"?7:1)*DAY),iso(now),iso(now),id,now);
 return id;
}
function report(db,j,o,cfg){
 const test=j.kind==="test",weekly=j.kind.includes("weekly"),w=j.workspace_id,args=[w,j.period_start,j.period_end];
 if(test)return mail.payload(o.workspace_name,j.email,"Email setup test",[["Connected",["Your Dosely report email service can submit messages to its configured provider.","Automatic reports start only when you enable and save your schedule."]]],cfg);
 const totals=db.prepare(`WITH events AS (
 SELECT currency,1 sales,0 refunds,total_minor gross,0 refunded,COALESCE(cost_minor,0) cost,(cost_minor IS NULL) unknown FROM business_sales WHERE workspace_id=? AND created_at>=? AND created_at<?
 UNION ALL SELECT s.currency,0,1,0,s.total_minor,CASE WHEN r.stock_returned=1 THEN -COALESCE(s.cost_minor,0) ELSE 0 END,CASE WHEN r.stock_returned=1 AND s.cost_minor IS NULL THEN 1 ELSE 0 END FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND r.created_at>=? AND r.created_at<?
 ) SELECT currency,SUM(sales) sales,SUM(refunds) refunds,SUM(gross) gross,SUM(refunded) refunded,SUM(cost) cost,SUM(unknown) unknown FROM events GROUP BY currency`).all(...args,...args);
 const currency=db.prepare("SELECT currency FROM workspace_settings WHERE workspace_id=?").get(w)?.currency||"GHS";
 if(!totals.some(t=>t.currency===currency))totals.push({currency,sales:0,refunds:0,gross:0,refunded:0,cost:0,unknown:0});
 const expenses=db.prepare("SELECT COALESCE(SUM(CASE WHEN source='operating' THEN amount_minor ELSE 0 END),0) operating,COALESCE(SUM(CASE WHEN source='inventory' THEN amount_minor ELSE 0 END),0) supplier FROM all_business_expenses WHERE workspace_id=? AND created_at>=? AND created_at<?").get(...args);
 const payments=db.prepare(`WITH e AS (SELECT currency,payment,total_minor v FROM business_sales WHERE workspace_id=? AND created_at>=? AND created_at<? UNION ALL SELECT s.currency,s.payment,-s.total_minor FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND r.created_at>=? AND r.created_at<?) SELECT currency,payment,SUM(v) net FROM e GROUP BY currency,payment`).all(...args,...args);
 const employees=db.prepare(`WITH e AS (SELECT actor_membership_id id,actor_name name,actor_employee_id employee,currency,1 sales,total_minor v FROM business_sales WHERE workspace_id=? AND created_at>=? AND created_at<? UNION ALL SELECT s.actor_membership_id,s.actor_name,s.actor_employee_id,s.currency,0,-s.total_minor FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND r.created_at>=? AND r.created_at<?) SELECT name,employee,currency,SUM(sales) sales,SUM(v) net FROM e GROUP BY id,currency ORDER BY net DESC LIMIT 20`).all(...args,...args);
 const products=weekly?db.prepare("SELECT l.name,l.sku,s.currency,SUM(l.quantity) units,SUM(l.quantity*l.unit_price_minor) gross FROM business_sale_lines l JOIN business_sales s ON s.workspace_id=l.workspace_id AND s.id=l.sale_id WHERE s.workspace_id=? AND s.created_at>=? AND s.created_at<? GROUP BY l.item_id,s.currency ORDER BY gross DESC LIMIT 10").all(...args):[];
 const previous=weekly?db.prepare(`WITH e AS (
 SELECT currency,total_minor net FROM business_sales WHERE workspace_id=? AND created_at>=? AND created_at<?
 UNION ALL SELECT s.currency,-s.total_minor FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id WHERE r.workspace_id=? AND r.created_at>=? AND r.created_at<?
 ) SELECT currency,SUM(net) net FROM e GROUP BY currency`).all(w,iso(Date.parse(j.period_start)-7*DAY),j.period_start,w,iso(Date.parse(j.period_start)-7*DAY),j.period_start):[];
 const cash=db.prepare(`SELECT business_day,counted_minor-(opening_minor+cash_sales_minor-cash_refunds_minor+other_in_minor-other_out_minor) variance
 FROM business_cash_counts c WHERE workspace_id=? AND created_at>=? AND created_at<?
 AND NOT EXISTS (SELECT 1 FROM business_cash_counts newer WHERE newer.workspace_id=c.workspace_id AND newer.business_day=c.business_day AND newer.created_at>=? AND newer.created_at<? AND (newer.created_at>c.created_at OR (newer.created_at=c.created_at AND newer.rowid>c.rowid))) ORDER BY business_day DESC LIMIT 10`).all(...args,j.period_start,j.period_end);
 const a={workspace:{id:w},membershipId:j.membership_id,user:{id:o.user_id,role:"owner",fullName:o.full_name,employeeId:o.employee_id}};
 const alerts=ops.alerts(db,a,{days:90});
 const counts=alerts.counts;
 const sections=[["Reporting period",[fmt(j.period_start)+" to "+fmt(j.period_end)+" (end exclusive). Sales and refunds use recorded transaction times; spending uses entry time."]],
 ["Sales summary",totals.flatMap(t=>[t.currency+": "+t.sales+" sales, "+t.refunds+" refunds","Sales revenue: "+money(t.gross,t.currency),"Refunds: "+money(t.refunded,t.currency),"Net sales: "+money(t.gross-t.refunded,t.currency),"Recorded cost of goods sold: "+(t.unknown?"Incomplete ("+t.unknown+" sale or return costs missing)":money(t.cost,t.currency)),...(t.currency===currency&&!t.unknown?["Estimated net profit: "+money(t.gross-t.refunded-t.cost-expenses.operating,t.currency)]:[])] )],
 ["Spending recorded",["Operating expenses: "+money(expenses.operating,currency),"Supplier payments: "+money(expenses.supplier,currency),"Supplier spending is cash outflow, not a second cost of goods sold. Expenses use current workspace currency. Verified stock returns reverse original cost of goods sold on the refund date; refund-only records retain original costs."]],
 ...(weekly?[["Previous 7 days comparison",Array.from(new Set([...totals.map(t=>t.currency),...previous.map(t=>t.currency)])).map(c=>{const cur=totals.find(t=>t.currency===c),n=cur?cur.gross-cur.refunded:0,prev=previous.find(t=>t.currency===c)?.net||0;return c+": prior net "+money(prev,c)+" · current "+money(n,c)+" · change "+money(n-prev,c);})]]:[]),
 ["Cash reconciliation · latest count recorded per business day",cash.length?cash.map(c=>c.business_day+": difference "+money(c.variance,currency)):["No cash counts recorded during this period."]],
 ["Payment methods · net",payments.length?payments.map(p=>p.payment+": "+money(p.net,p.currency)):["No transactions."]],
 ["Employee sales · refunds attributed to original seller",employees.length?employees.map(e=>e.name+" ("+e.employee+") · "+e.sales+" sales · "+money(e.net,e.currency)):["No transactions."]],
 ...(weekly?[["Top 10 products · gross before discounts and refunds",products.length?products.map(p=>p.name+" ("+p.sku+"): "+p.units+" units · "+money(p.gross,p.currency)):["No product sales."]]]:[]),
 ["Stock alerts · current snapshot",["Low stock: "+counts.low,"Expired stock items: "+counts.expired,"Expiring within 90 days: "+counts.soon,"Unverified expiry: "+counts.unverified,"Uncounted: "+counts.uncounted,...alerts.rows.slice(0,8).map(x=>x.name+" — "+(x.sellable??"unknown")+" sellable; next expiry "+(x.nextExpiry||"not recorded"))]],
 ["Accountability",["Automatic summaries cover consecutive cutoff-to-cutoff periods. This email contains aggregate business data only; open Dosely for full transactions and financial records."]]];
 return mail.payload(o.workspace_name,j.email,(weekly?"Weekly sales summary":"Daily sales summary")+" · "+j.period_end.slice(0,10),sections,cfg);
}
// Retain short-lived operational records only. Never prune an active (retryable) job.
function cleanupJobs(db,now=nowTime()){
 db.exec("BEGIN IMMEDIATE");
 try{
  db.prepare("DELETE FROM email_report_jobs WHERE status IN ('accepted','failed','review','cancelled') AND updated_at<?").run(iso(now-RETENTION_DAYS*DAY));
  db.prepare("UPDATE email_report_jobs SET payload_json=NULL WHERE status IN ('accepted','failed','review','cancelled') AND payload_json IS NOT NULL").run();
  db.exec("COMMIT");
 }catch(e){db.exec("ROLLBACK");throw e;}
}
async function runOnce(db,{now=nowTime(),cfg=mail.config(),send=mail.send,limit=10,stopped=()=>false}={}){
 cleanupJobs(db,now);
 enqueueDue(db,now);
 if(!cfg.ready)return;
 const jobs=db.prepare("SELECT * FROM email_report_jobs WHERE status IN ('pending','sending') AND next_attempt_at<=? ORDER BY scheduled_for,created_at LIMIT ?").all(iso(now),limit);
 const update=(j,status,error=null,provider=null,next=iso(now))=>db.prepare("UPDATE email_report_jobs SET status=?,error=?,provider_id=?,next_attempt_at=?,updated_at=?,payload_json=CASE WHEN ? THEN NULL ELSE payload_json END WHERE id=? AND status IN ('pending','sending')").run(status,error,provider,next,iso(now),+TERMINAL_STATES.includes(status),j.id);
 for(const queued of jobs){
  if(stopped())break;
  // A schedule or owner may have been changed while the previous async send was in flight.
  const j=db.prepare("SELECT * FROM email_report_jobs WHERE id=? AND status IN ('pending','sending') AND next_attempt_at<=?").get(queued.id,iso(now));
  if(!j)continue;
  const o=owner(db,j.workspace_id,j.membership_id);
  const setting=db.prepare("SELECT * FROM email_report_settings WHERE workspace_id=? AND membership_id=?").get(j.workspace_id,j.membership_id);
  if(!o||o.email.toLowerCase()!==j.email.toLowerCase()||(["daily","weekly"].includes(j.kind)&&(!setting?.active||!setting[j.kind+"_enabled"]||setting.email.toLowerCase()!==j.email.toLowerCase()))){update(j,j.attempts?"review":"cancelled","Owner or subscription changed");continue;}
  if(j.first_attempt_at&&now-Date.parse(j.first_attempt_at)>=23*3600000){update(j,"review","Retry window expired; check provider before sending again");continue;}
  let p;
  try{p=j.payload_json?JSON.parse(j.payload_json):report(db,j,o,cfg);}
  catch{update(j,"failed","Report could not be generated");continue;}
  const claimed=db.prepare("UPDATE email_report_jobs SET status='sending',attempts=attempts+1,first_attempt_at=COALESCE(first_attempt_at,?),payload_json=?,updated_at=? WHERE id=? AND status IN ('pending','sending')").run(iso(now),JSON.stringify(p),iso(now),j.id);
  if(!claimed.changes)continue;
  try{const id=await send(p,j.id,cfg);update(j,"accepted",null,id);}
  catch(e){
   const retry=e instanceof mail.MailError&&e.retry,delay=Math.min(60,2**Math.min(j.attempts,6))*60000;
   update(j,retry?"pending":"failed",e instanceof mail.MailError?e.code:"Email submission failed",null,iso(now+delay));
  }
 }
}
function startReports(db){
 let stop=false,running=null;
 function tick(){if(stop||running)return;running=runOnce(db,{stopped:()=>stop}).catch(()=>console.error("Email report worker failed; check database and provider settings")).finally(()=>{running=null;});}
 tick();const timer=setInterval(tick,30000);timer.unref();
 return async()=>{stop=true;clearInterval(timer);if(running)await running;};
}
module.exports={nextCutoff,getSettings,save,manual,enqueueDue,report,runOnce,startReports};
