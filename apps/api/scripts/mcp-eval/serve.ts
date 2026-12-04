/**
 * Starts one API build for the evaluation, on its own port and eval database.
 *
 *   npx tsx scripts/mcp-eval/serve.ts --api-dir <apps/api of a worktree> \
 *     --port 4101 --db-name lorekeeper_evalmain_test [--no-build]
 *
 * Creates the database if it is missing, applies that worktree's migrations
 * with `prisma migrate deploy`, builds the API and the workspace packages it
 * imports, and runs it in the foreground with rate limiting off (the seed
 * sends many requests per second). Stop it with Ctrl+C.
 */
import { spawn, spawnSync } from "child_process";
import path from "path";
import { Client } from "pg";
import { evalDatabaseUrl, maskUrl, parseArgs, requireArg } from "./config";

async function ensureDatabase(databaseUrl: string, dbName: string) {
  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = "/postgres";
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    const existing = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName],
    );
    if (existing.rowCount === 0) {
      // dbName passed assertEvalDatabaseName, so it is a plain identifier.
      await client.query(`CREATE DATABASE "${dbName}"`);
      console.log(`Created database ${dbName}`);
    }
  } finally {
    await client.end();
  }
}

function run(command: string, cwd: string, env: NodeJS.ProcessEnv) {
  console.log(`> ${command}  (in ${cwd})`);
  const result = spawnSync(command, {
    cwd,
    env,
    shell: true,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`"${command}" exited with ${result.status}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiDir = path.resolve(requireArg(args, "api-dir"));
  const port = requireArg(args, "port");
  const dbName = requireArg(args, "db-name");
  const databaseUrl = evalDatabaseUrl(apiDir, dbName);
  console.log(
    `API ${apiDir} on port ${port}, database ${maskUrl(databaseUrl)}`,
  );

  await ensureDatabase(databaseUrl, dbName);
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    API_PORT: port,
    THROTTLE_DISABLED: "true",
  };
  run("npx prisma migrate deploy", apiDir, env);
  if (args.get("no-build") !== "true") {
    // The API imports workspace packages from their dist folders.
    run('pnpm --filter "api^..." run build', apiDir, env);
    run("npx nest build", apiDir, env);
  }

  const server = spawn(process.execPath, ["dist/src/main"], {
    cwd: apiDir,
    env,
    stdio: "inherit",
  });
  const stop = () => server.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  server.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
