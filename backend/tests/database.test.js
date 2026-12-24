
const test = require("node:test");
const assert = require("node:assert/strict");
const sqlite = require("node:sqlite");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const Database = sqlite.Database || sqlite.DatabaseSync;


// Create a temporary test database

function createTestDatabase() {

    const db = new Database(":memory:");

    db.exec("PRAGMA foreign_keys = ON;");

    db.exec(`
        CREATE TABLE app_metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        INSERT INTO app_metadata (key, value)
        VALUES ('schema_version', '1');
    `);

    const migrationPath = path.join(
        __dirname,
        "../migrations/002_account_foundation.sql"
    );

    const migrationSQL = fs.readFileSync(
        migrationPath,
        "utf8"
    );

    db.exec(migrationSQL);

    return db;
}


// Helper function: Create a fictional workspace

function createWorkspace(db) {

    const id = randomUUID();

    db.prepare(`
        INSERT INTO workspaces (id, name)
        VALUES (?, ?)
    `).run(id, "Test Business");

    return id;
}


// Test 1: CRUD operations

test("Workspace CRUD operations", (t) => {

    const db = createTestDatabase();

    t.after(() => db.close());

    const workspaceId = createWorkspace(db);


    // READ

    const workspace = db.prepare(`
        SELECT * FROM workspaces
        WHERE id = ?
    `).get(workspaceId);

    assert.equal(workspace.name, "Test Business");


    // UPDATE

    db.prepare(`
        UPDATE workspaces
        SET name = ?
        WHERE id = ?
    `).run("Updated Test Business", workspaceId);

    const updatedWorkspace = db.prepare(`
        SELECT * FROM workspaces
        WHERE id = ?
    `).get(workspaceId);

    assert.equal(
        updatedWorkspace.name,
        "Updated Test Business"
    );


    // DELETE

    db.prepare(`
        DELETE FROM workspaces
        WHERE id = ?
    `).run(workspaceId);

    const deletedWorkspace = db.prepare(`
        SELECT * FROM workspaces
        WHERE id = ?
    `).get(workspaceId);

    assert.equal(deletedWorkspace, undefined);
});


// Test 2: Workspace settings and default values

test("Workspace settings defaults", (t) => {

    const db = createTestDatabase();

    t.after(() => db.close());

    const workspaceId = createWorkspace(db);

    db.prepare(`
        INSERT INTO workspace_settings (workspace_id)
        VALUES (?)
    `).run(workspaceId);

    const settings = db.prepare(`
        SELECT * FROM workspace_settings
        WHERE workspace_id = ?
    `).get(workspaceId);

    assert.equal(settings.currency, "GHS");

    assert.equal(settings.timezone, "Africa/Accra");

    assert.equal(settings.expiry_warning_days, 30);
});


// Test 3: Foreign key enforcement

test("Invalid workspace references are rejected", (t) => {

    const db = createTestDatabase();

    t.after(() => db.close());

    assert.throws(() => {

        db.prepare(`
            INSERT INTO workspace_settings (workspace_id)
            VALUES (?)
        `).run("non-existent-workspace");

    }, /FOREIGN KEY constraint failed/i);
});


// Test 4: Database transaction rollback

test("Failed transactions can be rolled back", (t) => {

    const db = createTestDatabase();

    t.after(() => db.close());

    db.exec("BEGIN");

    const workspaceId = createWorkspace(db);

    assert.throws(() => {

        db.prepare(`
            INSERT INTO workspace_settings (workspace_id)
            VALUES (?)
        `).run("invalid-workspace");

    }, /FOREIGN KEY constraint failed/i);

    db.exec("ROLLBACK");

    const workspace = db.prepare(`
        SELECT * FROM workspaces
        WHERE id = ?
    `).get(workspaceId);

    assert.equal(workspace, undefined);
});
