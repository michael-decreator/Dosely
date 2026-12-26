import { Select, MetricIcon } from "./UI";
import {useEffect,useRef,useState} from "react";
import {api} from "./api";
import "./Notifications.css";
const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const label={daily:"Daily summary",weekly:"Weekly summary",test:"Test email",manual_daily:"Manual daily",manual_weekly:"Manual weekly"};
const status={pending:"Queued / retrying",sending:"Submitting",accepted:"Provider accepted",failed:"Failed",review:"Needs review",cancelled:"Cancelled"};
const date=v=>v?new Date(v).toLocaleString("en-GH",{timeZone:"Africa/Accra",dateStyle:"medium",timeStyle:"short"}):"Not scheduled";
export default function Notifications(){
 const [data,setData]=useState(null),[form,setForm]=useState(null),[password,setPassword]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const initialized=useRef(false),actionId=useRef(null);
 const adopt=r=>{setData(r);setForm({...r.settings,active:!!r.settings.active,daily_enabled:!!r.settings.daily_enabled,weekly_enabled:!!r.settings.weekly_enabled});};
 useEffect(()=>{let alive=true;const poll=async()=>{try{const r=await api("/api/notifications");if(alive){setData(r);if(!initialized.current){initialized.current=true;adopt(r);}}}catch(e){if(alive&&!initialized.current)setError(e.message);}};poll();const t=setInterval(poll,8000);return()=>{alive=false;clearInterval(t);};},[]);
 const field=(k,v)=>setForm(f=>({...f,[k]:v}));
 async function refresh(reload=false){try{const r=await api("/api/notifications");if(reload===true)adopt(r);else setData(r);}catch(e){setError(e.message);}}
 async function act(kind){
  if(busy)return;setMessage("");setError("");
  if(!password){setError("Enter your current owner password to confirm.");return;}
  setBusy(true);
  try{
   if(kind==="save"){const r=await api("/api/notifications/settings",{method:"PUT",body:{...form,password}});adopt(r);setMessage(r.settings.active?"Automatic email schedule saved.":"Automatic emails paused.");}
   else{
    if(!actionId.current||actionId.current.kind!==kind)actionId.current={kind,id:crypto.randomUUID()};
    const r=await api("/api/notifications/send",{method:"POST",body:{kind,requestId:actionId.current.id,password}});
    actionId.current=null;setMessage(r.message);await refresh();
   }
   setPassword("");
  }catch(e){setError(e.message);}
  finally{setBusy(false);}
 }
 return <section className="mail-page"><header className="welcome"><div><h1>Email &amp; notifications</h1><p className="muted">Daily sales and weekly business summaries sent to your verified owner email.</p></div></header>
 {error&&<div className="mail-error" role="alert">{error}</div>}{message&&<div className="mail-success" role="status">{message}</div>}
 {!form?<div className="panel mail-card">{error?"Unable to load email settings. Refresh this page.":"Loading email settings…"}</div>:<>
 <div className="mail-summary"><div className="panel mail-card"><MetricIcon label="Automatic reports"/><span className="muted">Automatic reports</span><strong>{data.settings.active?"Enabled":"Paused"}</strong><small>Only sent after owner confirmation</small></div><div className="panel mail-card"><MetricIcon label="Email service"/><span className="muted">Email service</span><strong>{data.configured?"Configured":"Setup required"}</strong><small>{data.configured?"Send a test to verify delivery":"Add provider credentials to backend/.env"}</small></div><div className="panel mail-card"><MetricIcon label="Time zone"/><span className="muted">Time zone</span><strong>Ghana · GMT</strong><small>Africa/Accra</small></div></div>
 {data.emailChanged&&<div className="mail-error">Your verified address changed. Confirm and save again to avoid sending to the old address.</div>}
 <div className="panel mail-card"><h2>Report schedule</h2><p className="muted">Reports use the time between consecutive cutoffs. Sales after 11:30 PM appear in the next report. The Dosely host must be online to send.</p>
 <form onSubmit={e=>{e.preventDefault();act("save");}}>
 <label className="mail-check"><input type="checkbox" checked={form.active} onChange={e=>field("active",e.target.checked)}/> Enable automatic email reports</label>
 <div className="mail-grid">
 <div className="mail-setting"><label className="mail-check"><input type="checkbox" checked={form.daily_enabled} onChange={e=>field("daily_enabled",e.target.checked)}/> Daily end-of-day sales</label><label>Send at<input type="time" required value={form.daily_time} onChange={e=>field("daily_time",e.target.value)}/></label><small>Next: {date(data.settings.daily_next)}</small></div>
 <div className="mail-setting"><label className="mail-check"><input type="checkbox" checked={form.weekly_enabled} onChange={e=>field("weekly_enabled",e.target.checked)}/> Weekly sales summary</label><div className="mail-grid"><label>Day<Select value={form.weekly_day} onChange={e=>field("weekly_day",Number(e.target.value))}>{days.map((d,i)=><option key={d} value={i}>{d}</option>)}</Select></label><label>Send at<input type="time" required value={form.weekly_time} onChange={e=>field("weekly_time",e.target.value)}/></label></div><small>Next: {date(data.settings.weekly_next)}</small></div></div>
 <div className="mail-grid"><label>Verified recipient<input aria-label="Verified recipient" readOnly value={data.ownerEmail}/><small>Each owner authorizes their own address.</small></label><label>Current owner password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Confirm changes and email requests"/></label></div>
 <div className="mail-buttons"><button className="primary-button" disabled={busy} type="submit">{busy?"Please wait…":"Save schedule"}</button><button className="secondary-button" disabled={busy} type="button" onClick={()=>refresh(true)}>Reload saved settings</button><button className="secondary-button" disabled={busy||!data.configured} type="button" onClick={()=>act("test")}>Send test email</button><button className="secondary-button" disabled={busy||!data.configured} type="button" onClick={()=>act("manual_daily")}>Send last 24 hours</button><button className="secondary-button" disabled={busy||!data.configured} type="button" onClick={()=>act("manual_weekly")}>Send last 7 days</button></div>
 </form></div>
 {data.latestDelivery&&<div className="mail-delivery" role="status"><div><strong>Latest email status</strong><small>{label[data.latestDelivery.kind]} · {date(data.latestDelivery.updated_at)}</small></div><div><span className={"mail-status "+data.latestDelivery.status}>{status[data.latestDelivery.status]}</span>{data.latestDelivery.error&&<small>{data.latestDelivery.error}</small>}</div><small>Provider acceptance does not guarantee inbox delivery.</small></div>}
 </>}
 </section>;
}
