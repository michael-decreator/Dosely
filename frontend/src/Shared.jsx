import { MetricIcon } from "./UI";
import {useEffect,useRef,useState} from "react";
import {api} from "./api";
import "./Shared.css";
export const allowed=(session,p)=>!Array.isArray(session.permissions)||session.permissions.includes(p);
export const modulePermission={customers:"customers","stock-alerts":"inventory",reports:"finance",pos:"pos",sales:"sales",inventory:"inventory",reconcile:"inventory","stock-report":"inventory",suppliers:"suppliers",purchases:"suppliers",expenses:"expenses",financial:"finance","cash-reconcile":"finance","daily-sales":"finance"};
export function useSharedStatus(session,onSessionExpired){
 const [state,setState]=useState({connected:true,ready:false,mode:session.mode||"local",revision:0,permissionList:session.permissions,serverTime:null,currency:"GHS"});
 const initial=useRef(true);
 useEffect(()=>{
  let alive=true,active=false,controller=null;
  async function poll(){
   if(!alive||active)return;active=true;controller=new AbortController();
   try{
    const data=await api("/api/shared/status",{signal:controller.signal});
    if(!alive)return;
    if(!Array.isArray(data.permissions)||!Number.isSafeInteger(data.revision))return;
    if(data.role!==session.user.role){onSessionExpired();return;}
    setState(prev=>({...prev,connected:true,ready:true,mode:data.mode,revision:data.revision,permissionList:data.permissions,serverTime:data.serverTime,currency:data.currency}));
   }catch(e){
    if(!alive)return;
    if(e.status===401||(e.status===409&&session.mode?.startsWith("saas"))){onSessionExpired();return;}
    // Old mock/baseline servers have no status endpoint; do not infer an outage when route missing.
    if(e.status===404&&initial.current)return;
    setState(prev=>({...prev,connected:false,ready:true}));
   }finally{active=false;initial.current=false;}
  }
  poll();const timer=setInterval(poll,7000);
  const online=()=>poll();window.addEventListener("online",online);
  return()=>{alive=false;controller?.abort();clearInterval(timer);window.removeEventListener("online",online);};
 },[session.workspace.id,session.user.id,session.user.role,onSessionExpired]);
 return state;
}
function money(v,c){return c+" "+(v/100).toFixed(2);}
export default function Shared({session,connection}){
 const [tab,setTab]=useState("connection"),[records,setRecords]=useState(null),[review,setReview]=useState(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[selected,setSelected]=useState(null),[enabled,setEnabled]=useState([]),[reason,setReason]=useState(""),[password,setPassword]=useState("");
 const refresh=async()=>{setError("");setBusy(true);try{if(tab==="permissions")setRecords(await api("/api/shared/permissions"));if(tab==="review")setReview(await api("/api/shared/review"));}catch(e){setError(e.message);}finally{setBusy(false);}};
 useEffect(()=>{setSelected(null);setPassword("");setReason("");setNotice("");if(tab!=="connection")refresh();},[tab]);
 function edit(e){setSelected(e);setEnabled(e.allowed);setPassword("");setReason("");setNotice("");setError("");}
 async function save(e){e.preventDefault();if(!selected||busy)return;setBusy(true);setError("");setNotice("");try{const data=await api("/api/shared/permissions/"+encodeURIComponent(selected.id),{method:"PUT",body:{allowed:enabled,version:selected.version,reason,password}});setRecords(v=>({...v,employees:data.employees}));setSelected(null);setNotice("Employee access updated on the shared database.");}catch(e){setError(e.message);}finally{setPassword("");setBusy(false);}}
 return <section className="shared-page">
  <header className="biz-heading"><div><h1>Shared access & security</h1><p className="muted">Manage connected computers and employee access.</p></div><span className={"shared-badge "+(connection.connected?"ok":"warn")}>{connection.connected?"Host reachable":"Host unavailable"}</span></header>
  <nav className="shared-tabs" aria-label="Shared access views">{[["connection","Connection"],["permissions","Employee permissions"],["review","Security review"]].map(([key,label])=><button key={key} className={tab===key?"selected":""} onClick={()=>setTab(key)}>{label}</button>)}</nav>
  {error&&<div className="notice notice-error" role="alert">{error}</div>}{notice&&<div className="notice notice-success" role="status">{notice}</div>}
  {tab==="connection"&&<><div className="shared-metrics"><article className="panel"><MetricIcon label="Database mode"/><span>Database mode</span><strong>{connection.mode.startsWith("saas")?"Isolated pharmacy database":connection.mode==="shared"?"Shared host":"Local computer"}</strong></article><article className="panel"><MetricIcon label="Business changes"/><span>Business changes</span><strong>{connection.revision}</strong><small>Record revision, not number of sales</small></article><article className="panel"><MetricIcon label="Last host check"/><span>Last host check</span><strong>{connection.serverTime?new Date(connection.serverTime).toLocaleTimeString():"Checking…"}</strong></article></div>
   <section className="panel shared-panel"><h2>{connection.mode!=="local"?"Connect another computer":"Set up shared operation"}</h2><p>{connection.mode.startsWith("saas")?"Each pharmacy has its own data store. Employees sign in with their own invited accounts at the same Dosely address.":connection.mode==="shared"?"Open this same HTTPS address on the other computer. Each employee signs in with their own account. All devices read and write the same database.":"This installation still uses its local database. To connect more computers, configure a shared HTTPS host using the Phase 14 setup guide. Do not install independent databases on every cashier computer."}</p><label className="field"><span>Workspace ID</span><input readOnly value={session.workspace.id}/></label>{connection.mode!=="local"&&<label className="field"><span>Shared address</span><input readOnly value={window.location.origin}/></label>}<p className="muted">If the host is unreachable, complete existing pending requests only after reconnecting. Do not start a second sale or use an independent database. Internet outages can be tolerated on a local shared host while existing sessions and the secure network connection remain available.</p></section></>}
  {tab==="permissions"&&<section className="panel shared-panel"><div className="biz-panel-title"><h2>Employees</h2><button className="secondary-button" disabled={busy} onClick={refresh}>Refresh</button></div><p className="muted">Restrict individual access within the employee's existing role. Employees must have signed in here at least once.</p>{busy&&!records&&<p>Loading…</p>}{records&&<div className="shared-table"><table className="biz-table"><thead><tr><th>Employee</th><th>Role</th><th>Access</th><th></th></tr></thead><tbody>{records.employees.map(e=><tr key={e.id}><td><strong>{e.name}</strong><small>{e.employeeId}</small></td><td>{e.role}</td><td>{e.status==="active"?e.allowed.length+" permissions":e.status}</td><td><button className="secondary-button" onClick={()=>edit(e)} disabled={e.status!=="active"||busy}>Edit access</button></td></tr>)}</tbody></table>{!records.employees.length&&<p>No employees have signed in to this host yet.</p>}</div>}
   {selected&&<form className="shared-editor" onSubmit={save}><h3>Access for {selected.name}</h3><div className="shared-checks">{selected.eligible.map(p=><label key={p}><input type="checkbox" checked={enabled.includes(p)} onChange={e=>setEnabled(old=>e.target.checked?[...old,p]:old.filter(x=>x!==p))}/>{records.capabilities[p]}</label>)}</div><label className="field"><span>Reason for change</span><input required minLength={3} maxLength={250} value={reason} onChange={e=>setReason(e.target.value)}/></label><label className="field"><span>Confirm owner password</span><input type="password" required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label><div className="biz-actions"><button className="primary-button" disabled={busy||reason.trim().length<3||!password}>{busy?"Saving…":"Save permissions"}</button><button type="button" className="secondary-button" onClick={()=>{setSelected(null);setPassword("");}}>Cancel</button></div></form>}
  </section>}
  {tab==="review"&&<><div className="biz-actions"><button className="secondary-button" disabled={busy} onClick={refresh}>Refresh review</button></div><p className="muted">Review signals in the last seven days. These are not proof of fraud.</p>{review&&<><div className="shared-metrics">{[["Repeated refunds",review.refunds.length],["Cash differences",review.differences.length],["Repeated access denials",review.denied.length]].map(([label,n])=><article className="panel" key={label}><MetricIcon label={label}/><span>{label}</span><strong>{n}</strong></article>)}</div><section className="panel shared-panel"><h2>Items to review</h2>{review.refunds.map((r,i)=><p key={"r"+i}><strong>{r.actor_name} ({r.actor_employee_id})</strong> · {r.count} refunds in seven days</p>)}{review.differences.map((r,i)=><p key={"c"+i}><strong>{r.actor_name}</strong> · {r.business_day} · {money(r.variance,connection.currency)} counted difference</p>)}{review.denied.map((r,i)=><p key={"d"+i}><strong>{r.actor_name}</strong> · {r.count} restricted attempts</p>)}{!review.refunds.length&&!review.differences.length&&!review.denied.length&&<p className="muted">No signals detected.</p>}</section><section className="panel shared-panel"><h2>Permission and access activity</h2><div className="shared-table"><table className="biz-table"><thead><tr><th>Date & time</th><th>Employee</th><th>Event</th><th>Details</th></tr></thead><tbody>{review.events.map((r,i)=><tr key={i}><td>{new Date(r.created_at).toLocaleString()}</td><td>{r.actor_name}<small>{r.actor_employee_id}</small></td><td>{r.event_type==="permission_changed"?"Permission changed":"Access denied"}<small>{r.subject}</small></td><td>{r.event_type==="permission_changed"?(()=>{try{return JSON.parse(r.details).reason;}catch{return "Recorded change";}})():r.details}</td></tr>)}</tbody></table>{!review.events.length&&<p>No security events recorded.</p>}</div></section></>}</>}
 </section>;
}
