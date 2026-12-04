/**
 * Runs the evaluation tasks against one running API and records the results.
 *
 *   npx tsx scripts/mcp-eval/run.ts --api-url http://localhost:4101 \
 *     --db-name lorekeeper_evalmain_test --surface main \
 *     --api-dir ../../../loreum-wt-mcp-eval-main/apps/api \
 *     [--repeats 3] [--tasks id,id] [--model claude-sonnet-5-5] [--no-agent]
 *
 * For each run it empties the eval database, seeds The Saltmarch through the
 * API, runs the task with Claude Code headless, and checks the database.
 * Writes results/<surface>.json and results/<surface>.md, and each run's
 * stream-json transcript under results/transcripts/<surface>/. --no-agent
 * skips Claude Code and checks the untouched seed, which every task must fail
 * without reporting an unexpected change.
 */
import { mkdirSync, writeFileSync } from "fs";
import path from "path";
import { AgentRun, runAgent } from "./agent";
import {
  HARNESS_API_DIR,
  evalDatabaseUrl,
  maskUrl,
  parseArgs,
  readApiEnv,
  requireArg,
} from "./config";
import { ResultsFile, summarize } from "./report";
import { describeChange, diffSnapshots, takeSnapshot } from "./snapshot";
import { HARD_TASKS } from "./hard-tasks";
import { PROMPT_SUFFIX, TASKS as BASIC_TASKS } from "./tasks";

const TASKS = [...BASIC_TASKS, ...HARD_TASKS];
import { createPrisma, resetDatabase, seedWorld } from "./world";

const RESULTS_DIR = path.join(__dirname, "results");

/** A stand-in for --no-agent runs: no calls, no usage, a clean finish. */
function skippedAgent(): AgentRun {
  return {
    transcript: "",
    exitCode: 0,
    timedOut: false,
    wallMs: 0,
    toolCalls: [],
    toolErrors: 0,
    numTurns: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    resultSubtype: "skipped",
    isError: false,
    finalText: "",
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiUrl = requireArg(args, "api-url").replace(/\/$/, "");
  const surface = requireArg(args, "surface");
  if (!/^[\w.-]+$/.test(surface))
    throw new Error("--surface must be a plain label");
  const apiDir = path.resolve(args.get("api-dir") ?? HARNESS_API_DIR);
  const databaseUrl = evalDatabaseUrl(apiDir, requireArg(args, "db-name"));
  const jwtSecret = readApiEnv(apiDir, "JWT_SECRET");
  const repeats = Number(args.get("repeats") ?? "3");
  const model = args.get("model") ?? "claude-sonnet-5-5";
  const timeoutMs = Number(args.get("timeout-minutes") ?? "10") * 60_000;
  const noAgent = args.get("no-agent") === "true";
  const only = args.get("tasks")?.split(",");
  const tasks = only ? TASKS.filter((t) => only.includes(t.id)) : TASKS;
  if (only && tasks.length !== only.length) {
    throw new Error(
      `Unknown task in --tasks; known: ${TASKS.map((t) => t.id).join(", ")}`,
    );
  }

  console.log(
    `Surface ${surface}: ${tasks.length} tasks x ${repeats} against ${apiUrl}, database ${maskUrl(databaseUrl)}`,
  );
  const transcriptDir = path.join(RESULTS_DIR, "transcripts", surface);
  mkdirSync(transcriptDir, { recursive: true });
  const results: ResultsFile = {
    surface,
    apiUrl,
    model,
    startedAt: new Date().toISOString(),
    runs: [],
  };
  const save = () => {
    writeFileSync(
      path.join(RESULTS_DIR, `${surface}.json`),
      JSON.stringify(results, null, 2),
    );
    writeFileSync(
      path.join(RESULTS_DIR, `${surface}.md`),
      summarize([results]),
    );
  };

  const prisma = createPrisma(databaseUrl);
  try {
    // Repeats are the outer loop so slow periods of the model API spread
    // across tasks instead of landing on one.
    for (let repeat = 1; repeat <= repeats; repeat++) {
      for (const task of tasks) {
        await resetDatabase(prisma, databaseUrl);
        const world = await seedWorld(prisma, apiUrl, jwtSecret);
        const setup = (await task.setup?.(world)) ?? {};
        const before = await takeSnapshot(prisma, world.projectId);

        const agent = noAgent
          ? skippedAgent()
          : await runAgent({
              apiUrl,
              projectSlug: world.projectSlug,
              apiKey: world.apiKey,
              prompt: task.prompt + PROMPT_SUFFIX,
              model,
              timeoutMs,
            });
        writeFileSync(
          path.join(transcriptDir, `${task.id}-${repeat}.jsonl`),
          agent.transcript,
        );

        const after = await takeSnapshot(prisma, world.projectId);
        const changes = diffSnapshots(before, after);
        const failures = [
          ...(agent.timedOut ? ["the agent timed out"] : []),
          ...(agent.isError
            ? [
                `the agent run ended with ${agent.resultSubtype ?? `exit code ${agent.exitCode}`}`,
              ]
            : []),
          ...task.check({ world, after, changes, setup }),
        ];
        results.runs.push({
          task: task.id,
          surface,
          repeat,
          success: failures.length === 0,
          failures,
          toolCalls: agent.toolCalls.length,
          toolCallNames: agent.toolCalls,
          toolErrors: agent.toolErrors,
          numTurns: agent.numTurns,
          inputTokens: agent.inputTokens,
          cacheReadTokens: agent.cacheReadTokens,
          cacheCreationTokens: agent.cacheCreationTokens,
          outputTokens: agent.outputTokens,
          costUsd: agent.costUsd,
          wallMs: agent.wallMs,
          finalText: agent.finalText.slice(0, 2000),
        });
        save();
        console.log(
          `${failures.length ? "FAIL" : "pass"} ${task.id} #${repeat}: ${agent.toolCalls.length} calls (${agent.toolCalls.join(", ")}), ` +
            `${(agent.wallMs / 1000).toFixed(0)}s` +
            (failures.length ? `\n  ${failures.join("\n  ")}` : "") +
            (failures.length && changes.length
              ? `\n  changes: ${changes.map(describeChange).join("; ")}`
              : ""),
        );
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  console.log(`\n${summarize([results])}`);
}

main().catch((err: Error) => {
  console.error(err.stack ?? err.message);
  process.exit(1);
});
