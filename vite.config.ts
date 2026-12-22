import react from "@vitejs/plugin-react";
import { cp } from "node:fs/promises";
import { defineConfig } from "vite";

const out = `${import.meta.dirname}/build/client`;
export default defineConfig({
  root: `${import.meta.dirname}/src/client`, publicDir: `${import.meta.dirname}/public`,
  // `base` stays at the root: Relay opens the page at /_relay/view, so its files need full paths.
  build: { outDir: out, emptyOutDir: true, target: "es2023", chunkSizeWarningLimit: 1500 },
  plugins: [react(), { name: "pdf-data", async closeBundle() { for (const d of ["cmaps", "standard_fonts", "wasm"]) await cp(`${import.meta.dirname}/node_modules/pdfjs-dist/${d}`, `${out}/pdf/${d}`, { recursive: true }); } }],
});
