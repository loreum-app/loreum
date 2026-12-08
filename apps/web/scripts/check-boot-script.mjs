// Checks the theme boot script as the production build inlines it in the
// prerendered home page: no free names beyond the browser globals it needs,
// ES2019 syntax, and no comments. Run after `next build`. An HTML file path
// argument checks that file instead.
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { lintBootScript } from "../lib/themes/boot-script-lint.mjs";

const htmlPath =
  process.argv[2] ??
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../.next/server/app/index.html",
  );

let html;
try {
  html = readFileSync(htmlPath, "utf8");
} catch (error) {
  console.error(`Can't read ${htmlPath}; run next build first.`);
  throw error;
}

// The boot script is the one inline <script> that installs the runtime. The
// same text also appears JSON-escaped in the RSC payload, which starts with
// self.__next_f and is skipped.
const bootScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map((match) => match[1])
  .filter(
    (code) =>
      code.includes("window.__loreumTheme=") &&
      !code.startsWith("self.__next_f"),
  );

if (bootScripts.length !== 1) {
  console.error(
    `Expected one inline theme boot script in ${htmlPath}, found ${bootScripts.length}.`,
  );
  process.exit(1);
}

const { problems, comments } = lintBootScript(bootScripts[0]);
if (problems.length > 0 || comments > 0) {
  console.error("The inline theme boot script in the production build fails:");
  for (const problem of problems) console.error(`- ${problem}`);
  if (comments > 0) console.error(`- it carries ${comments} comments`);
  process.exit(1);
}
console.log(
  `Inline theme boot script: ${bootScripts[0].length} characters, no free names, no comments.`,
);
