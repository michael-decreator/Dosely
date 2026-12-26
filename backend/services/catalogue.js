const { randomUUID, randomBytes } = require("node:crypto");
class CatalogueError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}
const bad = message => { throw new CatalogueError(400,message); };
const missing = () => { throw new CatalogueError(404,"Record not found."); };
const conflict = message => { throw new CatalogueError(409,message); };
const clean = (v,min,max,label) => {
    if (typeof v !== "string" || v.trim().length < min || v.trim().length > max)
        bad(label + " must be between " + min + " and " + max + " characters.");
    return v.trim();
};
const integer = (v,min,max,label) => {
    if (!Number.isSafeInteger(v) || v<min || v>max) bad(label + " must be a whole number between " + min + " and " + max + ".");
    return v;
};
// Accept decimal strings rather than binary floating-point prices.
function decimal(v,max,label) {
    if (typeof v !== "string" || !/^\d{1,9}(\.\d{1,2})?$/.test(v)) bad(label + " must be a non-negative number with up to two decimal places.");
    const [whole, part=""] = v.split(".");
    return integer(Number(whole)*100+Number(part.padEnd(2,"0")),0,max,label);
}
function ctx(auth,ownerOnly=false) {
    if (!auth?.workspace?.id || !auth?.user?.id || !auth?.membershipId) throw new CatalogueError(401,"Authentication required.");
    if (!(ownerOnly?["owner"]:["owner","manager"]).includes(auth.user.role)) throw new CatalogueError(403,"Access denied.");
    return auth.workspace.id;
}
const reasonFor = body => clean(body.reason,3,500,"Reason");
const rowObject = row => row ? {...row} : null;
function get(db, table, workspace, id) {
    // table is always an internal constant.
    const row = db.prepare("SELECT * FROM "+table+" WHERE workspace_id=? AND id=?").get(workspace,id);
    if (!row) missing();
    return rowObject(row);
}
function activeCategory(db,w,id) {
    const c=get(db,"catalogue_categories",w,id);
    if(c.deleted) missing();
    if(c.archived) conflict("Restore this category before assigning products to it.");
    return c;
}
function current(row,version) {
    if (!Number.isSafeInteger(version) || row.version!==version) conflict("This record changed. Reload the catalogue and try again.");
}
function writeAudit(db,auth,entity,id,action,reason,before,after) {
    db.prepare(`INSERT INTO catalogue_audit(id,workspace_id,actor_user_id,actor_membership_id,actor_name,
        actor_employee_id,actor_role,entity_type,entity_id,action,reason,before_json,after_json,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(),auth.workspace.id,auth.user.id,auth.membershipId,
        auth.user.fullName,auth.user.employeeId,auth.user.role,entity,id,action,reason,
        before?JSON.stringify(before):null,after?JSON.stringify(after):null,new Date().toISOString());
}
function transaction(db,work) {
    db.exec("BEGIN IMMEDIATE");
    try { const result=work(); db.exec("COMMIT"); return result; }
    catch(error) {
        db.exec("ROLLBACK");
        if (String(error.message).includes("UNIQUE constraint failed")) conflict("That name, SKU or variant is already used in this workspace.");
        throw error;
    }
}
function stockBalance(db,w,id) {
    const row=db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(delta),0) AS quantity FROM catalogue_stock_movements WHERE workspace_id=? AND item_id=?").get(w,id);
    return {available:row.count?row.quantity:null};
}
// ISO date-only values are compared in UTC (Ghana's civil day).
// Conservative policy: the printed expiry date itself is not eligible for picking.
function dayNow(){return new Date().toISOString().slice(0,10);}
function daysTo(date,today){return Math.round((Date.parse(date+"T00:00:00Z")-Date.parse(today+"T00:00:00Z"))/86400000);}
function policy(value){if(!["dated","none"].includes(value))bad("Choose whether this item has expiry dates.");return value;}
function validDate(v){
    if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v<"1900-01-01"||v>"9999-12-31")bad("Enter a valid expiry date.");
    const d=new Date(v+"T00:00:00Z");
    if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)bad("Enter a valid expiry date.");
    return v;
}
function batchState(b,today){
    if(b.expiry_kind==="unknown")return "unverified";
    if(b.expiry_kind==="none")return "non_expiring";
    if(b.expiry_date<=today)return "expired";
    return daysTo(b.expiry_date,today)<=90?"expiring":"valid";
}
function batchesFor(db,w,id,today=dayNow()){
    return db.prepare("SELECT * FROM catalogue_batches WHERE workspace_id=? AND item_id=? ORDER BY CASE expiry_kind WHEN 'dated' THEN 0 WHEN 'none' THEN 1 ELSE 2 END,expiry_date,created_at,rowid").all(w,id)
      .map(b=>({...b,status:batchState(b,today),days_remaining:b.expiry_date?daysTo(b.expiry_date,today):null}));
}
function eligible(b){return b.quantity>0&&["expiring","valid","non_expiring"].includes(b.status);}
function batchSummary(batches){
    return {sellable:batches.filter(eligible).reduce((n,b)=>n+b.quantity,0),
      expired:batches.filter(b=>b.status==="expired").reduce((n,b)=>n+b.quantity,0),
      unverified:batches.filter(b=>b.status==="unverified").reduce((n,b)=>n+b.quantity,0),
      next_expiry:batches.find(b=>eligible(b)&&b.expiry_date)?.expiry_date??null};
}
function choosePolicy(db,w,item,body){
    const mode=item.expiry_policy==="unclassified"?policy(body.expiryPolicy):item.expiry_policy;
    if(body.expiryPolicy&&body.expiryPolicy!==mode)conflict("Expiry tracking cannot be changed on a stock receipt.");
    if(item.expiry_policy==="unclassified")db.prepare("UPDATE catalogue_items SET expiry_policy=? WHERE workspace_id=? AND id=?").run(mode,w,item.id);
    return mode;
}
function addBatch(db,auth,item,body,quantity,unitCost,kind,reason){
    const w=auth.workspace.id, mode=choosePolicy(db,w,item,body);
    let supplier=null;
    if(body.supplierId){
        if(!["opening","receipt"].includes(kind)||typeof body.supplierId!=="string")bad("Select a valid supplier for new stock.");
        supplier=db.prepare("SELECT id,name,archived FROM procurement_suppliers WHERE workspace_id=? AND id=?").get(w,body.supplierId);
        if(!supplier)missing();
        if(supplier.archived)conflict("Choose an active supplier.");
    }
    if(!quantity)return null;
    const lot=clean(body.lotNumber??"",0,100,"Stock reference")||(mode==="dated"?"INTERNAL-"+randomUUID():null);
    const location=clean(body.shelfLocation??"",0,100,"Shelf location");
    const expiry=mode==="dated"?validDate(body.expiryDate):null;
    if(mode==="none"&&body.expiryDate)bad("Non-expiring items must not have an expiry date.");
    if(kind==="receipt"&&expiry&&expiry<=dayNow())conflict("Cannot receive stock that expires today or has already expired. Record physically present stock through a verified opening count or reconciliation instead.");
    if(lot&&mode==="dated"&&db.prepare("SELECT 1 FROM catalogue_batches WHERE workspace_id=? AND item_id=? AND lot_number=? COLLATE NOCASE AND expiry_kind='dated' AND expiry_date<>? LIMIT 1").get(w,item.id,lot,expiry))conflict("This manufacturer lot is already recorded with a different expiry date. Check the packaging.");
    const id=randomUUID();
    db.prepare("INSERT INTO catalogue_batches(id,workspace_id,item_id,lot_number,shelf_location,expiry_kind,expiry_date,quantity,received_quantity,unit_cost_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run(id,w,item.id,lot,location,mode,expiry,quantity,quantity,unitCost,new Date().toISOString());
    if(supplier)db.prepare("UPDATE catalogue_batches SET supplier_id=?,supplier_name=? WHERE workspace_id=? AND id=?").run(supplier.id,supplier.name,w,id);
    const b=get(db,"catalogue_batches",w,id);
    writeAudit(db,auth,"stock",id,"batch_"+kind,reason,null,{...b,sku:item.sku});
    return b;
}
function pickingCtx(auth){
    if(!auth?.workspace?.id||!auth?.user?.id||!auth?.membershipId)throw new CatalogueError(401,"Authentication required.");
    if(!["owner","manager","staff"].includes(auth.user.role))throw new CatalogueError(403,"Access denied.");
    return auth.workspace.id;
}
function pickItems(db,auth,id=null){
    const w=pickingCtx(auth),today=dayNow();
    const items=db.prepare(`SELECT i.id,i.sku,i.variant,i.price_minor,i.version,p.name AS product_name,c.name AS category_name
      FROM catalogue_items i JOIN catalogue_products p ON i.workspace_id=p.workspace_id AND i.product_id=p.id
      JOIN catalogue_categories c ON c.workspace_id=p.workspace_id AND c.id=p.category_id
      WHERE i.workspace_id=? AND i.deleted=0 AND i.archived=0 AND p.deleted=0 AND c.deleted=0 AND c.archived=0 AND (? IS NULL OR i.id=?) ORDER BY p.name,i.variant`).all(w,id,id);
    return {today,currency:db.prepare("SELECT currency FROM workspace_settings WHERE workspace_id=?").get(w)?.currency||"GHS",items:items.map(i=>({...i,...batchSummary(batchesFor(db,w,i.id,today)),available:stockBalance(db,w,i.id).available}))};
}
function pickPlan(db,auth,id,quantity){
    const w=pickingCtx(auth);quantity=integer(quantity,1,100000000,"Requested quantity");
    const item=pickItems(db,auth).items.find(i=>i.id===id);if(!item)missing();
    const today=dayNow(),batches=batchesFor(db,w,id,today),summary=batchSummary(batches);
    // Do not offer a partial plan as a valid fulfilment when insufficient stock.
    if(summary.sellable<quantity)return {today,item,requested:quantity,can_fulfil:false,...summary,picks:[],message:"Insufficient verified, unexpired stock. Do not issue expired or unverified units."};
    let remaining=quantity;const picks=[];
    for(const b of batches.filter(eligible)){
        if(!remaining)break;const take=Math.min(remaining,b.quantity);remaining-=take;
        picks.push({id:b.id,shelf_location:b.shelf_location,expiry_date:b.expiry_date,expiry_kind:b.expiry_kind,quantity:take,available:b.quantity});
    }
    return {today,item,requested:quantity,can_fulfil:true,...summary,picks,message:"Use the earliest expiry first. Match the printed expiry dates and quantities. No stock has been deducted yet."};
}
function list(db,auth) {
    const w=ctx(auth), owner=auth.user.role==="owner",today=dayNow();
    const currency=db.prepare("SELECT currency FROM workspace_settings WHERE workspace_id=?").get(w)?.currency || "GHS";
    const preferences=db.prepare("SELECT default_markup_bps,version FROM catalogue_preferences WHERE workspace_id=?").get(w)||{default_markup_bps:null,version:0};
    return {
        currency,preferences,today,
        categories:db.prepare("SELECT id,name,archived,deleted,version FROM catalogue_categories WHERE workspace_id=? AND (?=1 OR deleted=0) ORDER BY name").all(w,Number(owner)),
        products:db.prepare("SELECT id,name,category_id,deleted,version FROM catalogue_products WHERE workspace_id=? AND (?=1 OR deleted=0) ORDER BY name").all(w,Number(owner)),
        items:db.prepare(`SELECT i.id,i.product_id,i.variant,i.sku,i.cost_minor,i.markup_bps,i.price_minor,
              i.pricing_mode,i.manual_price_minor,i.expiry_policy,i.low_stock_threshold,i.archived,i.deleted,i.version,i.created_at,i.updated_at,p.name AS product_name,
              p.category_id,p.version AS product_version,p.deleted AS product_deleted,c.name AS category_name,c.archived AS category_archived,
              c.deleted AS category_deleted,
              (SELECT SUM(m.delta) FROM catalogue_stock_movements m WHERE m.workspace_id=i.workspace_id AND m.item_id=i.id) AS available
            FROM catalogue_items i JOIN catalogue_products p ON p.workspace_id=i.workspace_id AND p.id=i.product_id
            JOIN catalogue_categories c ON c.workspace_id=p.workspace_id AND c.id=p.category_id
            WHERE i.workspace_id=? AND (?=1 OR (i.deleted=0 AND p.deleted=0 AND c.deleted=0)) ORDER BY p.name,i.variant`).all(w,Number(owner)).map(i=>{const batches=batchesFor(db,w,i.id,today);return {...i,batches,...batchSummary(batches)};})
    };
}
function category(db,auth,body,id=null) {
    const w=ctx(auth), reason=reasonFor(body), name=clean(body.name,2,80,"Category name");
    return transaction(db,()=>{
        if (!id) {
            id=randomUUID();
            db.prepare("INSERT INTO catalogue_categories(id,workspace_id,name) VALUES(?,?,?)").run(id,w,name);
            writeAudit(db,auth,"category",id,"category_created",reason,null,get(db,"catalogue_categories",w,id));
        } else {
            const old=get(db,"catalogue_categories",w,id); current(old,body.version);
            if(old.deleted) missing();
            const archived=integer(body.archived,0,1,"Archived");
            if (archived && db.prepare(`SELECT 1 FROM catalogue_products p JOIN catalogue_items i
                ON i.workspace_id=p.workspace_id AND i.product_id=p.id WHERE p.workspace_id=? AND p.category_id=? AND p.deleted=0 AND i.deleted=0 AND i.archived=0 LIMIT 1`).get(w,id))
                conflict("Archive or move active items before archiving this category.");
            if(old.name===name&&old.archived===archived) conflict("No changes were made.");
            db.prepare("UPDATE catalogue_categories SET name=?,archived=?,version=version+1 WHERE workspace_id=? AND id=?").run(name,archived,w,id);
            writeAudit(db,auth,"category",id,"category_updated",reason,old,get(db,"catalogue_categories",w,id));
        }
        return list(db,auth);
    });
}
function itemValues(body) {
    if (!["auto","manual"].includes(body.pricingMode)) bad("Choose automatic or manual pricing.");
    const cost=decimal(body.cost,100000000,"Cost price");
    return {
        variant:clean(body.variant ?? "",0,80,"Variant"),
        cost_minor:cost,
        markup_bps:body.pricingMode==="auto"?decimal(body.markup,100000,"Markup"):0,
        pricing_mode:body.pricingMode,
        manual_price_minor:body.pricingMode==="manual"?decimal(body.manualPrice,1100000000,"Selling price"):null,
        low_stock_threshold:integer(body.lowStockThreshold,0,1000000,"Low-stock threshold")
    };
}
function generateSku(db,w) {
    for(let i=0;i<20;i++) {
        const code="DS-"+randomBytes(6).toString("hex").toUpperCase();
        if(!db.prepare("SELECT 1 FROM catalogue_items WHERE workspace_id=? AND sku=?").get(w,code)) return code;
    }
    throw new Error("Unable to allocate unique SKU");
}
function recordMovement(db,auth,item,kind,delta,unitCost,reason,batch=null,auditKind=kind) {
    const w=auth.workspace.id;
    const before=stockBalance(db,w,item.id);
    const id=randomUUID(),createdAt=new Date().toISOString();
    db.prepare(`INSERT INTO catalogue_stock_movements(id,workspace_id,item_id,kind,delta,unit_cost_minor,actor_membership_id,reason,created_at,batch_id)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,w,item.id,kind,delta,unitCost,auth.membershipId,reason,createdAt,batch?.id??null);
    writeAudit(db,auth,"stock",id,"stock_"+auditKind,reason,{sku:item.sku,available:before.available},{sku:item.sku,item_id:item.id,available:stockBalance(db,w,item.id).available,quantity_change:delta,unit_cost_minor:unitCost,batch_id:batch?.id??null,lot_number:batch?.lot_number??null,expiry_date:batch?.expiry_date??null,supplier_name:batch?.supplier_name??null});
}
function createItem(db,auth,body) {
    const w=ctx(auth), reason=reasonFor(body), values=itemValues(body), expiryPolicy=policy(body.expiryPolicy), opening=integer(body.openingQuantity,0,100000000,"Opening quantity");
    return transaction(db,()=>{
        let p;
        if(body.productId) {
            p=get(db,"catalogue_products",w,body.productId);
            current(p,body.productVersion);
            if(p.deleted) missing();
            activeCategory(db,w,p.category_id);
            if(!values.variant) bad("Give the new variant a name.");
        } else {
            const cat=activeCategory(db,w,body.categoryId);
            const id=randomUUID(),name=clean(body.productName,2,120,"Product name");
            db.prepare("INSERT INTO catalogue_products(id,workspace_id,category_id,name) VALUES(?,?,?,?)").run(id,w,body.categoryId,name);
            p=get(db,"catalogue_products",w,id);
            writeAudit(db,auth,"product",id,"product_created",reason,null,{...p,category_name:cat.name});
        }
        const id=randomUUID();
        db.prepare(`INSERT INTO catalogue_items(id,workspace_id,product_id,variant,sku,cost_minor,markup_bps,low_stock_threshold,pricing_mode,manual_price_minor,expiry_policy)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,w,p.id,values.variant,generateSku(db,w),values.cost_minor,values.markup_bps,values.low_stock_threshold,values.pricing_mode,values.manual_price_minor,expiryPolicy);
        const item=get(db,"catalogue_items",w,id);
        writeAudit(db,auth,"item",id,"item_created",reason,null,{...item,product_name:p.name});
        const batch=addBatch(db,auth,item,body,opening,values.cost_minor,"opening",reason);
        recordMovement(db,auth,item,"opening",opening,values.cost_minor,reason,batch);
        return list(db,auth);
    });
}
function updateItem(db,auth,id,body) {
    const w=ctx(auth),reason=reasonFor(body),values=itemValues(body);
    const archived=integer(body.archived,0,1,"Archived"),name=clean(body.productName,2,120,"Product name");
    return transaction(db,()=>{
        const old=get(db,"catalogue_items",w,id),p=get(db,"catalogue_products",w,old.product_id);
        current(old,body.version); current(p,body.productVersion);
        if(old.deleted||p.deleted) missing();
        const cat=get(db,"catalogue_categories",w,body.categoryId);
        if(cat.deleted) missing();
        const groupChanged=p.name!==name||p.category_id!==cat.id;
        if(cat.archived && (!archived || groupChanged)) conflict("Restore or choose an active category first.");
        const itemChanged=Object.entries(values).some(([k,v])=>old[k]!==v)||archived!==old.archived;
        if(!groupChanged&&!itemChanged) conflict("No changes were made.");
        if(groupChanged) {
            db.prepare("UPDATE catalogue_products SET name=?,category_id=?,version=version+1 WHERE workspace_id=? AND id=?").run(name,cat.id,w,p.id);
            writeAudit(db,auth,"product",p.id,"product_updated",reason,{...p,category_name:get(db,"catalogue_categories",w,p.category_id).name},{...get(db,"catalogue_products",w,p.id),category_name:cat.name});
        }
        if(itemChanged) {
            db.prepare(`UPDATE catalogue_items SET variant=?,cost_minor=?,markup_bps=?,low_stock_threshold=?,archived=?,pricing_mode=?,manual_price_minor=?,
                version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?`).run(values.variant,values.cost_minor,values.markup_bps,values.low_stock_threshold,archived,values.pricing_mode,values.manual_price_minor,w,id);
            writeAudit(db,auth,"item",id,"item_updated",reason,{...old,product_name:p.name},{...get(db,"catalogue_items",w,id),product_name:name});
        }
        return list(db,auth);
    });
}
function audit(db,auth) {
    const w=ctx(auth,true);
    return db.prepare("SELECT * FROM catalogue_audit WHERE workspace_id=? ORDER BY created_at DESC,rowid DESC LIMIT 200").all(w)
        .map(({before_json,after_json,...row})=>({...row,before:before_json?JSON.parse(before_json):null,after:after_json?JSON.parse(after_json):null}));
}
// Item-scoped history derives actor names from the server's immutable audit records.
function itemHistory(db,auth,id) {
    const w=ctx(auth),item=get(db,"catalogue_items",w,id);
    if(auth.user.role!=="owner" && (item.deleted||get(db,"catalogue_products",w,item.product_id).deleted)) missing();
    const parse=({before_json,after_json,...row})=>({...row,before:before_json?JSON.parse(before_json):null,after:after_json?JSON.parse(after_json):null});
    const events=db.prepare(`SELECT * FROM catalogue_audit WHERE workspace_id=? AND (
      (entity_type='item' AND entity_id=?) OR
      (entity_type='product' AND entity_id=? AND action<>'product_created') OR
      (entity_type='stock' AND (json_extract(after_json,'$.item_id')=? OR json_extract(before_json,'$.item_id')=? OR entity_id IN
        (SELECT id FROM catalogue_stock_movements WHERE workspace_id=? AND item_id=?)))
      ) AND action NOT IN ('batch_opening','batch_receipt','batch_count_corrected','batch_reconciled')
      ORDER BY created_at DESC,rowid DESC LIMIT 200`).all(w,id,item.product_id,id,id,w,id).map(parse);
    const created=db.prepare("SELECT * FROM catalogue_audit WHERE workspace_id=? AND entity_type='item' AND entity_id=? AND action='item_created' ORDER BY created_at,rowid LIMIT 1").get(w,id);
    const last=db.prepare(`SELECT * FROM catalogue_audit WHERE workspace_id=? AND entity_type='stock' AND action='stock_receipt'
      AND (json_extract(after_json,'$.item_id')=? OR entity_id IN (SELECT id FROM catalogue_stock_movements WHERE workspace_id=? AND item_id=?))
      ORDER BY created_at DESC,rowid DESC LIMIT 1`).get(w,id,w,id);
    return {events,created:created?parse(created):null,lastRestock:last?parse(last):null};
}
function setPreferences(db,auth,body) {
    const w=ctx(auth,true),reason=reasonFor(body),markup=decimal(body.defaultMarkup,100000,"Default markup");
    return transaction(db,()=>{
        const old=db.prepare("SELECT * FROM catalogue_preferences WHERE workspace_id=?").get(w);
        current(old||{version:0},body.version);
        if(old?.default_markup_bps===markup) conflict("No changes were made.");
        db.prepare(`INSERT INTO catalogue_preferences(workspace_id,default_markup_bps) VALUES(?,?)
          ON CONFLICT(workspace_id) DO UPDATE SET default_markup_bps=excluded.default_markup_bps,version=version+1`).run(w,markup);
        writeAudit(db,auth,"settings",w,"default_markup_updated",reason,old,db.prepare("SELECT * FROM catalogue_preferences WHERE workspace_id=?").get(w));
        return list(db,auth);
    });
}
function stock(db,auth,id,body) {
    const w=ctx(auth,["adjustment","reconcile","metadata"].includes(body.kind)),reason=reasonFor(body);
    if(!["opening","receipt","adjustment","reconcile","metadata"].includes(body.kind)) bad("Invalid stock operation.");
    return transaction(db,()=>{
        const item=get(db,"catalogue_items",w,id),p=get(db,"catalogue_products",w,item.product_id);
        current(item,body.version);
        if(item.deleted||p.deleted) missing();
        const before=stockBalance(db,w,id).available;
        let delta,unitCost=null,batch=null;
        if(body.kind==="opening"){
            if(before!==null) conflict("Opening stock has already been recorded.");
            delta=integer(body.quantity,0,100000000,"Opening quantity");
            unitCost=item.cost_minor;
            batch=addBatch(db,auth,item,body,delta,unitCost,"opening",reason);
        } else if(body.kind==="receipt"){
            if(item.archived||get(db,"catalogue_categories",w,p.category_id).archived) conflict("Restore this item before receiving new stock.");
            if(before===null) conflict("Enter an opening count first.");
            delta=integer(body.quantity,1,100000000,"Quantity received");
            unitCost=decimal(body.unitCost,100000000,"Purchase unit cost");
            batch=addBatch(db,auth,item,body,delta,unitCost,"receipt",reason);
        } else {
            if(before===null) conflict("Enter an opening count first.");
            if(typeof body.batchId!=="string"||!body.batchId)bad("Select the exact stock batch.");
            const old=get(db,"catalogue_batches",w,body.batchId);
            if(old.item_id!==id)missing();
            if(body.kind==="metadata"){
                if(old.expiry_kind==="unknown")conflict("Verify unclassified stock instead.");
                const lot=clean(body.lotNumber??old.lot_number??"",0,100,"Stock reference")||(old.expiry_kind==="dated"?"INTERNAL-"+randomUUID():null);
                const expiry=old.expiry_kind==="dated"?validDate(body.expiryDate):null;
                const location=clean(body.shelfLocation??old.shelf_location??"",0,100,"Shelf location");
                if(lot&&expiry&&db.prepare("SELECT 1 FROM catalogue_batches WHERE workspace_id=? AND item_id=? AND id<>? AND lot_number=? COLLATE NOCASE AND expiry_kind='dated' AND expiry_date<>? LIMIT 1").get(w,id,old.id,lot,expiry))conflict("Another receipt for this lot has a different date. Verify all related physical stock before resolving the discrepancy.");
                if(lot===old.lot_number&&expiry===old.expiry_date&&location===old.shelf_location)conflict("No changes were made.");
                db.prepare("UPDATE catalogue_batches SET lot_number=?,expiry_date=?,shelf_location=? WHERE workspace_id=? AND id=?").run(lot,expiry,location,w,old.id);
                writeAudit(db,auth,"stock",old.id,"batch_details_corrected",reason,old,{...get(db,"catalogue_batches",w,old.id),sku:item.sku});
                db.prepare("UPDATE catalogue_items SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?").run(w,id);
                return list(db,auth);
            }
            if(body.kind==="reconcile"){
                if(old.expiry_kind!=="unknown")conflict("Only unverified stock can be assigned to verified batches.");
                const quantity=integer(body.quantity,1,old.quantity,"Verified quantity");
                batch=addBatch(db,auth,item,body,quantity,old.unit_cost_minor,"reconciled",reason);
                db.prepare("UPDATE catalogue_batches SET quantity=quantity-? WHERE workspace_id=? AND id=?").run(quantity,w,old.id);
                writeAudit(db,auth,"stock",old.id,"batch_reconciled_transfer",reason,old,{...get(db,"catalogue_batches",w,old.id),destination_batch_id:batch.id,quantity_transferred:quantity,sku:item.sku});
                db.prepare("UPDATE catalogue_items SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?").run(w,id);
                return list(db,auth);
            }
            const quantity=integer(body.quantity,0,100000000,"Actual batch count");
            if(old.expiry_kind==="unknown"&&quantity>old.quantity)conflict("Verify additional units as a new batch instead.");
            delta=quantity-old.quantity;
            if(!delta) conflict("The counted stock already matches the recorded amount.");
            db.prepare("UPDATE catalogue_batches SET quantity=? WHERE workspace_id=? AND id=?").run(quantity,w,old.id);
            batch=get(db,"catalogue_batches",w,old.id);
            writeAudit(db,auth,"stock",old.id,"batch_count_corrected",reason,old,{...batch,sku:item.sku});
        }
        if((before??0)+delta>100000000||(before??0)+delta<0) bad("Stock balance is outside the supported range.");
        recordMovement(db,auth,item,body.kind,delta,unitCost,reason,batch);
        db.prepare("UPDATE catalogue_items SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?").run(w,id);
        return list(db,auth);
    });
}
function requireEmpty(db,w,id) {
    const count=stockBalance(db,w,id).available;
    if(count===null) conflict("Enter the opening count before deleting this item.");
    if(count!==0) conflict("This item has stock. Resolve the stock balance before deleting it.");
}
function remove(db,auth,type,id,body) {
    const w=ctx(auth,true),reason=reasonFor(body);
    const tables={category:"catalogue_categories",product:"catalogue_products",item:"catalogue_items"};
    const table=tables[type]; if(!table) bad("Invalid record type.");
    const deleted=integer(body.deleted,0,1,"Deleted");
    return transaction(db,()=>{
        const old=get(db,table,w,id);current(old,body.version);
        if(old.deleted===deleted) conflict("No changes were made.");
        if(type==="category"&&deleted){
            if(db.prepare("SELECT 1 FROM catalogue_products WHERE workspace_id=? AND category_id=? AND deleted=0 LIMIT 1").get(w,id)) conflict("Move or delete all products in this category first.");
        }
        if(type==="product"){
            if(deleted){
                for(const item of db.prepare("SELECT id FROM catalogue_items WHERE workspace_id=? AND product_id=? AND deleted=0").all(w,id)) requireEmpty(db,w,item.id);
            }else activeCategory(db,w,old.category_id);
        }
        if(type==="item"){
            const p=get(db,"catalogue_products",w,old.product_id);
            current(p,body.productVersion);
            if(p.deleted) conflict("Restore the parent product first.");
            if(deleted){
                requireEmpty(db,w,id);
                if(db.prepare("SELECT COUNT(*) AS n FROM catalogue_items WHERE workspace_id=? AND product_id=? AND deleted=0").get(w,p.id).n<=1) conflict("Delete the parent product instead of its last remaining item.");
            } else activeCategory(db,w,p.category_id);
        }
        db.prepare("UPDATE "+table+" SET deleted=?,version=version+1 WHERE workspace_id=? AND id=?").run(deleted,w,id);
        writeAudit(db,auth,type,id,type+(deleted?"_deleted":"_restored"),reason,old,get(db,table,w,id));
        return list(db,auth);
    });
}

// Caller holds the write transaction. Recheck the plan at checkout, not just in the UI.
function consumeSale(db,auth,line,invoice) {
    const w=pickingCtx(auth),id=line.itemId;
    const item=get(db,"catalogue_items",w,id);
    current(item,line.version);
    if(item.price_minor!==line.unitPriceMinor)conflict("Selling price changed. Refresh the cart.");
    const plan=pickPlan(db,auth,id,line.quantity);
    if(!plan.can_fulfil)conflict("Not enough eligible stock. Refresh the cart.");
    const actual=plan.picks.map(p=>({id:p.id,quantity:p.quantity,expiryDate:p.expiry_date}));
    if(JSON.stringify(actual)!==JSON.stringify(line.picks))conflict("Expiry or quantity changed. Check the stock again.");
    let cost=0, unknown=false;
    const picks=plan.picks.map(p=>{
        const b=get(db,"catalogue_batches",w,p.id);
        db.prepare("UPDATE catalogue_batches SET quantity=quantity-? WHERE workspace_id=? AND id=?").run(p.quantity,w,b.id);
        // Existing immutable ledger uses adjustment for reductions; invoice audit identifies sales.
        recordMovement(db,auth,item,"adjustment",-p.quantity,null,"Sale "+invoice,b,"sale");
        if(b.unit_cost_minor==null)unknown=true;else cost+=b.unit_cost_minor*p.quantity;
        return {...p,unit_cost_minor:b.unit_cost_minor};
    });
    db.prepare("UPDATE catalogue_items SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?").run(w,id);
    return {name:plan.item.product_name+(plan.item.variant?" · "+plan.item.variant:""),sku:item.sku,quantity:line.quantity,unitPriceMinor:item.price_minor,cost:unknown?null:cost,picks};
}
// Caller holds the original refund transaction. Restore the exact sold stock
// records, never create a new receipt or overwrite a later expiry.
function restoreRefundStock(db,auth,line,picks,invoice) {
    const w=ctx(auth),item=get(db,"catalogue_items",w,line.item_id);
    const product=get(db,"catalogue_products",w,item.product_id);
    if(item.deleted||item.archived||product.deleted)conflict("Restore the product before returning stock, or record a refund only.");
    activeCategory(db,w,product.category_id);
    const before=stockBalance(db,w,item.id).available;
    if(!Number.isSafeInteger(line.quantity)||line.quantity<=0||before===null||before+line.quantity>100000000)
        conflict("Cannot safely restore this stock. Record a refund only.");
    if(!picks.length||picks.reduce((n,p)=>n+p.quantity,0)!==line.quantity||new Set(picks.map(p=>p.stock_id)).size!==picks.length)
        conflict("Original stock allocation is unavailable. Record a refund only.");
    for(const p of picks){
        const b=get(db,"catalogue_batches",w,p.stock_id);
        if(b.item_id!==item.id||b.expiry_date!==p.expiry_date||b.unit_cost_minor!==p.unit_cost_minor||
           !["valid","expiring","non_expiring"].includes(batchState(b,dayNow()))||
           !Number.isSafeInteger(p.quantity)||p.quantity<=0||b.quantity+p.quantity>100000000)
            conflict("Original stock is expired, unverified or changed. Record a refund only.");
        db.prepare("UPDATE catalogue_batches SET quantity=quantity+? WHERE workspace_id=? AND id=?").run(p.quantity,w,b.id);
        recordMovement(db,auth,item,"adjustment",p.quantity,null,"Refund "+invoice,b,"refund_return");
    }
    db.prepare("UPDATE catalogue_items SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?").run(w,item.id);
}
// Counts are grouped by printed expiry. Decreases use earliest receipt.
// Increases are safe only when receipt cost is unambiguous.
function reconcileCount(db,auth,id,body) {
    const w=ctx(auth,true),reason=reasonFor(body);
    const count=integer(body.count,0,100000000,"Actual quantity");
    return transaction(db,()=>{
        const item=get(db,"catalogue_items",w,id);current(item,body.version);
        if(item.deleted||get(db,"catalogue_products",w,item.product_id).deleted)missing();
        if(!["dated","none","unknown"].includes(body.expiryKind))bad("Select an expiry group.");
        const date=body.expiryKind==="dated"?validDate(body.expiryDate):null;
        const records=batchesFor(db,w,id).filter(b=>b.expiry_kind===body.expiryKind&&b.expiry_date===date);
        if(!records.length)missing();
        const before=records.reduce((n,b)=>n+b.quantity,0);
        if(count>before){
            if(body.expiryKind==="unknown"||records.some(b=>b.unit_cost_minor==null)||new Set(records.map(b=>b.unit_cost_minor)).size!==1)
                conflict("Extra units need a verified expiry and known cost. Correct the exact receipt in Stock history, or use Restock for a new purchase.");
            const delta=count-before,b=records[records.length-1];
            if((stockBalance(db,w,id).available??0)+delta>100000000)bad("Stock balance is outside the supported range.");
            db.prepare("UPDATE catalogue_batches SET quantity=quantity+? WHERE workspace_id=? AND id=?").run(delta,w,b.id);
            recordMovement(db,auth,item,"adjustment",delta,null,reason,b,"reconciliation");
            db.prepare("UPDATE catalogue_items SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?").run(w,id);
            return list(db,auth);
        }
        if(count===before)conflict("Physical count already matches recorded stock.");
        let remaining=before-count;
        for(const b of records){
            const qty=Math.min(remaining,b.quantity);if(!qty)continue;remaining-=qty;
            db.prepare("UPDATE catalogue_batches SET quantity=quantity-? WHERE workspace_id=? AND id=?").run(qty,w,b.id);
            recordMovement(db,auth,item,"adjustment",-qty,null,reason,b,"reconciliation");
        }
        db.prepare("UPDATE catalogue_items SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?").run(w,id);
        return list(db,auth);
    });
}
// Receive an invoice line inside the caller's already-open purchase transaction.
function receivePurchaseLine(db,auth,id,body){
    const w=ctx(auth),reason=reasonFor(body),item=get(db,"catalogue_items",w,id),p=get(db,"catalogue_products",w,item.product_id);
    current(item,body.version);
    if(item.deleted||p.deleted)missing();
    if(item.archived)conflict("Restore the item before receiving stock.");
    activeCategory(db,w,p.category_id);
    const before=stockBalance(db,w,id).available;
    if(before===null)conflict("Record an opening count before receiving stock.");
    const quantity=integer(body.quantity,1,100000000,"Quantity received"),cost=decimal(body.unitCost,100000000,"Purchase unit cost");
    if(before+quantity>100000000)bad("Stock balance is outside the supported range.");
    const batch=addBatch(db,auth,item,body,quantity,cost,"receipt",reason);
    recordMovement(db,auth,item,"receipt",quantity,cost,reason,batch);
    db.prepare("UPDATE catalogue_items SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?").run(w,id);
    return {batch,quantity,cost,name:p.name+(item.variant?" · "+item.variant:""),sku:item.sku};
}
module.exports={receivePurchaseLine,consumeSale,restoreRefundStock,reconcileCount,CatalogueError,list,category,createItem,updateItem,audit,decimal,setPreferences,stock,remove,pickItems,pickPlan,itemHistory};
