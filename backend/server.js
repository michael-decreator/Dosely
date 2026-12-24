
const express = require("express");
const db = require("./db");

const app = express();

const PORT = 4000;

app.use(express.json());

app.get("/", (req, res) => {
    res.send("Dosely backend is running!");
});

app.get("/api/health", (req, res) => {
    res.json({
        status: "success",
        message: "Dosely API is working"
    });
});

// Check the local database
app.get("/api/database-health", (req, res) => {
    try {
        const statement = db.prepare(`
            SELECT key, value, created_at
            FROM app_metadata
            WHERE key = ?
        `);

        const record = statement.get("schema_version");

        res.json({
            status: "success",
            message: "SQLite database is connected",
            database: "SQLite",
            record: record
        });
    } catch (error) {
        console.error(error);

        res.status(500).json({
            status: "error",
            message: "Database connection failed"
        });
    }
});

app.listen(PORT, "127.0.0.1", () => {
    console.log(`Dosely server running on port ${PORT}`);
});
