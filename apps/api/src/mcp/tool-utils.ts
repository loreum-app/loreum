import { HttpException, Logger } from "@nestjs/common";
import type { McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import { McpAuthContext } from "../oauth/oauth.types";
import {
  isRetryableConflict,
  WORLD_BUSY_MESSAGE,
} from "../common/database-conflicts";
import type { ReferencesService } from "../references/references.service";
import type { SourceModel, TargetModel } from "../references/reference-index";
import {
  isPrefixSafeTypeName,
  isReferenceSafeName,
  PREFIX_SAFE_TYPE_NAME_MESSAGE,
  referenceSafeNameMessage,
} from "../references/name-rules";

const REFERENCE_SYNTAX =
  " Text fields can link to other records by name: [[Ilsa Vane]], [[Ilsa Vane|shown text]], or [[Location:Saltmere]] with a type prefix (Character, Location, Organization, Item, a custom type name, Lore, or Event) when a name is shared. The response's `references` lists links that resolved, that match nothing, and that match more than one record, so you can fix the text.";

const LINKED_FROM_NOTE =
  " `linkedFrom` lists records whose text links here with [[...]].";

export interface ToolResult {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/**
 * Brand for results a handler has already shaped. Domain objects such as lore
 * articles and scenes have their own `content` field, so duck-typing on the
 * MCP result shape would misfire; the brand is unambiguous.
 */
const TOOL_RESULT = Symbol("loreum.toolResult");
type BrandedToolResult = ToolResult & { [TOOL_RESULT]: true };

function brand(result: ToolResult): BrandedToolResult {
  return Object.assign(result, { [TOOL_RESULT]: true as const });
}

export function isToolResult(value: unknown): value is ToolResult {
  return typeof value === "object" && value !== null && TOOL_RESULT in value;
}

/** Keys that are noise for a language model and get stripped from every response. */
const NOISE_KEYS = new Set([
  "projectId",
  "searchVector",
  "createdAt",
  "updatedAt",
]);

/**
 * Recursively drop internal/noisy fields so tool output is compact and
 * high-signal. Ids are kept because several write tools take them as input.
 */
export function slim<T>(value: T): T {
  if (Array.isArray(value)) return value.map(slim) as unknown as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (NOISE_KEYS.has(k)) continue;
      if (v === null || v === undefined) continue;
      out[k] = slim(v);
    }
    return out as T;
  }
  return value;
}

export function jsonResult(data: unknown): ToolResult {
  return brand({
    content: [{ type: "text", text: JSON.stringify(slim(data), null, 2) }],
  });
}

export function textResult(text: string): ToolResult {
  return brand({ content: [{ type: "text", text }] });
}

/**
 * Result with both `structuredContent` and the same JSON as text. ChatGPT's
 * connector tools (`search` / `fetch`) require this exact pairing.
 */
export function structuredResult(data: Record<string, unknown>): ToolResult {
  return brand({
    content: [{ type: "text", text: JSON.stringify(data) }],
    structuredContent: data,
  });
}

/**
 * Map a thrown error to a clean tool error. Domain errors (Nest HttpException:
 * not found, forbidden, validation) surface their message so the model can
 * self-correct, and a lock timeout or deadlock says to try again; anything
 * else is logged and replaced with a generic message so internals never leak
 * to the client.
 */
export function toToolError(err: unknown, logger: Logger): ToolResult {
  return errorResult({ error: toolErrorMessage(err, logger) });
}

/** A tool error result carrying `data` as its JSON payload. */
export function errorResult(data: Record<string, unknown>): ToolResult {
  return brand({
    content: [{ type: "text", text: JSON.stringify(data) }],
    isError: true,
  });
}

/** The message a client sees for a thrown error (see toToolError). */
export function toolErrorMessage(err: unknown, logger: Logger): string {
  let message = "Something went wrong while processing this request.";
  if (err instanceof HttpException) {
    const response = err.getResponse();
    const raw =
      typeof response === "string"
        ? response
        : ((response as { message?: string | string[] })?.message ??
          err.message);
    message = Array.isArray(raw) ? raw.join("; ") : raw;
  } else if (isRetryableConflict(err)) {
    logger.warn("MCP tool rolled back by a concurrent change");
    message = WORLD_BUSY_MESSAGE;
  } else {
    logger.error(
      "Unhandled MCP tool error",
      err instanceof Error ? err.stack : String(err),
    );
  }
  return message;
}

export interface ToolOptions<S extends z.ZodObject<z.ZodRawShape>> {
  title: string;
  description: string;
  /** Write tools are only registered for READ_WRITE credentials. */
  access: "read" | "write";
  /** Marks tools that delete or overwrite data (shown to users by clients). */
  destructive?: boolean;
  idempotent?: boolean;
  /** The tool reaches outside this world, such as fetching a URL. */
  openWorld?: boolean;
  input: S;
  /** The tool writes text of this kind; its result gets a `references` report. */
  references?: SourceModel;
  /** The tool reads a record of this kind; its result gets `linkedFrom`. */
  linkedFrom?: TargetModel;
  /**
   * Write tools can run inside `batch` unless this is false. Set it for a
   * tool that does work outside the database (it couldn't be rolled back
   * with the batch) or that manages history itself.
   */
  batchable?: boolean;
}

/** A write tool the batch tool can run (see ToolRegistrar.batchableTool). */
export interface BatchableTool {
  input: z.ZodObject<z.ZodRawShape>;
  run: (args: Record<string, unknown>) => Promise<unknown>;
  /** Adds the reference report the tool's own call would add. */
  finish: (data: unknown) => Promise<unknown>;
}

/**
 * Registers tools on a per-request McpServer with the cross-cutting behaviour
 * every Loreum tool needs: permission filtering (read-only credentials never
 * even see write tools), annotations for directory review, structured logging,
 * and error shaping.
 */
export class ToolRegistrar {
  constructor(
    private readonly server: McpServer,
    private readonly ctx: McpAuthContext,
    private readonly logger: Logger,
    private readonly references?: ReferencesService,
  ) {}

  private readonly writeTools = new Map<
    string,
    BatchableTool & { batchable: boolean }
  >();
  private readonly readTools = new Set<string>();

  get canWrite(): boolean {
    return this.ctx.permissions === "READ_WRITE";
  }

  tool<S extends z.ZodObject<z.ZodRawShape>>(
    name: string,
    opts: ToolOptions<S>,
    run: (args: z.infer<S>) => Promise<unknown>,
  ): void {
    if (opts.access === "write" && !this.canWrite) return;
    if (opts.access === "write") {
      this.writeTools.set(name, {
        input: opts.input,
        run: run as BatchableTool["run"],
        finish: (data) => this.reportOrNote(opts, data, name),
        batchable: opts.batchable !== false,
      });
    } else {
      this.readTools.add(name);
    }

    const annotations: ToolAnnotations = {
      title: opts.title,
      readOnlyHint: opts.access === "read",
      destructiveHint:
        opts.access === "write" ? Boolean(opts.destructive) : false,
      idempotentHint: opts.access === "read" ? true : Boolean(opts.idempotent),
      openWorldHint: Boolean(opts.openWorld),
    };

    this.server.registerTool(
      name,
      {
        title: opts.title,
        description:
          opts.description +
          (opts.references ? REFERENCE_SYNTAX : "") +
          (opts.linkedFrom ? LINKED_FROM_NOTE : ""),
        inputSchema: opts.input,
        annotations,
      },
      (async (args: z.infer<S>) => {
        const started = Date.now();
        const who = `${this.ctx.kind}:${this.ctx.credentialId}`;
        try {
          const data = await this.reportOrNote(opts, await run(args), name);
          this.logger.log(
            `tool=${name} project=${this.ctx.projectSlug} cred=${who} ok ${Date.now() - started}ms`,
          );
          return isToolResult(data) ? data : jsonResult(data);
        } catch (err) {
          this.logger.warn(
            `tool=${name} project=${this.ctx.projectSlug} cred=${who} error ${Date.now() - started}ms`,
          );
          return toToolError(err, this.logger);
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- SDK generic bridging
      }) as any,
    );
  }

  /**
   * Looks up a registered write tool for the batch tool. Explains why when
   * the name is unknown, a read tool, or a tool that can't run in a batch.
   */
  batchableTool(name: string): BatchableTool | { refusal: string } {
    const tool = this.writeTools.get(name);
    if (!tool) {
      return {
        refusal: this.readTools.has(name)
          ? `${name} only reads; batch runs write tools. Call it on its own.`
          : `There is no write tool called ${name}.`,
      };
    }
    if (!tool.batchable) {
      return {
        refusal: `${name} can't run inside a batch. Call it on its own.`,
      };
    }
    return tool;
  }

  /** Names of the write tools a batch can run, in registration order. */
  get batchableToolNames(): string[] {
    return [...this.writeTools]
      .filter(([, tool]) => tool.batchable)
      .map(([name]) => name);
  }

  /**
   * The tool's write has already committed by now, so a failure building the
   * reference report must not turn it into an error: the client would retry
   * and create a duplicate. The result goes back with a note instead.
   */
  private async reportOrNote<S extends z.ZodObject<z.ZodRawShape>>(
    opts: ToolOptions<S>,
    data: unknown,
    tool: string,
  ): Promise<unknown> {
    try {
      return await this.withReferences(opts, data);
    } catch (err) {
      this.logger.warn(
        `tool=${tool} project=${this.ctx.projectSlug} reference report failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      if (typeof data !== "object" || data === null || isToolResult(data)) {
        return data;
      }
      return {
        ...data,
        referencesNote:
          "The write succeeded, but the reference report is unavailable right now.",
      };
    }
  }

  /** Adds the reference report or backlinks a tool asked for, by the record's id. */
  private async withReferences<S extends z.ZodObject<z.ZodRawShape>>(
    opts: ToolOptions<S>,
    data: unknown,
  ): Promise<unknown> {
    if (!this.references || (!opts.references && !opts.linkedFrom)) {
      return data;
    }
    if (isToolResult(data) || typeof data !== "object" || data === null) {
      return data;
    }
    const id = (data as { id?: unknown }).id;
    if (typeof id !== "string") return data;

    let out = data as Record<string, unknown>;
    if (opts.references) {
      const report = await this.references.reportForSource(
        this.ctx.projectId,
        opts.references,
        id,
      );
      if (
        report.resolved.length ||
        report.unresolved.length ||
        report.ambiguous.length
      ) {
        out = { ...out, references: report };
      }
    }
    if (opts.linkedFrom) {
      const backlinks = await this.references.backlinks(
        this.ctx.projectId,
        opts.linkedFrom,
        id,
        { includePrivate: true },
      );
      out = {
        ...out,
        linkedFrom: backlinks.map((b) => ({
          model: b.source.model,
          title: b.source.title,
          slug: b.source.slug,
          mentions: b.mentions,
        })),
      };
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Shared zod fragments
// ---------------------------------------------------------------------------

export const slugArg = (what: string) =>
  z
    .string()
    .min(1)
    .max(200)
    .describe(`URL slug of the ${what} (as returned by list/search tools)`);

export const idArg = (what: string) =>
  z.string().min(1).max(64).describe(`Id of the ${what}`);

export const limitArg = (def: number, max = 200) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .describe(`Max results to return (default ${def}, max ${max})`);

/** A name or title that references can point at (no [[, ]], |, or line breaks). */
export const referenceSafeName = (field: "name" | "title", max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine(isReferenceSafeName, { message: referenceSafeNameMessage(field) });

/** A custom entity type name: reference-safe, and no colon (it is a prefix). */
export const typeName = (max: number) =>
  referenceSafeName("name", max).refine(isPrefixSafeTypeName, {
    message: PREFIX_SAFE_TYPE_NAME_MESSAGE,
  });
