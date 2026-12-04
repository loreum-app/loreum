/**
 * Measures the MCP tool surface's size: each tool definition's length, and
 * the prompt tokens the whole surface adds, from one trivial headless run
 * with the server connected and one without it. Per-tool token figures share
 * that total out by each definition's length, so they are estimates.
 *
 *   npx tsx scripts/mcp-eval/measure.ts --api-url http://localhost:4102 \
 *     --db-name lorekeeper_evalnew_test --surface lists --api-dir .
 */
import { writeFileSync } from "fs";
import path from "path";
import { runAgent } from "./agent";
import {
  HARNESS_API_DIR,
  evalDatabaseUrl,
  parseArgs,
  readApiEnv,
  requireArg,
} from "./config";
import { createPrisma, resetDatabase, seedWorld } from "./world";

const PROMPT = "Reply with the single word OK. Don't call any tools.";

interface ListedTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean };
}

async function listTools(url: string, apiKey: string): Promise<ListedTool[]> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const text = await res.text();
  const data = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .at(-1);
  const message = JSON.parse(data ? data.slice(5) : text) as {
    result: { tools: ListedTool[] };
  };
  return message.result.tools;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiUrl = requireArg(args, "api-url");
  const surface = requireArg(args, "surface");
  const apiDir = path.resolve(args.get("api-dir") ?? HARNESS_API_DIR);
  const databaseUrl = evalDatabaseUrl(apiDir, requireArg(args, "db-name"));
  const model = args.get("model") ?? "claude-sonnet-5-5";

  const prisma = createPrisma(databaseUrl);
  try {
    await resetDatabase(prisma, databaseUrl);
    const world = await seedWorld(
      prisma,
      apiUrl,
      readApiEnv(apiDir, "JWT_SECRET"),
    );
    const tools = await listTools(
      `${apiUrl}/v1/mcp/${world.projectSlug}`,
      world.apiKey,
    );
    const run = (withoutServer: boolean) =>
      runAgent({
        apiUrl,
        projectSlug: world.projectSlug,
        apiKey: world.apiKey,
        prompt: PROMPT,
        model,
        timeoutMs: 5 * 60_000,
        withoutServer,
      });
    const promptTokens = (r: Awaited<ReturnType<typeof run>>) =>
      r.inputTokens + r.cacheReadTokens + r.cacheCreationTokens;
    const withTools = promptTokens(await run(false));
    const withoutTools = promptTokens(await run(true));
    const surfaceTokens = withTools - withoutTools;

    const sized = tools.map((tool) => ({
      name: tool.name,
      write: tool.annotations?.readOnlyHint === false,
      chars: JSON.stringify({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
      }).length,
    }));
    const totalChars = sized.reduce((n, t) => n + t.chars, 0);
    const rows = sized.map((t) => ({
      ...t,
      tokens: Math.round((surfaceTokens * t.chars) / totalChars),
    }));
    const sum = (filter: (t: (typeof rows)[0]) => boolean) =>
      rows.filter(filter).reduce((n, t) => n + t.tokens, 0);

    const lines = [
      `# Tool surface size: ${surface}`,
      "",
      `${tools.length} tools add ${surfaceTokens.toLocaleString("en-US")} prompt tokens (${model}), measured as the difference between a trivial run with the server and one without it. Write tools: ${sum((t) => t.write).toLocaleString("en-US")} tokens. Read tools: ${sum((t) => !t.write).toLocaleString("en-US")} tokens. Per-tool tokens share the total out by definition length.`,
      "",
      "| Tool | Access | Characters | Tokens (est.) |",
      "| --- | --- | --- | --- |",
      ...rows.map(
        (t) =>
          `| \`${t.name}\` | ${t.write ? "write" : "read"} | ${t.chars.toLocaleString("en-US")} | ${t.tokens.toLocaleString("en-US")} |`,
      ),
      "",
    ];
    writeFileSync(
      path.join(__dirname, "results", `${surface}-size.md`),
      lines.join("\n"),
    );
    console.log(lines.join("\n"));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
