/**
 * Runs Loreum on this computer with a made-up world and three people to sign
 * in as, to try features by hand. It needs Docker and no settings:
 *
 *   node apps/api/scripts/local-demo/start.mjs          build and start
 *   node apps/api/scripts/local-demo/start.mjs --stop   stop and delete it
 *
 *   --web-port 3020      where the web app answers
 *   --api-port 3021      where the API answers; built into the web app
 *   --sign-in-port 3022  where the sign-in links answer
 *   --links-file <path>  where the sign-in links are written
 *                        (default ~/.loreum/local-demo-<web port>.html)
 *   --skip-build         use the last build, made with the same --api-port
 *
 * Postgres and Redis run in new containers that keep their data in memory, and
 * this program keeps uploaded files in memory, so everything put into the demo
 * is gone once it stops. Ctrl+C stops it too.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import console from "node:console";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { constants, homedir, setPriority, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { startStorage } from "./storage.mjs";

const repo = resolve(import.meta.dirname, "../../../..");
const api = join(repo, "apps/api");
const web = join(repo, "apps/web");

const { values: options } = parseArgs({
  options: {
    "web-port": { type: "string", default: "3020" },
    "api-port": { type: "string", default: "3021" },
    "sign-in-port": { type: "string", default: "3022" },
    "links-file": { type: "string" },
    "skip-build": { type: "boolean", default: false },
    stop: { type: "boolean", default: false },
  },
});
const webPort = Number(options["web-port"]);
const apiPort = Number(options["api-port"]);
const signInPort = Number(options["sign-in-port"]);
const linksFile = resolve(
  options["links-file"] ??
    join(homedir(), ".loreum", `local-demo-${webPort}.html`),
);
const webUrl = `http://localhost:${webPort}`;
const apiUrl = `http://localhost:${apiPort}/v1`;

// A demo is known by its web port, so two can run side by side.
const label = `loreum-local-demo=${webPort}`;
const runFolder = join(tmpdir(), `loreum-local-demo-${webPort}`);
const runningFile = join(runFolder, "running");
const stopFile = join(runFolder, "stop");
const builtForFile = join(web, ".next", "local-demo-api-url");

const servers = [];
let started = false;
let stopping = false;

function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

function removeContainers() {
  const ids = docker("ps", "-aq", "--filter", `label=${label}`);
  if (ids) docker("rm", "-fv", ...ids.split(/\s+/));
}

function stopDemo(exitCode) {
  if (stopping) return;
  stopping = true;
  for (const server of servers) server.kill();
  removeContainers();
  rmSync(linksFile, { force: true });
  rmSync(runningFile, { force: true });
  rmSync(stopFile, { force: true });
  console.log("The demo has stopped, and its data is deleted.");
  process.exit(exitCode);
}

async function answers(host, port) {
  return new Promise((done) => {
    const socket = connect({ host, port, timeout: 1000 });
    const finish = (taken) => {
      socket.destroy();
      done(taken);
    };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}

async function refuseTakenPorts() {
  for (const port of [webPort, apiPort, signInPort]) {
    if ((await answers("127.0.0.1", port)) || (await answers("::1", port))) {
      throw new Error(
        `Another program uses port ${port}. Close it, then start the demo again.`,
      );
    }
  }
}

/** Env files could point the demo at a real database, mailbox, or bucket. */
function refuseEnvFiles() {
  const names = [
    ".env",
    ".env.local",
    ".env.production",
    ".env.production.local",
  ];
  const found = [api, web]
    .flatMap((folder) => names.map((name) => join(folder, name)))
    .filter((path) => existsSync(path));
  if (found.length > 0) {
    throw new Error(
      `The demo runs only in a checkout without settings of its own. Found ${found.join(", ")}.`,
    );
  }
}

function run(command, cwd, env) {
  const result = spawnSync(command, {
    cwd,
    env,
    shell: true,
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (result.status !== 0) throw new Error(`"${command}" failed.`);
}

function build(env) {
  console.log("Building, which takes a few minutes");
  // Children inherit the priority, so other programs go first.
  setPriority(constants.priority.PRIORITY_LOW);
  run('pnpm --filter "./packages/*" build', repo, env);
  run("pnpm --filter api build", repo, env);
  run("pnpm --filter web build", repo, env);
  setPriority(constants.priority.PRIORITY_NORMAL);
  writeFileSync(builtForFile, apiUrl);
}

function start(name, args, cwd, env) {
  const log = openSync(join(runFolder, `${name}.log`), "w");
  const server = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ["ignore", log, log],
  });
  server.once("exit", (code) => {
    if (stopping) return;
    console.error(
      `The ${name} stopped with code ${code}. See ${join(runFolder, `${name}.log`)}.`,
    );
    stopDemo(1);
  });
  servers.push(server);
}

async function waitFor(what, seconds, ready) {
  for (let second = 0; second < seconds; second += 1) {
    if (existsSync(stopFile)) stopDemo(0);
    if (await ready()) return;
    await sleep(1000);
  }
  throw new Error(`${what} did not start in ${seconds} seconds.`);
}

const responds = (url) => () =>
  globalThis.fetch(url).then(
    (response) => response.ok,
    () => false,
  );

function startContainer(containerPort, ...args) {
  const id = docker(
    ...["run", "-d", "--rm", "--label", label],
    ...["-p", `127.0.0.1::${containerPort}`, ...args],
  );
  const address = docker("port", id, String(containerPort)).split("\n")[0];
  return { id, port: address.split(":").pop() };
}

async function startDemo() {
  refuseEnvFiles();
  await refuseTakenPorts();
  mkdirSync(runFolder, { recursive: true });
  rmSync(stopFile, { force: true });

  const secret = () => randomBytes(32).toString("hex");
  const env = {
    ...process.env,
    NODE_ENV: "production",
    // The web app
    NEXT_PUBLIC_API_URL: apiUrl,
    API_INTERNAL_URL: `http://127.0.0.1:${apiPort}/v1`,
    // The API
    API_PORT: String(apiPort),
    CORS_ORIGIN: webUrl,
    WEB_URL: webUrl,
    PUBLIC_API_URL: `http://localhost:${apiPort}`,
    JWT_SECRET: secret(),
    EXPORT_CURSOR_SECRET: secret(),
    COLLABORATION_ENABLED: "true",
    SECRET_SECTIONS_ENABLED: "true",
    QUESTS_ENABLED: "true",
    MAP_LAYERS_ENABLED: "true",
    CO_EDITING_ENABLED: "true",
    WORLD_RESTORE_ENABLED: "true",
    BILLING_ENABLED: "false",
    // Required, and unused: people sign in through links.
    GOOGLE_CLIENT_ID: "unused",
    GOOGLE_CLIENT_SECRET: "unused",
    GOOGLE_CALLBACK_URL: `${apiUrl}/auth/google/callback`,
    // An address without a name, so that the bucket goes in the path.
    R2_ENDPOINT: `http://127.0.0.1:${await startStorage()}`,
    R2_ACCESS_KEY_ID: "demo",
    R2_SECRET_ACCESS_KEY: "demo",
    R2_BUCKET: "demo",
  };

  if (options["skip-build"]) {
    const builtFor = existsSync(builtForFile)
      ? readFileSync(builtForFile, "utf8")
      : "nothing";
    if (builtFor !== apiUrl) {
      throw new Error(
        `The last build is for ${builtFor}, and this demo needs one for ${apiUrl}. Start it without --skip-build.`,
      );
    }
  } else {
    build(env);
  }

  started = true;
  writeFileSync(runningFile, "");
  console.log("Starting the database");
  removeContainers();
  const postgres = startContainer(
    5432,
    ...["--tmpfs", "/var/lib/postgresql", "-e", "POSTGRES_USER=loreum"],
    ...["-e", "POSTGRES_PASSWORD=loreum", "-e", "POSTGRES_DB=loreum_demo"],
    "postgres:18-alpine",
  );
  const redis = startContainer(6379, "redis:7-alpine");
  env.DATABASE_URL = `postgresql://loreum:loreum@127.0.0.1:${postgres.port}/loreum_demo`;
  env.REDIS_URL = `redis://127.0.0.1:${redis.port}`;
  // Over TCP, because the image's setup answers on its Unix socket before
  // the real server starts.
  await waitFor("Postgres", 60, () => {
    const check = ["exec", postgres.id, "pg_isready", "-h", "127.0.0.1"];
    return spawnSync("docker", check).status === 0;
  });
  run("pnpm exec prisma migrate deploy", api, env);

  console.log("Starting Loreum");
  start("api", ["dist/src/main"], api, env);
  await waitFor("The API", 120, responds(`${apiUrl}/ready`));
  start(
    "web",
    [
      "node_modules/next/dist/bin/next",
      ...["start", "-p", String(webPort), "-H", "127.0.0.1"],
    ],
    web,
    env,
  );
  await waitFor("The web app", 60, responds(`${webUrl}/auth/signin`));

  mkdirSync(dirname(linksFile), { recursive: true });
  start("people", ["--import", "tsx", "scripts/local-demo/people.ts"], api, {
    ...env,
    DEMO_LINKS_FILE: linksFile,
    DEMO_SIGN_IN_PORT: String(signInPort),
  });
  await waitFor("The sign-in page", 60, () => existsSync(linksFile));

  console.log(
    `The demo is running at ${webUrl}. To sign in, open ${linksFile}.`,
  );
  while (!existsSync(stopFile)) await sleep(1000);
  stopDemo(0);
}

if (options.stop) {
  if (existsSync(runningFile)) {
    writeFileSync(stopFile, "");
    for (let second = 0; second < 30 && existsSync(runningFile); second += 1) {
      await sleep(1000);
    }
  }
  const stopped = !existsSync(runningFile);
  // Left behind when the demo's window was closed or its process was killed.
  removeContainers();
  for (const file of [linksFile, runningFile, stopFile]) {
    rmSync(file, { force: true });
  }
  console.log(
    stopped
      ? "The demo is stopped."
      : "The demo had already ended without cleaning up. Its data is deleted now.",
  );
} else {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => (started ? stopDemo(0) : process.exit(1)));
  }
  try {
    await startDemo();
  } catch (error) {
    console.error(error.message);
    // Another demo may be running on these ports, and stays up.
    if (started) stopDemo(1);
    process.exit(1);
  }
}
