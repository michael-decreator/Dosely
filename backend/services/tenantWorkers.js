"use strict";
const tenant=require("./tenantStore"),{runOnce}=require("./emailReports");
async function tick(options={}){
 for(const id of tenant.ids()){
  if(options.stopped?.())break;
  try{await tenant.runExisting(id,()=>runOnce(tenant.current().db,options));}
  catch{console.error("Workspace email report worker failed.");}
 }
}
function startTenantReports(){
 let stopped=false,running;
 function start(){if(stopped||running)return;running=tick({stopped:()=>stopped}).catch(()=>console.error("SaaS report storage unavailable.")).finally(()=>{running=null;});}
 start();const timer=setInterval(start,30000);timer.unref();
 return async()=>{stopped=true;clearInterval(timer);if(running)await running;};
}
module.exports={tick,startTenantReports};
