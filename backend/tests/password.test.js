const test = require("node:test");
const assert = require("node:assert/strict");

const {
    validatePassword,
    hashPassword,
    verifyPassword
} = require("../utils/password");


// Test 1: Password hashing
test("Password should be hashed", async () => {

    const password = "ExamplePassword123";
    const hash = await hashPassword(password);

    assert.notEqual(hash, password);
    assert.ok(hash.startsWith("scrypt-v1$"));
});


// Test 2: Correct password
test("Correct password should be accepted", async () => {

    const password = "ExamplePassword123";
    const hash = await hashPassword(password);

    const result = await verifyPassword(password, hash);

    assert.equal(result, true);
});


// Test 3: Incorrect password
test("Incorrect password should be rejected", async () => {

    const hash = await hashPassword("ExamplePassword123");

    const result = await verifyPassword(
        "IncorrectPassword456",
        hash
    );

    assert.equal(result, false);
});


// Test 4: Unique salts
test("Identical passwords should generate different hashes", async () => {

    const password = "ExamplePassword123";

    const firstHash = await hashPassword(password);
    const secondHash = await hashPassword(password);

    assert.notEqual(firstHash, secondHash);
});


// Test 5: Short passwords
test("Short passwords should be rejected", () => {

    assert.throws(
        () => validatePassword("12345"),
        /at least 15 characters/
    );
});


// Test 6: Invalid hashes
test("Invalid password hashes should be rejected", async () => {

    const result = await verifyPassword(
        "ExamplePassword123",
        "invalid-hash"
    );

    assert.equal(result, false);
});


// Test 7: Excessively long passwords
test("Passwords exceeding 72 bytes should be rejected", () => {

    assert.throws(
        () => validatePassword("a".repeat(73)),
        /72 bytes/
    );
});