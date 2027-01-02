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
 * Every REST write that changes a world can be made over MCP, so an AI client
 * can edit and remove what it creates. Each route maps to a tool, a list of a
 * write tool ("entities.create"), or a kind of the delete tool
 * ("delete.entity"). A new write route fails this test until it gets a place
 * here or a reason on the exclusion list.
 */
const MCP_TOOL_FOR_ROUTE: Record<string, string> = {
  "PUT projects/:projectSlug/built-in-types/:entityType":
    "entity_types.set_built_in_colors",
  "POST projects/:projectSlug/entities": "entities.create",
  "PATCH projects/:projectSlug/entities/:slug": "entities.update",
  "DELETE projects/:projectSlug/entities/:slug": "delete.entity",
  "POST projects/:projectSlug/entities/:slug/members": "entities.add_members",
  "DELETE projects/:projectSlug/entities/:slug/members/:characterSlug":
    "delete.org_member",
  "PUT projects/:projectSlug/entity-schemas/:entityType":
    "entity_types.set_built_in_fields",
  // set_built_in_fields takes kinds with the fields.
  "PUT projects/:projectSlug/entity-schemas/:entityType/kinds":
    "entity_types.set_built_in_fields",
  "PUT projects/:projectSlug/entity-schemas/:entityType/wiki":
    "entity_types.set_built_in_fields",
  "POST projects/:projectSlug/entity-types": "entity_types.create",
  "PATCH projects/:projectSlug/entity-types/:slug": "entity_types.update",
  "DELETE projects/:projectSlug/entity-types/:slug": "delete.entity_type",
  "POST projects/:projectSlug/entities/:slug/images": "gallery.add",
  "PUT projects/:projectSlug/entities/:slug/images/order": "gallery.reorder",
  "PATCH projects/:projectSlug/entities/:slug/images/:imageId":
    "gallery.update",
  "DELETE projects/:projectSlug/entities/:slug/images/:imageId":
    "delete.gallery_image",
  "POST projects/:projectSlug/images": "upload_image",
  "POST projects/:projectSlug/lore-categories": "lore.create_categories",
  "PUT projects/:projectSlug/lore-categories/order": "lore.reorder_categories",
  "PATCH projects/:projectSlug/lore-categories/:id": "lore.update_categories",
  "DELETE projects/:projectSlug/lore-categories/:id": "delete.lore_category",
  "POST projects/:projectSlug/lore": "lore.create_articles",
  "PATCH projects/:projectSlug/lore/:slug": "lore.update_articles",
  "DELETE projects/:projectSlug/lore/:slug": "delete.lore_article",
  "PUT projects/:slug/timeline-config": "world.timeline_config",
  "PUT projects/:slug/credit": "world.credit",
  "PATCH projects/:slug": "world.project",
  "POST projects/:projectSlug/relationships": "relationships.create",
  "PATCH projects/:projectSlug/relationships/:id": "relationships.update",
  "PATCH projects/:projectSlug/relationships/family": "relationships.update",
  "DELETE projects/:projectSlug/relationships/:id": "delete.relationship",
  "POST projects/:projectSlug/storyboard/plotlines": "story.create_plotlines",
  "PATCH projects/:projectSlug/storyboard/plotlines/:slug":
    "story.update_plotlines",
  "DELETE projects/:projectSlug/storyboard/plotlines/:slug": "delete.plotline",
  "POST projects/:projectSlug/storyboard/plotlines/:plotlineSlug/points":
    "story.create_plot_points",
  "PUT projects/:projectSlug/storyboard/plotlines/:plotlineSlug/points/order":
    "story.reorder_plot_points",
  "PATCH projects/:projectSlug/storyboard/points/:id":
    "story.update_plot_points",
  "DELETE projects/:projectSlug/storyboard/points/:id": "delete.plot_point",
  "POST projects/:projectSlug/storyboard/structures":
    "story.save_plot_structures",
  "PATCH projects/:projectSlug/storyboard/structures/:id":
    "story.update_plot_structures",
  "DELETE projects/:projectSlug/storyboard/structures/:id":
    "delete.plot_structure",
  "POST projects/:projectSlug/storyboard/works": "story.create_works",
  "PUT projects/:projectSlug/storyboard/works/:slug/chapters/order":
    "story.reorder_chapters",
  "PATCH projects/:projectSlug/storyboard/works/:slug": "story.update_works",
  "DELETE projects/:projectSlug/storyboard/works/:slug": "delete.work",
  "POST projects/:projectSlug/storyboard/works/:workSlug/chapters":
    "story.create_chapters",
  "PATCH projects/:projectSlug/storyboard/chapters/:id":
    "story.update_chapters",
  "PUT projects/:projectSlug/storyboard/chapters/:id/scenes/order":
    "story.reorder_scenes",
  "DELETE projects/:projectSlug/storyboard/chapters/:id": "delete.chapter",
  "POST projects/:projectSlug/storyboard/scenes": "story.create_scenes",
  "PATCH projects/:projectSlug/storyboard/scenes/:id": "story.update_scenes",
  "DELETE projects/:projectSlug/storyboard/scenes/:id": "delete.scene",
  "POST projects/:projectSlug/maps": "maps.create",
  "PATCH projects/:projectSlug/maps/:mapSlug": "maps.update",
  "DELETE projects/:projectSlug/maps/:mapSlug": "delete.map",
  "PUT projects/:projectSlug/maps/:mapSlug/pins/:locationSlug":
    "maps.place_pins",
  "DELETE projects/:projectSlug/maps/:mapSlug/pins/:locationSlug":
    "delete.map_pin",
  "POST projects/:projectSlug/maps/:mapSlug/routes": "maps.set_routes",
  // A journey over MCP is a timeline event with travelledFromSlug (and an
  // entities create for a new place), then its route through set_routes.
  "POST projects/:projectSlug/maps/:mapSlug/journeys": "maps.set_routes",
  "PATCH projects/:projectSlug/maps/:mapSlug/routes/:routeId":
    "maps.set_routes",
  "DELETE projects/:projectSlug/maps/:mapSlug/routes/:routeId":
    "delete.map_route",
  "POST projects/:projectSlug/maps/:mapSlug/layers": "maps.set_layers",
  "PUT projects/:projectSlug/maps/:mapSlug/layers/order": "maps.set_layers",
  "PATCH projects/:projectSlug/maps/:mapSlug/layers/:layerId":
    "maps.set_layers",
  "DELETE projects/:projectSlug/maps/:mapSlug/layers/:layerId":
    "delete.map_layer",
  "PATCH projects/:projectSlug/maps/:mapSlug/regions": "maps.set_regions",
  "DELETE projects/:projectSlug/maps/:mapSlug/regions/:regionId":
    "delete.map_region",
  "PATCH projects/:projectSlug/knowledge/:kind/:id": "knowledge.change",
  "PATCH projects/:projectSlug/players-now": "knowledge.players_now",
  "POST projects/:projectSlug/quests": "quests.create",
  "PATCH projects/:projectSlug/quests/:questSlug": "quests.update",
  "PATCH projects/:projectSlug/quests/:questSlug/flow": "quests.edit_flow",
  "DELETE projects/:projectSlug/quests/:questSlug": "delete.quest",
  "POST projects/:projectSlug/conversations": "conversations.create",
  "PATCH projects/:projectSlug/conversations/:conversationSlug":
    "conversations.update",
  "PATCH projects/:projectSlug/conversations/:conversationSlug/lines":
    "conversations.edit_lines",
  "DELETE projects/:projectSlug/conversations/:conversationSlug":
    "delete.conversation",
  "POST projects/:projectSlug/ready-made-types": "entity_types.add_ready_made",
  "POST projects/:projectSlug/story-facts": "story_facts.create",
  "PATCH projects/:projectSlug/story-facts/:factId": "story_facts.update",
  "POST projects/:projectSlug/story-facts/:factId/merge": "story_facts.merge",
  "DELETE projects/:projectSlug/story-facts/:factId": "delete.story_fact",
  "PUT projects/:projectSlug/relationships/tree/places":
    "relationships.arrange_tree",
  "DELETE projects/:projectSlug/relationships/tree/places":
    "relationships.arrange_tree",
  "POST projects/:projectSlug/relationships/tree/levels":
    "relationships.arrange_tree",
  "PATCH projects/:projectSlug/relationships/tree/levels/:id":
    "relationships.arrange_tree",
  "DELETE projects/:projectSlug/relationships/tree/levels/:id":
    "relationships.arrange_tree",
  "PUT projects/:projectSlug/relationships/tree/direction":
    "relationships.arrange_tree",
  "PUT projects/:projectSlug/style-guide": "world.style_guide",
  "POST projects/:projectSlug/tags": "tags.create",
  "PATCH projects/:projectSlug/tags/:name": "tags.update",
  "DELETE projects/:projectSlug/tags/:name": "delete.tag",
  "POST projects/:projectSlug/timeline/eras": "timeline.create_eras",
  "PATCH projects/:projectSlug/timeline/eras/:slug": "timeline.update_eras",
  "POST projects/:projectSlug/timeline/eras/:slug/shift": "timeline.shift_eras",
  "DELETE projects/:projectSlug/timeline/eras/:slug": "delete.era",
  "POST projects/:projectSlug/timeline": "timeline.create_events",
  "PATCH projects/:projectSlug/timeline/:id": "timeline.update_events",
  "DELETE projects/:projectSlug/timeline/:id": "delete.timeline_event",
  "POST projects/:projectSlug/history/:id/undo": "undo_change",
  "POST projects/:projectSlug/comments": "add_comment",
  "PATCH projects/:projectSlug/comments/:commentId": "update_comment",
  "DELETE projects/:projectSlug/comments/:commentId": "delete_comment",
  "POST projects/:projectSlug/notes": "write_note",
  "PATCH projects/:projectSlug/notes/:noteId": "write_note",
  "DELETE projects/:projectSlug/notes/:noteId": "delete_note",
};

/** Write routes with no MCP tool, and why. */
const EXCLUDED_ROUTES: Record<string, string> = {
  "POST projects/:projectSlug/relationships/new-entity":
    "Saves a record dragged from a card, with its line; an AI app calls entities and then relationships.",
  "POST projects/:slug/references/unlinked/link":
    "Links names an author picked from a list in the web app; an AI app writes [[links]] with the text it edits.",
  "PUT projects/:slug/references/unlinked/dismissals":
    "Remembers what an author said no to in that list; MCP doesn't show it.",
  "POST projects/:slug/timeline-config/calendar-preview":
    "Saves nothing. update_timeline_config answers with the same review when a change needs one.",
  "PUT projects/:projectSlug/members/:memberId/preview":
    "Starts a picture preview in the author's browser; MCP has no browser.",
  "DELETE projects/:projectSlug/members/preview":
    "Ends a picture preview in the author's browser; MCP has no browser.",
  "POST projects":
    "Creates a world. An MCP connection belongs to one existing world.",
  "POST templates/:key/worlds":
    "Creates a world from a template. An MCP connection belongs to one existing world; get_world_templates describes the templates.",
  "POST projects/:projectSlug/history/:id/restore":
    "Can show readers passages that are secret now; a person reads the preview in the web app and confirms.",
  "POST projects/:projectSlug/restores":
    "Can replace everything written since a moment; a person reads the preview in the web app and confirms.",
  "PATCH projects/:projectSlug/restores/:id":
    "Can replace everything written since a moment; a person reads the preview in the web app and confirms.",
  "POST projects/:projectSlug/restores/:id/apply":
    "Can replace everything written since a moment; a person reads the preview in the web app and confirms.",
  "DELETE projects/:projectSlug/restores/:id":
    "Can replace everything written since a moment; a person reads the preview in the web app and confirms.",
  "POST projects/:projectSlug/quests/import":
    "Moves old quest records and leaves some of what they hold behind; a person reads what in the web app and confirms.",
  "DELETE projects/:slug":
    "Deletes a whole world with its history; the owner does this in the web app.",
  "POST projects/:projectSlug/api-keys":
    "Credential management: a connection must not mint credentials.",
  "DELETE projects/:projectSlug/api-keys/:keyId":
    "Credential management: a connection must not revoke credentials.",
  "DELETE projects/:projectSlug/connections/:connectionId":
    "Credential management: a connection must not revoke connections.",
  "POST projects/:slug/export/manuscript":
    "Not a write: it downloads a work as a file, and MCP clients read the text with get_scene_manuscript.",
  "POST projects/:slug/export/image-links":
    "Not a write: it renews download links for a backup of the project export, which MCP clients do not take.",
  "POST projects/:projectSlug/script-sheets/marks":
    "Voice scripts and translations are spreadsheet files that MCP clients do not take.",
  "POST projects/:projectSlug/script-sheets/translations/review":
    "Voice scripts and translations are spreadsheet files that MCP clients do not take.",
  "POST projects/:projectSlug/script-sheets/translations":
    "Voice scripts and translations are spreadsheet files that MCP clients do not take.",
  "DELETE projects/:projectSlug/script-sheets/recorded":
    "Voice scripts and translations are spreadsheet files that MCP clients do not take.",
  "DELETE projects/:projectSlug/script-sheets/languages/:language":
    "Voice scripts and translations are spreadsheet files that MCP clients do not take.",
  "POST me/images": "Account-level: the owner's profile image.",
  "PUT me/profile": "Account-level: the owner's public profile.",
  "POST me/imports":
    "Imports files that a person uploads and reviews in the web app; an AI client writes records with the write tools.",
  "PUT me/imports/:importId/choices":
    "Imports files that a person uploads and reviews in the web app; an AI client writes records with the write tools.",
  "POST me/imports/:importId/save":
    "Imports files that a person uploads and reviews in the web app; an AI client writes records with the write tools.",
  "POST me/imports/:importId/undo":
    "Imports files that a person uploads and reviews in the web app; an AI client writes records with the write tools.",
  "DELETE me/imports/:importId":
    "Cancels an import and deletes its files; it changes no world.",
  "DELETE auth/sessions/:sessionId": "Account-level: sign-in sessions.",
  "DELETE auth/sessions": "Account-level: sign-in sessions.",
  "POST auth/logout": "Account-level: sign-in sessions.",
  "POST auth/email-verification/code": "Account-level: email verification.",
  "POST auth/email-verification/verify": "Account-level: email verification.",
  "PUT auth/email-verification/email": "Account-level: email verification.",
  "PUT admin/operator-alerts": "Account-level: an admin's alert email setting.",
  "POST billing/checkout": "Account-level: buying a plan.",
  "POST billing/checkout/confirm":
    "Account-level: saving the plan of a paid checkout.",
  "POST billing/portal": "Account-level: managing billing in Stripe.",
  "POST billing/payment": "Account-level: paying an open invoice in Stripe.",
  "POST billing/change/preview": "Account-level: what a plan change costs.",
  "PUT billing/change":
    "Account-level: the plan, its seats, storage, and billing interval.",
  "PUT billing/kept-world":
    "Account-level: which world stays editable after a plan ends; the owner chooses in the web app.",
  "POST billing/webhook": "Stripe's events, not a world write.",
  "PUT admin/accounts/:userId/complimentary-plan":
    "Admin-only, session-only: another account's plan, not a world write.",
  "DELETE admin/accounts/:userId/complimentary-plan":
    "Admin-only, session-only: another account's plan, not a world write.",
  "POST oauth/token": "The OAuth protocol itself, not a world write.",
  "POST oauth/register": "The OAuth protocol itself, not a world write.",
  "POST oauth/revoke": "The OAuth protocol itself, not a world write.",
  "POST oauth/consent": "The OAuth protocol itself, not a world write.",
  "POST projects/:projectSlug/notes/:noteId/add-to-world":
    "An author's choice in the web app; over MCP the AI writes the event or article with the timeline and lore tools.",
  "POST projects/:projectSlug/collab/tickets":
    "Session-only: a browser's connection to the co-editing socket, not a world write.",
  "POST projects/:projectSlug/collab/page-tickets":
    "Session-only: a browser's connection to the co-editing socket, not a world write.",
  "POST projects/:projectSlug/members/invites":
    "Membership, session-only: a connection must not invite people.",
  "DELETE projects/:projectSlug/members/invites/:inviteId":
    "Membership, session-only: a connection must not manage invites.",
  "POST projects/:projectSlug/members/invites/:inviteId/resend":
    "Membership, session-only: a connection must not send invites.",
  "PATCH projects/:projectSlug/members/:memberId":
    "Membership, session-only: roles and admin rights.",
  "PUT projects/:projectSlug/members/:memberId/kept":
    "Membership: who stays active under the owner's plan is the owner's choice in the web app.",
  "PATCH projects/:projectSlug/members/:memberId/abilities":
    "Membership, session-only: a player's abilities.",
  "PUT projects/:projectSlug/members/:memberId/characters":
    "Membership, session-only: who plays which character.",
  "DELETE projects/:projectSlug/members/me":
    "Account-level: a member leaves a world; the member does it in the web app.",
  "DELETE projects/:projectSlug/members/:memberId":
    "Membership, session-only: removing a member.",
  "POST projects/:projectSlug/consistency/dismissals":
    "A mark on the web app's list of problems, not world data.",
  "DELETE projects/:projectSlug/consistency/dismissals/:key":
    "A mark on the web app's list of problems, not world data.",
  "PUT notification-settings/:projectId":
    "Account-level: which emails a person gets about a world.",
  "POST unsubscribe/:token":
    "Account-level: turning emails off from an email's link.",
  "POST invites/:token/code":
    "Account-level: the code that accepts an invite in the browser.",
  "POST invites/:token/accept":
    "Account-level: joining a world in the browser.",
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
  let offered: Set<string>;

  beforeAll(async () => {
    // Comment and note tools come with collaboration.
    process.env.COLLABORATION_ENABLED = "true";
    process.env.QUESTS_ENABLED = "true";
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
    const tools = await new TestMcpClient(
      app,
      `/v1/mcp/${project.slug}`,
      key.key,
    ).listToolsFull();
    offered = new Set(
      tools.flatMap((tool) => {
        const properties = (tool.inputSchema?.properties ?? {}) as Record<
          string,
          { items?: { properties?: { kind?: { enum?: string[] } } } }
        >;
        const kinds = properties.items?.items?.properties?.kind?.enum ?? [];
        return [
          tool.name,
          ...Object.keys(properties).map((list) => `${tool.name}.${list}`),
          ...kinds.map((kind) => `${tool.name}.${kind}`),
        ];
      }),
    );
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.QUESTS_ENABLED;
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

  it("offers every tool, list, and delete kind the route map names", () => {
    const missing = Object.entries(MCP_TOOL_FOR_ROUTE)
      .filter(([, tool]) => !offered.has(tool))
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
