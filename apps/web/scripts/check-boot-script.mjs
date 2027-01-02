// Checks the theme boot script as the production build serves it in the home
// page: no free names beyond the browser globals it needs, ES2019 syntax, no
// comments, and the nonce that the page's Content-Security-Policy asks for.
// Run after `next build`; it starts the built app on a free port. The address
// of a running app as an argument checks that one instead.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { lintBootScript } from "../lib/themes/boot-script-lint.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

async function homePage(url, tries) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await globalThis.fetch(url);
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      return {
        html: await response.text(),
        policy: response.headers.get("content-security-policy") ?? "",
      };
    } catch (error) {
      if (attempt === tries) throw error;
      await sleep(500);
    }
  }
}

async function builtHomePage() {
  const port = await freePort();
  const server = spawn(
    process.execPath,
    [
      ...["node_modules/next/dist/bin/next", "start"],
      ...["-p", String(port), "-H", "127.0.0.1"],
    ],
    { cwd: web, stdio: ["ignore", "ignore", "inherit"] },
  );
  try {
    return await homePage(`http://127.0.0.1:${port}/`, 60);
  } finally {
    server.kill();
  }
}

const address = process.argv[2];
const { html, policy } = await (address
  ? homePage(address, 1)
  : builtHomePage());

// The boot script is the one inline <script> that installs the runtime. The
// same text also appears JSON-escaped in the RSC payload, which starts with
// self.__next_f and is skipped.
const bootScripts = [
  ...html.matchAll(/<script(?: nonce="([^"]*)")?>([\s\S]*?)<\/script>/g),
]
  .map(([, nonce, code]) => ({ nonce, code }))
  .filter(
    ({ code }) =>
      code.includes("window.__loreumTheme=") &&
      !code.startsWith("self.__next_f"),
  );

if (bootScripts.length !== 1) {
  console.error(
    `Expected one inline theme boot script in the home page, found ${bootScripts.length}.`,
  );
  process.exit(1);
}

const [{ nonce, code }] = bootScripts;
if (!nonce || !policy.includes(`'nonce-${nonce}'`)) {
  console.error(
    "The inline theme boot script doesn't have the nonce of the page's Content-Security-Policy, so browsers refuse to run it.",
  );
  process.exit(1);
}

const { problems, comments } = lintBootScript(code);
if (problems.length > 0 || comments > 0) {
  console.error("The inline theme boot script in the production build fails:");
  for (const problem of problems) console.error(`- ${problem}`);
  if (comments > 0) console.error(`- it carries ${comments} comments`);
  process.exit(1);
}
console.log(
  `Inline theme boot script: ${code.length} characters, its page's nonce, no free names, no comments.`,
);
