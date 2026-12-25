"use strict";
const fs=require("node:fs"),path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {randomUUID,randomBytes,createHash,scryptSync,createCipheriv,createDecipheriv}=require("node:crypto");
const {CatalogueError}=require("./catalogue");
const FAIL=(s,m)=>{throw new CatalogueError(s,m);};
const FORMAT="dosely-business-backup-v1",MAGIC=Buffer.from("DOSELY13\0"),MAX_EXPORT=128*1024*1024;
const NAME=/^(auto|manual|before-restore)-([a-f0-9]{64})-(\d{8}T\d{9}Z)-([a-f0-9-]{36})\.sqlite$/;
const workspaceHash=s=>createHash("sha256").update(s).digest("hex");
const stamp=d=>d.toISOString().replace(/[-:.]/g,"");
const privateDir=dir=>{fs.mkdirSync(dir,{recursive:true,mode:0o700});if(!fs.lstatSync(dir).isDirectory())throw new Error("Backup folder is not a directory.");fs.chmodSync(dir,0o700);};
function regularFile(file){const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink())throw new Error("Expected a regular file.");return st;}
function fsyncFile(file){const fd=fs.openSync(file,"r");try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function fsyncDir(dir){const fd=fs.openSync(dir,"r");try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function workspace(db){const rows=db.prepare("SELECT id,name FROM workspaces ORDER BY id LIMIT 2").all();if(rows.length>1)FAIL(409,"This device contains multiple workspaces. Full-device backups are disabled to protect other businesses. Use workspace CSV exports instead.");return rows[0]||null;}
function ownerWorkspace(db,auth){if(auth?.user?.role!=="owner")FAIL(403,"Only an owner can manage backups.");const ws=workspace(db);if(!ws||ws.id!==auth.workspace.id)FAIL(403,"This workspace cannot access the device backup.");return ws;}
function schemaManifest(db){
 return db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
}
function canonicalSchema(migrationsDir,maxVersion=15){
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS app_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY NOT NULL,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO app_metadata(key,value) VALUES('schema_version','1');`);
  const files=fs.readdirSync(migrationsDir).filter(f=>f.endsWith(".sql")&&Number(f.slice(0,3))<=maxVersion).sort();
  for(const f of files){db.exec(fs.readFileSync(path.join(migrationsDir,f),"utf8"));db.prepare("INSERT INTO schema_migrations(name) VALUES(?)").run(f);}
  const expected={manifest:JSON.stringify(schemaManifest(db)),files,version:db.prepare("SELECT value FROM app_metadata WHERE key='schema_version'").get().value};
  if(Number(expected.version)>=13){
   expected.legacy=canonicalSchema(migrationsDir,Number(expected.version)-1);
   expected.upgradeName=files[files.length-1];
   expected.upgradeSql=fs.readFileSync(path.join(migrationsDir,expected.upgradeName),"utf8");
  }
  return expected;
 }finally{db.close();}
}
// Only compare trusted application schema, not arbitrary triggers in the imported file.
function verifySchema(db,expected){
 if(JSON.stringify(schemaManifest(db))!==expected.manifest)throw new Error("Incompatible or modified database schema. Use the same Dosely release as the backup.");
 const files=db.prepare("SELECT name FROM schema_migrations ORDER BY name").all().map(r=>r.name);
 if(JSON.stringify(files)!==JSON.stringify(expected.files)||db.prepare("SELECT value FROM app_metadata WHERE key='schema_version'").get()?.value!==expected.version)throw new Error("Database migration version does not match this release.");
}
function matchingSchema(db,expected){
 const version=db.prepare("SELECT value FROM app_metadata WHERE key='schema_version'").get()?.value;
 for(let schema=expected;schema;schema=schema.legacy)if(schema.version===version)return schema;
 return expected;
}
function upgradeSnapshot(file,expected){
 const db=new DatabaseSync(file);
 try{
  db.exec("PRAGMA foreign_keys=ON;");
  const old=matchingSchema(db,expected);
  verifySchema(db,old);
  if(old!==expected){
   db.exec("BEGIN IMMEDIATE");
   try{const steps=[];for(let schema=expected;schema!==old;schema=schema.legacy)steps.unshift(schema);for(const step of steps){db.exec(step.upgradeSql);db.prepare("INSERT INTO schema_migrations(name) VALUES(?)").run(step.upgradeName);}db.exec("COMMIT");}
   catch(e){db.exec("ROLLBACK");throw e;}
  }
  verifySchema(db,expected);verifyIntegrity(db);
 }finally{db.close();}
}
function verifyIntegrity(db){
 const r=db.prepare("PRAGMA integrity_check").all();
 if(r.length!==1||Object.values(r[0])[0]!=="ok")throw new Error("SQLite integrity check failed.");
 if(db.prepare("PRAGMA foreign_key_check").get())throw new Error("Database has inconsistent references.");
}
function sanitize(db){
 db.exec("PRAGMA secure_delete=ON; BEGIN IMMEDIATE;");
 try{
  db.exec("DELETE FROM sessions; UPDATE users SET password_hash='ONLINE_LOGIN_REQUIRED'; UPDATE memberships SET last_online_verified_at=NULL; DELETE FROM employee_directory_cache;");
  db.exec("COMMIT");
 }catch(e){db.exec("ROLLBACK");throw e;}
 db.exec("VACUUM");
}
function snapshotSummary(db){
 const ws=workspace(db);if(!ws)throw new Error("Backup has no business workspace.");
 const meta=Object.fromEntries(db.prepare("SELECT key,value FROM app_metadata").all().map(r=>[r.key,r.value]));
 const count=table=>db.prepare("SELECT COUNT(*) AS count FROM "+table+" WHERE workspace_id=?").get(ws.id).count;
 return {workspace:ws,createdAt:meta.backup_created_at,schemaVersion:meta.schema_version,items:count("catalogue_items"),sales:count("business_sales"),expenses:count("all_business_expenses"),suppliers:count("procurement_suppliers")};
}
function inspectSnapshot(file,expected){
 regularFile(file);
 // A portable snapshot is always a standalone rollback-mode database.
 for(const suffix of ["-wal","-shm","-journal"])if(fs.existsSync(file+suffix))throw new Error("Backup must be a standalone file without SQLite sidecars.");
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;");
  const compatible=matchingSchema(db,expected);verifySchema(db,compatible);verifyIntegrity(db);
  const meta=Object.fromEntries(db.prepare("SELECT key,value FROM app_metadata").all().map(r=>[r.key,r.value]));
  if(meta.backup_format!==FORMAT||!Number.isFinite(Date.parse(meta.backup_created_at)))throw new Error("This is not a supported Dosely backup.");
  if(db.prepare("SELECT 1 FROM sessions LIMIT 1").get()||db.prepare("SELECT 1 FROM users WHERE password_hash<>'ONLINE_LOGIN_REQUIRED' LIMIT 1").get()||db.prepare("SELECT 1 FROM memberships WHERE last_online_verified_at IS NOT NULL LIMIT 1").get()||db.prepare("SELECT 1 FROM employee_directory_cache LIMIT 1").get())throw new Error("The backup contains active authentication data. Restore refused.");
  return snapshotSummary(db);
 }finally{db.close();}
}
function createSnapshot(db,dir,expected,kind="manual",now=new Date()){
 if(!["manual","auto","before-restore"].includes(kind))throw new Error("Invalid backup kind.");
 const ws=workspace(db);if(!ws)FAIL(409,"Sign in online and create a workspace before backing up.");
 verifySchema(db,expected);privateDir(dir);
 const id=kind+"-"+workspaceHash(ws.id)+"-"+stamp(now)+"-"+randomUUID()+".sqlite";
 const temp=path.join(dir,".partial-"+randomUUID()+".sqlite"),dest=path.join(dir,id);
 try{
  fs.closeSync(fs.openSync(temp,"wx",0o600));
  db.prepare("VACUUM INTO ?").run(temp);
  const snapshot=new DatabaseSync(temp);
  try{
   snapshot.exec("PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON;");
   sanitize(snapshot);
   const put=snapshot.prepare("INSERT INTO app_metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
   put.run("backup_format",FORMAT);put.run("backup_created_at",now.toISOString());
  }finally{snapshot.close();}
  const summary=inspectSnapshot(temp,expected);
  fsyncFile(temp);fs.renameSync(temp,dest);fsyncDir(dir);
  return {id,kind,createdAt:summary.createdAt,bytes:fs.statSync(dest).size,summary};
 }finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}
function timestampFromName(s){return s.slice(0,4)+"-"+s.slice(4,6)+"-"+s.slice(6,8)+"T"+s.slice(9,11)+":"+s.slice(11,13)+":"+s.slice(13,15)+"."+s.slice(15,18)+"Z";}
function records(dir,ws){
 privateDir(dir);
 const hash=workspaceHash(ws.id);
 return fs.readdirSync(dir).flatMap(id=>{
  const m=id.match(NAME);if(!m||m[2]!==hash)return [];
  const file=path.join(dir,id),st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink())return [];
  return [{id,kind:m[1],createdAt:timestampFromName(m[3]),bytes:st.size}];
 }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id));
}
function backupFile(dir,ws,id){
 const m=typeof id==="string"?id.match(NAME):null;
 if(!m||m[2]!==workspaceHash(ws.id))FAIL(404,"Backup not found.");
 const file=path.join(dir,id);
 try{regularFile(file);}catch{FAIL(404,"Backup not found.");}
 return file;
}
function autoBackup(db,dir,expected,now=new Date()){
 const ws=workspace(db);if(!ws)return null;
 const autos=records(dir,ws).filter(x=>x.kind==="auto");
 const today=now.toISOString().slice(0,10);
 if(autos.some(a=>a.createdAt.slice(0,10)===today))return null;
 const result=createSnapshot(db,dir,expected,"auto",now);
 // Prune only after a new verified copy was committed. Manual copies are never deleted.
 const old=records(dir,ws).filter(a=>a.kind==="auto").slice(14);
 for(const rec of old)fs.unlinkSync(backupFile(dir,ws,rec.id));
 return result;
}
function validatePassphrase(p){if(typeof p!=="string"||[...p].length<12||Buffer.byteLength(p)>512)FAIL(400,"Use a backup passphrase of at least 12 characters (maximum 512 bytes).");}
function derive(passphrase,salt){return scryptSync(passphrase,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});}
function encryptFile(file,passphrase){
 validatePassphrase(passphrase);if(regularFile(file).size>MAX_EXPORT)FAIL(413,"This backup exceeds the 128 MB portable download limit. Preserve the local copy on a secure drive.");
 const salt=randomBytes(16),iv=randomBytes(12),header=Buffer.concat([MAGIC,salt,iv]),key=derive(passphrase,salt);
 try{const enc=createCipheriv("aes-256-gcm",key,iv);enc.setAAD(header);const body=Buffer.concat([enc.update(fs.readFileSync(file)),enc.final()]);return Buffer.concat([header,enc.getAuthTag(),body]);}finally{key.fill(0);}
}
function isEncrypted(file){const fd=fs.openSync(file,"r");try{const b=Buffer.alloc(MAGIC.length);return fs.readSync(fd,b,0,b.length,0)===b.length&&b.equals(MAGIC);}finally{fs.closeSync(fd);}}
function decryptFile(file,passphrase,destination){
 validatePassphrase(passphrase);const size=regularFile(file).size;
 if(size>MAX_EXPORT+MAGIC.length+44||size<=MAGIC.length+44)throw new Error("Invalid encrypted backup size.");
 const bytes=fs.readFileSync(file),n=MAGIC.length;if(!bytes.subarray(0,n).equals(MAGIC))throw new Error("Unrecognized backup format.");
 const header=bytes.subarray(0,n+28),salt=bytes.subarray(n,n+16),iv=bytes.subarray(n+16,n+28),tag=bytes.subarray(n+28,n+44);
 const key=derive(passphrase,salt);let plaintext;
 try{
  const dec=createDecipheriv("aes-256-gcm",key,iv);dec.setAAD(header);dec.setAuthTag(tag);
  plaintext=Buffer.concat([dec.update(bytes.subarray(n+44)),dec.final()]);
 }catch{throw new Error("Wrong backup passphrase or damaged backup. No data was changed.");}finally{key.fill(0);}
 try{fs.writeFileSync(destination,plaintext,{mode:0o600,flag:"wx"});}finally{plaintext.fill(0);}
}
function csvCell(value){if(value==null)return '""';let s=String(value);if(typeof value==="string"&&/^[\s\u0000-\u001f]*[=+\-@\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
const exportsSql={
 sales:"SELECT invoice,created_at,actor_name,actor_employee_id,payment,currency,subtotal_minor/100.0 AS subtotal,discount_minor/100.0 AS discount,total_minor/100.0 AS total,cost_minor/100.0 AS cost,(SELECT created_at FROM business_refunds r WHERE r.workspace_id=s.workspace_id AND r.sale_id=s.id) AS refunded_at FROM business_sales s WHERE workspace_id=? ORDER BY created_at,id",
 expenses:"SELECT expense_date,category,description,amount_minor/100.0 AS amount,source,actor_name,actor_employee_id,created_at FROM all_business_expenses WHERE workspace_id=? ORDER BY expense_date,created_at,id",
 suppliers:"SELECT s.name,s.phone,s.email,s.archived,COALESCE((SELECT SUM(t.amount_minor) FROM all_supplier_spending t WHERE t.workspace_id=s.workspace_id AND t.supplier_id=s.id),0)/100.0 AS total_spent FROM procurement_suppliers s WHERE s.workspace_id=? ORDER BY s.name",
 stock:"SELECT p.name AS product,i.variant,i.sku,c.name AS category,i.price_minor/100.0 AS selling_price,i.low_stock_threshold, i.archived,i.deleted,b.expiry_kind,b.expiry_date,b.quantity AS remaining_quantity,b.received_quantity,b.unit_cost_minor/100.0 AS unit_cost,b.supplier_name,b.created_at AS received_at FROM catalogue_items i JOIN catalogue_products p ON p.workspace_id=i.workspace_id AND p.id=i.product_id JOIN catalogue_categories c ON c.workspace_id=p.workspace_id AND c.id=p.category_id LEFT JOIN catalogue_batches b ON b.workspace_id=i.workspace_id AND b.item_id=i.id WHERE i.workspace_id=? ORDER BY p.name,i.variant,b.expiry_date,b.id"
};
function exportCsv(db,auth,type){
 if(auth?.user?.role!=="owner"||!auth.workspace?.id)FAIL(403,"Only an owner may export records.");
 if(!Object.hasOwn(exportsSql,type))FAIL(400,"Choose a valid report.");
 const stmt=db.prepare(exportsSql[type]+" LIMIT 100001"),rows=stmt.all(auth.workspace.id),headers=stmt.columns().map(c=>c.name);
 if(rows.length>100000)FAIL(413,"This report has more than 100,000 rows. Use a database backup instead.");
 return "\ufeff"+[headers.map(csvCell).join(","),...rows.map(r=>headers.map(h=>csvCell(r[h])).join(","))].join("\r\n")+"\r\n";
}
module.exports={matchingSchema,upgradeSnapshot,canonicalSchema,verifySchema,verifyIntegrity,workspace,ownerWorkspace,createSnapshot,inspectSnapshot,records,autoBackup,backupFile,encryptFile,decryptFile,isEncrypted,regularFile,privateDir,fsyncDir,fsyncFile,exportCsv,csvCell,sanitize,MAX_EXPORT};
