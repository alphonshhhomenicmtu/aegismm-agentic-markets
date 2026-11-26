import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  base: "/aegismm-agentic-markets/",
  plugins: [react()],
  resolve: {
    alias: {
      "@aegismm/core": path.resolve(__dirname, "../src/browser.ts"),
    },
  },
});
