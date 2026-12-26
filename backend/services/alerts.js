"use strict";
const {CatalogueError}=require("./catalogue");
const PAGE_SIZE=20;
const dateAt=(now,days)=>new Date(now+days*86400000).toISOString().slice(0,10);
const active=`SELECT i.id,p.name || CASE WHEN i.variant<>'' THEN ' · '||i.variant ELSE '' END AS name,i.sku,c.name AS category
 FROM catalogue_items i JOIN catalogue_products p ON p.workspace_id=i.workspace_id AND p.id=i.product_id
 JOIN catalogue_categories c ON c.workspace_id=p.workspace_id AND c.id=p.category_id
 WHERE i.workspace_id=? AND i.deleted=0 AND i.archived=0 AND p.deleted=0 AND c.deleted=0 AND c.archived=0`;

// Deliberately read-only, workspace-scoped and safe for all authenticated roles.
// Expiry uses the remaining quantity per printed date, not the newest receipt.
function getAlerts(db,auth,q={},now=Date.now()){
 if(!auth?.workspace?.id||!auth?.user?.id||!auth?.membershipId)throw new CatalogueError(401,"Sign in first.");
 if(!["owner","manager","staff"].includes(auth.user.role))throw new CatalogueError(403,"Access denied.");
 const kind=q.kind??"summary",page=Number(q.page??1);
 if(!["summary","expiry","stock","refunds"].includes(kind)||!Number.isSafeInteger(page)||page<1||page>100000)
  throw new CatalogueError(400,"Invalid alerts filter.");
 const w=auth.workspace.id,today=dateAt(now,0),until=dateAt(now,14),refundSince=dateAt(now,-13),tomorrow=dateAt(now,1);
 const stock=`WITH active AS (${active}) SELECT a.id,a.name,a.sku,a.category,0 AS quantity FROM active a
 JOIN catalogue_stock_movements m ON m.workspace_id=? AND m.item_id=a.id
 GROUP BY a.id,a.name,a.sku,a.category HAVING SUM(m.delta)=0`;
 const expiry=`WITH active AS (${active}) SELECT a.id,a.name,a.sku,a.category,b.expiry_date AS expiry,SUM(b.quantity) AS quantity
 FROM active a JOIN catalogue_batches b ON b.workspace_id=? AND b.item_id=a.id
 WHERE b.quantity>0 AND b.expiry_kind='dated' AND b.expiry_date<=?
 GROUP BY a.id,a.name,a.sku,a.category,b.expiry_date`;
 // No amounts, customer details, or private refund reasons in this shared alert feed.
 const refunds=`SELECT r.id,s.invoice,r.created_at,r.actor_name,r.actor_employee_id,r.stock_returned
 FROM business_refunds r JOIN business_sales s ON s.workspace_id=r.workspace_id AND s.id=r.sale_id
 WHERE r.workspace_id=? AND r.created_at>=? AND r.created_at<?`;
 const queries={
  expiry:{sql:expiry,args:[w,w,until],order:"expiry,name COLLATE NOCASE,id"},
  stock:{sql:stock,args:[w,w],order:"name COLLATE NOCASE,id"},
  refunds:{sql:refunds,args:[w,refundSince,tomorrow],order:"created_at DESC,id DESC"}
 };
 const counts=Object.fromEntries(Object.entries(queries).map(([key,{sql,args}])=>[key,db.prepare("SELECT COUNT(*) n FROM ("+sql+")").get(...args).n]));
 const pages=kind==="summary"?1:Math.max(1,Math.ceil(counts[kind]/PAGE_SIZE)),currentPage=Math.min(page,pages);
 const query=queries[kind];
 const rows=query?db.prepare("SELECT * FROM ("+query.sql+") ORDER BY "+query.order+" LIMIT ? OFFSET ?").all(...query.args,PAGE_SIZE,(currentPage-1)*PAGE_SIZE):[];
 return {counts,today,until,refundSince,kind,page:currentPage,pages,rows};
}
module.exports={getAlerts};
