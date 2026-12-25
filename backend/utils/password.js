const {
    randomBytes,
    scrypt,
    timingSafeEqual
} = require("node:crypto");

const { promisify } = require("node:util");

const scryptAsync = promisify(scrypt);

const SALT_LENGTH = 16;
const KEY_LENGTH = 64;
const MIN_PASSWORD_LENGTH = 15;
const MAX_PASSWORD_BYTES = 72;

const SCRYPT_OPTIONS = {
    N: 2 ** 17,
    r: 8,
    p: 1,
    maxmem: 256 * 1024 * 1024
};


// ==========================================
// VALIDATE PASSWORD
// ==========================================

function validatePassword(password) {

    if (typeof password !== "string") {
        throw new Error("Password must be a string");
    }

    if ([...password].length < MIN_PASSWORD_LENGTH) {
        throw new Error(
            "Password must be at least 15 characters long"
        );
    }

    if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
        throw new Error(
            "Password must not exceed 72 bytes"
        );
    }
}


// ==========================================
// HASH PASSWORD
// ==========================================

async function hashPassword(password) {

    validatePassword(password);

    const salt = randomBytes(SALT_LENGTH);

    const derivedKey = await scryptAsync(
        password,
        salt,
        KEY_LENGTH,
        SCRYPT_OPTIONS
    );

    return [
        "scrypt-v1",
        salt.toString("hex"),
        derivedKey.toString("hex")
    ].join("$");
}


// ==========================================
// VERIFY PASSWORD
// ==========================================

async function verifyPassword(password, storedHash) {

    try {
        validatePassword(password);
    } catch {
        return false;
    }

    if (typeof storedHash !== "string") {
        return false;
    }

    const parts = storedHash.split("$");

    if (parts.length !== 3) {
        return false;
    }

    const [version, saltHex, hashHex] = parts;

    if (version !== "scrypt-v1") {
        return false;
    }

    if (!/^[a-f0-9]{32}$/i.test(saltHex)) {
        return false;
    }

    if (!/^[a-f0-9]{128}$/i.test(hashHex)) {
        return false;
    }

    const salt = Buffer.from(saltHex, "hex");

    const storedKey = Buffer.from(hashHex, "hex");

    const derivedKey = await scryptAsync(
        password,
        salt,
        KEY_LENGTH,
        SCRYPT_OPTIONS
    );

    return timingSafeEqual(storedKey, derivedKey);
}


// ==========================================
// EXPORT FUNCTIONS
// ==========================================

module.exports = {
    validatePassword,
    hashPassword,
    verifyPassword
};