"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{config}=require("../services/sharedConfig");
const env={DOSELY_SAAS:"1",DOSELY_TENANT_COOKIE_KEY:"a".repeat(64),DOSELY_PUBLIC_ORIGIN:"https://app.dosely.dev",DOSELY_TRUST_LOCAL_PROXY:"1",DOSELY_SAAS_DATA_DIR:"/var/lib/dosely/tenants"};
test("SaaS production requires HTTPS, secret and no pinned pharmacy; preview is loopback",()=>{
 assert.equal(config(env).mode,"saas");assert.equal(config(env).host,"127.0.0.1");
 assert.throws(()=>config({...env,DOSELY_TENANT_COOKIE_KEY:"bad"}));
 assert.throws(()=>config({...env,DOSELY_PUBLIC_ORIGIN:""}));
 assert.throws(()=>config({...env,DOSELY_SAAS_DATA_DIR:""}));
 assert.throws(()=>config({...env,DOSELY_WORKSPACE_ID:"11111111-1111-1111-1111-111111111111"}));
 assert.throws(()=>config({...env,DOSELY_SAAS_PREVIEW:"1"}));
 assert.throws(()=>config({...env,DOSELY_SAAS:"0",DOSELY_SAAS_PREVIEW:"1"}));
 assert.equal(config({...env,DOSELY_PUBLIC_ORIGIN:"",DOSELY_SAAS:"0",DOSELY_SAAS_PREVIEW:"1"}).mode,"saas-preview");
});
