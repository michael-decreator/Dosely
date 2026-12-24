
const express = require("express");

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

app.listen(PORT, "127.0.0.1", () => {
    console.log(`Dosely server running on port ${PORT}`);
});
