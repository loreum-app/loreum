// Runs one API process as PM2 runs a slot, for the load test to control:
// POST /start, POST /stop (SIGINT, and SIGKILL after 60 s), POST /live?slot=,
// and POST /log for the warnings and errors that the API logged.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { fileURLToPath, URL } from "node:url";

const KILL_AFTER_MS = 60_000;
const PROBE = new URL("probe.mjs", import.meta.url).href;
const API_FOLDER = fileURLToPath(new URL("../..", import.meta.url));

let api = null;
const log = [];

function start() {
  api = spawn(
    process.execPath,
    ["--expose-gc", "--import", PROBE, "dist/src/main.js"],
    { cwd: API_FOLDER, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const stream of [api.stdout, api.stderr]) {
    stream.setEncoding("utf8").on("data", (text) => {
      for (const line of text.split("\n")) {
        if (/WARN|ERROR|Error|heap|\[(Collab|Shutdown)\]/.test(line))
          log.push(line);
      }
      if (log.length > 5_000) log.splice(0, log.length - 5_000);
    });
  }
}

function stop() {
  const stopping = api;
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const kill = setTimeout(() => stopping.kill("SIGKILL"), KILL_AFTER_MS);
    stopping.on("exit", (code, signal) => {
      clearTimeout(kill);
      resolve({ ms: Date.now() - startedAt, code, signal });
    });
    stopping.kill("SIGINT");
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://host");
  let answer = {};
  if (url.pathname === "/start") start();
  else if (url.pathname === "/stop") answer = await stop();
  else if (url.pathname === "/live") {
    writeFileSync(
      process.env.LOREUM_LIVE_SLOT_FILE,
      url.searchParams.get("slot"),
    );
  } else if (url.pathname === "/log") answer = log.splice(0);
  res.end(JSON.stringify(answer));
}).listen(9000);
