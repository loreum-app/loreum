import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The ESLint rule only warns (the shared config applies eslint-plugin-only-warn
// and lint tolerates a warning budget) and sees only direct imports, so this
// test is what enforces the galaxy's loading boundaries in CI. It follows
// static imports from file to file: a page that imports a module which
// imports Three.js pays for Three.js as surely as one that imports it itself.
// Dynamic import() calls and `import type` are boundaries the bundler doesn't
// cross into the importing chunk, so the walk doesn't follow them.

const webRoot = path.resolve(__dirname, "../..");
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".next"]);
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST_FILE = /\.test\.[jt]sx?$/;
const RESOLVED_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

const STATIC_IMPORT_PATTERNS = [
  // import x from "y", import { a, type b } from "y", export { a } from "y";
  // `import type` and `export type` are erased, so they don't count.
  /(?:^|[;\n])\s*(?:import|export)\s+(?!type[\s{])[^'"`;]*?\bfrom\s*["']([^"']+)["']/g,
  /(?:^|[;\n])\s*import\s+["']([^"']+)["']/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
];
const DYNAMIC_IMPORT_PATTERN =
  /\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*["'`]([^"'`]+)["'`]\s*\)/g;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFiles(fullPath);
    }
    return SOURCE_FILE.test(entry.name) ? [fullPath] : [];
  });
}

function matches(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].flatMap((m) =>
    m[1] === undefined ? [] : [m[1]],
  );
}

/** The modules a source file pulls into its own chunk. */
function staticImports(source: string): string[] {
  return STATIC_IMPORT_PATTERNS.flatMap((pattern) => matches(source, pattern));
}

function dynamicImports(source: string): string[] {
  return matches(source, DYNAMIC_IMPORT_PATTERN);
}

const relativeTo = (file: string) =>
  path.relative(webRoot, file).split(path.sep).join("/");

/**
 * The app file a specifier names, as a path relative to the web app, or the
 * specifier itself for a package.
 */
function resolve(specifier: string, fromFile: string): string {
  let base: string;
  if (specifier.startsWith("@/")) base = path.join(webRoot, specifier.slice(2));
  else if (specifier.startsWith(".")) {
    base = path.resolve(path.dirname(fromFile), specifier);
  } else return specifier;
  const candidates = [
    base,
    ...RESOLVED_EXTENSIONS.map((extension) => base + extension),
    ...RESOLVED_EXTENSIONS.map((extension) =>
      path.join(base, `index${extension}`),
    ),
  ];
  const found = candidates.find(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
  );
  return found ? relativeTo(found) : relativeTo(base);
}

interface ImportGraph {
  /** Each app file's static imports: app files and package specifiers. */
  imports: Map<string, string[]>;
}

function buildGraph(): ImportGraph {
  const imports = new Map<string, string[]>();
  for (const file of sourceFiles(webRoot)) {
    const source = readFileSync(file, "utf8");
    imports.set(
      relativeTo(file),
      staticImports(source).map((specifier) => resolve(specifier, file)),
    );
  }
  return { imports };
}

/**
 * The non-test app files that reach a forbidden module through static
 * imports, each with the chain that gets there.
 */
function reachers(
  graph: ImportGraph,
  isForbidden: (module: string) => boolean,
): Map<string, string[]> {
  const chains = new Map<string, string[] | null>();
  const chainFrom = (file: string, visiting: Set<string>): string[] | null => {
    const known = chains.get(file);
    if (known !== undefined) return known;
    if (visiting.has(file)) return null;
    visiting.add(file);
    let chain: string[] | null = null;
    for (const target of graph.imports.get(file) ?? []) {
      if (isForbidden(target)) {
        chain = [file, target];
        break;
      }
      const next = graph.imports.has(target)
        ? chainFrom(target, visiting)
        : null;
      if (next) {
        chain = [file, ...next];
        break;
      }
    }
    visiting.delete(file);
    chains.set(file, chain);
    return chain;
  };
  const found = new Map<string, string[]>();
  for (const file of graph.imports.keys()) {
    if (TEST_FILE.test(file)) continue;
    const chain = chainFrom(file, new Set());
    if (chain) found.set(file, chain);
  }
  return found;
}

function violations(
  graph: ImportGraph,
  isForbidden: (module: string) => boolean,
  isAllowedFile: (file: string) => boolean,
): string[] {
  return [...reachers(graph, isForbidden)]
    .filter(([file]) => !isAllowedFile(file))
    .map(([, chain]) => chain.join(" -> "));
}

const isThreePackage = (module: string) =>
  module === "three" ||
  module.startsWith("three/") ||
  module.startsWith("@react-three/");

const STAGE = "components/galaxy/galaxy-stage.tsx";
const SCENE = "components/galaxy/scene/";

describe("staticImports", () => {
  it.each([
    ['import x from "three";', ["three"]],
    ['export { y } from "three/examples/jsm/x";', ["three/examples/jsm/x"]],
    ['import { a, type B } from "./mixed";', ["./mixed"]],
    ['import "@react-three/fiber";', ["@react-three/fiber"]],
    ['const t = require("three");', ["three"]],
    ['import {\n  a,\n  b,\n} from "./multi-line";', ["./multi-line"]],
  ])("finds the static import in %s", (source, expected) => {
    expect(staticImports(source)).toEqual(expected);
  });

  it.each([
    ['import type { A } from "./types";'],
    ['export type { A } from "./types";'],
    ['const m = await import("three");'],
    ['import(/* webpackChunkName: "galaxy" */ "three")'],
  ])("leaves out %s, which adds nothing to the chunk", (source) => {
    expect(staticImports(source)).toEqual([]);
  });
});

describe("galaxy import boundary", () => {
  const graph = buildGraph();

  it("reaches Three.js only from inside components/galaxy/scene", () => {
    expect(
      violations(graph, isThreePackage, (file) => file.startsWith(SCENE)),
    ).toEqual([]);
  });

  it("reaches d3-force-3d only from the force layout and its worker", () => {
    expect(
      violations(
        graph,
        (module) => module === "d3-force-3d",
        (file) =>
          file === "lib/galaxy/force-layout.ts" ||
          file === "lib/galaxy/layout.worker.ts",
      ),
    ).toEqual([]);
  });

  it("loads the map's interface only through a dynamic import", () => {
    expect(
      violations(
        graph,
        (module) => module === STAGE,
        () => false,
      ),
    ).toEqual([]);
    const loaders = [...graph.imports.keys()].filter(
      (file) =>
        !TEST_FILE.test(file) &&
        dynamicImports(readFileSync(path.join(webRoot, file), "utf8")).some(
          (specifier) => resolve(specifier, path.join(webRoot, file)) === STAGE,
        ),
    );
    expect(loaders).toEqual(["components/galaxy/galaxy-view.tsx"]);
  });
});
