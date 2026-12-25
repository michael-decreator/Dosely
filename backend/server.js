const express = require("express");
const cookieParser = require("cookie-parser");

const db = require("./db");

const authRoutes = require("./routes/auth");
const { employeesRouter, enrollmentRouter } = require("./routes/employees");
const catalogueRouter = require("./routes/catalogue");
const procurementRouter = require("./routes/procurement");
const businessRouter = require("./routes/business");


const app = express();

const PORT = 4000;


app.disable("x-powered-by");


// ==========================================
// LOCAL DEVELOPMENT SECURITY
// ==========================================

const allowedHosts = new Set([
    "localhost:5173",
    "127.0.0.1:5173",
    "localhost:4000",
    "127.0.0.1:4000"
]);

const allowedOrigins = new Set([
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4000",
    "http://127.0.0.1:4000"
]);


app.use((req, res, next) => {

    const host = req.get("host");
    const origin = req.get("origin");

    if (
        !allowedHosts.has(host) ||
        (origin && !allowedOrigins.has(origin))
    ) {

        return res.status(403).json({
            status: "error",
            message: "Request origin not allowed"
        });
    }

    next();
});


// ==========================================
// MIDDLEWARE
// ==========================================

app.use(express.json({
    limit: "32kb"
}));

app.use(cookieParser());


// ==========================================
// AUTHENTICATION ROUTES
// ==========================================

app.use("/api/auth", authRoutes);
app.use("/api/employees", employeesRouter);
app.use("/api/enrollment", enrollmentRouter);
app.use("/api/catalogue", catalogueRouter);
app.use("/api/business", businessRouter);
app.use("/api/procurement", procurementRouter);


// ==========================================
// MAIN SERVER ENDPOINT
// ==========================================

app.get("/", (req, res) => {

    res.send("Dosely backend is running!");
});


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

app.listen(PORT, "127.0.0.1", () => {

    console.log(
        `Dosely server running on port ${PORT}`
    );
});