/**
 * Runs one task with Claude Code headless against the eval API and reads the
 * run's tool calls and token usage from its stream-json output.
 */
import { spawn } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";

export const MCP_SERVER_NAME = "loreum";
const TOOL_PREFIX = `mcp__${MCP_SERVER_NAME}__`;

export interface AgentRun {
  /** Every stream-json line, with the API key masked. */
  transcript: string;
  exitCode: number | null;
  timedOut: boolean;
  wallMs: number;
  /**
   * Every tool call in order: Loreum tools without the mcp__loreum__ prefix,
   * anything else with a trailing "?". Only Loreum tools are available, so
   * another name is a model slip that the client answers with an error.
   */
  toolCalls: string[];
  /** Tool results the client marked as errors, including those slips. */
  toolErrors: number;
  numTurns: number | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  outputTokens: number;
  costUsd: number | null;
  resultSubtype: string | null;
  isError: boolean;
  finalText: string;
}

interface StreamLine {
  type?: string;
  subtype?: string;
  message?: { content?: unknown };
  num_turns?: number;
  total_cost_usd?: number;
  is_error?: boolean;
  result?: string;
  modelUsage?: Record<
    string,
    {
      inputTokens?: number;
      outputTokens?: number;
      cacheReadInputTokens?: number;
      cacheCreationInputTokens?: number;
    }
  >;
}

/** cmd.exe needs quoting for the empty --tools value; no argument has a quote. */
function shellArg(arg: string): string {
  if (arg.includes('"')) throw new Error(`Argument contains a quote: ${arg}`);
  return `"${arg}"`;
}

/**
 * The environment without Claude Code session variables. When the harness
 * itself runs inside Claude Code, variables such as CLAUDE_EFFORT and
 * CLAUDE_CODE_ENTRYPOINT would otherwise change how the child session runs.
 */
function inheritedEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith("CLAUDE") && name !== "MCP_CONNECTION_NONBLOCKING",
    ),
  );
}

export async function runAgent(options: {
  apiUrl: string;
  projectSlug: string;
  apiKey: string;
  prompt: string;
  model: string;
  timeoutMs: number;
  /** Connect no MCP server, to measure the prompt without any tools. */
  withoutServer?: boolean;
}): Promise<AgentRun> {
  // An empty working directory keeps any CLAUDE.md, project settings, and
  // project memory out of the session; the MCP config sits outside it.
  const scratch = mkdtempSync(path.join(os.tmpdir(), "loreum-mcp-eval-"));
  const cwd = path.join(scratch, "work");
  const mcpConfigPath = path.join(scratch, "mcp.json");
  mkdirSync(cwd);
  writeFileSync(
    mcpConfigPath,
    JSON.stringify({
      mcpServers: options.withoutServer
        ? {}
        : {
            [MCP_SERVER_NAME]: {
              type: "http",
              url: `${options.apiUrl}/v1/mcp/${options.projectSlug}`,
              headers: { Authorization: `Bearer ${options.apiKey}` },
            },
          },
    }),
  );

  const args = [
    "-p",
    "--model",
    options.model,
    "--mcp-config",
    mcpConfigPath,
    "--strict-mcp-config",
    // No built-in tools; only the Loreum server's tools, allowed without prompts.
    "--tools",
    "",
    "--allowedTools",
    `mcp__${MCP_SERVER_NAME}`,
    "--permission-mode",
    "dontAsk",
    "--setting-sources",
    "",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--output-format",
    "stream-json",
    "--verbose",
  ];
  const windows = process.platform === "win32";
  const started = Date.now();
  const child = spawn("claude", windows ? args.map(shellArg) : args, {
    cwd,
    shell: windows,
    env: {
      ...inheritedEnv(),
      // Load every MCP tool schema up front instead of deferring them behind
      // tool search, so the token counts include the whole tool surface.
      ENABLE_TOOL_SEARCH: "false",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.end(options.prompt);

  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, options.timeoutMs);
  const exitCode = await new Promise<number | null>((resolve) =>
    child.on("close", resolve),
  );
  clearTimeout(timer);
  const wallMs = Date.now() - started;
  rmSync(scratch, { recursive: true, force: true });

  const run: AgentRun = {
    transcript: (stdout + (stderr ? `\n[stderr]\n${stderr}` : "")).replaceAll(
      options.apiKey,
      "lrm_***",
    ),
    exitCode,
    timedOut,
    wallMs,
    toolCalls: [],
    toolErrors: 0,
    numTurns: null,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 0,
    costUsd: null,
    resultSubtype: null,
    isError: true,
    finalText: "",
  };

  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim().startsWith("{")) continue;
    let event: StreamLine;
    try {
      event = JSON.parse(line) as StreamLine;
    } catch {
      continue;
    }
    const content = Array.isArray(event.message?.content)
      ? (event.message.content as {
          type?: string;
          name?: string;
          is_error?: boolean;
        }[])
      : [];
    if (event.type === "assistant") {
      for (const block of content) {
        if (block.type !== "tool_use" || !block.name) continue;
        run.toolCalls.push(
          block.name.startsWith(TOOL_PREFIX)
            ? block.name.slice(TOOL_PREFIX.length)
            : `${block.name}?`,
        );
      }
    } else if (event.type === "user") {
      run.toolErrors += content.filter(
        (b) => b.type === "tool_result" && b.is_error,
      ).length;
    } else if (event.type === "result") {
      run.numTurns = event.num_turns ?? null;
      run.costUsd = event.total_cost_usd ?? null;
      run.resultSubtype = event.subtype ?? null;
      run.isError = event.is_error ?? true;
      run.finalText = event.result ?? "";
      // modelUsage is cumulative per model. Only the agent's model counts:
      // Claude Code also makes small housekeeping calls on a smaller model.
      const usage = event.modelUsage?.[options.model];
      if (usage) {
        run.inputTokens = usage.inputTokens ?? 0;
        run.cacheReadTokens = usage.cacheReadInputTokens ?? 0;
        run.cacheCreationTokens = usage.cacheCreationInputTokens ?? 0;
        run.outputTokens = usage.outputTokens ?? 0;
      }
    }
  }
  return run;
}
