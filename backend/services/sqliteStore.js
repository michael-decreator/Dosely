
const sqlite = require("node:sqlite");
const path = require("node:path");
const fs = require("node:fs");

const Database = sqlite.Database || sqlite.DatabaseSync;

function openDatabase(databasePath) {
// Database directory
const dataDirectory = path.dirname(databasePath);

fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });



const db = new Database(databasePath);

// Enable foreign key enforcement
try {
db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

// Create application metadata table
db.exec(`
    CREATE TABLE IF NOT EXISTS app_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
`);

db.prepare(`
    INSERT OR IGNORE INTO app_metadata (key, value)
    VALUES (?, ?)
`).run("schema_version", "1");


// Create migration tracking table

db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY NOT NULL,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
`);


// Find migration files

const migrationsDirectory = path.join(
    __dirname,
    "../migrations"
);

const migrationFiles = fs
    .readdirSync(migrationsDirectory)
    .filter((file) => file.endsWith(".sql"))
    .sort();


// Apply database migrations

for (const file of migrationFiles) {

    db.exec("BEGIN IMMEDIATE");

    try {
        const existingMigration = db.prepare(`
            SELECT name
            FROM schema_migrations
            WHERE name = ?
        `).get(file);

        if (!existingMigration) {

            const migrationPath = path.join(
                migrationsDirectory,
                file
            );

            const sql = fs.readFileSync(
                migrationPath,
                "utf8"
            );

            db.exec(sql);

            db.prepare(`
                INSERT INTO schema_migrations (name)
                VALUES (?)
            `).run(file);
        }

        db.exec("COMMIT");

        if (!existingMigration) {
            console.log(`Migration applied: ${file}`);
        }

    } catch (error) {
        db.exec("ROLLBACK");

        console.error(`Migration failed: ${file}`);

        throw error;
    }
}

console.log("SQLite database connected successfully");

return db;
} catch(error) { db.close(); throw error; }
}
module.exports = {openDatabase};
