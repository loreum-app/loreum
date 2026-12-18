import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { INestApplication, RequestMethod, Type } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { DiscoveryService } from "@nestjs/core";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { WORLD_ACCESS, type WorldRouteAccess } from "./world-access.decorator";

/*
 * The canary leak test. A world holds a unique word, "zqxcanary", in every
 * place a player or the public must not read: records marked secret of each
 * kind, the `secrets` field, secret other names and status changes, what
 * the story cutoff hides, relationships that are secret or reach a secret
 * record, a secret record's gallery caption, text that links to a hidden
 * record, the authors' history, and comments and notes about hidden
 * records. The test then calls every GET route found in the route table
 * (so a route added later is covered without editing this test), with every
 * record id and slug in the world as its parameters and the canary in its
 * query, as a player, as an author viewing the world as that player, and
 * signed out against the public wiki; and every MCP read tool the player's
 * connection lists. No response may contain the canary.
 */

const CANARY = "zqxcanary";

type Session = { cookie: string; csrfToken: string; userId: string };

interface Route {
  name: string;
  path: string;
  access: WorldRouteAccess;
}

function pathsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" ? [value] : [""];
}

/** Every GET route that names a world, with its declared access. */
function worldGetRoutes(module: TestingModule): Route[] {
  const routes: Route[] = [];
  for (const wrapper of module.get(DiscoveryService).getControllers()) {
    const controller = wrapper.metatype as Type | null;
    if (typeof controller !== "function") continue;
    const prefixes = pathsOf(Reflect.getMetadata(PATH_METADATA, controller));
    const classAccess = Reflect.getMetadata(WORLD_ACCESS, controller) as
      WorldRouteAccess | undefined;
    const prototype = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const handler = prototype[name];
      if (name === "constructor" || typeof handler !== "function") continue;
      if (Reflect.getMetadata(METHOD_METADATA, handler) !== RequestMethod.GET) {
        continue;
      }
      const access =
        (Reflect.getMetadata(WORLD_ACCESS, handler) as
          WorldRouteAccess | undefined) ?? classAccess;
      if (!access) continue;
      for (const prefix of prefixes) {
        for (const path of pathsOf(
          Reflect.getMetadata(PATH_METADATA, handler),
        )) {
          const full = [prefix, path]
            .map((part) => part.replace(/^\/+|\/+$/g, ""))
            .filter(Boolean)
            .join("/");
          if (/:(projectSlug|slug)(?!\w)/.test(full)) {
            routes.push({
              name: `${controller.name}.${name}`,
              path: full,
              access,
            });
          }
        }
      }
    }
  }
  return routes;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

describe("Canary leak test (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let player: Session;
  let slug: string;
  let projectId: string;
  let memberId: string;
  /** Every id and slug in the world, to fill route and tool parameters. */
  let addresses: string[];
  const leaks: string[] = [];

  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
    "base64",
  );

  function as(
    session: Session | null,
    method: "get" | "post" | "patch",
    path: string,
  ) {
    const req = request(app.getHttpServer())[method](path);
    return session
      ? req.set("Cookie", session.cookie).set("x-csrf-token", session.csrfToken)
      : req;
  }

  /**
   * Records a leak when the canary is in `body`. A response may repeat what
   * the request sent, such as the address in a "not found" message or the
   * searched text, so `sent` (the request's own values) is removed first.
   */
  function record(
    where: string,
    received: string | undefined,
    sent: string[] = [],
  ) {
    let body = received ?? "";
    for (const value of sent) {
      if (!value) continue;
      for (const form of new Set([value, JSON.stringify(value).slice(1, -1)])) {
        body = body
          .split(form)
          .join("")
          .replace(new RegExp(escapeRegExp(form), "gi"), "");
      }
    }
    const index = body.toLowerCase().indexOf(CANARY);
    if (index >= 0) {
      leaks.push(
        `${where}: …${body.slice(Math.max(0, index - 80), index + 40)}…`,
      );
    }
  }

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    const signIn = async (email: string): Promise<Session> => {
      const auth = await createAuthenticatedUser(prisma, module, { email });
      return {
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
        userId: auth.user.id,
      };
    };
    owner = await signIn("gm@example.com");
    player = await signIn("mira@example.com");

    const created = await as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere" })
      .expect(201);
    slug = created.body.slug as string;
    projectId = created.body.id as string;
    const world = `/v1/projects/${slug}`;
    const post = (path: string, body: object) =>
      as(owner, "post", `${world}${path}`)
        .send(body)
        .expect((res) => {
          if (res.status !== 201) {
            throw new Error(`POST ${path}: ${res.status} ${res.text}`);
          }
        });
    const entity = async (body: object) =>
      (await post("/entities", { type: "CHARACTER", ...body })).body as {
        id: string;
        slug: string;
      };

    // Visible records.
    const kael = await entity({
      name: "Kael",
      summary: "A sailor.",
      secrets: "Kael fears the sea.",
    });
    const vela = await entity({
      name: "Vela",
      summary: "A harbor master.",
      secrets: `The ${CANARY} vela secrets mention [[Harbor Tales]].`,
    });
    const later = await entity({
      name: "Zqxcanary Later",
      summary: "Known by an earlier name at the cutoff.",
    });
    // Secret records of each kind.
    const secretOne = await entity({
      name: "Zqxcanary Secret One",
      summary: `${CANARY} summary`,
      secret: true,
    });
    const ally = await entity({
      name: "Hidden Ally",
      summary: `${CANARY} ally summary`,
      secret: true,
    });
    await post("/lore", {
      title: "Harbor Tales",
      content: "Sailors whisper of [[Hidden Ally]].",
    });
    await post("/lore", {
      title: "Zqxcanary Lore",
      content: `${CANARY} lore content`,
      secret: true,
    });
    await post("/relationships", {
      sourceEntitySlug: kael.slug,
      targetEntitySlug: vela.slug,
      label: "Bound to",
      targetLabel: "Bound to",
      description: `${CANARY} secret bond`,
      secret: true,
    });
    await post("/relationships", {
      sourceEntitySlug: kael.slug,
      targetEntitySlug: later.slug,
      label: "Trusts",
      targetLabel: "Trusted by",
    });
    await post("/relationships", {
      sourceEntitySlug: vela.slug,
      targetEntitySlug: secretOne.slug,
      label: "Knows",
      targetLabel: "Known by",
      description: `${CANARY} link to a secret entity`,
    });

    // Timeline: a secret era and event, and an event after the cutoff.
    const era = await prisma.era.create({
      data: {
        projectId,
        name: "Zqxcanary Era",
        slug: "zqxcanary-era",
        startDate: 1000,
        endDate: 1400,
        secret: true,
      },
    });
    const feast = await prisma.timelineEvent.create({
      data: {
        projectId,
        name: "Zqxcanary Feast",
        description: `${CANARY} feast`,
        date: "1300-01-01",
        sortOrder: 1,
        secret: true,
      },
    });
    await prisma.timelineEvent.create({
      data: {
        projectId,
        name: "Zqxcanary Future Battle",
        description: `${CANARY} after the cutoff`,
        date: "1800-01-01",
        sortOrder: 3,
      },
    });
    const elder = await entity({
      name: "Zqxcanary Hidden Elder",
      summary: `${CANARY} elder`,
      secret: true,
    });
    const council = await prisma.timelineEvent.create({
      data: { projectId, name: "Council", date: "1150-01-01", sortOrder: 0 },
    });
    await prisma.timelineEventEntity.create({
      data: { projectId, timelineEventId: council.id, entityId: elder.id },
    });
    const harvest = await prisma.timelineEvent.create({
      data: {
        projectId,
        name: "Harvest",
        description: "Grain comes in.",
        date: "1100-01-01",
        sortOrder: 0,
        eraId: era.id,
      },
    });
    await prisma.timelineEventEntity.create({
      data: { projectId, timelineEventId: harvest.id, entityId: secretOne.id },
    });
    // Secret other names and status changes, one on the player's own
    // character, and a visible status at the secret event.
    await prisma.entityName.createMany({
      data: [
        {
          entityId: vela.id,
          name: "Zqxcanary Velaname",
          secret: true,
          position: 0,
        },
        {
          entityId: kael.id,
          name: "Zqxcanary Kaelname",
          secret: true,
          position: 0,
        },
        {
          entityId: elder.id,
          name: "Elder Name",
          slug: "elder-name",
          position: 0,
          startDate: "1000-01-01",
          endDate: "2000-01-01",
        },
        {
          entityId: later.id,
          name: "Early Name",
          slug: "early-name",
          position: 0,
          startDate: "1000-01-01",
          endDate: "2000-01-01",
        },
      ],
    });
    await prisma.entityStatus.createMany({
      data: [
        {
          entityId: vela.id,
          status: "Zqxcanary Deceased",
          secret: true,
          position: 0,
          date: "1200-01-01",
        },
        {
          entityId: vela.id,
          status: "Wounded",
          position: 1,
          eventId: feast.id,
        },
      ],
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { publicUntilDate: "1500-01-01", visibility: "PUBLIC" },
    });

    // A secret entity's picture, captioned.
    const image = await as(owner, "post", `${world}/images`)
      .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
      .expect(201);
    await post(`/entities/${secretOne.slug}/images`, {
      imageId: image.body.id,
      caption: `${CANARY} caption`,
    });

    // The player, with Kael, and an AI connection.
    const member = await prisma.worldMember.create({
      data: {
        projectId,
        userId: player.userId,
        role: "PLAYER",
        canConnectAi: true,
      },
    });
    memberId = member.id;
    await prisma.characterAssignment.create({
      data: { projectId, entityId: kael.id, memberId },
    });

    // Comments and notes about hidden records.
    await post("/comments", {
      targetModel: "Entity",
      targetId: secretOne.id,
      body: `${CANARY} comment on a secret entity`,
    });
    await post("/notes", { title: "GM prep", body: `${CANARY} private note` });

    const ids = async () => {
      const rows = await Promise.all([
        prisma.entity.findMany({
          where: { projectId },
          select: { id: true, slug: true },
        }),
        prisma.loreArticle.findMany({
          where: { projectId },
          select: { id: true, slug: true },
        }),
        prisma.era.findMany({
          where: { projectId },
          select: { id: true, slug: true },
        }),
        prisma.timelineEvent.findMany({
          where: { projectId },
          select: { id: true },
        }),
        prisma.relationship.findMany({
          where: { projectId },
          select: { id: true },
        }),
        prisma.image.findMany({ where: { projectId }, select: { id: true } }),
        prisma.ledgerEntry.findMany({
          where: { projectId },
          select: { id: true },
        }),
        prisma.comment.findMany({ where: { projectId }, select: { id: true } }),
        prisma.memberNote.findMany({
          where: { projectId },
          select: { id: true },
        }),
        prisma.entityName.findMany({
          where: { entity: { projectId } },
          select: { id: true, slug: true },
        }),
      ]);
      return rows
        .flat()
        .flatMap((row) => [
          row.id,
          ...("slug" in row && row.slug ? [row.slug] : []),
        ]);
    };
    addresses = [...new Set([...(await ids()), "zqxcanary-later"])];
  }, 120_000);

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await app.close();
  });

  /** A route's paths with every parameter but the world's filled. */
  function filled(route: Route): string[] {
    const worldParam = route.path.includes(":projectSlug")
      ? "projectSlug"
      : "slug";
    const base = route.path.replace(new RegExp(`:${worldParam}(?!\\w)`), slug);
    const params = base.match(/:\w+/g) ?? [];
    let paths = [base];
    for (const param of params) {
      paths = paths.flatMap((path) =>
        addresses.map((value) =>
          path.replace(param, encodeURIComponent(value)),
        ),
      );
      // Two parameters would multiply; keep a bounded, varied set.
      if (paths.length > 400) paths = paths.filter((_, i) => i % 7 === 0);
    }
    return paths;
  }

  /** The values a request sent: its path segments and query values. */
  function sentValues(url: string): string[] {
    const [path, query = ""] = url.split("?");
    return [
      ...path!.split("/").map(decodeURIComponent),
      ...[...new URLSearchParams(query).values()],
    ];
  }

  const QUERY = `?q=${CANARY}&target=Hidden%20Ally&target=Zqxcanary%20Later&entity=zqxcanary-secret-one&targetModel=Entity`;

  beforeEach(() => {
    leaks.length = 0;
  });

  async function sweep(
    who: string,
    routes: Route[],
    send: (path: string) => request.Test,
  ) {
    for (const route of routes) {
      for (const path of filled(route)) {
        for (const url of [`/v1/${path}`, `/v1/${path}${QUERY}`]) {
          const res = await send(url);
          const sent = sentValues(url);
          record(`${who} GET ${url}`, res.text, sent);
          record(
            `${who} GET ${url} headers`,
            JSON.stringify(res.headers),
            sent,
          );
        }
      }
    }
  }

  it("shows a player no canary through any workspace route", async () => {
    const routes = worldGetRoutes(module).filter(
      (route) => route.access !== "public" && route.access !== "mcp",
    );
    expect(routes.length).toBeGreaterThan(40);
    await sweep("player", routes, (url) => as(player, "get", url));
    expect(leaks).toEqual([]);
  }, 600_000);

  it("shows an author viewing as the player no canary through any workspace route", async () => {
    const routes = worldGetRoutes(module).filter(
      (route) => route.access !== "public" && route.access !== "mcp",
    );
    await sweep("view-as", routes, (url) =>
      as(owner, "get", url).set("Loreum-View-As", memberId),
    );
    expect(leaks).toEqual([]);
  }, 600_000);

  it("shows the public no canary through any public wiki route", async () => {
    const routes = worldGetRoutes(module).filter(
      (route) => route.access === "public",
    );
    expect(routes.length).toBeGreaterThan(5);
    await sweep("public", routes, (url) => as(null, "get", url));
    expect(leaks).toEqual([]);
  }, 600_000);

  it("shows the player's AI connection no canary through any read tool", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, player.userId, {
        name: "mira",
        permissions: "READ_WRITE",
      });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    const tools = await client.listToolsFull();
    const readTools = tools.filter(
      (tool) => tool.annotations?.readOnlyHint === true,
    );
    expect(readTools.length).toBeGreaterThan(10);

    for (const tool of readTools) {
      const schema = tool.inputSchema as {
        properties?: Record<string, { type?: string }>;
        required?: string[];
      };
      const required = schema.required ?? [];
      const textArgs = Object.keys(schema.properties ?? {}).filter((name) =>
        /^(q|query|search)$/.test(name),
      );
      const base = Object.fromEntries(textArgs.map((name) => [name, CANARY]));
      const variants: Record<string, unknown>[] =
        required.length === 0 ? [base, {}] : [];
      if (required.length > 0) {
        for (const value of addresses) {
          variants.push({
            ...base,
            ...Object.fromEntries(
              required.map((name) => [
                name,
                /^(q|query|search)$/.test(name)
                  ? CANARY
                  : name === "id" && tool.name === "fetch"
                    ? `entity:${value}`
                    : value,
              ]),
            ),
          });
        }
      }
      for (const args of variants) {
        const { text } = await client.rpc("tools/call", {
          name: tool.name,
          arguments: args,
        });
        record(
          `MCP ${tool.name} ${JSON.stringify(args)}`,
          text,
          Object.values(args).map(String),
        );
      }
    }
    // ChatGPT's fetch takes kinds of documents besides entities.
    for (const value of addresses) {
      for (const kind of ["lore", "timeline", "scene"]) {
        const { text } = await client.rpc("tools/call", {
          name: "fetch",
          arguments: { id: `${kind}:${value}` },
        });
        record(`MCP fetch ${kind}:${value}`, text, [`${kind}:${value}`, value]);
      }
    }
    expect(leaks).toEqual([]);
  }, 600_000);

  it("doesn't let the player show a secret entity's picture by naming it in their character's text", async () => {
    const world = `/v1/projects/${slug}`;
    const [image] = await prisma.entityImage.findMany({
      where: { entity: { projectId, secret: true } },
      select: { imageId: true },
    });

    for (const backstory of [
      `![x](image:${image!.imageId})`,
      `xx${image!.imageId}yy`,
    ]) {
      await as(player, "patch", `${world}/entities/kael`)
        .send({ backstory })
        .expect(403);
    }
    await as(player, "get", `/v1/images/${image!.imageId}`).expect(404);
  });

  it("doesn't confirm a name the player sees only after the cutoff", async () => {
    const world = `/v1/projects/${slug}`;
    const search = await as(
      player,
      "get",
      `${world}/search?q=Zqxcanary%20Later`,
    ).expect(200);
    const list = await as(
      player,
      "get",
      `${world}/entities?q=Zqxcanary%20Later`,
    ).expect(200);
    const bySlug = await as(player, "get", `${world}/entities/zqxcanary-later`);
    const shown = await as(
      player,
      "get",
      `${world}/entities/early-name`,
    ).expect(200);

    const byElderName = await as(player, "get", `${world}/entities/elder-name`);
    const elderEvents = await as(
      player,
      "get",
      `${world}/timeline?entity=elder-name`,
    ).expect(200);

    const laterLinks = await as(
      player,
      "get",
      `${world}/relationships?entity=zqxcanary-later`,
    ).expect(200);
    const earlyLinks = await as(
      player,
      "get",
      `${world}/relationships?entity=early-name`,
    ).expect(200);

    expect(laterLinks.body).toEqual([]);
    expect(earlyLinks.body.map((r: { label: string }) => r.label)).toEqual([
      "Trusts",
    ]);
    expect(byElderName.status).toBe(404);
    expect(elderEvents.body).toEqual([]);
    expect(search.body.results).toEqual([]);
    expect(list.body).toEqual([]);
    expect(bySlug.status).toBe(404);
    expect(shown.body.name).toBe("Early Name");
  });
});
