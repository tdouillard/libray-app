import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { browserValues, supabaseDefine } from "./supabaseEnv";
import { hubAssets } from "./hubAssets";

// Served at the root of its custom domain (library.tdouillard.fr), so no sub-path, locally or on Pages.
const pagesBase = "/";

export default defineConfig(({ mode }) => ({
  base: pagesBase,
  define: supabaseDefine(mode),
  plugins: [react(), hubAssets(browserValues(mode))],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    globals: true,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**"],
    },
  },
}));
