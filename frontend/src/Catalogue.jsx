import {SearchPicker,productOption,matchingSearch} from "./SearchPicker";
import { Select, MetricIcon } from "./UI";
import {BarcodeEditor} from "./Operations";
import {useEffect,useState,useRef,Fragment} from "react";
import {api} from "./api";
import "./Catalogue.css";
import {printDate} from "./BatchPicking.jsx";
const EMPTY={categories:[],products:[],items:[],currency:"GHS",preferences:{default_markup_bps:null,version:0}};
const decimal=n=>n==null?"":(Number(n)/100).toFixed(2);
const money=(n,c)=>{if(n==null)return "—";try{return new Intl.NumberFormat(undefined,{style:"currency",currency:c}).format(n/100);}catch{return c+" "+decimal(n);}};
const localDate=v=>v?new Date(v).toLocaleString():"—";
const isDecimal=(v,max)=>/^\d{1,9}(\.\d{1,2})?$/.test(v||"")&&Number(v)<=max;
const hundredths=s=>{const [a,b=""]=s.split(".");return Number(a)*100+Number(b.padEnd(2,"0"));};
const deleted=i=>Boolean(i.deleted||i.product_deleted||i.category_deleted);
const active=i=>!deleted(i)&&!i.archived&&!i.category_archived;
const outOfStock=i=>active(i)&&i.available===0;
const noSellable=i=>active(i)&&i.available!==null&&i.sellable===0;
const low=i=>active(i)&&i.available!==null&&(i.sellable??0)<=i.low_stock_threshold;
const nameOf=i=>i.product_name+(i.variant?" · "+i.variant:"");
const initial=(markup)=>({productName:"",categoryId:"",variant:"",cost:"",markup:decimal(markup),pricingMode:"auto",manualPrice:"",openingQuantity:"",expiryPolicy:"dated",expiryDate:"",shelfLocation:"",lowStockThreshold:"10",archived:"0",reason:""});
const titles={new:"Add product",variant:"Add variant",edit:"Edit item",category:"Add category",editCategory:"Edit category",stock:"Update stock",remove:"Confirm change",preferences:"Save pricing default"};

export default function Catalogue({role,canStock=true,liveRevision=0,mode="local",initialItemId=null}) {
  const owner=role==="owner";
  const [data,setData]=useState(EMPTY),[tab,setTab]=useState("items"),[search,setSearch]=useState("");
  const [categoryFilter,setCategoryFilter]=useState(""),[show,setShow]=useState("active"),[page,setPage]=useState(1),[selectedId,setSelectedId]=useState(initialItemId),[detailTab,setDetailTab]=useState("summary"),[history,setHistory]=useState(null),[historyError,setHistoryError]=useState(""),[historyVersion,setHistoryVersion]=useState(0);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [form,setForm]=useState(null),[fields,setFields]=useState({}),[events,setEvents]=useState([]),[auditLoading,setAuditLoading]=useState(false);
  const [suppliers,setSuppliers]=useState([]),[supplierError,setSupplierError]=useState(""),[supplierLoading,setSupplierLoading]=useState(false),[supplierRev,setSupplierRev]=useState(0),[correction,setCorrection]=useState(false);
  const activeCategories=data.categories.filter(c=>!c.archived&&!c.deleted);
  async function reload(signal){
    setLoading(true);setError("");
    try{const next=await api("/api/catalogue",{signal});if(!signal?.aborted)setData(next);}
    catch(e){if(!signal?.aborted)setError(e.message);}finally{if(!signal?.aborted)setLoading(false);}
  }
  const revisionRef=useRef(null);
  useEffect(()=>{if(form||busy||revisionRef.current===liveRevision)return;revisionRef.current=liveRevision;reload();},[liveRevision,!!form,busy]);
  async function loadAudit(){setAuditLoading(true);setError("");try{setEvents((await api("/api/catalogue/audit")).events);}catch(e){setError(e.message);}finally{setAuditLoading(false);}}
  function selectTab(next){setTab(next);setSelectedId(null);setForm(null);setError("");setNotice("");if(next==="audit")loadAudit();}
  function open(kind,item=null,extra={}){
    if(!canStock&&["new","variant","edit","stock"].includes(kind)){setError("The owner has restricted stock and item changes.");return;}
    setError("");setNotice("");setCorrection(false);setForm({kind,item,...extra});
    if(kind==="category"||kind==="editCategory")setFields({name:item?.name||"",archived:String(item?.archived||0),reason:""});
    else if(kind==="preferences")setFields({defaultMarkup:decimal(data.preferences.default_markup_bps),reason:""});
    else if(kind==="remove")setFields({reason:""});
    else if(kind==="stock")setFields({stockKind:extra.stockKind,supplierId:"",quantity:extra.stockKind==="adjustment"||extra.stockKind==="metadata"?String(extra.batch.quantity):"",unitCost:decimal(item.cost_minor),expiryPolicy:item.expiry_policy==="unclassified"?"dated":item.expiry_policy,expiryDate:extra.stockKind==="metadata"?extra.batch.expiry_date||"":"",shelfLocation:extra.stockKind==="metadata"?extra.batch.shelf_location||"":"",reason:extra.stockKind==="receipt"?"Restock":extra.stockKind==="opening"?"Opening count":""});
    else if(kind==="edit")setFields({...initial(data.preferences.default_markup_bps),productName:item.product_name,categoryId:item.category_id,variant:item.variant,cost:decimal(item.cost_minor),markup:item.pricing_mode==="auto"?decimal(item.markup_bps):decimal(data.preferences.default_markup_bps??item.markup_bps),pricingMode:item.pricing_mode,manualPrice:decimal(item.manual_price_minor??item.price_minor),lowStockThreshold:String(item.low_stock_threshold),archived:String(item.archived)});
    else if(kind==="variant")setFields({...initial(data.preferences.default_markup_bps),productName:item.name,categoryId:item.category_id,reason:"New variant"});
    else setFields({...initial(data.preferences.default_markup_bps),categoryId:activeCategories[0]?.id||"",reason:"New product"});
    
  }
  function field(key){return {value:fields[key]??"",onChange:e=>setFields(v=>({...v,[key]:e.target.value}))};}
  function changeMode(e){const mode=e.target.value;setFields(v=>({...v,pricingMode:mode,manualPrice:mode==="manual"&&!v.manualPrice&&preview!==null?decimal(preview):v.manualPrice}));}
  const priceValid=isDecimal(fields.cost,1000000)&&(fields.pricingMode==="auto"?isDecimal(fields.markup,1000):isDecimal(fields.manualPrice,11000000));
  const preview=priceValid?(fields.pricingMode==="manual"?hundredths(fields.manualPrice):Math.ceil(hundredths(fields.cost)*(10000+hundredths(fields.markup))/1000000)*100):null;
  const categoryForm=form&&["category","editCategory"].includes(form.kind);
  const itemForm=form&&["new","edit","variant"].includes(form.kind);
  const stockForm=form?.kind==="stock";
  const supplierRelevant=stockForm&&["opening","receipt"].includes(fields.stockKind);
  useEffect(()=>{if(!supplierRelevant)return;const c=new AbortController();setSupplierError("");setSupplierLoading(true);
    api("/api/procurement/supplier-options",{signal:c.signal}).then(r=>{if(!c.signal.aborted)setSuppliers(r.suppliers||[]);}).catch(e=>{if(!c.signal.aborted)setSupplierError(e.message);}).finally(()=>{if(!c.signal.aborted)setSupplierLoading(false);});return()=>c.abort();
  },[supplierRelevant,supplierRev]);
  const heading=form?.kind==="stock"?{opening:"Set opening stock",receipt:"Restock",adjustment:"Correct stock count",reconcile:"Verify existing stock",metadata:"Correct stock details"}[fields.stockKind]:form?.kind==="remove"?(form.deleted?"Delete ":"Restore ")+form.type:form?titles[form.kind]:"";
  async function save(e){
    e.preventDefault();if(busy||!form)return;setError("");setNotice("");
    const automaticReason=form.kind==="new"?"New product":form.kind==="variant"?"New variant":stockForm&&fields.stockKind==="receipt"?"Restock":stockForm&&fields.stockKind==="opening"?"Opening count":null;
    const reason=(fields.reason||"").trim()||automaticReason||"";
    if(reason.length<3){setError("Enter a reason of at least 3 characters.");return;}
    setBusy(true);
    try{
      let path,method="POST",body={reason},nextTab=tab,success=mode.startsWith("saas")?"Saved to your pharmacy database.":mode==="shared"?"Saved to shared database.":"Saved to this device.";
      if(categoryForm){
        path="/api/catalogue/categories";Object.assign(body,{name:fields.name});nextTab="categories";
        if(form.kind==="editCategory"){path+="/"+form.item.id;method="PUT";Object.assign(body,{archived:Number(fields.archived),version:form.item.version});}
      }else if(form.kind==="preferences"){
        path="/api/catalogue/preferences";method="PUT";Object.assign(body,{defaultMarkup:fields.defaultMarkup,version:data.preferences.version});success="Default markup saved. Existing prices are unchanged.";
      }else if(form.kind==="remove"){
        path="/api/catalogue/remove/"+form.type+"/"+form.item.id;Object.assign(body,{deleted:form.deleted,version:form.item.version,productVersion:form.item.product_version});
        success=form.deleted?"Deleted from the active catalogue. History retained.":"Record restored.";
      }else if(stockForm){
        if(!/^\d+$/.test(fields.quantity)){setError("Enter a whole number for quantity.");return;}
        path="/api/catalogue/items/"+form.item.id+"/stock";Object.assign(body,{kind:fields.stockKind,quantity:Number(fields.quantity),unitCost:fields.unitCost,version:form.item.version,batchId:form.batch?.id,expiryPolicy:fields.expiryPolicy,expiryDate:fields.expiryDate,shelfLocation:fields.shelfLocation,...(supplierRelevant?{supplierId:fields.supplierId||""}:{})});success="Stock updated successfully.";
      }else{
        if(!priceValid){setError("Enter a valid cost and pricing amount (up to two decimal places).");return;}
        if(!/^\d+$/.test(fields.lowStockThreshold)||((form.kind!=="edit")&&!/^\d+$/.test(fields.openingQuantity))){setError("Enter whole numbers for stock quantities and thresholds.");return;}
        path="/api/catalogue/items";Object.assign(body,{productName:fields.productName,categoryId:fields.categoryId,variant:fields.variant,cost:fields.cost,markup:fields.markup,pricingMode:fields.pricingMode,manualPrice:fields.manualPrice,lowStockThreshold:Number(fields.lowStockThreshold),openingQuantity:Number(fields.openingQuantity),expiryPolicy:fields.expiryPolicy,expiryDate:fields.expiryDate,shelfLocation:fields.shelfLocation});
        if(form.kind==="variant")Object.assign(body,{productId:form.item.id,productVersion:form.item.version});
        if(form.kind==="edit"){path+="/"+form.item.id;method="PUT";Object.assign(body,{archived:Number(fields.archived),version:form.item.version,productVersion:form.item.product_version});}
        nextTab="items";
      }
      const next=await api(path,{method,body});
      if(form.kind==="new"||form.kind==="variant"){
        const added=next.items.find(i=>!data.items.some(old=>old.id===i.id));
        if(added){setSelectedId(added.id);setDetailTab("summary");}
      }
      setData(next);setHistoryVersion(v=>v+1);setForm(null);setFields({});setNotice(success);setTab(nextTab);
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  const expiring=i=>(i.batches||[]).some(b=>b.quantity>0&&b.status==="expiring");
  const filtered=data.items.filter(i=>{
    const visible=show==="deleted"?deleted(i):!deleted(i)&&(show==="all"||show==="archived"&&(i.archived||i.category_archived)||active(i)&&(
      show==="active"||show==="low"&&low(i)||show==="out"&&outOfStock(i)||show==="expired"&&i.expired>0||show==="expiring"&&expiring(i)||show==="unverified"&&(i.unverified>0||i.available===null)));
    return visible&&(!categoryFilter||i.category_id===categoryFilter)&&matchingSearch(productOption(i),search);
  });
  const groups=data.products.map(p=>({p,items:filtered.filter(i=>i.product_id===p.id)})).filter(g=>g.items.length).sort((a,b)=>a.items[0].category_name.localeCompare(b.items[0].category_name)||a.p.name.localeCompare(b.p.name,undefined,{numeric:true}));
  const pageSize=7, pageCount=Math.max(1,Math.ceil(groups.length/pageSize)), currentPage=Math.min(page,pageCount);
  const pageGroups=groups.slice((currentPage-1)*pageSize,currentPage*pageSize);
  const selected=data.items.find(i=>i.id===selectedId);
  const navItems=filtered.some(i=>i.id===selectedId)?groups.flatMap(g=>g.items):data.items.filter(i=>selected&&deleted(i)===deleted(selected));
  const navIndex=navItems.findIndex(i=>i.id===selectedId);
  const activeItems=data.items.filter(active), unknown=activeItems.filter(i=>i.available===null||i.unverified>0).length;
  const groupedTotal=new Set(activeItems.map(i=>i.product_id)).size;
  const expiredUnits=activeItems.reduce((n,i)=>n+i.expired,0);
  const stockValue=activeItems.reduce((n,i)=>n+i.sellable*i.price_minor,0);
  const expiringCount=activeItems.filter(expiring).length;
  const siblings=selected?data.items.filter(i=>i.product_id===selected.product_id&&!deleted(i)):[], parent=selected?data.products.find(p=>p.id===selected.product_id):null;
  useEffect(()=>{
    if(!selectedId)return;
    const controller=new AbortController();
    setHistory(null);setHistoryError("");
    api("/api/catalogue/items/"+encodeURIComponent(selectedId)+"/history",{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted)setHistory({...result,itemId:selectedId});})
      .catch(e=>{if(!controller.signal.aborted)setHistoryError(e.message);});
    return()=>controller.abort();
  },[selectedId,historyVersion,data]);
  const currentHistory=history?.itemId===selectedId?history:null;
  function openDetail(i){if(busy)return;if(i.id===selectedId)return;setCorrection(false);setSelectedId(i.id);setDetailTab("summary");setForm(null);setError("");setNotice("");setHistory(null);setHistoryError("");}
  function back(){setCorrection(false);setSelectedId(null);setForm(null);setError("");setNotice("");}
  const badges=i=>{
    const state=deleted(i)?["archived","Deleted"]:i.archived||i.category_archived?["archived","Archived"]:i.available===null?["blocked","Count needed"]:outOfStock(i)?["blocked","Out of stock"]:i.sellable===0?["blocked","No sellable stock"]:low(i)?["low","Low stock"]:["active","In stock"];
    return <div className="inventory-badges"><span className={"catalogue-badge "+state[0]}>{state[1]}</span>{!deleted(i)&&i.expired>0&&<span className="catalogue-badge blocked">{i.expired} expired</span>}{!deleted(i)&&i.unverified>0&&<span className="catalogue-badge blocked">{i.unverified} unverified</span>}{!deleted(i)&&expiring(i)&&<span className="catalogue-badge low">Expiring soon</span>}</div>;
  };
  const expiryText=i=>i.next_expiry?printDate(i.next_expiry):i.expiry_policy==="none"?"No expiry":i.expired>0?"No eligible dates":i.unverified>0?"Not verified":"—";
  const actor=e=>e?e.actor_name+(e.actor_employee_id?" · "+e.actor_employee_id:""):"Not recorded";
  const actionName=e=>({item_created:"Product added",stock_opening:"Initial stock",stock_receipt:"Restock",stock_adjustment:"Quantity corrected",stock_sale:"Sold",stock_reconciliation:"Physical count correction",batch_reconciled_transfer:"Existing stock verified",batch_details_corrected:"Stock details corrected",item_updated:"Product details edited",product_updated:"Product group edited",item_deleted:"Item deleted",item_restored:"Item restored",product_deleted:"Product deleted",product_restored:"Product restored"}[e.action]||e.action.replaceAll("_"," "));
  const needsBatch=itemForm&&form.kind!=="edit"&&fields.openingQuantity!=="0"||stockForm&&(["opening","receipt","reconcile"].includes(fields.stockKind)&&fields.quantity!=="0"||fields.stockKind==="metadata");
  const expiryInputs=(locked=false)=> <div className="batch-fields">
    {!locked&&<label className="field"><span>Does this product expire?</span><Select value={fields.expiryPolicy} onChange={e=>setFields(v=>({...v,expiryPolicy:e.target.value,expiryDate:e.target.value==="none"?"":v.expiryDate}))} disabled={locked} required><option value="dated">Expiry date required</option><option value="none">Non-expiring item only</option></Select></label>}
    {needsBatch&&<>
      {fields.expiryPolicy==="dated"&&<label className="field"><span>Expiry date</span><input type="date" {...field("expiryDate")} required/></label>}
      <label className="field"><span>Shelf / storage location (optional)</span><input {...field("shelfLocation")} maxLength={100} placeholder="e.g. Shelf A · Tray 2"/></label>
    </>}
    <p className="muted">{fields.expiryPolicy==="dated"?"Enter the printed expiry date. Add a separate restock when the expiry date differs.":"Choose this only if the item has no manufacturer expiry date."}</p>
  </div>;
  const renderDelete=(type,item,isDeleted)=> <button className={"text-link "+(!isDeleted?"catalogue-danger":"")} disabled={busy} onClick={()=>open("remove",item,{type,deleted:isDeleted?0:1})}>{isDeleted?"Restore":"Delete"}{type==="product"?" product":""}</button>;
  const editor=form&&<section id="catalogue-editor" className="panel catalogue-editor">
      <div className="section-heading"><div><h2>{heading}</h2>{form.kind==="variant"&&<p className="muted">New sellable variant under {form.item.name}</p>}{stockForm&&<p className="muted">{nameOf(form.item)} · {form.item.sku} · Current stock: {form.item.available??"Not counted"}{form.batch?" · "+(form.batch.expiry_date?printDate(form.batch.expiry_date):form.batch.expiry_kind==="unknown"?"Expiry unknown":"No expiry"):""}</p>}</div><button className="secondary-button" disabled={busy} onClick={()=>{setForm(null);setError("");}}>Close</button></div>
      {error&&<div className="notice notice-error" role="alert">{error}</div>}
      <form onSubmit={save}><fieldset disabled={busy} className="inventory-fieldset">
      {categoryForm?<div className="catalogue-fields"><label className="field"><span>Category name</span><input {...field("name")} required minLength={2} maxLength={80}/></label>{form.kind==="editCategory"&&<label className="field"><span>Category status</span><Select {...field("archived")}><option value="0">Active</option><option value="1">Archived</option></Select></label>}</div>:
        form.kind==="preferences"?<><label className="field"><span>Default profit markup on cost (%)</span><input {...field("defaultMarkup")} inputMode="decimal" required placeholder="e.g. 60"/></label><p className="muted">Used as the starting markup for new products and variants. Changing it will not reprice existing items.</p></>:
        form.kind==="remove"?<div className="notice notice-error">{form.deleted?"Remove ":"Restore "}<strong>{form.item.name||nameOf(form.item)}</strong>. {form.deleted?"Deletion hides the record and preserves history. Items with unknown or nonzero stock cannot be deleted.":"The record and its retained data will reappear in the catalogue."}</div>:
        stockForm?<div className="catalogue-fields">
          {fields.stockKind!=="metadata"&&<label className="field"><span>{fields.stockKind==="receipt"?"Quantity received":fields.stockKind==="opening"?"Opening stock quantity":fields.stockKind==="reconcile"?"Quantity verified from existing stock":"New quantity (actual count)"}</span><input type="number" min={["receipt","reconcile"].includes(fields.stockKind)?1:0} max={fields.stockKind==="reconcile"?form.batch.quantity:100000000} step={1} {...field("quantity")} required/></label>}
          {supplierRelevant&&<div className="field supplier-select"><SearchPicker label="Supplier (optional)" optional value={fields.supplierId} onChange={id=>setFields(v=>({...v,supplierId:id}))} disabled={supplierLoading||!!supplierError} options={suppliers.map(s=>({value:s.id,label:s.name}))} placeholder="Search suppliers"/>{supplierLoading&&<small>Loading suppliers…</small>}{supplierError&&<small role="alert">Could not load suppliers. <button type="button" className="text-link" onClick={()=>setSupplierRev(n=>n+1)}>Retry</button></small>}<small className="muted">Record the total paid once in Suppliers. Restocking only changes inventory.</small></div>}
          {fields.stockKind==="receipt"&&<label className="field"><span>Purchase cost per unit ({data.currency})</span><input {...field("unitCost")} inputMode="decimal" required/></label>}
          {["opening","receipt","reconcile","metadata"].includes(fields.stockKind)&&expiryInputs(form.item.expiry_policy!=="unclassified")}
          {fields.stockKind!=="metadata"&&<div className="catalogue-price"><span>New total recorded stock</span><strong>{/^\d+$/.test(fields.quantity)?(fields.stockKind==="receipt"?(form.item.available??0)+Number(fields.quantity):fields.stockKind==="reconcile"?form.item.available:fields.stockKind==="adjustment"?form.item.available-form.batch.quantity+Number(fields.quantity):Number(fields.quantity)):"—"}</strong><small>{fields.stockKind==="reconcile"?"Reclassifies existing units without adding stock":"Units after saving"}</small></div>}
          {fields.stockKind==="metadata"&&<p className="batch-alert">Check the physical package before correcting its details. The quantity will not change.</p>}{fields.stockKind==="receipt"&&<p className="muted">Purchase cost is recorded for this receipt. It does not automatically change the item's listed cost or selling price.</p>}
        </div>:
        itemForm?<><div className="catalogue-fields">
          <label className="field"><span>Product name</span><input {...field("productName")} required minLength={2} maxLength={120} readOnly={form.kind==="variant"}/></label>
          <SearchPicker label="Category" required disabled={form.kind==="variant"} value={fields.categoryId} onChange={id=>setFields(v=>({...v,categoryId:id}))} options={data.categories.filter(c=>!c.deleted&&(!c.archived||c.id===fields.categoryId)).map(c=>({value:c.id,label:c.name+(c.archived?" (archived)":"")}))} placeholder="Search categories"/>
          <label className="field"><span>Variant {form.kind==="variant"?"":"(optional)"}</span><input {...field("variant")} required={form.kind==="variant"} maxLength={80} placeholder="e.g. 300 mL / lavender"/></label>
          <label className="field"><span>SKU / item code</span><input value={form.kind==="edit"?form.item.sku:"Generated automatically after saving"} readOnly/></label>
          {form.kind==="edit"?<div className="catalogue-price"><span>Available stock</span><strong>{form.item.available??"Not counted"}</strong><small>Use Restock or Stock history to change quantity</small></div>:<label className="field"><span>Quantity purchased / in stock</span><input type="number" {...field("openingQuantity")} min={0} max={100000000} step={1} required placeholder="e.g. 50"/></label>}
          {form.kind!=="edit"&&expiryInputs()}
          <label className="field"><span>Cost price ({data.currency})</span><input {...field("cost")} required inputMode="decimal" placeholder="0.00"/></label>
          <label className="field"><span>Pricing method</span><Select value={fields.pricingMode} onChange={changeMode}><option value="auto">Automatic (round up)</option><option value="manual">Manual selling price</option></Select></label>
          {fields.pricingMode==="auto"?<label className="field"><span>Profit markup on cost (%)</span><input {...field("markup")} inputMode="decimal" required placeholder={data.preferences.default_markup_bps==null?"Enter markup":"Default markup"}/></label>:<label className="field"><span>Manual selling price ({data.currency})</span><input {...field("manualPrice")} inputMode="decimal" required placeholder="0.00"/></label>}
          <div className="catalogue-price"><span>Selling price</span><strong>{money(preview,data.currency)}</strong><small>{fields.pricingMode==="auto"?"Rounded up to next whole currency unit":"Exact manual amount"}</small>{preview!==null&&hundredths(fields.cost)>preview&&<small className="catalogue-danger">Warning: price is below cost.</small>}</div>
          <label className="field"><span>Low-stock threshold (units)</span><input type="number" {...field("lowStockThreshold")} min={0} max={1000000} step={1} required/></label>
          {form.kind==="edit"&&<label className="field"><span>Item status</span><Select {...field("archived")}><option value="0">Active</option><option value="1">Archived</option></Select></label>}
        </div>{form.kind==="edit"&&<p className="muted catalogue-shared">Product name and category apply to all variants; pricing and threshold apply only to this item.</p>}</>:null}
        <label className="field catalogue-reason"><span>{["new","variant"].includes(form.kind)||stockForm&&["receipt","opening"].includes(fields.stockKind)?"Note (optional)":"Reason for change"}</span><textarea {...field("reason")} required={!(["new","variant"].includes(form.kind)||stockForm&&["receipt","opening"].includes(fields.stockKind))} minLength={3} maxLength={500} rows={2} placeholder="Explain the reason for this change."/></label>
        {(["new","variant"].includes(form.kind)||stockForm)&&<p className="muted">Your signed-in name and the current date and time are recorded automatically.</p>}
        <button className={"primary-button catalogue-save "+(form.kind==="remove"&&form.deleted?"catalogue-delete-confirm":"")} type="submit" disabled={busy}>{busy?"Saving…":heading}</button>
      </fieldset></form>
    </section>;
  return <section className="catalogue-page">
    <div className="welcome inventory-welcome">
      <div>{selected&&<button className="inventory-back" disabled={busy} onClick={back}>← Back to inventory</button>}
        <h1>{selected?nameOf(selected):"Inventory"}</h1>
        <p className="muted">{selected?selected.sku+" · "+selected.category_name:"Manage products, prices and stock."}</p>
      </div>
      {!form&&(selected?<div className="catalogue-actions">{!deleted(selected)&&<button className="primary-button" disabled={busy||loading||!active(selected)} onClick={()=>open("stock",selected,{stockKind:selected.available===null?"opening":"receipt"})}>{selected.available===null?"Set initial stock":"Restock"}</button>}{owner&&active(selected)&&selected.available!==null&&<button className="secondary-button" onClick={()=>{const batches=selected.batches||[];if(batches.length===1)open("stock",selected,{stockKind:"adjustment",batch:batches[0]});else setCorrection(v=>!v);}}>Correct quantity</button>}{!deleted(selected)&&<button className="secondary-button" onClick={()=>open("edit",selected)}>Edit details</button>}{parent&&!parent.deleted&&!selected.category_deleted&&!selected.category_archived&&<button className="secondary-button" onClick={()=>open("variant",parent)}>Add variant</button>}</div>:
      <div className="catalogue-actions"><button className="secondary-button" disabled={busy||loading} onClick={()=>{selectTab("categories");open("category");}}>Add category</button><button className="primary-button" disabled={busy||loading||!activeCategories.length} onClick={()=>{selectTab("items");open("new");}}>Add product</button></div>)}
    </div>
    <div className="catalogue-local"><span className="catalogue-dot"/> Saved on this device · Cloud inventory sync not enabled yet</div>
    {notice&&<div className="notice notice-success" role="status">{notice}</div>}
    {error&&!form&&<div className="notice notice-error" role="alert">{error}</div>}
    {form?editor:selected?<>
      <div className="inventory-detail-nav">
        <div className="inventory-detail-tabs"><button className={detailTab==="summary"?"selected":""} onClick={()=>setDetailTab("summary")}>Product details</button><button className={detailTab==="history"?"selected":""} onClick={()=>setDetailTab("history")}>Stock history</button></div>
        <div className="inventory-pagination"><button className="secondary-button" disabled={navIndex<=0||busy} onClick={()=>openDetail(navItems[navIndex-1])}>← Previous item</button><button className="secondary-button" disabled={navIndex<0||navIndex>=navItems.length-1||busy} onClick={()=>openDetail(navItems[navIndex+1])}>Next item →</button></div>
      </div>
      {correction&&<section className="panel inventory-detail-panel quick-correction"><h2>Correct quantity</h2><p className="muted">Choose the receipt you counted. Enter its actual quantity, not the number to add. For newly purchased stock use Restock.</p>{(selected.batches||[]).length?<label className="field"><span>Stock receipt / expiry</span><Select value="" onChange={e=>{const b=selected.batches.find(b=>b.id===e.target.value);if(b)open("stock",selected,{stockKind:"adjustment",batch:b});}}><option value="">Choose stock to correct</option>{selected.batches.map(b=><option key={b.id} value={b.id}>{b.expiry_kind==="unknown"?"Unverified":printDate(b.expiry_date)} · {b.quantity} recorded · {localDate(b.created_at)}{b.supplier_name?" · "+b.supplier_name:""}</option>)}</Select></label>:<p>No existing stock receipts. Use Restock to add stock.</p>}<button className="secondary-button" onClick={()=>setCorrection(false)}>Cancel</button></section>}
      {siblings.length>1&&<div className="inventory-variants"><span>Variants</span>{siblings.map(i=><button key={i.id} className={i.id===selected.id?"selected":""} onClick={()=>openDetail(i)}>{i.variant||"Standard"}</button>)}</div>}
      <div className="inventory-metrics inventory-detail-metrics">
        <article className={"panel inventory-metric"+(noSellable(selected)?" ds-stock-empty":"")}><MetricIcon label="Quantity in stock"/><span>Quantity in stock</span><strong>{selected.available??"—"}</strong><span>{outOfStock(selected)?"Out of stock":noSellable(selected)?"No sellable stock":selected.sellable+" available to sell"}</span></article>
        <article className="panel inventory-metric"><MetricIcon label="Next eligible expiry"/><span>Next eligible expiry</span><strong className="inventory-date">{expiryText(selected)}</strong><span>{selected.next_expiry?"Earliest expiry to use first":selected.expiry_policy==="none"?"No expiry date required":"No eligible dated stock"}</span></article>
        <article className="panel inventory-metric"><MetricIcon label="Selling price"/><span>Selling price</span><strong>{money(selected.price_minor,data.currency)}</strong><span>Per unit</span></article>
      </div>
      {(selected.expired>0||selected.unverified>0||selected.available===null)&&<div className="notice notice-error" role="alert"><strong>{selected.expired>0?selected.expired+" expired units. ":""}{selected.unverified>0?selected.unverified+" unverified units. ":""}{selected.available===null?"Initial count missing. ":""}Do not issue those units.</strong>{owner&&selected.unverified>0&&<button className="text-link inventory-alert-link" onClick={()=>setDetailTab("history")}>Verify existing stock</button>}</div>}
      {detailTab==="summary"?<div className="inventory-detail-layout">
        <article className="panel inventory-detail-panel">
          <div className="inventory-panel-heading"><h2>Product information</h2></div>
          <dl className="inventory-data">{[["Product name",selected.product_name],["Variant",selected.variant||"Standard"],["SKU / item code",selected.sku],["Category",selected.category_name],["Cost price",money(selected.cost_minor,data.currency)],["Selling price",money(selected.price_minor,data.currency)],["Pricing method",selected.pricing_mode==="auto"?decimal(selected.markup_bps)+"% markup · rounded up":"Manual price"],["Low-stock threshold",selected.low_stock_threshold],["Quantity recorded",selected.available??"Not counted"],["Status",badges(selected)]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </article>
        <aside className="inventory-aside">
          {!deleted(selected)&&<BarcodeEditor key={selected.id} item={selected} canEdit={canStock} revision={liveRevision}/>}
          <article className="panel inventory-detail-panel"><h2>Stock activity</h2>{historyError?<><p className="catalogue-danger" role="alert">{historyError}</p><button className="secondary-button" onClick={()=>setHistoryVersion(v=>v+1)}>Retry</button></>:currentHistory?<dl className="inventory-data inventory-log-data"><div><dt>Added by</dt><dd>{actor(currentHistory.created)}</dd></div><div><dt>Date added</dt><dd>{localDate(currentHistory.created?.created_at||selected.created_at)}</dd></div><div><dt>Last restocked by</dt><dd>{currentHistory.lastRestock?actor(currentHistory.lastRestock):"No restock recorded"}</dd></div>{currentHistory.lastRestock&&<><div><dt>Last restock</dt><dd>{localDate(currentHistory.lastRestock.created_at)}</dd></div><div><dt>Supplier</dt><dd>{currentHistory.lastRestock.after?.supplier_name||selected.batches?.find(b=>b.id===currentHistory.lastRestock.after?.batch_id)?.supplier_name||"Not specified"}</dd></div></>}</dl>:<p className="muted">Loading stock activity…</p>}<button className="text-link" onClick={()=>setDetailTab("history")}>View stock history →</button></article>
          {owner&&parent&&!selected.category_deleted&&<article className="panel inventory-detail-panel inventory-manage"><h2>Manage this product</h2>{owner&&parent&&!selected.category_deleted&&<>{!parent.deleted&&((!selected.deleted&&siblings.length>1)||Boolean(selected.deleted))&&renderDelete("item",selected,selected.deleted)}{renderDelete("product",parent,parent.deleted)}</>}</article>}
        </aside>
      </div>:<div className="inventory-history">
        <article className="panel inventory-detail-panel"><div className="inventory-panel-heading"><h2>Stock history</h2><button className="secondary-button" disabled={loading} onClick={()=>reload()}>Refresh</button></div>
          {historyError?<div role="alert" className="notice notice-error">{historyError} <button className="text-link" onClick={()=>setHistoryVersion(v=>v+1)}>Retry</button></div>:!currentHistory?<p className="muted">Loading history…</p>:currentHistory.events.length?<div className="catalogue-scroll"><table className="catalogue-table inventory-history-table"><thead><tr><th>Activity</th><th>Quantity change</th><th>Expiry date</th><th>Recorded by</th><th>Date & time</th></tr></thead><tbody>{currentHistory.events.map(e=><tr key={e.id}><td><strong>{actionName(e)}</strong><small>{e.reason}{e.after?.supplier_name?" · "+e.after.supplier_name:""}</small></td><td>{e.after?.quantity_change!=null?(e.after.quantity_change>0?"+":"")+e.after.quantity_change:e.after?.quantity_transferred!=null?e.after.quantity_transferred+" verified":"—"}</td><td>{e.after?.expiry_date?printDate(e.after.expiry_date):"—"}</td><td>{actor(e)}</td><td>{localDate(e.created_at)}</td></tr>)}</tbody></table></div>:<p className="muted">No recorded history for this item.</p>}
          <p className="muted inventory-history-note">Latest 200 activity records. New receipts never replace earlier expiry dates.</p>
        </article>
        <article className="panel inventory-detail-panel">
          <h2>Current stock by expiry date</h2><p className="muted">Each delivery keeps its own expiry date and quantity. Expired or unverified stock is not eligible for sale.</p>
          <div className="catalogue-scroll"><table className="catalogue-table inventory-history-table"><thead><tr><th>Expiry date</th><th>Received / supplier</th><th>Quantity left</th><th>Status</th>{owner&&!deleted(selected)&&<th>Correction</th>}</tr></thead><tbody>{(selected.batches||[]).map(b=><tr key={b.id}><td><strong>{b.expiry_kind==="unknown"?"Not verified":printDate(b.expiry_date)}</strong></td><td>{localDate(b.created_at)}{b.supplier_name&&<small>{b.supplier_name}</small>}{b.shelf_location&&<small>{b.shelf_location}</small>}</td><td>{b.quantity}</td><td><span className={"catalogue-badge "+(["expired","unverified"].includes(b.status)?"blocked":b.status==="expiring"?"low":"active")}>{b.status==="expired"?"Expired":b.status==="unverified"?"Verify first":b.status==="expiring"?"Expiring soon":"Eligible"}</span></td>{owner&&!deleted(selected)&&<td><Select aria-label={"Correct stock "+(b.expiry_date||"unverified")+" received "+b.created_at} className="inventory-correction" value="" onChange={e=>{if(e.target.value)open("stock",selected,{stockKind:e.target.value,batch:b});}}><option value="">Choose…</option>{b.status==="unverified"?<option value="reconcile">Verify expiry</option>:<option value="metadata">Correct expiry</option>}<option value="adjustment">Correct quantity</option></Select></td>}</tr>)}
          {!(selected.batches||[]).length&&<tr><td colSpan={owner?5:4} className="catalogue-empty">No stock receipts recorded.</td></tr>}</tbody></table></div>
        </article>
      </div>}
    </>:<>
      {tab==="items"&&<div className="inventory-metrics">
        <article className="panel inventory-metric"><MetricIcon label="Products"/><span>Products</span><strong>{groupedTotal}</strong><span>{activeItems.length} individual item codes</span></article>
        <button className="panel inventory-metric inventory-stat-button" onClick={()=>{setTab("items");setShow("low");setPage(1);setSearch("");setCategoryFilter("");}}><MetricIcon label="Low-stock items"/><span>Low-stock items</span><strong className="inventory-amber">{activeItems.filter(low).length}</strong><span>At or below reorder level</span></button>
        <button className="panel inventory-metric inventory-stat-button" onClick={()=>{setTab("items");setShow("expired");setPage(1);setSearch("");setCategoryFilter("");}}><MetricIcon label="Expired units"/><span>Expired units</span><strong className="catalogue-danger">{expiredUnits}</strong><span>{expiringCount} items expiring within 90 days</span></button>
        <article className="panel inventory-metric"><MetricIcon label="Sellable stock value"/><span>Sellable stock value</span><strong>{money(stockValue,data.currency)}</strong><span>At listed selling prices</span></article>
      </div>}
      {unknown>0&&<p className="inventory-inline-alert"><strong>{unknown} items need a count or expiry verification.</strong> <button className="text-link" onClick={()=>{setTab("items");setShow("unverified");setPage(1);setSearch("");setCategoryFilter("");}}>Show items</button></p>}
      <section className="panel catalogue-table-panel">
      <nav className="catalogue-tabs" aria-label="Inventory sections">{[["items","Products"],["categories","Categories"],...(owner?[["preferences","Pricing"],["audit","History"]]:[])].map(([id,label])=><button key={id} className={tab===id?"selected":""} onClick={()=>selectTab(id)}>{label}</button>)}<button className="catalogue-reload secondary-button" disabled={loading||auditLoading} onClick={()=>tab==="audit"?loadAudit():reload()}>Reload</button></nav>
      {loading?<p className="catalogue-empty">Loading inventory…</p>:tab==="items"?<>
        <div className="catalogue-filters"><input aria-label="Search catalogue" placeholder="Search product, variant or SKU" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/><Select aria-label="Filter category" value={categoryFilter} onChange={e=>{setCategoryFilter(e.target.value);setPage(1);}}><option value="">All categories</option>{data.categories.filter(c=>!c.deleted||show==="deleted").map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select><Select aria-label="Filter item status" value={show} onChange={e=>{setShow(e.target.value);setPage(1);}}><option value="active">Active items</option><option value="low">Low stock</option><option value="out">Out of stock</option><option value="expiring">Expiring soon</option><option value="expired">Expired stock</option><option value="unverified">Needs verification</option><option value="archived">Archived</option><option value="all">All non-deleted</option>{owner&&<option value="deleted">Deleted</option>}</Select></div>
        {!groups.length?<p className="catalogue-empty">{data.items.length?"No matching products.":activeCategories.length?"Add your first product.":"Create a category to get started."}</p>:<div className="catalogue-scroll"><table className="catalogue-table inventory-list"><thead><tr><th>Product / item code</th><th>Category</th><th>Quantity</th><th>Next expiry</th><th>Selling price</th><th>Status</th></tr></thead><tbody>
          {pageGroups.map(({p,items},index)=><Fragment key={p.id}>{(index===0||pageGroups[index-1].items[0].category_id!==items[0].category_id)&&<tr className="inventory-category-row"><td colSpan={6}>{items[0].category_name}</td></tr>}
            {data.items.filter(i=>i.product_id===p.id&&!deleted(i)).length>1&&<tr className="inventory-group"><td colSpan={6}><button className="inventory-product-link" onClick={()=>openDetail(items[0])}>{p.name}</button><span>{items.length} shown · Variants</span></td></tr>}
            {items.map(i=><tr key={i.id} className={"inventory-product-row"+(noSellable(i)?" ds-stock-empty":"")} onClick={()=>openDetail(i)}>
              <td><button className="inventory-product-link" onClick={e=>{e.stopPropagation();openDetail(i);}}>{i.variant?(data.items.filter(v=>v.product_id===p.id&&!deleted(v)).length>1?i.variant:nameOf(i)):i.product_name}</button><small>{i.sku}</small></td>
              <td>{i.category_name}</td><td><strong>{i.available??"—"}</strong>{i.available!==null&&i.sellable!==i.available&&<small>{i.sellable} sellable</small>}</td><td>{expiryText(i)}</td><td className="inventory-selling-price">{money(i.price_minor,data.currency)}</td><td>{badges(i)}</td>
            </tr>)}
          </Fragment>)}
        </tbody></table></div>}
        <div className="inventory-list-footer"><span>{groups.length?"Showing "+((currentPage-1)*pageSize+1)+"–"+Math.min(currentPage*pageSize,groups.length)+" of "+groups.length+" products":"0 products"}</span><div className="inventory-pagination"><button className="secondary-button" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>← Previous</button><span>Page {currentPage} of {pageCount}</span><button className="secondary-button" disabled={currentPage>=pageCount} onClick={()=>setPage(currentPage+1)}>Next →</button></div></div>
      </>:tab==="categories"?<div className="catalogue-scroll"><table className="catalogue-table"><thead><tr><th>Category</th><th>Product groups</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {data.categories.map(c=><tr key={c.id}><td><strong>{c.name}</strong></td><td>{data.products.filter(p=>p.category_id===c.id&&!p.deleted).length}</td><td><span className={"catalogue-badge "+(c.deleted||c.archived?"archived":"active")}>{c.deleted?"Deleted":c.archived?"Archived":"Active"}</span></td><td><div className="catalogue-row-actions">{!c.deleted&&<button className="text-link" disabled={busy} onClick={()=>open("editCategory",c)}>Edit</button>}{owner&&renderDelete("category",c,c.deleted)}</div></td></tr>)}
        {!data.categories.length&&<tr><td colSpan={4} className="catalogue-empty">No categories yet.</td></tr>}
      </tbody></table></div>:tab==="preferences"?<div className="catalogue-settings"><h2>Default profit markup</h2><p className="muted">The starting percentage prefilled when a new item uses automatic pricing.</p><strong className="catalogue-setting-value">{data.preferences.default_markup_bps==null?"Not set":decimal(data.preferences.default_markup_bps)+"%"}</strong><button className="secondary-button" disabled={busy} onClick={()=>open("preferences")}>Set default markup</button></div>:
      <div className="catalogue-activity">{auditLoading?<p>Loading activity…</p>:events.length?events.map(e=><article key={e.id} className="catalogue-event">
        <div className="catalogue-event-head"><strong>{e.action.replaceAll("_"," ")}</strong><time>{localDate(e.created_at)}</time></div><p>{e.after?.product_name||e.after?.name||e.after?.sku||e.before?.name||e.entity_type}</p><p><strong>Performed by:</strong> {e.actor_name} ({e.actor_employee_id}, {e.actor_role})</p><p><strong>Reason:</strong> {e.reason}</p><details><summary>View previous and new values</summary><div className="catalogue-changes">{[["Before",e.before],["After",e.after]].map(([title,v])=><div key={title}><strong>{title}</strong>{v?Object.entries(v).filter(([k])=>!["workspace_id","id","product_id","item_id","created_at","updated_at","category_id","version","lot_number","batch_id","destination_batch_id"].includes(k)).map(([k,val])=><p key={k}>{k.replaceAll("_"," ")}: {val===null?"—":k.endsWith("_minor")?money(val,data.currency):k.endsWith("_bps")?decimal(val)+"%":String(val)}</p>):<p>—</p>}</div>)}</div></details>
      </article>):<p className="catalogue-empty">No catalogue activity yet.</p>}<p className="muted">Latest 200 local catalogue events. Employee activity remains in the main Activity log.</p></div>}
    </section>
    </>}
  </section>;
}
