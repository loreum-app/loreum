import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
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
import { WorldAccessService } from "../world-access/world-access.service";

const WRITE_TOOLS = [
  "entities",
  "relationships",
  "timeline",
  "lore",
  "story",
  "tags",
  "entity_types",
  "gallery",
  "world",
  "delete",
  "upload_image",
  "undo_change",
];

const READ_TOOLS = [
  "get_project",
  "search_project",
  "get_entity_types",
  "get_built_in_types",
  "get_entity_type_deletion_impact",
  "list_tags",
  "get_world_templates",
  "get_ready_made_types",
  "list_entities",
  "get_entity",
  "list_relationships",
  "get_tree",
  "list_lore_articles",
  "get_lore_article",
  "list_lore_categories",
  "get_timeline",
  "get_timeline_event",
  "get_timeline_event_deletion_impact",
  "list_eras",
  "get_storyboard",
  "get_plotline",
  "list_plot_structures",
  "get_work",
  "list_scenes",
  "get_scene_manuscript",
  "list_history",
];

describe("MCP endpoint (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let userId: string;
  let projectSlug: string;
  let otherProjectSlug: string;
  let readWriteKey: string;
  let readOnlyKey: string;
  let otherProjectKey: string;
  let rw: TestMcpClient;
  let ro: TestMcpClient;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);

    const { user } = await createAuthenticatedUser(prisma, module, {
      email: "mcp-test@example.com",
    });
    userId = user.id;
    const projectsService = module.get(ProjectsService);
    const apiKeysService = module.get(ApiKeysService);

    const project = await projectsService.create(user.id, {
      name: "MCP Test World",
    });
    projectSlug = project.slug;
    const other = await projectsService.create(user.id, {
      name: "Other World",
    });
    otherProjectSlug = other.slug;

    readWriteKey = (
      await apiKeysService.create(project.id, user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      })
    ).key;
    readOnlyKey = (
      await apiKeysService.create(project.id, user.id, {
        name: "ro",
        permissions: "READ_ONLY",
      })
    ).key;
    otherProjectKey = (
      await apiKeysService.create(other.id, user.id, {
        name: "other",
        permissions: "READ_WRITE",
      })
    ).key;

    rw = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, readWriteKey);
    ro = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, readOnlyKey);
  });

  afterAll(async () => {
    await app.close();
  });

  // ---------------------------------------------------------------------------
  // Authentication & audience binding
  // ---------------------------------------------------------------------------

  describe("authentication", () => {
    it("answers unauthenticated requests with 401 + protected resource metadata pointer", async () => {
      const anon = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, null);
      const { status, headers } = await anon.rpc("tools/list");
      expect(status).toBe(401);
      expect(headers["www-authenticate"]).toContain("Bearer");
      expect(headers["www-authenticate"]).toContain(
        `resource_metadata="http://localhost:3021/.well-known/oauth-protected-resource/v1/mcp/${projectSlug}"`,
      );
    });

    it("accepts a lowercase 'bearer' scheme (RFC 9110: schemes are case-insensitive)", async () => {
      const res = await request(app.getHttpServer())
        .post(`/v1/mcp/${projectSlug}`)
        .set("Authorization", `bearer ${readWriteKey}`)
        .set("Accept", "application/json, text/event-stream")
        .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      expect(res.status).toBe(200);
    });

    it("rejects an unknown bearer token", async () => {
      const bad = new TestMcpClient(
        app,
        `/v1/mcp/${projectSlug}`,
        "lrm_definitely_not_a_key",
      );
      const { status, headers } = await bad.rpc("tools/list");
      expect(status).toBe(401);
      expect(headers["www-authenticate"]).toContain('error="invalid_token"');
    });

    it("rejects an API key presented to another project's URL", async () => {
      const wrong = new TestMcpClient(
        app,
        `/v1/mcp/${otherProjectSlug}`,
        readWriteKey,
      );
      const { status } = await wrong.rpc("tools/list");
      expect(status).toBe(401);

      const right = new TestMcpClient(
        app,
        `/v1/mcp/${otherProjectSlug}`,
        otherProjectKey,
      );
      expect((await right.rpc("tools/list")).status).toBe(200);
    });

    it("still serves the legacy project-less URL for API keys", async () => {
      const legacy = new TestMcpClient(app, "/v1/mcp", readWriteKey);
      const tools = await legacy.listTools();
      expect(tools).toContain("get_project");
    });

    it("responds to initialize (2025-era client) with server info", async () => {
      const { status, message } = await rw.initialize();
      expect(status).toBe(200);
      expect(message?.result?.serverInfo?.name).toBe("loreum");
    });

    it("answers GET with 405 (stateless: no SSE session stream)", async () => {
      const res = await request(app.getHttpServer())
        .get(`/v1/mcp/${projectSlug}`)
        .set("Authorization", `Bearer ${readWriteKey}`)
        .set("Accept", "text/event-stream");
      expect(res.status).toBe(405);
    });
  });

  // ---------------------------------------------------------------------------
  // Tool surface
  // ---------------------------------------------------------------------------

  describe("tool surface", () => {
    it("exposes read and write tools to a read-write credential, in stable order", async () => {
      const tools = await rw.listTools();
      for (const t of [...READ_TOOLS, ...WRITE_TOOLS])
        expect(tools).toContain(t);
      expect(await rw.listTools()).toEqual(tools);
    });

    it("hides write tools from a read-only credential", async () => {
      const tools = await ro.listTools();
      for (const t of READ_TOOLS) expect(tools).toContain(t);
      for (const t of WRITE_TOOLS) expect(tools).not.toContain(t);
    });

    it("refuses a write tool call from a read-only credential", async () => {
      const res = await ro.run("create_entity", {
        type: "CHARACTER",
        name: "Saruman",
      });
      expect(res.ok).toBe(false);
    });

    it("annotates every tool with a title and read-only/destructive hints", async () => {
      const tools = await rw.listToolsFull();
      for (const t of tools) {
        expect(t.annotations?.title, t.name).toBeTruthy();
        expect(typeof t.annotations?.readOnlyHint, t.name).toBe("boolean");
        expect(typeof t.annotations?.destructiveHint, t.name).toBe("boolean");
      }
      const del = tools.find((t) => t.name === "delete")!;
      expect(del.annotations?.destructiveHint).toBe(true);
      const list = tools.find((t) => t.name === "list_entities")!;
      expect(list.annotations?.readOnlyHint).toBe(true);
    });

    it("annotates every tool that deletes or removes records as destructive", async () => {
      const tools = await rw.listToolsFull();
      const remover = tools.find((t) => t.name === "delete")!;
      const kinds = (
        remover.inputSchema as {
          properties: {
            items: { items: { properties: { kind: { enum: string[] } } } };
          };
        }
      ).properties.items.items.properties.kind.enum;

      expect(remover.annotations?.destructiveHint).toBe(true);
      expect(kinds).toContain("entity_type");
    });

    it("returns domain errors as tool errors without leaking internals", async () => {
      const res = await rw.run<{ error: string }>("get_entity", {
        entitySlug: "does-not-exist",
      });
      expect(res.ok).toBe(false);
      expect(res.data.error).toBe("Entity not found");
      expect(res.text).not.toContain("at ");
    });

    it("returns schema validation problems as tool errors", async () => {
      const res = await rw.run("create_entity", {
        type: "DRAGON",
        name: "Smaug",
      });
      expect(res.ok).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Custom entity types
  // ---------------------------------------------------------------------------

  describe("world templates", () => {
    it("describes one template's types and the relationship labels it asks for", async () => {
      const res = await ro.run<
        {
          key: string;
          customTypes: { name: string }[];
          relationships: { label: string; targetLabel: string }[];
        }[]
      >("get_world_templates", { key: "5e-campaign" });

      expect(
        res.data.map((t) => ({
          key: t.key,
          types: t.customTypes.map((c) => c.name),
          relationships: t.relationships.map((r) => [r.label, r.targetLabel]),
        })),
      ).toEqual([
        {
          key: "5e-campaign",
          types: ["Spells", "Equipment", "Creatures", "Quests", "Sessions"],
          relationships: [
            ["Carries", "Carried by"],
            ["Knows", "Known by"],
            ["Has prepared", "Prepared by"],
            ["Companion of", "Companion"],
          ],
        },
      ]);
    });
  });

  describe("entity type tools", () => {
    it("creates, renames, and deletes an empty custom type", async () => {
      const created = await rw.run<{ id: string; slug: string; name: string }>(
        "create_entity_type",
        { name: "Wepons", description: "Sharp things." },
      );
      expect(created.ok, created.text).toBe(true);
      expect(created.data.slug).toBe("wepons");

      const renamed = await rw.run<{ slug: string; name: string }>(
        "update_entity_type",
        { slug: "wepons", name: "Weapons" },
      );
      expect(renamed.ok, renamed.text).toBe(true);
      expect(renamed.data).toMatchObject({ slug: "weapons", name: "Weapons" });

      const deleted = await rw.run("delete_entity_type", { slug: "weapons" });
      expect(deleted.ok, deleted.text).toBe(true);
    });

    it("sets and clears a built-in type's color, refusing a color that is not hex", async () => {
      const set = await rw.run("update_built_in_type_color", {
        entityType: "LOCATION",
        color: "#22c55e",
      });
      expect(set.ok, set.text).toBe(true);

      const refused = await rw.run("update_built_in_type_color", {
        entityType: "LOCATION",
        color: "green",
      });
      expect(refused.ok).toBe(false);

      const listed = await rw.run("get_built_in_types", {});
      expect(listed.ok, listed.text).toBe(true);
      expect(listed.data).toEqual([
        { entityType: "CHARACTER" },
        { entityType: "LOCATION", color: "#22c55e" },
        { entityType: "ORGANIZATION" },
      ]);

      const cleared = await rw.run("update_built_in_type_color", {
        entityType: "LOCATION",
        color: null,
      });
      expect(cleared.ok, cleared.text).toBe(true);
      expect(cleared.data).toEqual({ entityType: "LOCATION" });
    });

    it("refuses to delete a type holding entities unless told what to do with them", async () => {
      const type = await rw.run<{ id: string }>("create_entity_type", {
        name: "Relics",
      });
      const relic = await rw.run<{ slug: string }>("create_entity", {
        type: "ITEM",
        name: "Palantir",
        item: { itemTypeId: type.data.id },
      });
      expect(relic.ok, relic.text).toBe(true);

      const refused = await rw.run<{ error: string }>("delete_entity_type", {
        slug: "relics",
      });
      expect(refused.ok).toBe(false);
      expect(refused.data.error).toMatch(/1 entity/i);

      const impact = await rw.run<{ entities: number }>(
        "get_entity_type_deletion_impact",
        { slug: "relics" },
      );
      expect(impact.ok, impact.text).toBe(true);
      expect(impact.data.entities).toBe(1);

      const cascaded = await rw.run("delete_entity_type", {
        slug: "relics",
        entities: "delete",
      });
      expect(cascaded.ok, cascaded.text).toBe(true);

      const gone = await rw.run("get_entity", { entitySlug: "palantir" });
      expect(gone.ok).toBe(false);
    });

    it("defines a stat block on a type and reads an item's values back with units and sections", async () => {
      const type = await rw.run<{ id: string }>("create_entity_type", {
        name: "Starships",
        icon: "rocket",
        fieldSchema: [
          {
            key: "ammo",
            label: "Ammo",
            type: "number",
            unit: "rounds",
            min: 0,
            max: 500,
            section: "Offense",
          },
          { key: "cloaked", label: "Cloak", type: "boolean" },
          { key: "home_port", label: "Home port", type: "entity_ref" },
        ],
      });
      expect(type.ok, type.text).toBe(true);
      // A location, so the round trip test's character list stays as it is.
      const port = await rw.run<{ id: string }>("create_entity", {
        type: "LOCATION",
        name: "Saltmere",
      });
      const ship = await rw.run<{ slug: string }>("create_entity", {
        type: "ITEM",
        name: "Tern",
        item: {
          itemTypeId: type.data.id,
          fields: { ammo: 240, cloaked: true, home_port: port.data.id },
        },
      });
      expect(ship.ok, ship.text).toBe(true);

      const read = await ro.run<{ fieldValues: unknown[] }>("get_entity", {
        entitySlug: "tern",
      });

      expect(read.ok, read.text).toBe(true);
      expect(read.data.fieldValues).toEqual([
        {
          key: "cloaked",
          label: "Cloak",
          type: "boolean",
          value: true,
          display: "Yes",
        },
        {
          key: "home_port",
          label: "Home port",
          type: "entity_ref",
          value: port.data.id,
          display: "Saltmere",
          entity: {
            id: port.data.id,
            name: "Saltmere",
            slug: "saltmere",
            type: "LOCATION",
          },
        },
        {
          key: "ammo",
          label: "Ammo",
          type: "number",
          value: 240,
          display: "240 rounds",
          section: "Offense",
          unit: "rounds",
          min: 0,
          max: 500,
        },
      ]);
    });

    it("saves a field placed on the sheet and refuses an unknown placement", async () => {
      const type = await rw.run<{ fieldSchema: unknown[] }>(
        "create_entity_type",
        {
          name: "Duelists",
          fieldSchema: [
            { key: "rank", label: "Rank", type: "text" },
            {
              key: "might",
              label: "Might",
              type: "number",
              display: "box",
              placement: "sheet",
            },
          ],
        },
      );
      expect(type.ok, type.text).toBe(true);
      expect(type.data.fieldSchema).toEqual([
        { key: "rank", label: "Rank", type: "text" },
        {
          key: "might",
          label: "Might",
          type: "number",
          display: "box",
          placement: "sheet",
        },
      ]);

      const refused = await rw.run("create_entity_type", {
        name: "Brawlers",
        fieldSchema: [
          { key: "rank", label: "Rank", type: "text", placement: "sidebar" },
        ],
      });
      expect(refused.ok).toBe(false);
    });

    it("reads a signed number field's values back with their sign", async () => {
      const type = await rw.run<{ id: string }>("create_entity_type", {
        name: "Duelists",
        fieldSchema: [
          {
            key: "initiative",
            label: "Initiative",
            type: "number",
            format: "signed",
          },
          { key: "parry", label: "Parry", type: "number", format: "signed" },
        ],
      });
      expect(type.ok, type.text).toBe(true);
      const duelist = await rw.run("create_entity", {
        type: "ITEM",
        name: "Vess",
        item: {
          itemTypeId: type.data.id,
          fields: { initiative: 0, parry: -2 },
        },
      });
      expect(duelist.ok, duelist.text).toBe(true);

      const read = await ro.run<{ fieldValues: unknown[] }>("get_entity", {
        entitySlug: "vess",
      });

      expect(read.ok, read.text).toBe(true);
      expect(read.data.fieldValues).toEqual([
        {
          key: "initiative",
          label: "Initiative",
          type: "number",
          value: 0,
          display: "+0",
        },
        {
          key: "parry",
          label: "Parry",
          type: "number",
          value: -2,
          display: "\u22122",
        },
      ]);
    });

    it("builds a ship sheet with dice, a pool, and calculated values, and reads it back described", async () => {
      const type = await rw.run<{ id: string }>("create_entity_type", {
        name: "Ships",
        fieldSchema: [
          { key: "cargo", label: "Cargo", type: "number", unit: "SCU" },
          { key: "crew", label: "Crew", type: "number" },
          { key: "speed", label: "SCM speed", type: "number", unit: "m/s" },
          {
            key: "shields",
            label: "Shields",
            type: "pool",
            section: "Defense",
          },
          { key: "alpha_damage", label: "Alpha damage", type: "number" },
          { key: "fire_rate", label: "Fire rate", type: "number", unit: "rpm" },
          { key: "spread", label: "Spread", type: "dice" },
          {
            key: "evasion",
            label: "Evasion",
            type: "number",
            format: "percent",
            decimals: 1,
          },
          {
            key: "dps",
            label: "DPS",
            type: "calculated",
            formula: "alpha_damage * fire_rate / 60",
            decimals: 1,
          },
          {
            key: "cargo_per_crew",
            label: "Cargo per crew",
            type: "calculated",
            formula: "cargo / crew",
          },
        ],
      });
      expect(type.ok, type.text).toBe(true);
      const ship = await rw.run("create_entity", {
        type: "ITEM",
        name: "Gladius",
        item: {
          itemTypeId: type.data.id,
          fields: {
            cargo: 46,
            crew: 0,
            speed: 205,
            shields: { current: 3840, max: 3840 },
            alpha_damage: 130,
            fire_rate: 400,
            spread: "2d6+1",
            evasion: 0.253,
          },
        },
      });
      expect(ship.ok, ship.text).toBe(true);

      const read = await ro.run<{ fieldValues: unknown[] }>("get_entity", {
        entitySlug: "gladius",
      });

      expect(read.ok, read.text).toBe(true);
      expect(read.data).not.toHaveProperty("calculated");
      expect(read.data.fieldValues).toEqual([
        {
          key: "cargo",
          label: "Cargo",
          type: "number",
          value: 46,
          display: "46 SCU",
          unit: "SCU",
        },
        { key: "crew", label: "Crew", type: "number", value: 0, display: "0" },
        {
          key: "speed",
          label: "SCM speed",
          type: "number",
          value: 205,
          display: "205 m/s",
          unit: "m/s",
        },
        {
          key: "alpha_damage",
          label: "Alpha damage",
          type: "number",
          value: 130,
          display: "130",
        },
        {
          key: "fire_rate",
          label: "Fire rate",
          type: "number",
          value: 400,
          display: "400 rpm",
          unit: "rpm",
        },
        {
          key: "spread",
          label: "Spread",
          type: "dice",
          value: "2d6+1",
          display: "2d6+1",
        },
        {
          key: "evasion",
          label: "Evasion",
          type: "number",
          value: 0.253,
          display: "25.3%",
        },
        {
          key: "dps",
          label: "DPS",
          type: "calculated",
          value: 866.6666666666666,
          display: "866.7",
        },
        {
          key: "cargo_per_crew",
          label: "Cargo per crew",
          type: "calculated",
          display: "",
          error: "Crew is 0, so Cargo can't be divided by it.",
        },
        {
          key: "shields",
          label: "Shields",
          type: "pool",
          value: { current: 3840, max: 3840 },
          display: "3,840 / 3,840",
          section: "Defense",
        },
      ]);

      const refused = await rw.run<{ error: string }>("update_entity", {
        entitySlug: "gladius",
        item: { fields: { dps: 900 } },
      });
      expect(refused.ok).toBe(false);
      expect(refused.data.error).toBe(
        "Invalid custom fields: DPS is calculated from Alpha damage and Fire rate; change those instead.",
      );
    });

    it("builds the spaceship worked example from two types and reads the ship's complete sheet", async () => {
      const weapons = await rw.run<{ id: string }>("create_entity_type", {
        name: "Ship guns",
        fieldSchema: [
          {
            key: "size",
            label: "Size",
            type: "select",
            options: ["S1", "S2", "S3"],
          },
          { key: "alpha_damage", label: "Alpha damage", type: "number" },
          { key: "fire_rate", label: "Fire rate", type: "number", unit: "rpm" },
          {
            key: "dps",
            label: "DPS",
            type: "calculated",
            formula: "alpha_damage * fire_rate / 60",
            decimals: 1,
          },
        ],
      });
      expect(weapons.ok, weapons.text).toBe(true);
      const ships = await rw.run<{ id: string }>("create_entity_type", {
        name: "Fighters",
        fieldSchema: [
          { key: "cargo", label: "Cargo", type: "number", unit: "SCU" },
          { key: "scm_speed", label: "SCM speed", type: "number", unit: "m/s" },
          { key: "crew", label: "Crew", type: "number" },
          { key: "shields", label: "Shields", type: "pool", poolStyle: "bar" },
          { key: "quantum_fuel", label: "Quantum fuel", type: "pool" },
          {
            key: "hardpoints",
            label: "Hardpoints",
            type: "table",
            columns: [
              { key: "hardpoint", label: "Hardpoint", type: "text" },
              {
                key: "hardpoint_size",
                label: "Size",
                type: "select",
                options: ["S1", "S2", "S3"],
              },
              {
                key: "mount",
                label: "Mount",
                type: "select",
                options: ["Fixed", "Gimbal", "Turret"],
              },
              {
                key: "weapon",
                label: "Weapon",
                type: "entity_ref",
                entityTypeId: "ship-guns",
              },
              {
                key: "dps",
                label: "DPS",
                type: "calculated",
                formula: "weapon.dps",
                decimals: 1,
              },
            ],
          },
          {
            key: "total_dps",
            label: "Total DPS",
            type: "calculated",
            formula: "sum(hardpoints.dps)",
            decimals: 1,
          },
        ],
      });
      expect(ships.ok, ships.text).toBe(true);
      const massDriver = await rw.run<{ id: string }>("create_entity", {
        type: "ITEM",
        name: "Mass driver S3",
        item: {
          itemTypeId: weapons.data.id,
          fields: { size: "S3", alpha_damage: 130, fire_rate: 400 },
        },
      });
      expect(massDriver.ok, massDriver.text).toBe(true);
      const ship = await rw.run("create_entity", {
        type: "ITEM",
        name: "Hornet",
        item: {
          itemTypeId: ships.data.id,
          fields: {
            cargo: 46,
            scm_speed: 205,
            crew: 2,
            shields: { current: 3840, max: 3840 },
            quantum_fuel: { current: 583, max: 583 },
            hardpoints: [
              {
                id: "nose",
                cells: {
                  hardpoint: "Nose",
                  hardpoint_size: "S3",
                  mount: "Gimbal",
                  weapon: "mass-driver-s3",
                },
              },
            ],
          },
        },
      });
      expect(ship.ok, ship.text).toBe(true);
      // A second hardpoint, added without resending the first.
      const fitted = await rw.run("update_entity", {
        entitySlug: "hornet",
        item: {
          fields: {
            hardpoints: {
              add: [
                {
                  cells: {
                    hardpoint: "Left wing",
                    hardpoint_size: "S3",
                    mount: "Gimbal",
                    weapon: "mass-driver-s3",
                  },
                },
              ],
            },
          },
        },
      });
      expect(fitted.ok, fitted.text).toBe(true);

      const read = await ro.run<{
        fieldValues: { key: string; value: unknown }[];
      }>("get_entity", { entitySlug: "hornet" });

      expect(read.ok, read.text).toBe(true);
      const rows = read.data.fieldValues.find((f) => f.key === "hardpoints")
        ?.value as { id: string }[];
      const wingId = rows[1]!.id;
      expect(wingId).toMatch(/^r[0-9a-z]{7}$/);
      const weapon = {
        id: massDriver.data.id,
        name: "Mass driver S3",
        slug: "mass-driver-s3",
        type: "ITEM",
      };
      const hardpointCells = (hardpoint: string) => ({
        hardpoint: { label: "Hardpoint", value: hardpoint, display: hardpoint },
        hardpoint_size: { label: "Size", value: "S3", display: "S3" },
        mount: { label: "Mount", value: "Gimbal", display: "Gimbal" },
        weapon: {
          label: "Weapon",
          value: massDriver.data.id,
          display: "Mass driver S3",
          entity: weapon,
        },
        dps: { label: "DPS", value: (130 * 400) / 60, display: "866.7" },
      });
      const storedCells = (hardpoint: string) => ({
        hardpoint,
        hardpoint_size: "S3",
        mount: "Gimbal",
        weapon: massDriver.data.id,
      });
      expect(read.data.fieldValues).toEqual([
        {
          key: "cargo",
          label: "Cargo",
          type: "number",
          value: 46,
          display: "46 SCU",
          unit: "SCU",
        },
        {
          key: "scm_speed",
          label: "SCM speed",
          type: "number",
          value: 205,
          display: "205 m/s",
          unit: "m/s",
        },
        { key: "crew", label: "Crew", type: "number", value: 2, display: "2" },
        {
          key: "shields",
          label: "Shields",
          type: "pool",
          value: { current: 3840, max: 3840 },
          display: "3,840 / 3,840",
        },
        {
          key: "quantum_fuel",
          label: "Quantum fuel",
          type: "pool",
          value: { current: 583, max: 583 },
          display: "583 / 583",
        },
        {
          key: "hardpoints",
          label: "Hardpoints",
          type: "table",
          value: [
            { id: "nose", cells: storedCells("Nose") },
            { id: wingId, cells: storedCells("Left wing") },
          ],
          display: "2 rows",
          rows: [
            { id: "nose", cells: hardpointCells("Nose") },
            { id: wingId, cells: hardpointCells("Left wing") },
          ],
        },
        {
          key: "total_dps",
          label: "Total DPS",
          type: "calculated",
          value: ((130 * 400) / 60) * 2,
          display: "1,733.3",
        },
      ]);
    });

    it("refuses the 0.12 ability modifier option, naming its replacement", async () => {
      const type = await rw.run<{ error: string }>("create_entity_type", {
        name: "Heroes",
        fieldSchema: [
          {
            key: "might",
            label: "Might",
            type: "number",
            abilityModifier: true,
          },
        ],
      });

      expect(type.ok).toBe(false);
      expect(type.data.error).toBe(
        'Field "might" uses abilityModifier, which is no longer supported. Use display "box" with a boxNote naming a calculated field, such as might_modifier with the formula floor((might - 10) / 2).',
      );
    });

    it("refuses an item value outside a number field's range", async () => {
      const type = await rw.run<{ id: string }>("create_entity_type", {
        name: "Starships",
        fieldSchema: [
          { key: "ammo", label: "Ammo", type: "number", min: 0, max: 500 },
        ],
      });
      const ship = await rw.run<{ error: string }>("create_entity", {
        type: "ITEM",
        name: "Tern",
        item: { itemTypeId: type.data.id, fields: { ammo: -1 } },
      });

      expect(ship.ok).toBe(false);
      expect(ship.data.error).toBe(
        "Invalid custom fields: Ammo (ammo) must be at least 0, got -1.",
      );
    });

    it("accepts custom types by slug for an item's type and a reference field's target, storing their ids", async () => {
      const weapons = await rw.run<{ id: string }>("create_entity_type", {
        name: "Sidearms",
      });
      expect(weapons.ok, weapons.text).toBe(true);
      const ships = await rw.run<{
        id: string;
        fieldSchema: unknown[];
      }>("create_entity_type", {
        name: "Gunships",
        fieldSchema: [
          {
            key: "main_gun",
            label: "Main gun",
            type: "entity_ref",
            entityTypeId: "sidearms",
          },
        ],
      });
      expect(ships.ok, ships.text).toBe(true);
      expect(ships.data.fieldSchema).toEqual([
        {
          key: "main_gun",
          label: "Main gun",
          type: "entity_ref",
          entityTypeId: weapons.data.id,
        },
      ]);

      const ship = await rw.run<{ item: { itemTypeId: string } }>(
        "create_entity",
        { type: "ITEM", name: "Skiff", item: { itemTypeId: "gunships" } },
      );

      expect(ship.ok, ship.text).toBe(true);
      expect(ship.data.item.itemTypeId).toBe(ships.data.id);
    });

    it("hides entity type write tools from a read-only credential", async () => {
      const tools = await ro.listTools();
      expect(tools).toContain("get_entity_type_deletion_impact");
      expect(tools).not.toContain("create_entity_type");
      expect(tools).not.toContain("delete_entity_type");
      expect(tools).not.toContain("update_project");
    });
  });

  // ---------------------------------------------------------------------------
  // World building round trip
  // ---------------------------------------------------------------------------

  describe("world building round trip", () => {
    it("orients with get_project", async () => {
      const res = await rw.run<{
        name: string;
        timeline: { mode: string; dateGuide: string };
        counts: { entities: Record<string, number> };
      }>("get_project");
      expect(res.ok).toBe(true);
      expect(res.data.name).toBe("MCP Test World");
      expect(res.data.counts).toBeDefined();
      expect(res.data.timeline.mode).toBe("standard");
      expect(res.data.timeline.dateGuide).toContain("YYYY-MM-DD");
      expect(res.data.timeline.dateGuide).toContain("calendar years");
    });

    it("explains custom-calendar date fields in get_project", async () => {
      const viewer = await module
        .get(WorldAccessService)
        .resolve(otherProjectSlug, { userId }, "author");
      await module.get(ProjectsService).saveTimelineConfig(viewer, {
        timelineMode: "custom",
        timelineStart: 35000,
        timelineEnd: 36000,
        timelineLabelPrefix: "Year ",
        timelineLabelSuffix: " AE",
      });
      const other = new TestMcpClient(
        app,
        `/v1/mcp/${otherProjectSlug}`,
        otherProjectKey,
      );
      const res = await other.run<{
        timeline: { mode: string; dateGuide: string };
      }>("get_project");
      expect(res.ok).toBe(true);
      expect(res.data.timeline.mode).toBe("custom");
      expect(res.data.timeline.dateGuide).toContain("dateValue");
      // The range is the chart's default view, not a limit on dates.
      expect(res.data.timeline.dateGuide).toContain(
        "the timeline is configured for 35000 to 36000; an event outside that range is allowed",
      );
      expect(res.data.timeline.dateGuide).toContain('"Year 35000 AE"');
    });

    it("points timeline write tools at the date guide", async () => {
      const tools = await rw.listToolsFull();
      const byName = new Map(tools.map((t) => [t.name, t]));
      const timeline = byName.get("timeline")!;
      expect(timeline.description).toContain("timeline.dateGuide");
      const lists = timeline.inputSchema!.properties! as Record<
        string,
        {
          description?: string;
          items: { properties: Record<string, { description?: string }> };
        }
      >;
      for (const list of ["create_events", "create_eras"]) {
        expect(lists[list]?.description).toContain("timeline.dateGuide");
      }
      const event = lists.create_events!.items.properties;
      expect(event.date?.description).toContain("YYYY-MM-DD");
      expect(event.dateValue?.description).toContain("custom-calendar");
    });

    it("creates entities with tags, relationships, and reads them back", async () => {
      const gandalf = await rw.run<{ slug: string; tags: string[] }>(
        "create_entity",
        {
          type: "CHARACTER",
          name: "Gandalf",
          summary: "A wizard",
          tags: ["wizard", "istari"],
          character: { species: "Maia", role: "mentor" },
        },
      );
      expect(gandalf.ok, gandalf.text).toBe(true);
      expect(gandalf.data.slug).toBe("gandalf");
      expect(gandalf.data.tags.sort()).toEqual(["istari", "wizard"]);

      const frodo = await rw.run<{ slug: string }>("create_entity", {
        type: "CHARACTER",
        name: "Frodo",
      });
      const shire = await rw.run<{ slug: string }>("create_entity", {
        type: "LOCATION",
        name: "The Shire",
        location: { region: "Eriador" },
      });
      expect(frodo.ok && shire.ok).toBe(true);

      const rel = await rw.run<{ id: string }>("create_relationship", {
        sourceEntitySlug: "gandalf",
        targetEntitySlug: "frodo",
        label: "Mentor",
        targetLabel: "Mentored by",
      });
      expect(rel.ok, rel.text).toBe(true);

      const hub = await rw.run<{
        relationships: { label: string; other: { slug: string } }[];
        tags: string[];
      }>("get_entity", { entitySlug: "gandalf" });
      expect(hub.ok).toBe(true);
      expect(hub.data.relationships[0]).toMatchObject({
        label: "Mentor",
        other: { slug: "frodo" },
      });

      const listed = await ro.run<{ slug: string }[]>("list_entities", {
        type: "CHARACTER",
      });
      expect(listed.data.map((e) => e.slug).sort()).toEqual([
        "frodo",
        "gandalf",
      ]);

      const tags = await ro.run<{ name: string }[]>("list_tags");
      expect(tags.data.map((t) => t.name).sort()).toEqual(["istari", "wizard"]);

      const rels = await ro.run<unknown[]>("list_relationships", {
        entitySlug: "frodo",
      });
      expect(rels.data).toHaveLength(1);

      const updated = await rw.run<{ tags: string[]; summary: string }>(
        "update_entity",
        {
          entitySlug: "gandalf",
          summary: "Gandalf the Grey",
          tags: ["wizard"],
        },
      );
      expect(updated.ok).toBe(true);
      expect(updated.data.tags).toEqual(["wizard"]);

      const delRel = await rw.run("delete_relationship", {
        relationshipId: rel.data.id,
      });
      expect(delRel.ok).toBe(true);
    });

    it("writes and reads lore", async () => {
      const article = await rw.run<{
        slug: string;
        entities: { slug: string }[];
      }>("create_lore_article", {
        title: "The Istari",
        content: "Five wizards were sent to Middle-earth.",
        category: "history",
        entitySlugs: ["gandalf"],
        tags: ["wizard"],
      });
      expect(article.ok, article.text).toBe(true);
      expect(article.data.entities[0]?.slug).toBe("gandalf");

      const fetched = await ro.run<{ content: string; tags: string[] }>(
        "get_lore_article",
        { articleSlug: article.data.slug },
      );
      expect(fetched.data.content).toContain("Five wizards");

      const updated = await rw.run<{ content: string }>("update_lore_article", {
        articleSlug: article.data.slug,
        content: "Five wizards, the Istari, were sent to Middle-earth.",
      });
      expect(updated.data.content).toContain("Istari");

      const list = await ro.run<{ slug: string }[]>("list_lore_articles", {
        entitySlug: "gandalf",
      });
      expect(list.data).toHaveLength(1);
    });

    it("organizes lore with categories, sub-articles, and an infobox", async () => {
      const parent = await rw.run<{ slug: string; category: string }>(
        "create_lore_article",
        {
          title: "Orders of Wizards",
          content: "Lead.\n\n## The Istari\n\nFive were sent.",
          category: "Peoples",
        },
      );
      expect(parent.ok, parent.text).toBe(true);
      expect(parent.data.category).toBe("Peoples");

      const child = await rw.run<{
        slug: string;
        category: string;
        infobox: { label: string; value: string }[];
        parentArticle: { slug: string };
      }>("create_lore_article", {
        title: "The Blue Wizards",
        content: "They went east.",
        category: "peoples",
        parentArticleSlug: parent.data.slug,
        infobox: [{ label: "Number", value: "Two" }],
      });
      expect(child.ok, child.text).toBe(true);
      expect({
        category: child.data.category,
        parent: child.data.parentArticle.slug,
        infobox: child.data.infobox,
      }).toEqual({
        category: "Peoples",
        parent: parent.data.slug,
        infobox: [{ label: "Number", value: "Two" }],
      });

      const fetched = await ro.run<{
        ancestors: { slug: string }[];
      }>("get_lore_article", { articleSlug: child.data.slug });
      expect(fetched.data.ancestors.map((a) => a.slug)).toEqual([
        parent.data.slug,
      ]);

      const renamed = await rw.run<{ name: string }>("update_lore_category", {
        category: "PEOPLES",
        name: "Peoples and orders",
      });
      expect(renamed.ok, renamed.text).toBe(true);
      expect(renamed.data.name).toBe("Peoples and orders");

      await rw.run("create_lore_article", {
        title: "The Long Count",
        content: "Years are counted from the founding.",
        category: "Calendars",
      });
      const reordered = await rw.run<{ name: string }[]>(
        "reorder_lore_categories",
        { categories: ["Calendars", "history", "Peoples and orders"] },
      );
      expect(reordered.ok, reordered.text).toBe(true);

      const listed = await ro.run<
        { name: string; sortOrder: number; articleCount: number }[]
      >("list_lore_categories", {});
      expect(
        listed.data.map(({ name, sortOrder, articleCount }) => ({
          name,
          sortOrder,
          articleCount,
        })),
      ).toEqual([
        { name: "Calendars", sortOrder: 0, articleCount: 1 },
        { name: "history", sortOrder: 1, articleCount: 1 },
        { name: "Peoples and orders", sortOrder: 2, articleCount: 2 },
      ]);

      const uncategorized = await rw.run<{ category?: string }>(
        "update_lore_article",
        { articleSlug: child.data.slug, category: null },
      );
      expect(uncategorized.ok, uncategorized.text).toBe(true);
      expect(uncategorized.data.category).toBeUndefined();
    });

    it("reports an unknown category by name when renaming", async () => {
      const res = await rw.run<{ error: string }>("update_lore_category", {
        category: "Nonexistent",
        name: "Anything",
      });
      expect(res.ok).toBe(false);
      expect(res.data.error).toMatch(
        /^No lore category is called "Nonexistent"\. Existing categories: /,
      );
    });

    it("builds a timeline with eras", async () => {
      const era = await rw.run<{ slug: string }>("create_era", {
        name: "Third Age",
        startDate: 0,
        endDate: 3021,
      });
      expect(era.ok, era.text).toBe(true);

      const ev = await rw.run<{
        id: string;
        sortOrder: number;
        entities: { slug: string }[];
      }>("create_timeline_event", {
        name: "Bilbo's party",
        date: "TA 3001",
        dateValue: 3001,
        significance: "major",
        eraSlug: era.data.slug,
        entitySlugs: ["frodo", "gandalf"],
      });
      expect(ev.ok, ev.text).toBe(true);
      expect(ev.data.entities.map((e) => e.slug).sort()).toEqual([
        "frodo",
        "gandalf",
      ]);

      const second = await rw.run<{ sortOrder: number }>(
        "create_timeline_event",
        { name: "Council of Elrond", date: "TA 3018" },
      );
      expect(second.data.sortOrder).toBe(ev.data.sortOrder + 1);

      const timeline = await ro.run<{ id: string }[]>("get_timeline", {
        entitySlug: "frodo",
      });
      expect(timeline.data).toHaveLength(1);

      const one = await ro.run<{ name: string }>("get_timeline_event", {
        eventId: ev.data.id,
      });
      expect(one.data.name).toBe("Bilbo's party");

      const eras = await ro.run<unknown[]>("list_eras");
      expect(eras.data).toHaveLength(1);
    });

    it("builds a storyboard down to scene prose", async () => {
      const work = await rw.run<{ slug: string }>("create_work", {
        title: "The Fellowship of the Ring",
      });
      expect(work.ok, work.text).toBe(true);

      const chapter = await rw.run<{ id: string; sequenceNumber: number }>(
        "create_chapter",
        {
          workSlug: work.data.slug,
          title: "A Long-expected Party",
        },
      );
      expect(chapter.ok, chapter.text).toBe(true);
      expect(chapter.data.sequenceNumber).toBe(1);

      const scene = await rw.run<{ id: string; sequenceNumber: number }>(
        "create_scene",
        {
          chapterId: chapter.data.id,
          title: "The party",
          content: "When Mr. Bilbo Baggins of Bag End announced...",
          povCharacterSlug: "frodo",
          locationSlug: "the-shire",
        },
      );
      expect(scene.ok, scene.text).toBe(true);
      expect(scene.data.sequenceNumber).toBe(1);

      const scenes = await ro.run<
        {
          wordCount: number;
          draftStatus: string;
          characters: { entity: { slug: string } }[];
          location: { slug: string };
        }[]
      >("list_scenes", { chapterId: chapter.data.id });
      expect(scenes.data[0]).not.toHaveProperty("content");
      expect(scenes.data[0]?.wordCount).toBe(8);
      expect(scenes.data[0]?.draftStatus).toBe("outline");
      expect(scenes.data[0]?.characters[0]?.entity.slug).toBe("frodo");
      expect(scenes.data[0]?.location.slug).toBe("the-shire");

      const prose = await ro.run<{ text: string; nextOffset: number | null }>(
        "get_scene_manuscript",
        { sceneId: scene.data.id },
      );
      expect(prose.data.text).toBe(
        "When Mr. Bilbo Baggins of Bag End announced...",
      );
      expect(prose.data).not.toHaveProperty("nextOffset");

      const edited = await rw.run<{
        content: string;
        wordCount: number;
        draftStatus: string;
      }>("update_scene", {
        sceneId: scene.data.id,
        content: "Revised opening.",
        draftStatus: "drafting",
      });
      expect(edited.data).toMatchObject({
        content: "Revised opening.",
        wordCount: 2,
        draftStatus: "drafting",
      });

      const plotline = await rw.run<{ slug: string }>("create_plotline", {
        name: "The Ring",
      });
      const point = await rw.run<{ id: string }>("create_plot_point", {
        plotlineSlug: plotline.data.slug,
        title: "Inciting incident",
        sequenceNumber: 1,
        sceneId: scene.data.id,
        entitySlugs: ["frodo"],
      });
      expect(point.ok, point.text).toBe(true);

      const pl = await ro.run<{ plotPoints: { title: string }[] }>(
        "get_plotline",
        { plotlineSlug: plotline.data.slug },
      );
      expect(pl.data.plotPoints[0]?.title).toBe("Inciting incident");

      const overview = await ro.run<{
        works: unknown[];
        plotlines: unknown[];
      }>("get_storyboard");
      expect(overview.data.works).toHaveLength(1);
      expect(overview.data.plotlines).toHaveLength(1);

      const w = await ro.run<{ chapters: unknown[] }>("get_work", {
        workSlug: work.data.slug,
      });
      expect(w.data.chapters).toHaveLength(1);
    });

    it("searches across every content kind", async () => {
      const all = await ro.run<{
        results: { kind: string; name: string }[];
        total: number;
      }>("search_project", { query: "bilbo" });
      expect(all.ok).toBe(true);
      const kinds = new Set(all.data.results.map((r) => r.kind));
      expect(kinds.has("timeline")).toBe(true);
      // "Bilbo" appears in the original scene prose which was later revised,
      // and in the timeline event name.
      const onlyLore = await ro.run<{ results: { kind: string }[] }>(
        "search_project",
        { query: "wizards", types: ["lore"] },
      );
      expect(onlyLore.data.results.every((r) => r.kind === "lore")).toBe(true);
      expect(onlyLore.data.results.length).toBeGreaterThan(0);
    });

    it("blocks cross-project references in write tools", async () => {
      const other = new TestMcpClient(
        app,
        `/v1/mcp/${otherProjectSlug}`,
        otherProjectKey,
      );
      const foreignEvent = await other.run<{ id: string }>(
        "create_timeline_event",
        { name: "Foreign", date: "1" },
      );
      expect(foreignEvent.ok, foreignEvent.text).toBe(true);

      const work = await rw.run<{ slug: string }>("create_work", {
        title: "Cross",
      });
      const chapter = await rw.run<{ id: string }>("create_chapter", {
        workSlug: work.data.slug,
        title: "C",
      });
      const res = await rw.run<{ error: string }>("create_scene", {
        chapterId: chapter.data.id,
        timelineEventId: foreignEvent.data.id,
      });
      expect(res.ok).toBe(false);
      expect(res.data.error).toContain("does not belong to this project");
    });

    it("deletes an entity (destructive tool)", async () => {
      const res = await rw.run("delete_entity", { entitySlug: "the-shire" });
      expect(res.ok).toBe(true);
      const gone = await ro.run("get_entity", { entitySlug: "the-shire" });
      expect(gone.ok).toBe(false);
    });

    it("drafts a long scene in appended parts and reads it back a page at a time", async () => {
      const work = await rw.run<{ slug: string }>("create_work", {
        title: "The Long Draft",
      });
      const chapter = await rw.run<{ id: string }>("create_chapter", {
        workSlug: work.data.slug,
        title: "Opening",
      });
      const scene = await rw.run<{ id: string }>("create_scene", {
        chapterId: chapter.data.id,
        title: "Arrival",
      });

      // Each part is 600 five-letter words plus spaces: 3,600 characters.
      const part = (word: string) => Array(600).fill(word).join(" ");
      const first = await rw.run<{ wordCount: number }>(
        "write_scene_manuscript",
        { sceneId: scene.data.id, content: part("alpha") },
      );
      expect(first.ok, first.text).toBe(true);
      expect(first.data.wordCount).toBe(600);
      const second = await rw.run<{
        id: string;
        wordCount: number;
        draftStatus: string;
      }>("write_scene_manuscript", {
        sceneId: scene.data.id,
        content: part("omega"),
        mode: "append",
        draftStatus: "drafting",
      });
      expect(second.data).toMatchObject({
        id: scene.data.id,
        wordCount: 1200,
        draftStatus: "drafting",
      });
      expect(second.data).not.toHaveProperty("content");

      const whole = `${part("alpha")}\n\n${part("omega")}`;
      const pages: string[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const page: {
          ok: boolean;
          text: string;
          data: {
            text: string;
            nextOffset: number | null;
            totalCharacters: number;
          };
        } = await ro.run("get_scene_manuscript", {
          sceneId: scene.data.id,
          offset,
          maxCharacters: 2000,
        });
        expect(page.ok, page.text).toBe(true);
        expect(page.data.totalCharacters).toBe(whole.length);
        expect(page.data.text.length).toBeLessThanOrEqual(2000);
        // Pages break between words, never inside one.
        expect(page.data.text).toMatch(/^(alpha|omega|\n)/);
        pages.push(page.data.text);
        offset = page.data.nextOffset ?? null;
      }
      expect(pages.length).toBeGreaterThan(3);
      expect(pages.join("")).toBe(whole);
    });

    it("appends to a manuscript with a long run of inner spaces quickly", async () => {
      const work = await rw.run<{ slug: string }>("create_work", {
        title: "Wide Margins",
      });
      const chapter = await rw.run<{ id: string }>("create_chapter", {
        workSlug: work.data.slug,
        title: "Gap",
      });
      const scene = await rw.run<{ id: string }>("create_scene", {
        chapterId: chapter.data.id,
        title: "Pause",
      });
      const stored = `Before${" ".repeat(90_000)}after.  \n`;
      await rw.run("write_scene_manuscript", {
        sceneId: scene.data.id,
        content: stored,
      });

      const start = performance.now();
      const appended = await rw.run("write_scene_manuscript", {
        sceneId: scene.data.id,
        content: "\n  More.",
        mode: "append",
      });
      const elapsed = performance.now() - start;

      expect(appended.ok, appended.text).toBe(true);
      expect(elapsed).toBeLessThan(2000);
      const saved = await prisma.scene.findUniqueOrThrow({
        where: { id: scene.data.id },
        select: { content: true },
      });
      expect(saved.content).toBe(`Before${" ".repeat(90_000)}after.\n\nMore.`);
    }, 60_000);

    it("refuses an append that would take a manuscript past 100,000 characters", async () => {
      const work = await rw.run<{ slug: string }>("create_work", {
        title: "Full Book",
      });
      const chapter = await rw.run<{ id: string }>("create_chapter", {
        workSlug: work.data.slug,
        title: "Brim",
      });
      const scene = await rw.run<{ id: string }>("create_scene", {
        chapterId: chapter.data.id,
        title: "Overflow",
      });
      await rw.run("write_scene_manuscript", {
        sceneId: scene.data.id,
        content: "a".repeat(99_990),
      });

      const res = await rw.run("write_scene_manuscript", {
        sceneId: scene.data.id,
        content: "Ten more words would not fit here.",
        mode: "append",
      });

      expect(res.ok).toBe(false);
      expect(res.text).toContain(
        "Appending this would make the manuscript 100026 characters long, over the limit of 100000.",
      );
      const saved = await prisma.scene.findUniqueOrThrow({
        where: { id: scene.data.id },
        select: { content: true },
      });
      expect(saved.content).toBe("a".repeat(99_990));
    });

    it("refuses a lore article body over 100,000 characters", async () => {
      const res = await rw.run("create_lore_article", {
        title: "Endless Saga",
        content: "a".repeat(100_001),
      });
      expect(res.ok).toBe(false);
      expect(res.text).toBe(
        "create_articles.0.content must be shorter than or equal to 100000 characters",
      );
      const stored = await prisma.loreArticle.count({
        where: { title: "Endless Saga" },
      });
      expect(stored).toBe(0);
    });

    it("reorders chapters and moves scenes through MCP", async () => {
      const work = await rw.run<{ slug: string }>("create_work", {
        title: "Order Book",
      });
      const one = await rw.run<{ id: string }>("create_chapter", {
        workSlug: work.data.slug,
        title: "One",
      });
      const two = await rw.run<{ id: string }>("create_chapter", {
        workSlug: work.data.slug,
        title: "Two",
      });
      const a = await rw.run<{ id: string }>("create_scene", {
        chapterId: one.data.id,
        title: "A",
      });
      const b = await rw.run<{ id: string }>("create_scene", {
        chapterId: two.data.id,
        title: "B",
      });

      const reordered = await rw.run<{ chapters: { title: string }[] }>(
        "reorder_chapters",
        { workSlug: work.data.slug, chapterIds: [two.data.id, one.data.id] },
      );
      expect(reordered.ok, reordered.text).toBe(true);
      expect(reordered.data.chapters.map((c) => c.title)).toEqual([
        "Two",
        "One",
      ]);

      const moved = await rw.run<{ title: string }[]>("reorder_scenes", {
        chapterId: two.data.id,
        sceneIds: [a.data.id, b.data.id],
      });
      expect(moved.ok, moved.text).toBe(true);
      expect(moved.data.map((s) => s.title)).toEqual(["A", "B"]);

      const stale = await rw.run<{ error: string }>("reorder_scenes", {
        chapterId: two.data.id,
        sceneIds: [b.data.id],
      });
      expect(stale.ok).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // REST behaviour of API keys is unchanged
  // ---------------------------------------------------------------------------

  describe("era tools", () => {
    it("moves an era and its events in one change that a single undo reverts", async () => {
      const project = await module
        .get(ProjectsService)
        .create(userId, { name: "Era Move World" });
      const key = (
        await module.get(ApiKeysService).create(project.id, userId, {
          name: "eras",
          permissions: "READ_WRITE",
        })
      ).key;
      const client = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key);

      const era = await client.run<{ id: string; slug: string }>("create_era", {
        name: "Reconstruction",
        startDate: 2040,
        endDate: 2045,
      });
      const event = await client.run<{ id: string }>("create_timeline_event", {
        name: "Founding",
        date: "2041-03-31",
        eraSlug: era.data.slug,
      });

      const moved = await client.run<{
        era: { startDate: number; endDate: number };
        events: { id: string; date: string }[];
      }>("shift_era", { eraSlug: era.data.slug, amount: 2, unit: "year" });
      expect(moved.ok, moved.text).toBe(true);
      expect(moved.data.era).toMatchObject({ startDate: 2042, endDate: 2047 });
      expect(moved.data.events).toEqual([
        expect.objectContaining({ id: event.data.id, date: "2043-03-31" }),
      ]);

      const entries = await prisma.ledgerEntry.findMany({
        where: {
          projectId: project.id,
          targetId: { in: [era.data.id, event.data.id] },
          operation: "UPDATE",
        },
        select: { id: true, targetModel: true, operationId: true },
      });
      const eraEntry = entries.find((e) => e.targetModel === "Era")!;
      expect(entries.map((e) => e.operationId)).toEqual([
        eraEntry.id,
        eraEntry.id,
      ]);
    });

    it("refuses to move a standard-calendar era by a plain value", async () => {
      const era = await rw.run<{ slug: string }>("create_era", {
        name: "Long Peace",
        startDate: 2100,
        endDate: 2150,
      });
      // The read-write key's world uses the standard calendar, so "value"
      // is the wrong unit for it.
      const res = await rw.run<{ error: string }>("shift_era", {
        eraSlug: era.data.slug,
        amount: 5,
        unit: "value",
      });
      expect(res.ok).toBe(false);
      expect(res.data.error).toBe(
        'This world uses the standard calendar, so eras move by "year", "month", or "day".',
      );
    });
  });

  describe("REST API keys", () => {
    it("scopes REST access to the key's project", async () => {
      const own = await request(app.getHttpServer())
        .get(`/v1/projects/${projectSlug}/entities`)
        .set("Authorization", `Bearer ${readWriteKey}`);
      expect(own.status).toBe(200);

      const other = await request(app.getHttpServer())
        .get(`/v1/projects/${otherProjectSlug}/entities`)
        .set("Authorization", `Bearer ${readWriteKey}`);
      expect(other.status).toBe(403);
    });

    it("rejects REST writes with a read-only key", async () => {
      const res = await request(app.getHttpServer())
        .post(`/v1/projects/${projectSlug}/entities`)
        .set("Authorization", `Bearer ${readOnlyKey}`)
        .send({ type: "CHARACTER", name: "Radagast" });
      expect(res.status).toBe(403);
    });

    it("serves project search over REST", async () => {
      const res = await request(app.getHttpServer())
        .get(`/v1/projects/${projectSlug}/search?q=gandalf`)
        .set("Authorization", `Bearer ${readOnlyKey}`);
      expect(res.status).toBe(200);
      expect(res.body.results.length).toBeGreaterThan(0);
    });
  });
});
