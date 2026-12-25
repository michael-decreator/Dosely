import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import {resolve} from "node:path";
export default defineConfig({plugins:[react()],build:{rollupOptions:{input:{main:resolve("index.html"),recovery:resolve("reset-password.html")}}}});
