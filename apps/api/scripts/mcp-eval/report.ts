/**
 * Summarizes one or more result files as Markdown tables, per task and
 * surface and overall.
 *
 *   npx tsx scripts/mcp-eval/report.ts scripts/mcp-eval/results/main.json \
 *     scripts/mcp-eval/results/lists.json
 */
import { readFileSync } from "fs";

export interface RunRecord {
  task: string;
  surface: string;
  repeat: number;
  success: boolean;
  failures: string[];
  toolCalls: number;
  toolCallNames: string[];
  toolErrors: number;
  numTurns: number | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  outputTokens: number;
  costUsd: number | null;
  wallMs: number;
  finalText: string;
}

export interface ResultsFile {
  surface: string;
  apiUrl: string;
  model: string;
  startedAt: string;
  runs: RunRecord[];
}

const mean = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

const int = (n: number) => Math.round(n).toLocaleString("en-US");

function row(label: string, surface: string, runs: RunRecord[]): string {
  const passed = runs.filter((r) => r.success).length;
  return [
    label,
    surface,
    `${passed}/${runs.length}`,
    mean(runs.map((r) => r.toolCalls)).toFixed(1),
    mean(runs.map((r) => r.toolErrors)).toFixed(1),
    int(
      mean(
        runs.map(
          (r) => r.inputTokens + r.cacheReadTokens + r.cacheCreationTokens,
        ),
      ),
    ),
    int(mean(runs.map((r) => r.inputTokens))),
    int(mean(runs.map((r) => r.cacheReadTokens))),
    int(mean(runs.map((r) => r.cacheCreationTokens))),
    int(mean(runs.map((r) => r.outputTokens))),
    (mean(runs.map((r) => r.wallMs)) / 1000).toFixed(1),
    `$${mean(runs.map((r) => r.costUsd ?? 0)).toFixed(3)}`,
  ].join(" | ");
}

export function summarize(files: ResultsFile[]): string {
  const header =
    "| Task | Surface | Passed | Mean calls | Mean call errors | Mean total input | Mean uncached input | Mean cache read | Mean cache write | Mean output | Mean wall (s) | Mean cost |\n" +
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |";
  const tasks = [...new Set(files.flatMap((f) => f.runs.map((r) => r.task)))];
  const lines = [header];
  for (const task of tasks) {
    for (const file of files) {
      const runs = file.runs.filter((r) => r.task === task);
      if (runs.length) lines.push(`| ${row(task, file.surface, runs)} |`);
    }
  }
  for (const file of files) {
    lines.push(`| ${row("**All tasks**", file.surface, file.runs)} |`);
  }

  const failed = files.flatMap((f) => f.runs.filter((r) => !r.success));
  const notes = failed.map(
    (r) =>
      `- ${r.surface} ${r.task} #${r.repeat}: ${r.failures.join("; ") || "failed"}`,
  );
  const sources = files.map(
    (f) =>
      `- ${f.surface}: ${f.runs.length} runs against ${f.apiUrl} with ${f.model}, started ${f.startedAt}`,
  );
  return [
    "# MCP evaluation results",
    "",
    ...sources,
    "",
    "Token columns are means per run, summed over the run's requests to the agent model. Total input is uncached input plus cache reads plus cache writes. How it splits between them depends on whether an earlier run had already cached the same prompt prefix, so compare surfaces on total input. Call errors are tool results the client marked as errors.",
    "",
    ...lines,
    "",
    ...(notes.length ? ["## Failed runs", "", ...notes, ""] : []),
  ].join("\n");
}

if (require.main === module) {
  const paths = process.argv.slice(2);
  if (!paths.length) {
    console.error("Usage: report.ts <results.json> [<results.json> ...]");
    process.exit(1);
  }
  const files = paths.map(
    (p) => JSON.parse(readFileSync(p, "utf8")) as ResultsFile,
  );
  console.log(summarize(files));
}
