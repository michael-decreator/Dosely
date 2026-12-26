const path = require("node:path");
const tenant = require("./services/tenantStore");
module.exports = tenant.enabled() ? tenant.database : require("./services/sqliteStore").openDatabase(path.join(__dirname,"data","dosely.sqlite"));
