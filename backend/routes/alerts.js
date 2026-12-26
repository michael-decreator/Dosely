"use strict";
const express=require("express"),db=require("../db"),{requireAuth}=require("../services/localAuth"),{CatalogueError}=require("../services/catalogue"),{getAlerts}=require("../services/alerts");
const router=express.Router();
router.get("/",requireAuth,(req,res,next)=>{
 try{return res.json({status:"success",...getAlerts(db,req.auth,req.query)});}
 catch(e){if(e instanceof CatalogueError)return res.status(e.status).json({status:"error",message:e.message});return next(e);}
});
module.exports=router;
