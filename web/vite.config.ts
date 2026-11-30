import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  base: "/aegismm-agentic-markets/",
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/node_modules\/(viem|ox|abitype|@noble|@scure)\//.test(id)) return "viem";
          if (id.includes("react")) return "react";
          return "vendor";
        },
      },
    },
  },
  resolve: {
    alias: {
      "@aegismm/core": path.resolve(__dirname, "../src/browser.ts"),
    },
  },
});
