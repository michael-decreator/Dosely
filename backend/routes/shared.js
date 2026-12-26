"use strict";
const express=require("express"),db=require("../db"),{requireAuth,requireRole}=require("../services/localAuth");
const s=require("../services/sharedSecurity"),{CatalogueError}=require("../services/catalogue");
const {validatePassword}=require("../utils/password"),{rateLimit}=require("express-rate-limit");
const createSupabaseClient=require("../config/supabase");
const router=express.Router();
router.use((req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.use(requireAuth);
router.get("/status",(req,res)=>{
 const w=req.auth.workspace.id;
 res.json({status:"success",mode:require("../services/tenantStore").enabled()?(require("../services/tenantStore").preview()?"saas-preview":"saas"):process.env.DOSELY_PUBLIC_ORIGIN?"shared":"local",permissions:s.access(db,req.auth),role:req.auth.user.role,revision:db.prepare("SELECT revision FROM workspace_revision WHERE workspace_id=?").get(w)?.revision||0,serverTime:new Date().toISOString(),currency:db.prepare("SELECT currency FROM workspace_settings WHERE workspace_id=?").get(w)?.currency||"GHS"});
});
router.use(requireRole("owner"));
router.get("/permissions",(req,res)=>res.json({status:"success",employees:s.directory(db,req.auth),capabilities:s.permissions}));
router.get("/review",(req,res)=>res.json({status:"success",...s.review(db,req.auth)}));
const limit=rateLimit({windowMs:5*60*1000,limit:12,standardHeaders:"draft-7",legacyHeaders:false,keyGenerator:req=>req.auth.membershipId,message:{status:"error",message:"Too many confirmation attempts. Wait before trying again."}});
router.put("/permissions/:id",limit,async(req,res)=>{
 let sb,authenticated=false;
 try{
  try{validatePassword(req.body?.password);}catch{throw new CatalogueError(400,"Enter your current owner password.");}
  sb=createSupabaseClient();
  const {data,error}=await sb.auth.signInWithPassword({email:req.auth.user.email,password:req.body.password});
  if(error||!data?.user?.email_confirmed_at||data.user.id!==req.auth.user.id)throw new CatalogueError(403,"Owner confirmation failed or cloud authentication is unavailable.");
  authenticated=true;
  const membership=await sb.from("memberships").select("id,workspace_id,role,status").eq("id",req.auth.membershipId).eq("workspace_id",req.auth.workspace.id).eq("role","owner").eq("status","active").maybeSingle();
  if(membership.error||!membership.data)throw new CatalogueError(403,"Current cloud owner membership could not be verified.");
  // The local session may have been revoked while the cloud request was in flight.
  const {getSession,COOKIE_NAME}=require("../services/localAuth");
  const live=getSession(req.cookies?.[COOKIE_NAME]);
  if(!live||live.membershipId!==req.auth.membershipId||live.user.role!=="owner")throw new CatalogueError(403,"Your owner session changed. Sign in again.");
  const employees=s.setAccess(db,live,req.params.id,req.body);
  res.json({status:"success",employees});
 }catch(e){
  if(e instanceof CatalogueError)return res.status(e.status).json({status:"error",message:e.message});
  console.error("Permission change failed",e.code||e.name);res.status(503).json({status:"error",message:"Permission change could not be confirmed. Refresh before trying again."});
 }finally{if(authenticated)try{await sb.auth.signOut({scope:"local"});}catch{}}
});
module.exports=router;
