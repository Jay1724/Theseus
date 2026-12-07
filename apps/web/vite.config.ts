import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves the demo from /<repo>/; local and server builds use /.
  base: process.env.VITE_BASE ?? "/",
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:4310" } },
  build: { outDir: "dist", emptyOutDir: true },
});
