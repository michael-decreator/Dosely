"use strict";
// Cooperative per-project lock. Never steal an existing lock silently.
const fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto");
function acquireDeviceLock(dataDir){
 fs.mkdirSync(dataDir,{recursive:true,mode:0o700});
 const file=path.join(dataDir,".dosely-running.lock"),token=randomUUID();
 let fd;
 try{fd=fs.openSync(file,"wx",0o600);fs.writeFileSync(fd,JSON.stringify({pid:process.pid,token}));fs.fsyncSync(fd);}
 catch(e){if(fd!==undefined){try{fs.closeSync(fd);}catch{}try{fs.unlinkSync(file);}catch{}}if(e.code==="EEXIST")throw new Error("Dosely is running or was not shut down cleanly. Stop the backend before restoring or restarting. See the Phase 13 recovery guide for a stale lock.");throw e;}
 fs.closeSync(fd);
 let released=false;
 function release(){if(released)return;released=true;try{if(JSON.parse(fs.readFileSync(file,"utf8")).token===token)fs.unlinkSync(file);}catch{}}
 process.once("exit",release);
 return release;
}
module.exports={acquireDeviceLock};
