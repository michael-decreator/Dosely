"use strict";
const fs=require("node:fs"),path=require("node:path"),https=require("node:https"),http=require("node:http");
function config(env=process.env){
 const saas=env.DOSELY_SAAS==="1",preview=env.DOSELY_SAAS_PREVIEW==="1";
 if(saas&&preview)throw new Error("Choose exactly one SaaS mode.");
 if((saas||preview)&&(!/^[a-f0-9]{64}$/.test(env.DOSELY_TENANT_COOKIE_KEY||"")||env.DOSELY_WORKSPACE_ID))throw new Error("SaaS requires a private 64-character hexadecimal DOSELY_TENANT_COOKIE_KEY and no DOSELY_WORKSPACE_ID.");
 const origin=env.DOSELY_PUBLIC_ORIGIN?.trim()||"";
 if(preview&&origin)throw new Error("SaaS preview is loopback-only. Remove DOSELY_PUBLIC_ORIGIN.");
 if(saas&&!origin)throw new Error("Production SaaS requires an HTTPS public origin.");
 if(saas&&(!env.DOSELY_SAAS_DATA_DIR||!path.isAbsolute(env.DOSELY_SAAS_DATA_DIR)))throw new Error("Production SaaS requires an absolute DOSELY_SAAS_DATA_DIR on a persistent private volume.");
 if(!origin)return {mode:preview?"saas-preview":"local",origin:null,port:4000,host:"127.0.0.1"};
 let u;try{u=new URL(origin);}catch{throw new Error("DOSELY_PUBLIC_ORIGIN must be a valid HTTPS origin.");}
 if(u.protocol!=="https:"||u.origin!==origin||u.username||u.password||u.pathname!=="/")throw new Error("Set DOSELY_PUBLIC_ORIGIN to an exact HTTPS origin without a trailing slash.");
 if(!saas&&!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(env.DOSELY_WORKSPACE_ID||""))throw new Error("Set DOSELY_WORKSPACE_ID to your existing Supabase workspace ID.");
 const proxy=env.DOSELY_TRUST_LOCAL_PROXY==="1";
 const port=Number(env.DOSELY_PORT||4000);
 if(!Number.isSafeInteger(port)||port<1||port>65535)throw new Error("Invalid DOSELY_PORT.");
 if(!proxy&&(!env.DOSELY_TLS_CERT||!env.DOSELY_TLS_KEY))throw new Error("Shared mode requires a trusted TLS certificate and key, or the explicitly configured loopback HTTPS reverse proxy.");
 if(!proxy&&Number(u.port||443)!==port)throw new Error("For direct TLS, the public origin port must match DOSELY_PORT.");
 return {mode:saas?"saas":"shared",origin,host:proxy?"127.0.0.1":"0.0.0.0",port,proxy,publicHost:u.host,cert:proxy?null:fs.readFileSync(env.DOSELY_TLS_CERT),key:proxy?null:fs.readFileSync(env.DOSELY_TLS_KEY)};
}
function guard(cfg){
 const localHosts=new Set(["localhost:5173","127.0.0.1:5173","localhost:4000","127.0.0.1:4000"]);
 const localOrigins=new Set([...localHosts].map(h=>"http://"+h));
 return (req,res,next)=>{
  const host=req.get("host"),origin=req.get("origin"),unsafe=!["GET","HEAD","OPTIONS"].includes(req.method);
  const valid=!cfg.origin?localHosts.has(host)&&(!origin||localOrigins.has(origin)):
   host===cfg.publicHost&&(!origin||origin===cfg.origin)&&(!unsafe||origin===cfg.origin)&&
   (cfg.proxy?["127.0.0.1","::ffff:127.0.0.1","::1"].includes(req.socket.remoteAddress)&&req.get("x-forwarded-proto")==="https":req.socket.encrypted===true);
  if(!valid)return res.status(403).json({status:"error",message:"Request origin or secure connection not allowed."});
  // Reject cross-site fetches even if the request omits Origin.
  if(req.get("sec-fetch-site")==="cross-site"&&req.path.startsWith("/api/"))return res.status(403).json({status:"error",message:"Cross-site request not allowed."});
  if(cfg.origin){
   res.set("Strict-Transport-Security","max-age=31536000");
   res.set("X-Content-Type-Options","nosniff");res.set("X-Frame-Options","DENY");res.set("Referrer-Policy","no-referrer");
   const sb=process.env.SUPABASE_URL;let supabase="";
   try{const u=new URL(sb);if(u.protocol==="https:")supabase=" "+u.origin;}catch{}
   res.set("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'"+supabase+"; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  }
  next();
 };
}
function serverFor(app,cfg){return cfg.origin&&!cfg.proxy?https.createServer({cert:cfg.cert,key:cfg.key,minVersion:"TLSv1.2"},app):http.createServer(app);}
function staticDir(root){const dir=path.join(root,"../frontend/dist");if(!fs.existsSync(path.join(dir,"index.html"))||!fs.existsSync(path.join(dir,"reset-password.html")))throw new Error("Build the shared frontend first: cd frontend && npm run build -- --config vite.shared.config.mjs");return dir;}
module.exports={config,guard,serverFor,staticDir};
