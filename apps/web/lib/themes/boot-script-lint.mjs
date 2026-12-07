import { Linter } from "eslint";

/*
 * The inline theme boot script runs before any bundle, inside a try/catch
 * that would hide a ReferenceError. This check finds names it uses that are
 * neither its own nor the browser globals it needs, and syntax newer than
 * ES2019. boot-script.test.ts runs it on the source build of the script, and
 * scripts/check-boot-script.mjs on the script in the production HTML.
 */

const BROWSER_GLOBALS = [
  "window",
  "document",
  "location",
  "localStorage",
  "setTimeout",
  "clearTimeout",
  "encodeURIComponent",
  "decodeURIComponent",
  "JSON",
  "Object",
  "Array",
  "Math",
];

/**
 * Lints `code` as a classic ES2019 script.
 * @param {string} code
 * @returns {{ problems: string[], comments: number }} each problem's message,
 *   and how many comments the script carries.
 */
export function lintBootScript(code) {
  const linter = new Linter();
  const messages = linter.verify(code, [
    {
      languageOptions: {
        ecmaVersion: 2019,
        sourceType: "script",
        globals: Object.fromEntries(
          BROWSER_GLOBALS.map((name) => [name, "readonly"]),
        ),
      },
      rules: { "no-undef": "error" },
    },
  ]);
  // A script that fails to parse has no source code, only the parse error.
  const source = linter.getSourceCode();
  return {
    problems: messages.map(({ message }) => message),
    comments: source ? source.getAllComments().length : 0,
  };
}
