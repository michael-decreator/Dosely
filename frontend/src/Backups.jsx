import { Select, MetricIcon } from "./UI";
import { useEffect,useState,useCallback } from "react";
import { api, sessionHeaders } from "./api";
import "./Backups.css";

const kindName={auto:"Automatic",manual:"Manual","before-restore":"Before restore"};
const dateLabel=value=>value?new Date(value).toLocaleString():"Not yet";
const sizeLabel=n=>n<1024*1024?(n/1024).toFixed(0)+" KB":(n/1024/1024).toFixed(1)+" MB";
async function download(path,options={},defaultName){
 const response=await fetch(path,{credentials:"same-origin",cache:"no-store",...options,headers:{...options.headers,...sessionHeaders()}});
 if(!response.ok){const data=await response.json().catch(()=>null);throw new Error(data?.message||"Download failed. Check the backend and try again.");}
 const blob=await response.blob(),fromHeader=response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1];
 const name=fromHeader&&/^[A-Za-z0-9_.-]+$/.test(fromHeader)?fromHeader:defaultName;
 const url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export default function Backups({mode="local"}={}){
 const saas=mode.startsWith("saas");
 const [data,setData]=useState(null),[page,setPage]=useState(1),[loading,setLoading]=useState(false),[busy,setBusy]=useState(""),[message,setMessage]=useState(""),[error,setError]=useState(""),[selected,setSelected]=useState(null),[summary,setSummary]=useState(null),[pass,setPass]=useState(""),[confirmation,setConfirmation]=useState(""),[showRestore,setShowRestore]=useState(false),[report,setReport]=useState("sales");
 const refresh=useCallback(async(signal)=>{
  setLoading(true);
  try{const result=await api("/api/backups?page="+page,{signal});if(!signal?.aborted)setData(result);}
  catch(e){if(!signal?.aborted)setError(e.message);}
  finally{if(!signal?.aborted)setLoading(false);}
 },[page]);
 useEffect(()=>{const c=new AbortController();refresh(c.signal);return()=>c.abort();},[refresh]);
 const reset=()=>{setSelected(null);setSummary(null);setPass("");setConfirmation("");};
 async function create(){
  if(busy)return;setBusy("create");setMessage("");setError("");
  try{const d=await api("/api/backups",{method:"POST",body:{}});setMessage("Backup created and checked successfully.");setSelected(d.backup);setSummary(d.backup.summary);setPass("");setConfirmation("");if(page===1)await refresh();else setPage(1);}
  catch(e){setError(e.message+" Refresh history before creating another copy.");}
  finally{setBusy("");}
 }
 async function open(row){
  if(busy)return;setBusy("verify");setError("");setMessage("");reset();setSelected(row);
  try{const d=await api("/api/backups/"+encodeURIComponent(row.id)+"/verify");setSummary(d.summary);}
  catch(e){setError(e.message+" This copy could not be verified.");}
  finally{setBusy("");}
 }
 async function encrypted(e){
  e.preventDefault();if(!selected||!summary||busy||[...pass].length<12||pass!==confirmation)return;
  setBusy("download");setError("");setMessage("");
  try{await download("/api/backups/"+encodeURIComponent(selected.id)+"/download",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({passphrase:pass})},"Dosely-backup.doselybackup");setMessage("Encrypted backup downloaded. Keep the file and remember its passphrase.");setPass("");setConfirmation("");}
  catch(e){setError(e.message);setPass("");setConfirmation("");}finally{setBusy("");}
 }
 async function csv(){
  setBusy("export");setMessage("");setError("");
  try{await download("/api/backups/export/"+report,{},"Dosely-"+report+".csv");setMessage("CSV export downloaded. Keep it private.");}catch(e){setError(e.message);}finally{setBusy("");}
 }
 return <section className="biz-page backup-page">
  <header className="biz-heading"><div><h1>Backup & recovery</h1><p className="muted">Protect your sales, inventory and business records.</p></div><button className="primary-button backup-main" onClick={create} disabled={!!busy||loading||!data||!!data.blocked}>{busy==="create"?"Creating backup…":"+ Create backup"}</button></header>
  {error&&<div className="notice notice-error" role="alert">{error}</div>}{message&&<div className="notice notice-success" role="status">{message}</div>}{data?.blocked&&<div className="notice notice-error">{data.blocked}</div>}{data?.autoError&&!data.blocked&&<div className="notice notice-error">{data.autoError}</div>}
  <div className="backup-metrics"><section className="panel backup-metric"><MetricIcon label="Latest backup"/><span>Latest backup</span><strong>{dateLabel(data?.latest?.createdAt)}</strong><small>{data?.latest?kindName[data.latest.kind]+" · "+sizeLabel(data.latest.bytes):"No backup recorded yet"}</small></section>
  <section className="panel backup-metric"><MetricIcon label="Automatic backup"/><span>Automatic backup</span><strong>{data?.blocked?"Unavailable":"Daily"}</strong><small>Last: {dateLabel(data?.lastAutomatic?.createdAt)}. Runs on this device while the backend is running.</small></section>
  <section className="panel backup-metric"><MetricIcon label="Saved copies"/><span>Saved copies</span><strong>{data?.total??"—"}</strong><small>Latest 14 automatic copies kept; manual copies are retained.</small></section></div>
  <div className="backup-layout">
   <section className="panel biz-panel backup-history">
    <div className="biz-panel-title"><div><h2>Backup history</h2><p className="muted">Select a copy to check or download it.</p></div><button className="secondary-button" disabled={loading||!!busy} onClick={()=>refresh()}>Refresh</button></div>
    {loading&&!data?<p role="status">Loading backups…</p>:<div className="biz-table-scroll backup-scroll"><table className="biz-table"><thead><tr><th>Date</th><th>Type</th><th>Size</th></tr></thead><tbody>{data?.records.map(row=><tr key={row.id} className={selected?.id===row.id?"backup-selected":""}><td><button className="text-link backup-select" disabled={!!busy} onClick={()=>open(row)}>{dateLabel(row.createdAt)}</button></td><td><span className="sale-status">{kindName[row.kind]}</span></td><td>{sizeLabel(row.bytes)}</td></tr>)}{!data?.records?.length&&<tr><td colSpan={3} className="biz-empty">No saved copies on this device.</td></tr>}</tbody></table></div>}
    <div className="biz-pager"><span>{data?.total??0} copies · Page {page} of {data?.pages??1}</span><div><button className="secondary-button" disabled={page<=1||loading||!!busy} onClick={()=>setPage(p=>p-1)}>Previous</button><button className="secondary-button" disabled={page>=(data?.pages??1)||loading||!!busy} onClick={()=>setPage(p=>p+1)}>Next</button></div></div>
   </section>
   <section className="panel biz-panel backup-detail">
    <div className="biz-panel-title"><h2>{selected?"Selected backup":"Portable backup"}</h2>{selected&&<button className="secondary-button" onClick={reset} disabled={!!busy}>Close</button>}</div>
    {!selected?<><p>Download an encrypted copy and keep it somewhere other than this computer.</p><p className="muted">Choose a backup from history or create a new one. Local copies alone cannot protect against a lost or damaged computer.</p></>:busy==="verify"?<p role="status">Checking database integrity…</p>:summary?<><div className="backup-verification"><strong>Integrity check passed</strong><span>{summary.workspace.name} · {dateLabel(summary.createdAt)}</span><span>{summary.items} items · {summary.sales} sales · {summary.expenses} expenses · {summary.suppliers} suppliers</span></div>
    <form className="biz-form" onSubmit={encrypted}>
     <label className="field"><span>Backup passphrase (12+ characters)</span><input type="password" autoComplete="new-password" maxLength={256} value={pass} onChange={e=>setPass(e.target.value)} required minLength={12}/></label>
     <label className="field"><span>Confirm passphrase</span><input type="password" autoComplete="new-password" maxLength={256} value={confirmation} onChange={e=>setConfirmation(e.target.value)} required minLength={12}/></label>
     <small className="muted">This is not your Dosely sign-in password. Without the backup passphrase, the encrypted copy cannot be recovered.</small>
     {confirmation&&confirmation!==pass&&<small className="biz-warning">Passphrases do not match.</small>}
     <button className="primary-button" disabled={!!busy||[...pass].length<12||pass!==confirmation}>{busy==="download"?"Encrypting…":"Download encrypted backup"}</button>
    </form><button className="secondary-button" onClick={()=>setShowRestore(true)}>Restore instructions</button></>:<p className="muted">Verification failed. Choose another copy.</p>}
   </section>
  </div>
  <div className="backup-layout backup-bottom">
   <section className="panel biz-panel"><h2>Export business data</h2><p className="muted">Download a spreadsheet-compatible CSV for your records.</p><div className="backup-export"><label className="field"><span>Report</span><Select value={report} onChange={e=>setReport(e.target.value)}><option value="sales">Sales</option><option value="stock">Inventory and expiry receipts</option><option value="expenses">Expenses</option><option value="suppliers">Suppliers</option></Select></label><button className="secondary-button" disabled={!!busy} onClick={csv}>{busy==="export"?"Exporting…":"Export CSV"}</button></div><small className="muted">CSV reports are not restorable database backups.</small></section>
   <section className="panel biz-panel"><h2>Restore a backup</h2><p className="muted">{saas?"Contact Dosely support to restore your pharmacy database.":"Recovery replaces the local database. Dosely must be stopped first."}</p><button className="secondary-button" onClick={()=>setShowRestore(v=>!v)} aria-expanded={showRestore}>{showRestore?"Hide restore instructions":"How to restore"}</button></section>
  </div>
  {showRestore&&<section className="panel biz-panel backup-restore"><div className="biz-panel-title"><h2>Restore safely</h2><button className="secondary-button" onClick={()=>setShowRestore(false)}>Close</button></div><div className="notice notice-error">Restoring replaces current data. Sales and changes made after the selected backup will not be in the restored database.</div>
   {saas?<p>Contact the host administrator with the encrypted backup and workspace ID. Never send your backup passphrase by email. Only the operator can restore a tenant database while the host is stopped.</p>:<><ol><li>Keep a new manual backup if the existing database is working.</li><li>Close all Dosely browser tabs and stop frontend and Express with Control+C. Keep the backup file safe.</li><li>Open a terminal in your Dosely backend folder.</li><li>Run the following command, replacing the path with the downloaded backup file.</li></ol>
   <code>node scripts/restore-backup.js "$HOME/Downloads/your-backup.doselybackup"</code><small className="muted">Use the full path, or drag the file into the terminal after typing the command. Do not put the passphrase in the command.</small>
   {selected&&summary&&<><p>For the selected local copy, run from the backend folder:</p><code className="backup-command">node scripts/restore-backup.js "backups/{selected.id}"</code></>}
   <p>Enter the backup passphrase if asked. Check the business name, date and counts, then type RESTORE to confirm. Restart the servers and sign in online.</p></>}
  </section>}
  <small className="muted">{saas?"Backups are stored on the Dosely host, separately for your pharmacy.":"Backups are local, not cloud sync."} Password caches and login sessions are excluded. Business records remain private; store exported copies securely.</small>
 </section>;
}
