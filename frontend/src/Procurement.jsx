import { Select, MetricIcon } from "./UI";
import {useEffect,useRef,useState} from "react";
import {api} from "./api";
import "./Procurement.css";

const base="/api/procurement", today=()=>new Date().toISOString().slice(0,10), qs=o=>new URLSearchParams(o).toString();
const money=(n,c="GHS")=>c+" "+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const dateLabel=d=>d?new Date(d+"T00:00:00Z").toLocaleDateString("en-GB",{timeZone:"UTC",day:"numeric",month:"short",year:"numeric"}):"—";
const time=d=>new Date(d).toLocaleString();
const label=i=>i.product_name+(i.variant?" · "+i.variant:"");
const minor=v=>/^\d{1,9}(\.\d{1,2})?$/.test(v)?Math.round(Number(v)*100):null;
const methods=["Cash","Mobile money","Card","Bank transfer","Other"];
const send=(path,body,method="POST")=>api(path,{method,body});
function useData(path){
 const [data,setData]=useState(null),[error,setError]=useState(""),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0);
 useEffect(()=>{if(!path){setData(null);setLoading(false);return;}const c=new AbortController();setLoading(true);setError("");setData(null);api(path,{signal:c.signal}).then(d=>{if(!c.signal.aborted)setData(d);}).catch(e=>{if(!c.signal.aborted)setError(e.message);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});return()=>c.abort();},[path,revision]);
 return {data,error,loading,refresh:()=>setRevision(n=>n+1)};
}
function Status({load}){return <>{load.loading&&<p className="biz-empty">Loading records…</p>}{load.error&&<div className="notice notice-error" role="alert">{load.error} <button type="button" className="secondary-button" onClick={load.refresh}>Retry</button></div>}</>;}
function Notice({error,notice}){return <>{error&&<div className="notice notice-error" role="alert">{error}</div>}{notice&&<div className="notice notice-success" role="status">{notice}</div>}</>;}
function Metric({name,value,detail}){return <div className="panel biz-metric"><MetricIcon label={name}/><span>{name}</span><strong>{value}</strong>{detail&&<small>{detail}</small>}</div>;}
function Field({name,children}){return <label className="field"><span>{name}</span>{children}</label>;}
function Pager({data,page,setPage}){return data&&<div className="biz-pager"><span>{data.count} records · Page {page} of {data.pages}</span><div><button className="secondary-button" disabled={page<=1} type="button" onClick={()=>setPage(page-1)}>Previous</button><button className="secondary-button" disabled={page>=data.pages} type="button" onClick={()=>setPage(page+1)}>Next</button></div></div>;}
function PaymentFields({value,change,currency,required=true}){
 const edit=(k,v)=>change({...value,[k]:v});
 return <div className="proc-form-grid">
  <Field name={"Amount paid ("+currency+")"}><input required={required} inputMode="decimal" value={value.amount} onChange={e=>edit("amount",e.target.value)}/></Field>
  <Field name="Payment method"><Select value={value.method} onChange={e=>edit("method",e.target.value)}>{methods.map(p=><option key={p}>{p}</option>)}</Select></Field>
  <Field name="Payment date"><input required type="date" max={today()} value={value.paymentDate} onChange={e=>edit("paymentDate",e.target.value)}/></Field>
  <Field name="Payment reference (optional)"><input maxLength={120} value={value.reference} onChange={e=>edit("reference",e.target.value)}/></Field>
  <Field name="Payment notes (optional)"><input maxLength={500} value={value.notes} onChange={e=>edit("notes",e.target.value)}/></Field>
  <label className="pos-check proc-check"><input type="checkbox" checked={value.confirmed} onChange={e=>edit("confirmed",e.target.checked)}/> <span>I confirm this payment has actually been made.</span></label>
 </div>;
}
const blankPay=()=>({amount:"",method:"Cash",paymentDate:today(),reference:"",notes:"",confirmed:false});
function SupplierForm({supplier,onSaved,onClose}){
 const [form,setForm]=useState({name:supplier?.name||"",phone:supplier?.phone||"",email:supplier?.email||"",address:supplier?.address||"",notes:supplier?.notes||"",archived:supplier?.archived||0}),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const change=(k,v)=>setForm(f=>({...f,[k]:v}));
 async function save(e){e.preventDefault();if(busy)return;setBusy(true);setError("");try{const d=await send(base+"/suppliers"+(supplier?"/"+supplier.id:""),{...form,reason:supplier?"Supplier details updated":"New supplier",...(supplier?{version:supplier.version}:{})},supplier?"PUT":"POST");onSaved(d.supplier);}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <section className="panel biz-panel simple-supplier-form"><div className="biz-panel-title"><h2>{supplier?"Edit supplier":"Add supplier"}</h2><button className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button></div><Notice error={error}/><form className="biz-form" onSubmit={save}><fieldset disabled={busy} className="proc-form-grid">
 <Field name="Supplier name"><input required minLength={2} maxLength={120} value={form.name} onChange={e=>change("name",e.target.value)}/></Field>
 <Field name="Phone (optional)"><input type="tel" maxLength={50} value={form.phone} onChange={e=>change("phone",e.target.value)}/></Field>
 {supplier&&<Field name="Status"><Select value={form.archived} onChange={e=>change("archived",Number(e.target.value))}><option value={0}>Active</option><option value={1}>Archived</option></Select></Field>}
 </fieldset><button className="primary-button" disabled={busy}>{busy?"Saving…":"Save supplier"}</button></form></section>;
}
export function Suppliers({navigate,session}){
 const [search,setSearch]=useState(""),[status,setStatus]=useState("active"),[page,setPage]=useState(1),[editing,setEditing]=useState(null),[selected,setSelected]=useState(null),[historyPage,setHistoryPage]=useState(1),[notice,setNotice]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[amount,setAmount]=useState(""),[date,setDate]=useState(today),[notes,setNotes]=useState("");
 const storageKey="dosely-spending-"+session.workspace.id+"-"+session.user.id;
 const [pending,setPending]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(storageKey))||null;}catch{return null;}}),lock=useRef(false);
 const load=useData(base+"/suppliers?"+qs({search,status,page})),details=useData(selected?base+"/suppliers/"+selected:null),history=useData(selected?base+"/suppliers/"+selected+"/spending?"+qs({page:historyPage}):null),d=load.data,s=details.data?.supplier,h=history.data;
 function open(id){setSelected(id);setHistoryPage(1);setAmount("");setDate(today());setNotes("");setError("");setNotice("");}
 async function perform(p){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");setPending(p);try{sessionStorage.setItem(storageKey,JSON.stringify(p));}catch{}
  try{await send(base+"/suppliers/"+p.id+"/spending",p.body);setPending(null);try{sessionStorage.removeItem(storageKey);}catch{}setAmount("");setNotes("");setSelected(p.id);setHistoryPage(1);setNotice("Spending recorded in Expenses.");load.refresh();details.refresh();history.refresh();}
  catch(e){setError(e.message);if(e.status>=400&&e.status<500){setPending(null);try{sessionStorage.removeItem(storageKey);}catch{}}else setError(e.message+" Retry the same payment record before adding another.");}
  finally{setBusy(false);lock.current=false;}
 }
 function save(e){e.preventDefault();if(!selected||pending||busy||!minor(amount)||date>today())return;perform({id:selected,body:{requestId:crypto.randomUUID(),amount,date,notes}});}
 return <section className="biz-page proc-page supplier-simple"><header className="biz-heading"><div><h1>{selected&&!editing?s?.name||"Supplier":"Suppliers"}</h1><p className="muted">Contacts and money spent on stock.</p></div><div className="biz-actions">{selected||editing?<button className="secondary-button" disabled={busy||!!pending} onClick={()=>{setEditing(null);setSelected(null);setNotice("");}}>Back to suppliers</button>:<><button className="secondary-button" onClick={()=>navigate("purchases")}>Previous invoices</button><button className="primary-button" disabled={!!pending} onClick={()=>{setEditing({});setNotice("");}}>Add supplier</button></>}</div></header>
 <Notice notice={notice} error={error}/>{pending&&<div className="notice notice-error">A spending record is awaiting confirmation. <button className="primary-button" disabled={busy} onClick={()=>perform(pending)}>Retry saved spending</button></div>}
 {editing?<SupplierForm key={editing.id||"new"} supplier={editing.id?editing:null} onClose={()=>setEditing(null)} onSaved={s=>{setEditing(null);open(s.id);setNotice("Supplier saved.");load.refresh();details.refresh();history.refresh();}}/>:selected?<><Status load={details}/>{s&&<div className="supplier-detail-grid"><section className="panel biz-panel"><div className="biz-panel-title"><h2>Record spending</h2><button className="secondary-button" disabled={busy||!!pending} onClick={()=>setEditing(s)}>Edit supplier</button></div><div className="supplier-total"><span>Total spent with this supplier</span><strong>{money(h?.spent??details.data.spent??0,h?.currency||d?.currency)}</strong><small>{s.phone||"No phone recorded"}</small></div>{s.archived?<p className="muted">Archived supplier. Restore to record new spending.</p>:<form className="biz-form" onSubmit={save}><fieldset disabled={busy||!!pending} className="biz-form"><Field name={"Amount spent ("+(h?.currency||d?.currency||"GHS")+")"}><input inputMode="decimal" required value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0.00"/></Field><Field name="Date paid"><input type="date" required max={today()} value={date} onChange={e=>setDate(e.target.value)}/></Field><Field name="Note / receipt reference (optional)"><input maxLength={250} value={notes} onChange={e=>setNotes(e.target.value)}/></Field><button className="primary-button" disabled={busy||!!pending||!minor(amount)}>{busy?"Saving…":"Save spending"}</button><small className="muted">Enter the total you actually paid once. This adds an expense record, not inventory. Do not repeat a payment already recorded under Previous invoices.</small></fieldset></form>}</section>
 <section className="panel biz-panel"><h2>Spending history</h2><Status load={history}/>{h&&<><div className="biz-table-scroll"><table className="biz-table"><thead><tr><th>Date / recorded by</th><th>Amount</th></tr></thead><tbody>{(h.records||[]).map(r=><tr key={r.source+r.id}><td>{dateLabel(r.expense_date)}<small>{r.actor_name} · {r.notes||"Stock purchase"}</small></td><td className="biz-price">{money(r.amount_minor,h.currency)}</td></tr>)}</tbody></table></div>{!h.records?.length&&<p className="biz-empty">No spending yet.</p>}<Pager data={h} page={historyPage} setPage={setHistoryPage}/></>}<details><summary>Supplier activity</summary>{(details.data.events||[]).map((e,i)=><div className="biz-alert-row" key={i}><span>{e.action==="created"?"Supplier created":"Supplier updated"} · {e.reason}<small>{e.actor_name} · {time(e.created_at)}</small></span></div>)}</details></section></div>}</>:<><Status load={load}/>{d&&<><div className="supplier-overview"><Metric name="Suppliers" value={d.totals.active}/><Metric name="Total spent" value={money(d.totals.spent??d.totals.paid,d.currency)}/></div><section className="panel biz-panel"><div className="biz-filters"><input aria-label="Search suppliers" placeholder="Search supplier" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/><Select aria-label="Supplier status filter" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="active">Active</option><option value="all">All suppliers</option><option value="archived">Archived</option></Select></div><div className="biz-table-scroll"><table className="biz-table"><thead><tr><th>Supplier</th><th>Phone</th><th>Total spent</th><th></th></tr></thead><tbody>{d.rows.map(s=><tr key={s.id}><td><button className="text-link" onClick={()=>open(s.id)}>{s.name}</button>{s.archived?<small>Archived</small>:null}</td><td>{s.phone||"—"}</td><td className="biz-price">{money(s.spent_minor??s.paid_minor,d.currency)}</td><td><button className="secondary-button" onClick={()=>open(s.id)} disabled={!!pending}>Open</button></td></tr>)}</tbody></table></div>{!d.rows.length&&<p className="biz-empty">No suppliers found.</p>}<Pager data={d} page={page} setPage={setPage}/></section></>}</>}
 </section>;
}
function PurchaseDetail({record,onPayment,onClose,disabled}){
 const [show,setShow]=useState(false),[payment,setPayment]=useState(blankPay);
 const i=record.invoice,c=i.currency;
 const valid=minor(payment.amount)>0&&minor(payment.amount)<=i.balance_minor&&payment.confirmed&&payment.paymentDate>=i.invoice_date&&payment.paymentDate<=today();
 function submit(e){e.preventDefault();if(valid&&!disabled)onPayment(i.id,{...payment,requestId:crypto.randomUUID()});}
 return <section className="panel biz-panel proc-details-panel"><div className="biz-panel-title"><div><h2>Purchase {i.reference}</h2><p className="muted">{i.supplier_name} · {dateLabel(i.invoice_date)}</p></div><button className="secondary-button" disabled={disabled} onClick={onClose}>Close</button></div>
 <div className="biz-metrics"><Metric name="Invoice total" value={money(i.total_minor,c)}/><Metric name="Paid" value={money(i.paid_minor,c)}/><Metric name="Outstanding" value={money(i.balance_minor,c)} detail={i.due_date?"Due "+dateLabel(i.due_date):"No due date recorded"}/></div>
 <div className="proc-details"><div><small>Received by</small><strong>{i.actor_name} ({i.actor_employee_id})</strong></div><div><small>Recorded at</small><strong>{time(i.created_at)}</strong></div><div><small>Notes</small><strong>{i.notes||"—"}</strong></div></div>
 <h3>Stock received</h3><div className="biz-table-scroll"><table className="biz-table"><thead><tr><th>Product</th><th>Quantity</th><th>Expiry</th><th>Unit cost</th><th>Line cost</th></tr></thead><tbody>{record.lines.map(l=><tr key={l.id}><td><strong>{l.item_name}</strong><small>{l.sku}</small></td><td>{l.quantity}</td><td>{l.expiry_date?dateLabel(l.expiry_date):"Not applicable"}</td><td>{money(l.unit_cost_minor,c)}</td><td className="proc-money">{money(l.quantity*l.unit_cost_minor,c)}</td></tr>)}</tbody></table></div>
 <div className="biz-panel-title"><h3>Payment history</h3>{i.balance_minor>0&&<button className="primary-button" disabled={disabled} onClick={()=>setShow(s=>!s)}>{show?"Cancel payment":"Record payment"}</button>}</div>
 {show&&i.balance_minor>0&&<form onSubmit={submit} className="proc-line"><fieldset disabled={disabled} className="proc-fieldset"><PaymentFields value={payment} change={setPayment} currency={c}/><p className="muted">Records a payment already made. Dosely does not transfer money.</p><button className="primary-button" disabled={!valid||disabled}>Save supplier payment</button></fieldset></form>}
 {!record.payments.length?<p className="biz-empty">No payments have been recorded.</p>:<div className="biz-table-scroll"><table className="biz-table"><thead><tr><th>Date</th><th>Method</th><th>Reference / notes</th><th>Recorded by</th><th>Amount</th></tr></thead><tbody>{record.payments.map(p=><tr key={p.id}><td>{dateLabel(p.payment_date)}<small>{time(p.created_at)}</small></td><td>{p.payment_method}</td><td>{p.reference||"—"}<small>{p.notes}</small></td><td>{p.actor_name}<small>{p.actor_employee_id}</small></td><td className="proc-money">{money(p.amount_minor,c)}</td></tr>)}</tbody></table></div>}
 </section>;
}
export function Purchases({session,navigate}){
 const [search,setSearch]=useState(""),[status,setStatus]=useState("all"),[page,setPage]=useState(1),[from,setFrom]=useState(""),[to,setTo]=useState(today),[record,setRecord]=useState(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),lock=useRef(false),openSequence=useRef(0);
 const key="dosely-procurement-"+session.workspace.id+"-"+session.user.id;
 const [pending,setPending]=useState(()=>{try{const p=JSON.parse(sessionStorage.getItem(key));return p?.path?.startsWith(base+"/purchases")&&p?.body?.requestId?p:null;}catch{return null;}});
 const load=useData(base+"/purchases?"+qs({search,status,page,from,to}));
 async function perform(p){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");
  setPending(p);try{sessionStorage.setItem(key,JSON.stringify(p));}catch{}
  try{const saved=await send(p.path,p.body);setRecord(saved);setPending(null);try{sessionStorage.removeItem(key);}catch{}setNotice(p.path.endsWith("/payments")?"Supplier payment recorded.":"Purchase saved. Inventory updated.");load.refresh();}
  catch(e){setError(e.message);if(e.status>=400&&e.status<500){setPending(null);try{sessionStorage.removeItem(key);}catch{}}}
  finally{setBusy(false);lock.current=false;}
 }
 async function open(id){const turn=++openSequence.current;setError("");try{const d=await api(base+"/purchases/"+id);if(turn===openSequence.current){setRecord(d);}}catch(e){if(turn===openSequence.current)setError(e.message);}}
 const d=load.data;
 return <section className="biz-page proc-page"><header className="biz-heading"><div><h1>Previous invoices</h1><p className="muted">Review existing invoices and record any remaining payments. For new deliveries use Inventory → Restock.</p></div><div className="biz-actions"><button className="secondary-button" disabled={busy||!!pending} onClick={()=>navigate("suppliers")}>Suppliers</button></div></header>
 <Notice error={error} notice={notice}/>{pending&&<div className="notice notice-error"><strong>Awaiting confirmation.</strong> Retry this same request before recording another purchase or payment. <button className="primary-button" disabled={busy} onClick={()=>perform(pending)}>{busy?"Checking…":"Retry saved request"}</button></div>}

 {record&&<PurchaseDetail key={record.invoice.id+"-"+record.payments.length} record={record} onClose={()=>setRecord(null)} disabled={busy||!!pending} onPayment={(id,body)=>perform({path:base+"/purchases/"+id+"/payments",body})}/>}
 <section className="panel biz-panel"><div className="biz-panel-title"><h2>Purchase history</h2><button className="secondary-button" onClick={load.refresh}>Refresh</button></div><div className="biz-filters proc-history-filters"><input aria-label="Search purchases" placeholder="Search invoice, supplier or product" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/><Select aria-label="Purchase status" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="all">All invoices</option><option value="unpaid">Outstanding</option><option value="overdue">Overdue</option><option value="paid">Paid</option></Select><Field name="From (optional)"><input type="date" max={to} value={from} onChange={e=>{setFrom(e.target.value);setPage(1);}}/></Field><Field name="To"><input type="date" min={from} max={today()} value={to} onChange={e=>{setTo(e.target.value);setPage(1);}}/></Field></div><Status load={load}/>
 {d&&<><div className="biz-table-scroll"><table className="biz-table"><thead><tr><th>Invoice</th><th>Supplier</th><th>Date</th><th>Total</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>{d.rows.map(i=><tr key={i.id}><td><button className="text-link" disabled={busy||!!pending} onClick={()=>open(i.id)}>{i.reference}</button><small>{i.actor_name}</small></td><td>{i.supplier_name}</td><td>{dateLabel(i.invoice_date)}</td><td>{money(i.total_minor,i.currency)}</td><td className="proc-money">{money(i.balance_minor,i.currency)}</td><td><span className={"proc-tag "+(i.balance_minor===0?"":i.due_date&&i.due_date<today()?"overdue":"outstanding")}>{i.balance_minor===0?"Paid":i.due_date&&i.due_date<today()?"Overdue":"Outstanding"}</span></td></tr>)}</tbody></table></div>{!d.rows.length&&<p className="biz-empty">No purchases match these filters.</p>}<Pager data={d} page={page} setPage={setPage}/></>}
 </section><p className="muted">Supplier payments automatically appear in Expenses as inventory spending. They are not deducted a second time from profit. If cash is taken from the sales drawer, include that movement once in cash reconciliation under Other cash out.</p>
 </section>;
}
