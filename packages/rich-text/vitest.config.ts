import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
    maxWorkers: "50%",
  },
  resolve: {
    alias: {
      // Tests run from source so CI needs no package build step.
      "@loreum/references": path.resolve(
        __dirname,
        "../references/src/index.ts",
      ),
    },
  },
});
