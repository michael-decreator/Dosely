const express = require("express");
const db = require("../db");
const { requireAuth, requireRole } = require("../services/localAuth");
const service = require("../services/catalogue");
const router = express.Router();
router.use((req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.use(requireAuth);
function handle(action,status=200) {
    return (req,res)=>{
        try {res.status(status).json({status:"success",...action(req)});}
        catch(error) {
            if(error instanceof service.CatalogueError)
                return res.status(error.status).json({status:"error",message:error.message});
            console.error("Catalogue operation failed");
            return res.status(500).json({status:"error",message:"Catalogue operation could not be completed. Reload and try again."});
        }
    };
}
router.get("/pick-items",requireRole("owner","manager","staff"),handle(req=>service.pickItems(db,req.auth)));
router.post("/pick-plan/:id",requireRole("owner","manager","staff"),handle(req=>service.pickPlan(db,req.auth,req.params.id,req.body?.quantity)));
router.use(requireRole("owner","manager"));
router.get("/items/:id/history",handle(req=>service.itemHistory(db,req.auth,req.params.id)));
router.get("/",handle(req=>service.list(db,req.auth)));
router.post("/categories",handle(req=>service.category(db,req.auth,req.body||{}),201));
router.put("/categories/:id",handle(req=>service.category(db,req.auth,req.body||{},req.params.id)));
router.post("/items",handle(req=>service.createItem(db,req.auth,req.body||{}),201));
router.put("/items/:id",handle(req=>service.updateItem(db,req.auth,req.params.id,req.body||{})));
router.put("/preferences",requireRole("owner"),handle(req=>service.setPreferences(db,req.auth,req.body||{})));
router.post("/items/:id/reconcile",requireRole("owner"),handle(req=>service.reconcileCount(db,req.auth,req.params.id,req.body||{})));
router.post("/items/:id/stock",handle(req=>service.stock(db,req.auth,req.params.id,req.body||{})));
router.post("/remove/:type/:id",requireRole("owner"),handle(req=>service.remove(db,req.auth,req.params.type,req.params.id,req.body||{})));
router.get("/audit",requireRole("owner"),handle(req=>({events:service.audit(db,req.auth)})));
module.exports=router;
