import { HttpException, Logger } from "@nestjs/common";
import type {
  McpServer,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { SECTION_LIMITS } from "@loreum/types";
import { MAX_WRITTEN_DATE } from "../timeline/requested-date";
import { assertTextLengths } from "../common/text-limits";
import { McpAuthContext } from "../oauth/oauth.types";
import type { WorldAccessService } from "../world-access/world-access.service";
import { readerNotFound, Visibility } from "../world-access/visibility";
import type {
  WorldAccessLevel,
  WorldViewer,
} from "../world-access/world-viewer";
import {
  isRetryableConflict,
  isUnstorableText,
  UNSTORABLE_TEXT_MESSAGE,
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

export const REFERENCE_SYNTAX =
  " Text fields can link to other records by name: [[Ilsa Vane]], [[Ilsa Vane|shown text]], or [[Location:Saltmere]] with a type prefix (Character, Location, Organization, Item, a custom type name, Lore, Event, or Quest) when a name is shared. A name in a trailing parenthesis also works alone: [[Order 66]] links The Jedi Purge (Order 66) when nothing is named exactly Order 66. The response's `references` lists links that resolved, that match nothing (each with `didYouMean`, records with a similar name), and that match more than one record, so you can fix the text.";

const LINKED_FROM_NOTE =
  " `linkedFrom` lists records whose text links here with [[...]].";

/**
 * The WorldViewer for one MCP operation, as the credential's user. Read by
 * the world's id at the time of the call, since an earlier operation in the
 * same batch can rename the world.
 */
export function mcpViewer(
  worldAccess: WorldAccessService,
  ctx: McpAuthContext,
  level: WorldAccessLevel,
): Promise<WorldViewer> {
  return worldAccess.resolveById(
    ctx.projectId,
    {
      userId: ctx.userId,
      credential: {
        kind: ctx.kind,
        id: ctx.credentialId,
        permissions: ctx.permissions,
      },
    },
    level,
  );
}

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

/** The `sections` list of a record whose text can hold secret sections. */
export const sectionsArg = (fields: string) =>
  z
    .array(
      z.object({
        id: z
          .string()
          .max(32)
          .describe(
            "The section's id. For a new section make one up: 20 to 32 lower-case letters and digits.",
          ),
        field: z.string().max(40).describe(`Where its marker is: ${fields}`),
        body: z
          .string()
          .max(SECTION_LIMITS.bodyLength)
          .describe("Its text (markdown allowed)"),
      }),
    )
    .max(SECTION_LIMITS.listed)
    .optional()
    .describe(
      `Secret sections: parts of the text that only authors see, and the players they are granted to. The text (${fields}) holds a marker where each belongs, a line of its own: <!-- loreum:section ID -->. To add one, put its marker in the text and list it here. To change one, list it with its new body. To delete one, send the text without its marker and still list it here. A section you leave out is kept with its body, and its marker is put back when the text lacks it. A marker copied from another field or record is removed.`,
    );

const SHOWN_TEXTS_RULE =
  "If one changed since you read it, nothing is saved; read the record again and redo your change in the new text.";

/**
 * The texts an update of a whole text began from. Authors write these texts
 * together, so another version may be stored by the time the update arrives.
 */
export const shownTextsArg = <F extends string>(
  readTool: string,
  fields: readonly [F, ...F[]],
) =>
  z
    .object(
      Object.fromEntries(
        fields.map((field) => [field, z.string().optional()]),
      ) as Record<F, z.ZodOptional<z.ZodString>>,
    )
    .optional()
    .describe(
      `Send this whenever you change ${fields.join(" or ")}: the whole text exactly as you last read it with ${readTool}, or "" when it had none. ${SHOWN_TEXTS_RULE}`,
    );

/** What shownTextsArg says, as the services check it. */
export function expectedTexts(shownTexts: Record<string, unknown> | undefined) {
  return shownTexts ? { expected: shownTexts } : {};
}

/** The same for a scene's prose, which is too long to send twice. */
export const baseContentHashArg = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .optional()
  .describe(
    `Send this whenever you replace a scene's prose: the contentHash that get_scene_manuscript returned with it. ${SHOWN_TEXTS_RULE}`,
  );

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
 * A result as the client sees it (JSON, without null fields), or its text for
 * results that are text, such as deletes. For results returned together.
 */
export function referenceable(data: unknown): unknown {
  if (isToolResult(data)) return data.content.map((c) => c.text).join("\n");
  return JSON.parse(JSON.stringify(slim(data)) ?? "null");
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
  } else if (isUnstorableText(err)) {
    message = UNSTORABLE_TEXT_MESSAGE;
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
  /** Arguments can be whole files, which the text limit doesn't count. */
  takesFiles?: boolean;
  /**
   * Read tools: registered for authors only, such as the storyboard, which
   * is the GM's preparation. Write tools: registered for players too; the
   * handler limits them to what the player may change, such as their own
   * characters or their comments and notes.
   */
  roles?: "authors" | "players";
  input: S;
  /** The tool writes text of this kind; its result gets a `references` report. */
  references?: SourceModel;
  /** The tool reads a record of this kind; its result gets `linkedFrom`. */
  linkedFrom?: TargetModel;
  /**
   * The handler validates its own arguments, so it can report problems in
   * its own error shape. The SDK then advertises the input schema but passes
   * the arguments through unchecked, and the handler gets them raw.
   */
  checksInput?: boolean;
}

/**
 * The schema's JSON Schema for tools/list, with a validator that accepts any
 * arguments, for tools that validate in their handler (see checksInput).
 */
function advertiseOnly(schema: z.ZodType): StandardSchemaWithJSON {
  return {
    "~standard": {
      version: 1,
      vendor: "loreum",
      validate: (value: unknown) => ({ value }),
      jsonSchema: schema["~standard"].jsonSchema,
    },
  };
}

export interface OperationOptions<S extends z.ZodObject<z.ZodRawShape>> {
  /** What one item does; becomes the description of the operation's list. */
  description: string;
  /** One item's arguments. */
  input: S;
  /** The operation writes text of this kind; its result gets a `references` report. */
  references?: SourceModel;
  /**
   * Registered for players too; the handler limits it to their own
   * characters. Other operations are for authors only.
   */
  forPlayers?: boolean;
  /** Whether these arguments change the world's calendar; see lockCalendar. */
  setsCalendar?: (args: z.infer<S>) => boolean;
  /**
   * Runs once for each item before the call's transaction opens, for effects
   * that a rollback doesn't undo, such as counting toward a limit: the ledger
   * may run the item itself several times. `earlier` are the arguments of the
   * items before it in its list. Throwing refuses the item.
   */
  beforeCall?: (args: z.infer<S>, earlier: z.infer<S>[]) => Promise<void>;
  /**
   * Runs once after the call was rolled back because running this item threw
   * `error`, so what it writes is kept.
   */
  afterRefusal?: (args: z.infer<S>, error: unknown) => Promise<void>;
}

/**
 * One change a write tool can make, such as creating an entity. Operations
 * aren't tools: the resource tools in write.tools.ts expose them as lists and
 * run them inside one ledger batch.
 */
export interface Operation {
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  references?: SourceModel;
  setsCalendar?: (args: Record<string, unknown>) => boolean;
  beforeCall?: (
    args: Record<string, unknown>,
    earlier: Record<string, unknown>[],
  ) => Promise<void>;
  run: (args: Record<string, unknown>) => Promise<unknown>;
  afterRefusal?: (
    args: Record<string, unknown>,
    error: unknown,
  ) => Promise<void>;
  /** Adds the reference report to a committed result. */
  finish: (data: unknown) => Promise<unknown>;
}

/** How a player's MCP writes are checked; see ToolRegistrar. */
export interface PlayerWriteChecks {
  entityUpdate<T extends Record<string, unknown>>(
    entitySlug: string,
    updates: T,
  ): Promise<T>;
  galleryEdit(entitySlug: string): Promise<void>;
  /** Counts a change's names against the player's limit (PlayerRenames.admit). */
  admitNames(
    entitySlug: string,
    updates: Record<string, unknown>,
    earlier: Record<string, unknown>[],
  ): Promise<void>;
  /** Tells the authors about a refused name (PlayerRenames.noteRefusal). */
  noteRefusedNames(
    entitySlug: string,
    updates: Record<string, unknown>,
    error: unknown,
  ): Promise<void>;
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
    /** Loads a player's visibility; required when ctx.role is PLAYER. */
    private readonly loadPlayerVisibility?: () => Promise<Visibility>,
    /** Checks a player's writes; required when ctx.role is PLAYER. */
    private readonly playerWrites?: PlayerWriteChecks,
  ) {}

  /**
   * Checks a player's change before it runs: an entity update becomes the
   * one a player may make (see player-edits.ts), and a gallery change must
   * be to one of their characters. Authors' changes pass unchanged.
   */
  async checkedEntityUpdate<T extends Record<string, unknown>>(
    entitySlug: string,
    updates: T,
  ): Promise<T> {
    if (!this.isPlayer) return updates;
    return this.requirePlayerWrites().entityUpdate(entitySlug, updates);
  }

  /** Holds a player's entity update to their limit on tested names. */
  async admitNames(
    entitySlug: string,
    updates: Record<string, unknown>,
    earlier: Record<string, unknown>[],
  ): Promise<void> {
    if (!this.isPlayer) return;
    await this.requirePlayerWrites().admitNames(entitySlug, updates, earlier);
  }

  /** Tells the authors when a player's entity update failed for a name. */
  async noteRefusedNames(
    entitySlug: string,
    updates: Record<string, unknown>,
    error: unknown,
  ): Promise<void> {
    if (!this.isPlayer) return;
    await this.requirePlayerWrites().noteRefusedNames(
      entitySlug,
      updates,
      error,
    );
  }

  async checkGalleryEdit(entitySlug: string): Promise<void> {
    if (!this.isPlayer) return;
    await this.requirePlayerWrites().galleryEdit(entitySlug);
  }

  private requirePlayerWrites(): PlayerWriteChecks {
    if (!this.playerWrites) {
      throw new Error("A player's MCP server needs its write checks");
    }
    return this.playerWrites;
  }

  private readonly operations = new Map<string, Operation>();
  private loadedVisibility?: Promise<Visibility>;

  get canWrite(): boolean {
    return this.ctx.permissions === "READ_WRITE";
  }

  /** Whether the connection acts as a player of the world. */
  get isPlayer(): boolean {
    return this.ctx.role === "PLAYER";
  }

  /**
   * What the connection's user may see, loaded once per request, and again by
   * a write that changes it (Visibility.current), so each change of a call is
   * checked against the state the ones before it left. Tools pass it to the
   * services they read through, and every result passes it.
   */
  async visibility(): Promise<Visibility> {
    if (!this.isPlayer) return Visibility.all();
    if (!this.loadPlayerVisibility) {
      throw new Error("A player's MCP server needs a visibility loader");
    }
    this.loadedVisibility ??= this.loadPlayerVisibility();
    return (await this.loadedVisibility).current();
  }

  /**
   * Loads the visibility again at its next use. Call it when a write starts
   * over after a rollback, which left the one loaded inside it wrong.
   */
  forgetVisibility(): void {
    this.loadedVisibility = undefined;
  }

  /** Whether a tool or operation is offered to this connection's role. */
  private offered(roles: ToolOptions<z.ZodObject>["roles"], write: boolean) {
    if (!this.isPlayer) return true;
    return write ? roles === "players" : roles !== "authors";
  }

  /**
   * A result as this connection's user may see it. JSON tool results are
   * redacted as JSON; plain text results (such as delete confirmations)
   * carry no record data.
   */
  private async visible(data: unknown): Promise<unknown> {
    if (!this.isPlayer) return data;
    const visibility = await this.visibility();
    if (!isToolResult(data)) return visibility.redact(data);
    const content = await Promise.all(
      data.content.map(async (part) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(part.text);
        } catch {
          return part;
        }
        return {
          ...part,
          text: JSON.stringify(await visibility.redact(parsed)),
        };
      }),
    );
    return brand({
      ...data,
      content,
      ...(data.structuredContent && {
        structuredContent: await visibility.redact(data.structuredContent),
      }),
    });
  }

  tool<S extends z.ZodObject<z.ZodRawShape>>(
    name: string,
    opts: ToolOptions<S>,
    run: (args: z.infer<S>) => Promise<unknown>,
  ): void {
    if (opts.access === "write" && !this.canWrite) return;
    if (!this.offered(opts.roles, opts.access === "write")) return;

    // MCP clients treat a tool as destructive unless destructiveHint is
    // false, so every tool sets it explicitly.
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
        inputSchema: opts.checksInput ? advertiseOnly(opts.input) : opts.input,
        annotations,
      },
      (async (args: z.infer<S>) => {
        const started = Date.now();
        const who = `${this.ctx.kind}:${this.ctx.credentialId}`;
        try {
          // A tool that checks its own input runs operations, which check theirs.
          if (!opts.takesFiles && !opts.checksInput) assertTextLengths(args);
          const data = await this.visible(
            await this.reportOrNote(opts, await run(args), name),
          );
          this.logger.log(
            `tool=${name} project=${this.ctx.projectSlug} cred=${who} ok ${Date.now() - started}ms`,
          );
          return isToolResult(data) ? data : jsonResult(data);
        } catch (err) {
          this.logger.warn(
            `tool=${name} project=${this.ctx.projectSlug} cred=${who} error ${Date.now() - started}ms`,
          );
          return toToolError(
            this.isPlayer ? readerNotFound(err) : err,
            this.logger,
          );
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- SDK generic bridging
      }) as any,
    );
  }

  /**
   * Records an operation for the resource tools to expose. Only for
   * read-write credentials; register every operation before the tools that
   * use it.
   */
  operation<S extends z.ZodObject<z.ZodRawShape>>(
    name: string,
    opts: OperationOptions<S>,
    run: (args: z.infer<S>) => Promise<unknown>,
  ): void {
    if (!this.canWrite) return;
    if (this.isPlayer && !opts.forPlayers) return;
    if (this.operations.has(name)) {
      throw new Error(`Operation ${name} is registered twice.`);
    }
    this.operations.set(name, {
      description: opts.description,
      input: opts.input,
      references: opts.references,
      setsCalendar: opts.setsCalendar as Operation["setsCalendar"],
      beforeCall: opts.beforeCall as Operation["beforeCall"],
      run: (async (args: z.infer<S>) => {
        assertTextLengths(args);
        return run(args);
      }) as Operation["run"],
      afterRefusal: opts.afterRefusal as Operation["afterRefusal"],
      finish: (data) =>
        this.reportOrNote({ references: opts.references }, data, name),
    });
  }

  /** A registered operation; throws on an unknown name (a wiring bug). */
  operationNamed(name: string): Operation {
    const operation = this.operations.get(name);
    if (!operation) throw new Error(`There is no operation called ${name}.`);
    return operation;
  }

  /** Whether an operation is registered for this connection. */
  hasOperation(name: string): boolean {
    return this.operations.has(name);
  }

  /** Names of every registered operation, in registration order. */
  get operationNames(): string[] {
    return [...this.operations.keys()];
  }

  /**
   * The tool's write has already committed by now, so a failure building the
   * reference report must not turn it into an error: the client would retry
   * and create a duplicate. The result goes back with a note instead.
   */
  private async reportOrNote(
    opts: Pick<ToolOptions<z.ZodObject>, "references" | "linkedFrom">,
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
  private async withReferences(
    opts: Pick<ToolOptions<z.ZodObject>, "references" | "linkedFrom">,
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
    // A player's report could name records they may not see.
    if (opts.references && !this.isPlayer) {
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
        await this.visibility(),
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

/** The record-level secret flag of entities, relationships, events, eras, and lore. */
export const secretArg = z
  .boolean()
  .optional()
  .describe("Hide it from players and the public wiki");

export const limitArg = (def: number, max = 200) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .describe(`Max results to return (default ${def}, max ${max})`);

/** A date as people write it, for worlds with months and for inexact dates. */
export const writtenDateArg = (what: string) =>
  z
    .string()
    .min(1)
    .max(MAX_WRITTEN_DATE)
    .nullable()
    .optional()
    .describe(
      `${what} as text, only as exact as it is known: "14 Frostfall 1182", "Frostfall 1182", "Winter 1182", or "1182" in a world with months of its own, and "2071-03" or "2071" in a standard calendar. Decides over the other date fields. See get_project → timeline.dateGuide.`,
    );

/**
 * One end of a period, as an event or a date. `holder` finishes the sentence
 * "Start of the period ...", such as "the name holds for".
 */
export const periodBound = (side: "start" | "end", holder: string) =>
  z
    .object({
      eventId: z
        .string()
        .optional()
        .describe(
          `A timeline event id (get_timeline); the period ${side === "start" ? "starts where the event starts" : "ends where the event ends"}`,
        ),
      date: z
        .string()
        .max(100)
        .optional()
        .describe(
          "ISO YYYY-MM-DD in standard-calendar worlds; an optional label in custom-calendar worlds (see get_project → timeline.dateGuide)",
        ),
      dateValue: z
        .number()
        .optional()
        .describe(
          "Numeric position; custom-calendar worlds only, required there without dateWritten",
        ),
      dateWritten: writtenDateArg("The date"),
    })
    .nullable()
    .optional()
    .describe(
      `${side === "start" ? "Start" : "End"} of the period ${holder}: an eventId or a date, not both. Omit or null for a period open at the ${side}.`,
    );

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
