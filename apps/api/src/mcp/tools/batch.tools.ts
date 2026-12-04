import { BadRequestException, Logger } from "@nestjs/common";
import { z } from "zod";
import { AuditLedgerService } from "../../audit/audit-ledger.service";
import { auditContextFromMcp } from "../../audit/audit.types";
import { McpAuthContext } from "../../oauth/oauth.types";
import {
  BatchableTool,
  ToolRegistrar,
  errorResult,
  isToolResult,
  slim,
  toolErrorMessage,
} from "../tool-utils";

export const BATCH_MAX_OPERATIONS = 100;

/** A failed operation; the batch's transaction rolls back when it's thrown. */
class OperationFailed extends Error {
  constructor(
    readonly index: number,
    readonly tool: string,
    readonly reason: string,
  ) {
    super(reason);
  }
}

function asSentence(text: string): string {
  return /[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
}

/**
 * What a later operation's `{"$ref": "<index>.<path>"}` reads: the operation's
 * result as the client sees it (JSON, without null fields), or its text for
 * tools that answer in text, such as deletes.
 */
function referenceable(data: unknown): unknown {
  if (isToolResult(data)) return data.content.map((c) => c.text).join("\n");
  return JSON.parse(JSON.stringify(slim(data)) ?? "null");
}

/**
 * Replaces every `{"$ref": "<index>.<path>"}` in an operation's arguments
 * with the value at that path in an earlier operation's result, e.g.
 * "0.slug" or "2.chapters.0.id". Anything else is copied as it is.
 */
export function resolveReferences(
  value: unknown,
  earlier: readonly unknown[],
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveReferences(item, earlier));
  }
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value);
  if (entries.length === 1 && entries[0]![0] === "$ref") {
    return lookUp(entries[0]![1], earlier);
  }
  return Object.fromEntries(
    entries.map(([key, item]) => [key, resolveReferences(item, earlier)]),
  );
}

function lookUp(ref: unknown, earlier: readonly unknown[]): unknown {
  if (typeof ref !== "string" || !/^\d+(\.[^.]+)*$/.test(ref)) {
    throw new BadRequestException(
      `A $ref must be a string such as "0.slug": an earlier operation's index, then a path into its result.`,
    );
  }
  const [index, ...path] = ref.split(".");
  const position = Number(index);
  if (position >= earlier.length) {
    throw new BadRequestException(
      `$ref "${ref}" points at operation ${position}, but only operations before this one (0 to ${earlier.length - 1}) can be referenced.`,
    );
  }
  let current: unknown = earlier[position];
  for (const [depth, key] of path.entries()) {
    // Own properties only, so a path such as "0.constructor" matches nothing
    // rather than reaching into Object.prototype.
    const next =
      typeof current === "object" &&
      current !== null &&
      Object.hasOwn(current, key)
        ? (current as Record<string, unknown>)[key]
        : undefined;
    if (next === undefined) {
      const at = [index, ...path.slice(0, depth)].join(".");
      throw new BadRequestException(
        `$ref "${ref}" doesn't match anything: the result at "${at}" has no "${key}".`,
      );
    }
    current = next;
  }
  return current;
}

/**
 * The `batch` tool: runs several write tools as one change. Register it after
 * every other tool, since it runs only tools registered before it.
 */
export function registerBatchTool(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  ledger: AuditLedgerService,
  logger: Logger,
) {
  if (!reg.canWrite) return;
  const tools = reg.batchableToolNames;

  reg.tool(
    "batch",
    {
      title: "Run several changes at once",
      description: `Run up to ${BATCH_MAX_OPERATIONS} write tool calls in order as one change: either every operation succeeds and all of them are saved, or one fails and nothing is saved. Each operation is {tool, args}, with args exactly as that tool takes them. A later operation can use a value from an earlier one's result: put {"$ref": "<index>.<path>"} where the value goes, e.g. {"$ref": "0.slug"} for the slug of the entity operation 0 created, or {"$ref": "1.id"}. Indexes start at 0. The whole batch is one entry in the world's history, so undo_change with the returned historyEntryId undoes all of it. Returns each operation's result in order. On failure the error names the operation's index and tool. Batchable tools: ${tools.join(", ")}. upload_image and undo_change can't run in a batch.`,
      access: "write",
      batchable: false,
      input: z.object({
        operations: z
          .array(
            z.object({
              tool: z.string().min(1).max(64).describe("A write tool's name"),
              args: z
                .record(z.string(), z.unknown())
                .default({})
                .describe("The tool's arguments; may contain $ref values"),
            }),
          )
          .min(1)
          .max(BATCH_MAX_OPERATIONS),
      }),
    },
    async ({ operations }) => {
      const plan: BatchableTool[] = [];
      try {
        for (const [index, operation] of operations.entries()) {
          const tool = reg.batchableTool(operation.tool);
          if ("refusal" in tool) {
            throw new OperationFailed(index, operation.tool, tool.refusal);
          }
          plan.push(tool);
        }

        const { result: outputs, historyEntryId } = await ledger.batch(
          ctx.projectId,
          auditContextFromMcp(ctx),
          async () => {
            const done: { data: unknown; visible: unknown }[] = [];
            for (const [index, operation] of operations.entries()) {
              try {
                const args = resolveReferences(
                  operation.args,
                  done.map((d) => d.visible),
                );
                const parsed = plan[index]!.input.safeParse(args);
                if (!parsed.success) {
                  throw new BadRequestException(z.prettifyError(parsed.error));
                }
                const data = await plan[index]!.run(parsed.data);
                done.push({ data, visible: referenceable(data) });
              } catch (err) {
                throw new OperationFailed(
                  index,
                  operation.tool,
                  toolErrorMessage(err, logger),
                );
              }
            }
            return done;
          },
        );

        // Committed: add each result's reference report, as its tool would.
        const results = [];
        for (const [index, output] of outputs.entries()) {
          const finished = await plan[index]!.finish(output.data);
          results.push({
            tool: operations[index]!.tool,
            result: isToolResult(finished) ? referenceable(finished) : finished,
          });
        }
        return { historyEntryId, results };
      } catch (err) {
        if (!(err instanceof OperationFailed)) throw err;
        return errorResult({
          error: `Operation ${err.index} (${err.tool}) failed: ${asSentence(err.reason)} Nothing was saved.`,
          failedOperation: { index: err.index, tool: err.tool },
        });
      }
    },
  );
}
