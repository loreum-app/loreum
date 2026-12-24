import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    globals: true,
    root: "./",
    include: ["src/**/*.spec.ts", "src/**/*.test.ts"],
    globalSetup: ["./src/test/global-setup.ts"],
    setupFiles: ["./src/test/setup.ts"],
    testTimeout: 15000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "generated/prisma": path.resolve(__dirname, "./generated/prisma"),
      // Tests run from source. Only the Markdown thread (markdown-thread.ts)
      // is started by Node itself and needs the built packages.
      "@loreum/references": path.resolve(
        __dirname,
        "../../packages/references/src/index.ts",
      ),
      // The longer name first: the first alias that matches is used.
      "@loreum/rich-text/shared": path.resolve(
        __dirname,
        "../../packages/rich-text/src/shared.ts",
      ),
      "@loreum/rich-text": path.resolve(
        __dirname,
        "../../packages/rich-text/src/index.ts",
      ),
      "@loreum/types": path.resolve(
        __dirname,
        "../../packages/types/src/index.ts",
      ),
    },
  },
  esbuild: false,
  oxc: false,
  plugins: [
    swc.vite({
      module: { type: "es6" },
      jsc: {
        target: "es2022",
        parser: { syntax: "typescript", decorators: true },
        transform: {
          decoratorMetadata: true,
          legacyDecorator: true,
        },
      },
    }),
  ],
});
