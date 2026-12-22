import { INestApplication } from "@nestjs/common";
import request from "supertest";

/**
 * Minimal 2025-era MCP client for integration tests: raw JSON-RPC over
 * Streamable HTTP. The stateless server answers legacy requests as SSE, so
 * responses are parsed from `data:` frames.
 */

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: Record<string, unknown> & {
    tools?: {
      name: string;
      description?: string;
      inputSchema?: {
        properties?: Record<string, { description?: string }>;
      };
      annotations?: Record<string, unknown>;
    }[];
    content?: { type: string; text: string }[];
    isError?: boolean;
    serverInfo?: { name: string; version: string };
  };
  error?: { code: number; message: string; data?: unknown };
}

export function parseMcpBody(res: request.Response): JsonRpcResponse {
  const ct = res.headers["content-type"] ?? "";
  if (ct.includes("text/event-stream")) {
    const text: string =
      typeof res.text === "string" ? res.text : String(res.body);
    const messages = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5).trim()) as JsonRpcResponse);
    // The last message is the response to our request; earlier ones would be notifications.
    return (
      messages.filter((m) => "id" in m && m.id !== null).at(-1) ??
      messages.at(-1)!
    );
  }
  return (
    typeof res.body === "object" && res.body ? res.body : JSON.parse(res.text)
  ) as JsonRpcResponse;
}

/**
 * Where each former per-action write tool's capability is now: a list (or
 * single object) of a resource tool, or a kind of the delete tool with the
 * mapping from the former arguments to a delete item.
 */
export const FORMER_WRITE_TOOLS: Record<
  string,
  | { tool: string; list: string; single?: true }
  | { kind: string; item: (args: Record<string, unknown>) => object }
> = {
  create_entity: { tool: "entities", list: "create" },
  update_entity: { tool: "entities", list: "update" },
  add_org_member: { tool: "entities", list: "add_members" },
  create_relationship: { tool: "relationships", list: "create" },
  update_relationship: { tool: "relationships", list: "update" },
  create_era: { tool: "timeline", list: "create_eras" },
  update_era: { tool: "timeline", list: "update_eras" },
  shift_era: { tool: "timeline", list: "shift_eras" },
  create_timeline_event: { tool: "timeline", list: "create_events" },
  update_timeline_event: { tool: "timeline", list: "update_events" },
  create_lore_category: { tool: "lore", list: "create_categories" },
  update_lore_category: { tool: "lore", list: "update_categories" },
  reorder_lore_categories: {
    tool: "lore",
    list: "reorder_categories",
    single: true,
  },
  create_lore_article: { tool: "lore", list: "create_articles" },
  update_lore_article: { tool: "lore", list: "update_articles" },
  create_plotline: { tool: "story", list: "create_plotlines" },
  update_plotline: { tool: "story", list: "update_plotlines" },
  create_work: { tool: "story", list: "create_works" },
  update_work: { tool: "story", list: "update_works" },
  create_chapter: { tool: "story", list: "create_chapters" },
  update_chapter: { tool: "story", list: "update_chapters" },
  reorder_chapters: { tool: "story", list: "reorder_chapters" },
  create_scene: { tool: "story", list: "create_scenes" },
  update_scene: { tool: "story", list: "update_scenes" },
  reorder_scenes: { tool: "story", list: "reorder_scenes" },
  write_scene_manuscript: { tool: "story", list: "write_manuscripts" },
  create_plot_point: { tool: "story", list: "create_plot_points" },
  update_plot_point: { tool: "story", list: "update_plot_points" },
  reorder_plot_points: { tool: "story", list: "reorder_plot_points" },
  create_tag: { tool: "tags", list: "create" },
  update_tag: { tool: "tags", list: "update" },
  create_entity_type: { tool: "entity_types", list: "create" },
  update_entity_type: { tool: "entity_types", list: "update" },
  update_built_in_type_color: {
    tool: "entity_types",
    list: "set_built_in_colors",
  },
  update_entity_field_schema: {
    tool: "entity_types",
    list: "set_built_in_fields",
  },
  add_gallery_image: { tool: "gallery", list: "add" },
  update_gallery_image: { tool: "gallery", list: "update" },
  reorder_gallery: { tool: "gallery", list: "reorder" },
  update_project: { tool: "world", list: "project", single: true },
  update_style_guide: { tool: "world", list: "style_guide", single: true },
  update_timeline_config: {
    tool: "world",
    list: "timeline_config",
    single: true,
  },
  update_world_credit: { tool: "world", list: "credit", single: true },
  delete_entity: {
    kind: "entity",
    item: (a) => ({ kind: "entity", slug: a.entitySlug }),
  },
  delete_entity_type: {
    kind: "entity_type",
    item: (a) => ({
      kind: "entity_type",
      slug: a.slug,
      entities: a.entities,
      moveTo: a.moveTo,
    }),
  },
  delete_tag: { kind: "tag", item: (a) => ({ kind: "tag", name: a.tag }) },
  delete_relationship: {
    kind: "relationship",
    item: (a) => ({ kind: "relationship", id: a.relationshipId }),
  },
  remove_org_member: {
    kind: "org_member",
    item: (a) => ({
      kind: "org_member",
      slug: a.organizationSlug,
      characterSlug: a.characterSlug,
    }),
  },
  remove_gallery_image: {
    kind: "gallery_image",
    item: (a) => ({ kind: "gallery_image", slug: a.entitySlug, id: a.imageId }),
  },
  delete_timeline_event: {
    kind: "timeline_event",
    item: (a) => ({ kind: "timeline_event", id: a.eventId }),
  },
  delete_era: { kind: "era", item: (a) => ({ kind: "era", slug: a.eraSlug }) },
  delete_lore_article: {
    kind: "lore_article",
    item: (a) => ({ kind: "lore_article", slug: a.articleSlug }),
  },
  delete_lore_category: {
    kind: "lore_category",
    item: (a) => ({ kind: "lore_category", name: a.category }),
  },
  delete_plotline: {
    kind: "plotline",
    item: (a) => ({ kind: "plotline", slug: a.plotlineSlug }),
  },
  delete_plot_point: {
    kind: "plot_point",
    item: (a) => ({ kind: "plot_point", id: a.plotPointId }),
  },
  delete_work: {
    kind: "work",
    item: (a) => ({ kind: "work", slug: a.workSlug }),
  },
  delete_chapter: {
    kind: "chapter",
    item: (a) => ({ kind: "chapter", id: a.chapterId }),
  },
  delete_scene: {
    kind: "scene",
    item: (a) => ({ kind: "scene", id: a.sceneId }),
  },
};

export class TestMcpClient {
  private nextId = 1;

  constructor(
    private app: INestApplication,
    private path: string,
    private token: string | null,
  ) {}

  raw(body: object) {
    let req = request(this.app.getHttpServer())
      .post(this.path)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .buffer(true)
      .parse((res, cb) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (data += chunk));
        res.on("end", () => cb(null, data));
      });
    if (this.token) req = req.set("Authorization", `Bearer ${this.token}`);
    return req.send(body);
  }

  async rpc(method: string, params: object = {}) {
    const res = await this.raw({
      jsonrpc: "2.0",
      id: this.nextId++,
      method,
      params,
    });
    return {
      status: res.status,
      headers: res.headers,
      message: res.status === 200 ? parseMcpBody(res) : null,
      // raw() collects the body with its own parser, which leaves res.text unset.
      text: typeof res.text === "string" ? res.text : String(res.body),
    };
  }

  initialize() {
    return this.rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "loreum-test", version: "1.0.0" },
    });
  }

  async listTools(): Promise<string[]> {
    const { status, message } = await this.rpc("tools/list");
    if (status !== 200 || !message?.result?.tools) {
      throw new Error(
        `tools/list failed: ${status} ${JSON.stringify(message)}`,
      );
    }
    return message.result.tools.map((t) => t.name);
  }

  async listToolsFull() {
    const { message } = await this.rpc("tools/list");
    return message!.result!.tools!;
  }

  /**
   * Make one change by its operation's former tool name (see
   * FORMER_WRITE_TOOLS), or call any other tool by name. A change runs as a
   * one-item call of its write tool, and the result is that item's result,
   * or on failure `{ error }` with the item's reason.
   */
  async run<T = unknown>(
    name: string,
    args: object = {},
  ): Promise<{ ok: boolean; data: T; text: string; message: JsonRpcResponse }> {
    const former = FORMER_WRITE_TOOLS[name];
    if (!former) return this.call<T>(name, args);
    const res =
      "kind" in former
        ? await this.call<Record<string, unknown>>("delete", {
            items: [former.item(args as Record<string, unknown>)],
          })
        : await this.call<Record<string, unknown>>(former.tool, {
            [former.list]: former.single ? args : [args],
          });
    if (!res.ok) {
      const error = (res.data as { error?: unknown })?.error;
      const reason =
        typeof error === "string"
          ? error.replace(/^\S+ failed, so nothing was saved: /, "")
          : res.data;
      return {
        ...res,
        data: { error: reason } as T,
        text: typeof reason === "string" ? reason : res.text,
      };
    }
    const results = (res.data as { results: Record<string, unknown> }).results;
    const result =
      "kind" in former
        ? (results as unknown as unknown[])[0]
        : former.single
          ? results[former.list]
          : (results[former.list] as unknown[])[0];
    return {
      ...res,
      data: result as T,
      text: typeof result === "string" ? result : JSON.stringify(result),
    };
  }

  /** Call a tool; returns the parsed JSON payload (or the error result). */
  async call<T = unknown>(
    name: string,
    args: object = {},
  ): Promise<{ ok: boolean; data: T; text: string; message: JsonRpcResponse }> {
    const { status, message } = await this.rpc("tools/call", {
      name,
      arguments: args,
    });
    if (status !== 200 || !message)
      throw new Error(`tools/call ${name} → HTTP ${status}`);
    if (message.error) {
      return {
        ok: false,
        data: message.error as unknown as T,
        text: message.error.message,
        message,
      };
    }
    const text = message.result?.content?.[0]?.text ?? "";
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* plain text result */
    }
    return { ok: !message.result?.isError, data: data as T, text, message };
  }
}
