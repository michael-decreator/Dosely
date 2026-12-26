"use strict";
const fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto"),{DatabaseSync}=require("node:sqlite");
const b=require("./backup");
function assertNoSidecars(file){
 for(const suffix of ["-wal","-shm","-journal"])if(fs.existsSync(file+suffix))throw new Error("SQLite recovery files are present. Do not remove them. Stop all Dosely processes and start/stop the original database cleanly before restoring, or seek recovery help.");
}
function prepareRestore({source,passphrase,dataDir,backupDir,expected,allowDamaged=false}){
 b.regularFile(source);b.privateDir(dataDir);b.privateDir(backupDir);
 const live=path.join(dataDir,"dosely.sqlite"),temp=path.join(dataDir,".restore-"+randomUUID()+".sqlite");
 assertNoSidecars(live);
 let current=null,damaged=false,closed=false,committed=false;
 const cleanup=()=>{if(!committed&&fs.existsSync(temp))fs.unlinkSync(temp);};
 try{
  if(fs.existsSync(live)){b.regularFile(live);if(fs.realpathSync(live)===fs.realpathSync(source))throw new Error("Select a backup, not the live database.");}
  if(b.isEncrypted(source))b.decryptFile(source,passphrase,temp);
  else {assertNoSidecars(source);fs.closeSync(fs.openSync(temp,"wx",0o600));fs.copyFileSync(source,temp);fs.chmodSync(temp,0o600);}
  const summary=b.inspectSnapshot(temp,expected);
  b.upgradeSnapshot(temp,expected);
  if(fs.existsSync(live)&&fs.statSync(live).size>0){
   let db;
   try{
    db=new DatabaseSync(live,{readOnly:true});
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;");
    // Distinguish a readable but incompatible database from physical damage.
    const result=db.prepare("PRAGMA integrity_check").all();
    if(result.length!==1||Object.values(result[0])[0]!=="ok")throw new Error("Damaged live database.");
   }catch(e){if(!allowDamaged){if(db)db.close();throw new Error("Current database cannot be read safely. Use --damaged only if it really is corrupted, and keep the original file.");}damaged=true;}
   try{
    if(!damaged){b.verifySchema(db,b.matchingSchema(db,expected));b.verifyIntegrity(db);current=b.workspace(db);
     if(current&&current.id!==summary.workspace.id)throw new Error("Backup belongs to a different business workspace. Restore refused.");
    }
   }finally{if(db)db.close();}
  }
  const original=fs.existsSync(live)?fs.statSync(live):null;
  function apply(){
   if(closed)throw new Error("Restore already closed.");
   const now=fs.existsSync(live)?fs.statSync(live):null;
   if(Boolean(now)!==Boolean(original)||(now&&(now.ino!==original.ino||now.size!==original.size||now.mtimeMs!==original.mtimeMs)))throw new Error("The live database changed while preparing restore. Stop Dosely and retry.");
   assertNoSidecars(live);
   let safety=null;
   if(original&&original.size>0){
    if(damaged){
     const recoveryDir=path.join(backupDir,"damaged-originals");b.privateDir(recoveryDir);
     safety=path.join(recoveryDir,"original-"+randomUUID()+".sqlite");
     fs.closeSync(fs.openSync(safety,"wx",0o600));fs.copyFileSync(live,safety);fs.chmodSync(safety,0o600);b.fsyncFile(safety);b.fsyncDir(recoveryDir);
    }else if(current){
     const db=new DatabaseSync(live,{readOnly:true});
     try{safety=path.join(backupDir,b.createSnapshot(db,backupDir,b.matchingSchema(db,expected),"before-restore").id);}finally{db.close();}
    }
   }
   // No active SQLite connection: atomically replace the single file in the same directory.
   assertNoSidecars(live);
   // New generation prevents stale browser carts/retry requests from a later database
   // being replayed into the restored database.
   const staged=new DatabaseSync(temp);
   try{
    staged.exec("DELETE FROM app_metadata WHERE key IN ('backup_format','backup_created_at')");
    staged.prepare("INSERT INTO app_metadata(key,value) VALUES('restore_generation',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(randomUUID());
    // Never silently reinstate a previously revoked employee permission from an older backup.
    if(Number(expected.version)>=13){
     const denied=JSON.stringify(Object.keys(require("./sharedSecurity").permissions));
     const put=staged.prepare("INSERT INTO employee_permissions VALUES(?,?,?,?,?) ON CONFLICT(workspace_id,membership_id) DO UPDATE SET denied_json=excluded.denied_json,version=employee_permissions.version+1,updated_at=excluded.updated_at");
     for(const m of staged.prepare("SELECT id,workspace_id FROM memberships WHERE role<>'owner'").all())put.run(m.workspace_id,m.id,denied,1,new Date().toISOString());
    }
    // Restoring an old backup must not replay emails from a saved queue.
    if(Number(expected.version)>=15){
     staged.exec("UPDATE email_report_settings SET active=0,daily_next=NULL,weekly_next=NULL,version=version+1; UPDATE email_report_jobs SET status=CASE WHEN attempts>0 THEN 'review' ELSE 'cancelled' END,payload_json=NULL,error='Restored backup; not retried' WHERE status IN ('pending','sending');");
    }
    b.verifyIntegrity(staged);
   }finally{staged.close();}
   b.fsyncFile(temp);fs.renameSync(temp,live);committed=true;closed=true;
   try{b.fsyncDir(dataDir);}catch(e){return {summary,safety,durabilityWarning:"Restore was written but disk synchronization could not be confirmed. Keep the backup and verify after restarting."};}
   return {summary,safety};
  }
  return {summary,current,damaged,apply,close(){closed=true;cleanup();}};
 }catch(e){cleanup();throw e;}
}
module.exports={prepareRestore,assertNoSidecars};
