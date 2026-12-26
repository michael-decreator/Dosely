"use strict";
// Private database routing. Only a cloud-verified workspace or a signed cookie
// can select a database; request parameters are never used for tenant routing.
const fs=require("node:fs"),path=require("node:path");
const {AsyncLocalStorage}=require("node:async_hooks");
const {createHmac,timingSafeEqual,randomUUID}=require("node:crypto");
const {openDatabase}=require("./sqliteStore");
const storage=new AsyncLocalStorage(), pool=new Map();
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
function enabled(env=process.env){return env.DOSELY_SAAS==="1"||env.DOSELY_SAAS_PREVIEW==="1";}
function preview(env=process.env){return env.DOSELY_SAAS_PREVIEW==="1";}
function root(env=process.env){
 const defaultDir=path.join(__dirname,"../data",preview(env)?"saas-preview":"saas");
 // Preview must never use the production storage root.
 const dir=preview(env)?defaultDir:(env.DOSELY_SAAS_DATA_DIR||defaultDir);
 if(!path.isAbsolute(dir))throw new Error("SaaS data directory must be absolute.");
 const resolved=path.resolve(dir);
 const legacy=path.resolve(__dirname,"../data"),previewDir=path.join(legacy,"saas-preview");
 if(resolved===legacy||(!preview(env)&&(resolved===previewDir||resolved.startsWith(previewDir+path.sep))))throw new Error("Choose a dedicated SaaS data directory.");
 return resolved;
}
function privateDir(dir){
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const stat=fs.lstatSync(dir);
 if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw new Error("SaaS data directory must be private (0700), not a symlink.");
}
function tenantDir(id){if(!uuid.test(id||""))throw new Error("Invalid workspace ID.");return path.join(root(),id);}
function exists(id){
 if(!uuid.test(id||""))return false;
 const dir=tenantDir(id),file=path.join(dir,"dosely.sqlite");
 try{const ds=fs.lstatSync(dir),s=fs.lstatSync(file);return ds.isDirectory()&&!ds.isSymbolicLink()&&(ds.mode&0o077)===0&&s.isFile()&&!s.isSymbolicLink()&&(s.mode&0o077)===0;}catch(e){if(e.code==="ENOENT")return false;throw e;}
}
function ids(){privateDir(root());return fs.readdirSync(root()).filter(id=>uuid.test(id)&&exists(id));}
function key(){const k=process.env.DOSELY_TENANT_COOKIE_KEY||"";if(!hex.test(k))throw new Error("Configure DOSELY_TENANT_COOKIE_KEY (64 lowercase hexadecimal characters).");return Buffer.from(k,"hex");}
function mac(value){return createHmac("sha256",key()).update(value).digest("hex");}
function encode(id,token){if(!uuid.test(id)||!hex.test(token))throw new Error("Invalid session.");const body=id+"."+token;return body+"."+mac(body);}
function decode(cookie){
 if(typeof cookie!=="string"||cookie.length!==166)return null;
 const [id,token,sig,...extra]=cookie.split(".");
 if(extra.length||!uuid.test(id)||!hex.test(token||"")||!hex.test(sig||""))return null;
 return timingSafeEqual(Buffer.from(sig,"hex"),Buffer.from(mac(id+"."+token),"hex"))?{id,token}:null;
}
function current(){return storage.getStore();}
function acquire(id,create){
 if(!uuid.test(id))throw new Error("Invalid workspace.");
 let entry=pool.get(id);
 if(!entry){
  if(!create&&!exists(id))return null;
  if(pool.size>=128){
   for(const [k,v] of pool)if(v.refs===0&&Date.now()-v.last>300000){v.db.close();pool.delete(k);}
   if(pool.size>=128)throw new Error("SaaS database capacity reached; retry shortly.");
  }
  privateDir(root());const dir=tenantDir(id);privateDir(dir);
  const file=path.join(dir,"dosely.sqlite");
  if(!fs.existsSync(file)){if(!create)return null;fs.closeSync(fs.openSync(file,"wx",0o600));}
  if(!exists(id))throw new Error("Unsafe tenant database file.");
  const db=openDatabase(file);
  try{
   if(db.prepare("SELECT 1 FROM workspaces WHERE id<>? LIMIT 1").get(id))throw new Error("Tenant database identity mismatch.");
   db.prepare("INSERT OR IGNORE INTO app_metadata(key,value) VALUES('restore_generation',?)").run(randomUUID());
   entry={id,db,dir,refs:0,last:Date.now()};pool.set(id,entry);
  }catch(e){db.close();throw e;}
 }
 entry.refs++;return entry;
}
function release(e){e.refs--;e.last=Date.now();}
const sweep=setInterval(()=>{for(const [id,e] of pool)if(e.refs===0&&Date.now()-e.last>300000){e.db.close();pool.delete(id);}},60000);sweep.unref();
function run(id,create,fn){
 const e=acquire(id,create);if(!e)return;
 try{const result=storage.run(e,fn);if(result&&typeof result.then==="function")return Promise.resolve(result).finally(()=>release(e));release(e);return result;}
 catch(error){release(e);throw error;}
}
function middleware(req,res,next){
 const cookie=decode(req.cookies?.dosely_session);
 if(!cookie)return next();
 let e;try{e=acquire(cookie.id,false);}catch(error){return next(error);}
 if(!e)return next();
 let released=false;
 const done=()=>{if(!released){released=true;release(e);}};
 res.once("finish",done);
 // Aborted connections can leave asynchronous handlers running; defer release.
 res.once("close",()=>{if(!res.writableFinished){const t=setTimeout(done,300000);t.unref();}});
 storage.run(e,next);
}
function binding(cookie){return decode(cookie)?mac("session-binding:"+cookie):null;}
function token(cookie){
 const c=decode(cookie),e=current();return c&&e&&c.id===e.id?c.token:null;
}
const database=new Proxy({}, {get(_target,property){
 const e=current();if(!e)throw new Error("No verified workspace database context.");
 const value=e.db[property];return typeof value==="function"?value.bind(e.db):value;
}});
function close(){for(const e of pool.values())e.db.close();pool.clear();}
function backupDir(){const e=current();if(!e)throw new Error("No workspace context.");return path.join(e.dir,"backups");}
module.exports={enabled,preview,root,ids,exists,tenantDir,privateDir,encode,decode,token,binding,current,middleware,database,runVerified:(id,fn)=>run(id,true,fn),runExisting:(id,fn)=>run(id,false,fn),close,backupDir};
