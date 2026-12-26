const express = require("express");
const cookieParser = require("cookie-parser");

const path = require("node:path");
const {config,guard,serverFor,staticDir}=require("./services/sharedConfig");
const cfg=config();
const tenant=require("./services/tenantStore");
const saas=tenant.enabled();
const sharedStatic=(cfg.mode!=="local"||process.env.DOSELY_LOCAL_APP==="1")?staticDir(__dirname):null;
const { acquireDeviceLock } = require("./services/deviceLock");
if(saas)tenant.privateDir(tenant.root());
const releaseDeviceLock = acquireDeviceLock(saas?tenant.root():path.join(__dirname, "data"));
const db = require("./db");
if(cfg.mode==="shared"&&db.prepare("SELECT id FROM workspaces WHERE id<>? LIMIT 1").get(process.env.DOSELY_WORKSPACE_ID))throw new Error("The shared database contains a different workspace. Restore the intended business backup first.");

const authRoutes = require("./routes/auth");
const { employeesRouter, enrollmentRouter } = require("./routes/employees");
const catalogueRouter = require("./routes/catalogue");
const procurementRouter = require("./routes/procurement");
const businessRouter = require("./routes/business");
const { requireAuth, getSession, COOKIE_NAME } = require("./services/localAuth");
const { router: backupsRouter, startBackups } = require("./routes/backups");
const sharedRouter=require("./routes/shared");
const operationsRouter=require("./routes/operations");
const notificationsRouter=require("./routes/notifications");
const {startReports}=require("./services/emailReports");
const sharedSecurity=require("./services/sharedSecurity");


const app = express();

const PORT = cfg.port;
app.disable("x-powered-by");
if(cfg.proxy)app.set("trust proxy","loopback");
app.use(guard(cfg));
app.use("/api",(req,res,next)=>{res.set("Cache-Control","no-store");next();});

// ==========================================
// MIDDLEWARE
// ==========================================

app.use(express.json({
    limit: "32kb"
}));

app.use(cookieParser());
if(saas)app.use(tenant.middleware);


// ==========================================
// AUTHENTICATION ROUTES
// ==========================================

// A restored database always issues a new generation, with no active sessions.
// Stale browser tabs cannot replay sales, stock changes or supplier payments.
if(cfg.mode==="shared")db.prepare("INSERT OR IGNORE INTO app_metadata(key,value) VALUES('restore_generation',?)").run(require("node:crypto").randomUUID());
const generation = () => db.prepare("SELECT value FROM app_metadata WHERE key='restore_generation'").get()?.value || "";
const localGeneration = saas?"":generation();
app.get("/api/auth/me", requireAuth, (req,res) => {
    res.set("Cache-Control","no-store");
    res.json({status:"success",user:req.auth.user,workspace:req.auth.workspace,expiresAt:req.auth.expiresAt,storageGeneration:saas?generation():localGeneration,...(saas?{sessionBinding:tenant.binding(req.cookies?.[COOKIE_NAME])}:{}),permissions:sharedSecurity.access(db,req.auth),mode:cfg.mode});
});
app.use((req,res,next) => {
    if(saas && /^\/api\/(catalogue|business|procurement|operations|notifications|alerts|employees|backups|shared)(\/|$)/.test(req.path)){
        const raw=req.cookies?.[COOKIE_NAME];
        if(getSession(raw) && req.get("X-Dosely-Session-Binding")!==tenant.binding(raw))
            return res.status(409).json({status:"error",message:"Your signed-in account changed. Reload Dosely before continuing."});
    }
    const storageGeneration=saas?(getSession(req.cookies?.[COOKIE_NAME])?generation():""):localGeneration;
    if (storageGeneration && !["GET","HEAD","OPTIONS"].includes(req.method)
        && /^\/api\/(catalogue|business|procurement|operations|notifications)(\/|$)/.test(req.path)
        && req.get("X-Dosely-Storage-Generation") !== storageGeneration) {
        return res.status(409).json({status:"error",message:"The database was restored. Reload Dosely and sign in again before recording changes."});
    }
    next();
});
if(cfg.mode==="shared")app.post("/api/auth/register",(req,res)=>res.status(403).json({status:"error",message:"This shared host belongs to an existing business. Sign in or ask the owner for an employee invitation."}));
app.use("/api/auth", authRoutes);
app.use("/api/employees", employeesRouter);
app.use("/api/enrollment", enrollmentRouter);
app.use((req,res,next)=>{if(/^\/api\/(catalogue|business|procurement|operations)(\/|$)/.test(req.path))return requireAuth(req,res,()=>sharedSecurity.gate(db)(req,res,next));next();});
app.use("/api/shared",sharedRouter);
app.use("/api/operations",operationsRouter);
app.use("/api/alerts",require("./routes/alerts"));
app.use("/api/notifications",notificationsRouter);
app.use("/api/catalogue", catalogueRouter);
app.use("/api/business", businessRouter);
app.use("/api/procurement", procurementRouter);
app.use("/api/backups", backupsRouter);


// ==========================================
// MAIN SERVER ENDPOINT
// ==========================================

if(sharedStatic){
    app.use(express.static(sharedStatic,{index:"index.html",dotfiles:"deny",setHeaders(res,file){res.set("Cache-Control",file.endsWith(".html")?"no-store":"private, max-age=300");}}));
}else app.get("/", (req,res)=>res.send("Dosely backend is running!"));


// ==========================================
// API HEALTH
// ==========================================

app.get("/api/health", (req, res) => {

    res.json({
        status: "success",
        message: "Dosely API is working"
    });
});


// ==========================================
// SQLITE HEALTH
// ==========================================

app.get("/api/database-health", (req, res) => {
    if(saas)return res.json({status:"success",message:"Workspace databases are opened after authentication",database:"SQLite (isolated workspace storage)"});

    try {

        const record = db.prepare(`
            SELECT key, value, created_at

            FROM app_metadata

            WHERE key = ?
        `).get("schema_version");


        res.json({
            status: "success",
            message: "SQLite database is connected",
            database: "SQLite",
            record
        });


    } catch {

        res.status(500).json({
            status: "error",
            message: "Database connection failed"
        });
    }
});


// ==========================================
// SUPABASE HEALTH
// ==========================================

app.get("/api/cloud-health", async (req, res) => {

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY;


    if (!supabaseUrl || !supabaseKey) {

        return res.status(503).json({
            status: "unavailable",
            message: "Supabase is not configured",
            cloudConnected: false
        });
    }


    try {

        const response = await fetch(
            `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/health`,
            {
                method: "GET",

                headers: {
                    apikey: supabaseKey
                },

                signal: AbortSignal.timeout(5000)
            }
        );


        if (!response.ok) {

            return res.status(503).json({
                status: "unavailable",
                message: "Supabase connection failed",
                cloudConnected: false
            });
        }


        res.json({
            status: "success",
            message: "Supabase is reachable",
            cloudConnected: true
        });


    } catch {

        res.status(503).json({
            status: "unavailable",
            message: "Cloud service is currently unreachable",
            cloudConnected: false
        });
    }
});


// ==========================================
// UNKNOWN ENDPOINT
// ==========================================

app.use((req, res) => {

    res.status(404).json({
        status: "error",
        message: "Endpoint not found"
    });
});


// ==========================================
// SAFE ERROR HANDLING
// ==========================================

app.use((error, req, res, next) => {

    if (res.headersSent) {
        return next(error);
    }


    if (error.type === "entity.parse.failed") {

        return res.status(400).json({
            status: "error",
            message: "Invalid JSON request"
        });
    }


    if (error.type === "entity.too.large") {

        return res.status(413).json({
            status: "error",
            message: "Request is too large"
        });
    }


    // Never log raw passwords or request bodies

    console.error("Unhandled backend error");


    return res.status(500).json({
        status: "error",
        message: "An unexpected server error occurred"
    });
});


// ==========================================
// START SERVER
// ==========================================

const server = serverFor(app,cfg);
let stopReports=async()=>{};
let backupTimer;
let shuttingDown=false;
server.listen(PORT, cfg.host, () => {

    console.log(
        `Dosely server running on port ${PORT} (${cfg.mode} mode)`
    );
    backupTimer=startBackups();
    stopReports=saas?require("./services/tenantWorkers").startTenantReports():startReports(db);
});
function shutdown() {
    if(shuttingDown)return;shuttingDown=true;
    server.close(async () => { clearInterval(backupTimer); await stopReports(); try { if(saas)tenant.close();else db.close(); } finally { releaseDeviceLock(); process.exit(0); } });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);