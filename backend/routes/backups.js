"use strict";
const express=require("express"),path=require("node:path");
const db=require("../db"),{requireAuth,requireRole}=require("../services/localAuth");
const b=require("../services/backup"),{CatalogueError}=require("../services/catalogue");
const tenant=require("../services/tenantStore");
const router=express.Router(),dir=()=>tenant.enabled()?tenant.backupDir():path.join(__dirname,"../backups"),expected=b.canonicalSchema(path.join(__dirname,"../migrations"));
const errors=new Map();
const errorKey=()=>tenant.enabled()?tenant.current().id:"local";
const autoError=()=>errors.get(errorKey())||null;
function runAuto(){
 try{b.autoBackup(db,dir(),expected);errors.delete(errorKey());}
 catch(e){errors.set(errorKey(),e instanceof CatalogueError?e.message:"Automatic backup failed. Contact the host administrator.");console.error("Automatic backup unavailable:",e.code||e.name);}
}
function tick(){if(!tenant.enabled())return runAuto();try{for(const id of tenant.ids())try{tenant.runExisting(id,runAuto);}catch{console.error("Workspace backup unavailable.");}}catch{console.error("Workspace storage unavailable.");}}
function startBackups(){tick();const timer=setInterval(tick,60*60*1000);timer.unref();return timer;}
router.use((req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.use(requireAuth,requireRole("owner"));
function handle(fn){return (req,res)=>{try{fn(req,res);}catch(e){if(e instanceof CatalogueError)return res.status(e.status).json({status:"error",message:e.message});console.error("Backup operation failed:",e.code||e.name);return res.status(500).json({status:"error",message:"Backup operation failed. Check that your disk has free space, or try a different backup."});}};}
router.get("/",handle((req,res)=>{
 let ws;try{ws=b.ownerWorkspace(db,req.auth);}catch(e){if(e.status===409)return res.json({status:"success",blocked:e.message,records:[],autoError:autoError()});throw e;}
 const page=Number(req.query.page||1);if(!Number.isSafeInteger(page)||page<1||page>100000)throw new CatalogueError(400,"Invalid page.");
 const rows=b.records(dir(),ws);
 res.json({status:"success",records:rows.slice((page-1)*10,page*10),total:rows.length,page,pages:Math.max(1,Math.ceil(rows.length/10)),latest:rows[0]||null,lastAutomatic:rows.find(r=>r.kind==="auto")||null,autoError:autoError()});
}));
router.post("/",handle((req,res)=>{
 const ws=b.ownerWorkspace(db,req.auth);
 // If a retry is clicked, extra full snapshots are harmless; do not mutate business data.
 const result=b.createSnapshot(db,dir(),expected,"manual");
 if(result.summary.workspace.id!==ws.id)throw new Error("Unexpected workspace.");
 res.status(201).json({status:"success",backup:result});
}));
router.get("/export/:type",handle((req,res)=>{
 const csv=b.exportCsv(db,req.auth,req.params.type);
 res.set("Content-Disposition",'attachment; filename="Dosely-'+req.params.type+'.csv"').type("text/csv; charset=utf-8").send(csv);
}));
router.get("/:id/verify",handle((req,res)=>{
 const file=b.backupFile(dir(),b.ownerWorkspace(db,req.auth),req.params.id),summary=b.inspectSnapshot(file,expected);
 if(summary.workspace.id!==req.auth.workspace.id)throw new CatalogueError(403,"Backup belongs to another workspace.");
 res.json({status:"success",summary});
}));
router.post("/:id/download",handle((req,res)=>{
 const file=b.backupFile(dir(),b.ownerWorkspace(db,req.auth),req.params.id),summary=b.inspectSnapshot(file,expected);
 if(summary.workspace.id!==req.auth.workspace.id)throw new CatalogueError(403,"Backup belongs to another workspace.");
 const data=b.encryptFile(file,req.body?.passphrase);
 res.set("Content-Disposition",'attachment; filename="Dosely-'+summary.createdAt.slice(0,10)+'-'+req.params.id.slice(-15,-7)+'.doselybackup"').type("application/octet-stream").send(data);
}));
module.exports={router,startBackups};
