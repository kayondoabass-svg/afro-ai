import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Workspace-generated hooks must use the same context as test providers.
    dedupe: ["react", "react-dom", "@tanstack/react-query"],
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./client/src/__tests__/setup.ts"],
    include: [
      "client/src/**/*.test.{ts,tsx}",
      "server/**/*.test.ts",
      "scripts/**/*.test.ts",
      "artifacts/api-server/src/__tests__/cf-bridge-availability.test.ts",
    ],
    css: false,
    // CI runners are far slower than local dev; give heavy component
    // tests (60 page renders across 15 locales) room before timing out.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
