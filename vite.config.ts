import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

// Relative base, so the build works from any folder on any static host.
export default defineConfig({
  base: "./",
  plugins: [preact()],
  test: { testTimeout: 120_000, include: ["tests/**/*.test.ts"] },
});
