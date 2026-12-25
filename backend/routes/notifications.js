"use strict";
const express=require("express"),db=require("../db"),{requireAuth,requireRole,getSession,COOKIE_NAME}=require("../services/localAuth");
const {CatalogueError}=require("../services/catalogue"),{validatePassword}=require("../utils/password"),{rateLimit}=require("express-rate-limit");
const createSupabaseClient=require("../config/supabase"),reports=require("../services/emailReports");
const router=express.Router();
router.use(requireAuth,requireRole("owner"));
const limit=rateLimit({windowMs:5*60*1000,limit:12,standardHeaders:"draft-7",legacyHeaders:false,keyGenerator:req=>req.auth.membershipId,message:{status:"error",message:"Too many confirmation attempts. Wait before trying again."}});
function handle(fn){return async(req,res)=>{try{await fn(req,res);}catch(e){if(e instanceof CatalogueError)return res.status(e.status).json({status:"error",message:e.message});console.error("Report settings request failed",e.code||e.name);res.status(503).json({status:"error",message:"Unable to complete email report request. Check the host and try again."});}};}
async function confirmed(req,fn){
 let sb,signedIn=false;
 try{
  try{validatePassword(req.body?.password);}catch{throw new CatalogueError(400,"Enter your current owner password.");}
  sb=createSupabaseClient();
  const {data,error}=await sb.auth.signInWithPassword({email:req.auth.user.email,password:req.body.password});
  if(error||!data?.user?.email_confirmed_at||data.user.id!==req.auth.user.id)throw new CatalogueError(403,"Owner confirmation failed or cloud authentication is unavailable.");
  signedIn=true;
  const membership=await sb.from("memberships").select("id,workspace_id,role,status").eq("id",req.auth.membershipId).eq("workspace_id",req.auth.workspace.id).eq("role","owner").eq("status","active").maybeSingle();
  if(membership.error||!membership.data)throw new CatalogueError(403,"Current cloud owner membership could not be verified.");
  const live=getSession(req.cookies?.[COOKIE_NAME]);
  if(!live||live.membershipId!==req.auth.membershipId||live.user.role!=="owner")throw new CatalogueError(403,"Owner session changed. Sign in again.");
  return fn(live,data.user.email);
 }finally{if(signedIn)try{await sb.auth.signOut({scope:"local"});}catch{}}
}
router.get("/",handle((req,res)=>res.json({status:"success",...reports.getSettings(db,req.auth)})));
router.put("/settings",limit,handle(async(req,res)=>res.json({status:"success",...await confirmed(req,(a,email)=>reports.save(db,a,req.body,email))})));
router.post("/send",limit,handle(async(req,res)=>{
 const id=await confirmed(req,(a,email)=>reports.manual(db,a,req.body?.kind,req.body?.requestId,email));
 res.status(202).json({status:"success",id,message:"Email queued. Check delivery history for provider acceptance."});
}));
module.exports=router;
