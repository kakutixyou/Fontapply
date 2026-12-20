import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    // Prefer the current TypeScript API over the legacy electronAPI.js.
    extensions: [".ts", ".tsx", ".mjs", ".js", ".jsx", ".json"],
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  server: { port: 5173, strictPort: true },
});
