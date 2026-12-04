import { INestApplication, RequestMethod } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DiscoveryService } from "@nestjs/core";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";

/**
 * Every REST write that changes a world has an MCP tool, so an AI client can
 * edit and remove what it creates. A new write route fails this test until it
 * gets a tool here or a reason on the exclusion list.
 */
const MCP_TOOL_FOR_ROUTE: Record<string, string> = {
  "PUT projects/:projectSlug/built-in-types/:entityType":
    "update_built_in_type_color",
  "POST projects/:projectSlug/entities": "create_entity",
  "PATCH projects/:projectSlug/entities/:slug": "update_entity",
  "DELETE projects/:projectSlug/entities/:slug": "delete_entity",
  "POST projects/:projectSlug/entities/:slug/members": "add_org_member",
  "DELETE projects/:projectSlug/entities/:slug/members/:characterSlug":
    "remove_org_member",
  "PUT projects/:projectSlug/entity-schemas/:entityType":
    "update_entity_field_schema",
  "POST projects/:projectSlug/entity-types": "create_entity_type",
  "PATCH projects/:projectSlug/entity-types/:slug": "update_entity_type",
  "DELETE projects/:projectSlug/entity-types/:slug": "delete_entity_type",
  "POST projects/:projectSlug/entities/:slug/images": "add_gallery_image",
  "PUT projects/:projectSlug/entities/:slug/images/order": "reorder_gallery",
  "PATCH projects/:projectSlug/entities/:slug/images/:imageId":
    "update_gallery_image",
  "DELETE projects/:projectSlug/entities/:slug/images/:imageId":
    "remove_gallery_image",
  "POST projects/:projectSlug/images": "upload_image",
  "POST projects/:projectSlug/lore-categories": "create_lore_category",
  "PUT projects/:projectSlug/lore-categories/order": "reorder_lore_categories",
  "PATCH projects/:projectSlug/lore-categories/:id": "update_lore_category",
  "DELETE projects/:projectSlug/lore-categories/:id": "delete_lore_category",
  "POST projects/:projectSlug/lore": "create_lore_article",
  "PATCH projects/:projectSlug/lore/:slug": "update_lore_article",
  "DELETE projects/:projectSlug/lore/:slug": "delete_lore_article",
  "PUT projects/:slug/timeline-config": "update_timeline_config",
  "PUT projects/:slug/credit": "update_world_credit",
  "PATCH projects/:slug": "update_project",
  "POST projects/:projectSlug/relationships": "create_relationship",
  "PATCH projects/:projectSlug/relationships/:id": "update_relationship",
  "DELETE projects/:projectSlug/relationships/:id": "delete_relationship",
  "POST projects/:projectSlug/storyboard/plotlines": "create_plotline",
  "PATCH projects/:projectSlug/storyboard/plotlines/:slug": "update_plotline",
  "DELETE projects/:projectSlug/storyboard/plotlines/:slug": "delete_plotline",
  "POST projects/:projectSlug/storyboard/plotlines/:plotlineSlug/points":
    "create_plot_point",
  "PUT projects/:projectSlug/storyboard/plotlines/:plotlineSlug/points/order":
    "reorder_plot_points",
  "PATCH projects/:projectSlug/storyboard/points/:id": "update_plot_point",
  "DELETE projects/:projectSlug/storyboard/points/:id": "delete_plot_point",
  "POST projects/:projectSlug/storyboard/works": "create_work",
  "PUT projects/:projectSlug/storyboard/works/:slug/chapters/order":
    "reorder_chapters",
  "PATCH projects/:projectSlug/storyboard/works/:slug": "update_work",
  "DELETE projects/:projectSlug/storyboard/works/:slug": "delete_work",
  "POST projects/:projectSlug/storyboard/works/:workSlug/chapters":
    "create_chapter",
  "PATCH projects/:projectSlug/storyboard/chapters/:id": "update_chapter",
  "PUT projects/:projectSlug/storyboard/chapters/:id/scenes/order":
    "reorder_scenes",
  "DELETE projects/:projectSlug/storyboard/chapters/:id": "delete_chapter",
  "POST projects/:projectSlug/storyboard/scenes": "create_scene",
  "PATCH projects/:projectSlug/storyboard/scenes/:id": "update_scene",
  "DELETE projects/:projectSlug/storyboard/scenes/:id": "delete_scene",
  "PUT projects/:projectSlug/style-guide": "update_style_guide",
  "POST projects/:projectSlug/tags": "create_tag",
  "PATCH projects/:projectSlug/tags/:name": "update_tag",
  "DELETE projects/:projectSlug/tags/:name": "delete_tag",
  "POST projects/:projectSlug/timeline/eras": "create_era",
  "PATCH projects/:projectSlug/timeline/eras/:slug": "update_era",
  "POST projects/:projectSlug/timeline/eras/:slug/shift": "shift_era",
  "DELETE projects/:projectSlug/timeline/eras/:slug": "delete_era",
  "POST projects/:projectSlug/timeline": "create_timeline_event",
  "PATCH projects/:projectSlug/timeline/:id": "update_timeline_event",
  "DELETE projects/:projectSlug/timeline/:id": "delete_timeline_event",
  "POST projects/:projectSlug/history/:id/undo": "undo_change",
};

/** Write routes with no MCP tool, and why. */
const EXCLUDED_ROUTES: Record<string, string> = {
  "POST projects":
    "Creates a world. An MCP connection belongs to one existing world.",
  "DELETE projects/:slug":
    "Deletes a whole world with its history; the owner does this in the web app.",
  "PATCH projects/:slug/graph-layout":
    "Saves where the owner dragged nodes in the graph view. It is display state, not world content, and is not recorded in history.",
  "POST projects/:projectSlug/api-keys":
    "Credential management: a connection must not mint credentials.",
  "DELETE projects/:projectSlug/api-keys/:keyId":
    "Credential management: a connection must not revoke credentials.",
  "DELETE projects/:projectSlug/connections/:connectionId":
    "Credential management: a connection must not revoke connections.",
  "POST me/images": "Account-level: the owner's profile image.",
  "PUT me/profile": "Account-level: the owner's public profile.",
  "DELETE auth/sessions/:sessionId": "Account-level: sign-in sessions.",
  "DELETE auth/sessions": "Account-level: sign-in sessions.",
  "POST auth/logout": "Account-level: sign-in sessions.",
  "POST oauth/token": "The OAuth protocol itself, not a world write.",
  "POST oauth/register": "The OAuth protocol itself, not a world write.",
  "POST oauth/revoke": "The OAuth protocol itself, not a world write.",
  "POST oauth/consent": "The OAuth protocol itself, not a world write.",
};

const WRITE_METHODS: Partial<Record<RequestMethod, string>> = {
  [RequestMethod.POST]: "POST",
  [RequestMethod.PUT]: "PUT",
  [RequestMethod.PATCH]: "PATCH",
  [RequestMethod.DELETE]: "DELETE",
};

function joinPath(...parts: unknown[]): string[] {
  const [base, ...rest] = parts.map((part) =>
    (Array.isArray(part) ? part : [part ?? ""]).map((p) =>
      String(p).replace(/^\/+|\/+$/g, ""),
    ),
  );
  let paths = base!;
  for (const options of rest) {
    paths = paths.flatMap((b) =>
      options.map((o) => [b, o].filter(Boolean).join("/")),
    );
  }
  return paths;
}

describe("MCP covers every REST world write (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let writeRoutes: string[];
  let tools: string[];

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);

    writeRoutes = [];
    for (const wrapper of module.get(DiscoveryService).getControllers()) {
      const controller = wrapper.metatype as (new () => unknown) | null;
      if (!controller) continue;
      const base: unknown = Reflect.getMetadata(PATH_METADATA, controller);
      const prototype = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[name];
        if (typeof handler !== "function" || name === "constructor") continue;
        const method =
          WRITE_METHODS[
            Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod
          ];
        const path: unknown = Reflect.getMetadata(PATH_METADATA, handler);
        if (!method || path === undefined) continue;
        for (const full of joinPath(base, path)) {
          writeRoutes.push(`${method} ${full}`);
        }
      }
    }

    const { user } = await createAuthenticatedUser(prisma, module, {
      email: "mcp-parity@example.com",
    });
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Parity World" });
    const key = await module.get(ApiKeysService).create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    tools = await new TestMcpClient(
      app,
      `/v1/mcp/${project.slug}`,
      key.key,
    ).listTools();
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  it("finds the REST write routes", () => {
    expect(writeRoutes).toContain("POST projects/:projectSlug/entities");
  });

  it("has an MCP tool or a stated reason for every REST write route", () => {
    const uncovered = writeRoutes.filter(
      (route) => !(route in MCP_TOOL_FOR_ROUTE) && !(route in EXCLUDED_ROUTES),
    );
    expect(uncovered).toEqual([]);
  });

  it("offers every tool the route map names", () => {
    const missing = Object.entries(MCP_TOOL_FOR_ROUTE)
      .filter(([, tool]) => !tools.includes(tool))
      .map(([route, tool]) => `${route} -> ${tool}`);
    expect(missing).toEqual([]);
  });

  it("lists no routes that no longer exist", () => {
    const stale = [
      ...Object.keys(MCP_TOOL_FOR_ROUTE),
      ...Object.keys(EXCLUDED_ROUTES),
    ].filter((route) => !writeRoutes.includes(route));
    expect(stale).toEqual([]);
  });
});
