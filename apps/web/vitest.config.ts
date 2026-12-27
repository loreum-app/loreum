import { fileURLToPath } from "node:url";
import path from "path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const webRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["**/*.test.{ts,tsx}"],
    exclude: ["node_modules/**", ".next/**"],
    setupFiles: ["./vitest.setup.ts"],
    // The tests are CPU-bound jsdom renders. The default of one worker per
    // logical core minus one oversubscribes SMT cores: on 6 cores and 12
    // threads, 11 workers finished in about the same wall time as 6 but ran
    // each test two to three times as slowly, which pushed the slowest past 5 s.
    maxWorkers: "50%",
    server: {
      deps: {
        // Yjs and ProseMirror work only as one copy. Node would load a second one for the
        // packages that vitest leaves to it.
        inline: [/hocuspocus/, /tiptap/, /prosemirror/, /yjs/, /y-protocols/],
      },
    },
    deps: {
      optimizer: {
        client: {
          enabled: true,
          // react-day-picker loads every date-fns locale, over 700 files, in
          // each test file that renders a date field. Bundled once, it loads
          // as one file.
          include: ["react-day-picker", "date-fns"],
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(webRoot, "./"),
      // Tests run from source so CI needs no package build step.
      "@loreum/references": path.resolve(
        webRoot,
        "../../packages/references/src/index.ts",
      ),
      "@loreum/rich-text/section-markers": path.resolve(
        webRoot,
        "../../packages/rich-text/src/section-markers.ts",
      ),
      "@loreum/rich-text/shared": path.resolve(
        webRoot,
        "../../packages/rich-text/src/shared.ts",
      ),
      "@loreum/rich-text": path.resolve(
        webRoot,
        "../../packages/rich-text/src/index.ts",
      ),
      "@loreum/types": path.resolve(
        webRoot,
        "../../packages/types/src/index.ts",
      ),
    },
  },
});
