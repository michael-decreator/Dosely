#!/usr/bin/env node
"use strict";
const fs=require("node:fs"),path=require("node:path"),net=require("node:net"),readline=require("node:readline/promises");
const {Writable}=require("node:stream");
const {acquireDeviceLock}=require("../services/deviceLock");
const b=require("../services/backup"),{prepareRestore}=require("../services/restore");
const root=path.join(__dirname,"..");
const tenant=require("../services/tenantStore");
function reservePort(){
 return new Promise((resolve,reject)=>{
  const server=net.createServer(socket=>socket.end());
  server.once("error",()=>reject(new Error("Port 4000 is in use. Stop the Dosely Express backend first.")));
  server.listen(4000,"127.0.0.1",()=>resolve(server));
 });
}
async function askHidden(prompt){
 if(!process.stdin.isTTY)throw new Error("Run the restore command in an interactive terminal. Do not pass a passphrase on the command line.");
 process.stdout.write(prompt);
 const silent=new Writable({write(chunk,enc,cb){cb();}});
 const rl=readline.createInterface({input:process.stdin,output:silent,terminal:true});
 try{return await rl.question("");}finally{rl.close();process.stdout.write("\n");}
}
async function main(){
 const args=process.argv.slice(2),allowDamaged=args.includes("--damaged");
 const idx=args.indexOf("--workspace"),workspace=idx>=0?args[idx+1]:null;
 if(idx>=0)args.splice(idx,2);
 if(tenant.enabled()!==Boolean(workspace)|| (workspace&&!tenant.exists(workspace)))throw new Error("SaaS restore requires --workspace with an existing verified tenant UUID and the same SaaS environment as the stopped server.");
 const dataDir=workspace?tenant.tenantDir(workspace):path.join(root,"data"),backupDir=workspace?path.join(dataDir,"backups"):path.join(root,"backups");
 const sources=args.filter(v=>v!=="--damaged");
 if(sources.length!==1||!process.stdin.isTTY)throw new Error('Usage: node scripts/restore-backup.js "/path/to/backup.doselybackup" [--damaged]. Run from an interactive terminal.');
 const source=path.resolve(sources[0]);b.regularFile(source);
 let release,port,plan,passphrase;
 try{
  port=await reservePort();release=acquireDeviceLock(workspace?tenant.root():dataDir);
  if(b.isEncrypted(source))passphrase=await askHidden("Backup passphrase (hidden): ");
  const expected=b.canonicalSchema(path.join(root,"migrations"));
  plan=prepareRestore({source,passphrase,dataDir,backupDir,expected,allowDamaged});passphrase=undefined;
  const {summary:s,current,damaged}=plan;
  if(workspace&&s.workspace.id!==workspace)throw new Error("Backup belongs to a different pharmacy. Restore refused.");
  console.log("\nVerified backup");
  console.log("Business:",s.workspace.name,"("+s.workspace.id+")");
  console.log("Created:",s.createdAt,"| Schema:",s.schemaVersion);
  console.log("Items:",s.items,"| Sales:",s.sales,"| Expenses:",s.expenses,"| Suppliers:",s.suppliers);
  console.log("Current database:",damaged?"damaged; a private raw copy will be kept":current?current.name:"no existing business");
  console.log("\nRESTORE REPLACES the current local database. Records entered after this backup will no longer appear in the restored database. A pre-restore safety copy is made when possible. You must sign in online again after restoring.");
  const rl=readline.createInterface({input:process.stdin,output:process.stdout,terminal:true});
  let answer;try{answer=await rl.question("Type RESTORE to proceed, or anything else to cancel: ");}finally{rl.close();}
  if(answer!=="RESTORE"){console.log("Cancelled. No business data changed.");return;}
  const result=plan.apply();
  console.log("Restore completed. Start the backend and sign in online.");
  if(result.safety)console.log("Pre-restore safety copy:",result.safety);
  if(result.durabilityWarning)console.warn(result.durabilityWarning);
 }finally{
  if(plan)plan.close();
  if(release)release();
  if(port)await new Promise(r=>port.close(r));
 }
}
process.once("SIGINT",()=>process.exit(130));
process.once("SIGTERM",()=>process.exit(143));
main().catch(e=>{console.error("Restore stopped:",e.message);process.exitCode=1;});
