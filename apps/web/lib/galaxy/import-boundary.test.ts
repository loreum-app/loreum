import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The ESLint rule only warns (the shared config applies eslint-plugin-only-warn
// and lint tolerates a warning budget), so this test is what enforces the
// Three.js import boundary in CI.

const webRoot = path.resolve(__dirname, "../..");
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".next"]);
const SELF = "lib/galaxy/import-boundary.test.ts";

const IMPORT_PATTERNS = [
  /\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*["'`]([^"'`]+)["'`]\s*\)/g,
  /\bimport\s+["']([^"']+)["']/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFiles(fullPath);
    }
    return /\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name) ? [fullPath] : [];
  });
}

function importSpecifiers(source: string): string[] {
  return IMPORT_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)].flatMap((m) =>
      m[1] === undefined ? [] : [m[1]],
    ),
  );
}

const isThreePackage = (specifier: string) =>
  specifier === "three" ||
  specifier.startsWith("three/") ||
  specifier.startsWith("@react-three/");

function violations(
  isForbidden: (specifier: string) => boolean,
  isAllowedFile: (relativePath: string) => boolean,
): string[] {
  return sourceFiles(webRoot).flatMap((file) => {
    const relativePath = path.relative(webRoot, file).split(path.sep).join("/");
    if (relativePath === SELF || isAllowedFile(relativePath)) return [];
    return importSpecifiers(readFileSync(file, "utf8"))
      .filter(isForbidden)
      .map((specifier) => `${relativePath} imports "${specifier}"`);
  });
}

describe("importSpecifiers", () => {
  it.each([
    ['import x from "three";', ["three"]],
    ['export { y } from "three/examples/jsm/x";', ["three/examples/jsm/x"]],
    ['const m = await import("three");', ["three"]],
    ['import(/* webpackChunkName: "galaxy" */ "three")', ["three"]],
    ["import(`three`)", ["three"]],
    ['import "@react-three/fiber";', ["@react-three/fiber"]],
    ['const t = require("three");', ["three"]],
  ])("finds the specifier in %s", (source, expected) => {
    expect(importSpecifiers(source)).toEqual(expected);
  });
});

describe("galaxy import boundary", () => {
  it("imports Three.js packages only inside components/galaxy/scene", () => {
    expect(
      violations(isThreePackage, (file) =>
        file.startsWith("components/galaxy/scene/"),
      ),
    ).toEqual([]);
  });

  it("imports d3-force-3d only in lib/galaxy/layout.ts", () => {
    expect(
      violations(
        (specifier) => specifier === "d3-force-3d",
        (file) => file === "lib/galaxy/layout.ts",
      ),
    ).toEqual([]);
  });
});
