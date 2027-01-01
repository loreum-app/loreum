import { RequestMethod, Type } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { DiscoveryService } from "@nestjs/core";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { KNOWLEDGE_KINDS } from "@loreum/types";
import { BUILT_IN_ENTITY_TYPES } from "../common/utils/built-in-entity-type";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import {
  WORLD_ACCESS,
  type WorldRouteAccess,
} from "../world-access/world-access.decorator";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "./helpers";

/*
 * The world of the canary leak tests. It holds a unique word, "zqxcanary", in every
 * place a player or the public must not read: records marked secret of each
 * kind, the `secrets` field, secret other names and status changes, what
 * the story cutoff hides, relationships that are secret or reach a secret
 * record, a secret record's gallery caption, text that links to a hidden
 * record, the authors' history, a history entry the player and an author both
 * wrote in, secret sections in every field that can hold one and one restored
 * from history, comments and notes about hidden records, and a map's secret layer with
 * a pin, routes, and a region on it. Grants of those records to
 * someone else, or from a point in the story the players haven't reached,
 * change none of that. The canary-leak tests in world-access then call every
 * GET route found in the route table (so a route added later is covered
 * without editing them), with every record id and slug in the world as its
 * parameters and the canary in its query, as a player, as an author viewing the
 * world as that player, and signed out against the public wiki; and every MCP
 * read tool the player's connection lists. No response may contain the canary.
 *
 * A year after the story cutoff, HIDDEN_YEAR, is where every hidden date of the
 * world is: what starts then is hidden, and what ends then reads as still
 * running, so no response may hold that year or an age counted from it.
 *
 * Other words mark what is revealed to some readers only (see REVEALED), and
 * each reader's responses are checked for the words they weren't told.
 */

export const CANARY = "zqxcanary";
/** A secret item's number, which a calculated value could pass on. */
export const SECRET_DAMAGE = 4242;
/**
 * A second word in every hidden text, for queries: searching for it tests
 * that a match isn't revealed, while the canary itself stays out of every
 * request, so a response that repeats the request can't hide a leak.
 */
export const HIDDEN_WORD = "obsidian";
/**
 * The storyboard's word: the GM's preparation, which players don't see but
 * the public wiki shows (its works and published manuscripts).
 */
export const PREP = "zqxprep";
/** A corner of a region's borders after a secret event, in no text. */
const SECRET_CORNER = 0.73219;
/** The year of every date the story cutoff hides. */
const HIDDEN_YEAR = 7391;
/** The year the harbor master is born, whose death is in HIDDEN_YEAR. */
const BIRTH_YEAR = 1100;
/**
 * HIDDEN_YEAR as a date, a position, or a label, or the age reached in it. It
 * is a number of its own, so digits inside an id or a hash don't count.
 */
const HIDDEN_DATE = new RegExp(
  `(?<![\\w.-])(${HIDDEN_YEAR}|${HIDDEN_YEAR - BIRTH_YEAR})(?!\\w)`,
);
/** Words in secret records that grants show to some readers. */
export const REVEALED = {
  /** Known to the player's character. */
  character: "zqxcharacter",
  /** Known to the player themselves. */
  member: "zqxmember",
  /** Known to all players. */
  everyone: "zqxeveryone",
  /** Known to the player's character from the players' present on. */
  now: "zqxnow",
};
/**
 * A word in a secret section that only the player's character knows, from the
 * players' present on. Its record is open to everyone.
 */
export const SECTION_WORD = "zqxsection";
/** A word in a note its writer, the other player, keeps to themselves. */
export const PRIVATE_WORD = "zqxprivate";
/** What every secret section's marker contains. No reader may see one. */
export const MARKER = "loreum:section";

/** Requests a sweep has under way at once. */
const SWEEP_CLIENTS = 4;

export type Session = { cookie: string; csrfToken: string; userId: string };

export interface Route {
  name: string;
  path: string;
  access: WorldRouteAccess;
}

function pathsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" ? [value] : [""];
}

/** Every GET route that names a world, with its declared access. */
export function worldGetRoutes(module: TestingModule): Route[] {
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

export type CanaryWorld = Awaited<ReturnType<typeof createCanaryWorld>>;

/** Makes the world and returns it with what the tests read it through. */
export async function createCanaryWorld() {
  const leaks: string[] = [];

  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
    "base64",
  );

  function as(
    session: Session | null,
    method: "get" | "post" | "patch" | "put",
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
    /** The public wiki shows the storyboard, so it isn't checked for PREP. */
    words: string[] = [CANARY, PREP, MARKER],
  ) {
    let body = received ?? "";
    for (const value of sent) {
      if (!value) continue;
      for (const form of new Set([value, JSON.stringify(value).slice(1, -1)])) {
        body = body.replace(new RegExp(escapeRegExp(form), "gi"), "");
      }
    }
    const found = [
      ...[...words, String(SECRET_CORNER)].map((word) =>
        body.toLowerCase().indexOf(word),
      ),
      body.search(HIDDEN_DATE),
    ];
    for (const index of found) {
      if (index >= 0) {
        leaks.push(
          `${where}: …${body.slice(Math.max(0, index - 80), index + 40)}…`,
        );
      }
    }
  }

  /**
   * Parts that are open in themselves and belong to a record that isn't: only
   * the record keeps them back. Each kind of part that players can otherwise
   * read has one under a secret record, and maps, whose place hides them, also
   * have parts under a place whose life starts after the story cutoff.
   */
  async function addPartsOfHiddenRecords({
    imageId,
    secretMapId,
    secretIds: [secretCharacterId, secretPlaceId],
    openPlaceIds: [fromEntityId, toEntityId],
    triangle,
  }: {
    imageId: string;
    secretMapId: string;
    secretIds: [string, string];
    openPlaceIds: [string, string];
    triangle: { x: number; y: number }[];
  }) {
    const text = (part: string) => `${CANARY} ${HIDDEN_WORD} ${part}`;
    const colony = await prisma.entity.create({
      data: {
        projectId,
        type: "LOCATION",
        name: "Zqxcanary Later Colony",
        slug: "zqxcanary-later-colony",
        location: {
          create: { region: text("region"), condition: text("condition") },
        },
        statuses: {
          create: { status: "Founded", position: 0, date: "1700-01-01" },
        },
        names: {
          create: { name: "Zqxcanary Colony Name", position: 0 },
        },
      },
    });
    const colonyMap = await prisma.map.create({
      data: {
        projectId,
        name: "Zqxcanary Colony Map",
        slug: "zqxcanary-colony-map",
        imageId,
        width: 3,
        height: 2,
        locationId: colony.id,
      },
    });
    for (const mapId of [secretMapId, colonyMap.id]) {
      await prisma.mapPlacement.createMany({
        data: [fromEntityId, toEntityId].map((entityId, at) => ({
          projectId,
          mapId,
          entityId,
          x: 0.2 + at / 10,
          y: 0.5,
        })),
      });
      await prisma.mapLayer.create({
        data: { projectId, mapId, name: text("layer") },
      });
      await prisma.mapRoute.create({
        data: {
          mapId,
          fromEntityId,
          toEntityId,
          name: text("route"),
          waypoints: [],
        },
      });
      await prisma.mapRegion.create({
        data: {
          projectId,
          mapId,
          name: text("region"),
          color: "red",
          shapes: { create: { position: 0, points: triangle } },
        },
      });
    }
    // The other names, statuses, and details of secret entities.
    await prisma.entityName.create({
      data: {
        entityId: secretCharacterId,
        name: "Zqxcanary Open Alias",
        position: 0,
      },
    });
    await prisma.entityStatus.create({
      data: {
        entityId: secretCharacterId,
        status: text("status"),
        position: 0,
      },
    });
    await prisma.character.update({
      where: { entityId: secretCharacterId },
      data: {
        species: text("species"),
        role: text("role"),
        customFields: { motto: text("motto") },
      },
    });
    await prisma.location.update({
      where: { entityId: secretPlaceId },
      data: { region: text("region"), condition: text("condition") },
    });
    await prisma.entity.create({
      data: {
        projectId,
        type: "ORGANIZATION",
        name: "Zqxcanary Order",
        slug: "zqxcanary-order",
        secret: true,
        organization: {
          create: { ideology: text("ideology"), territory: text("territory") },
        },
      },
    });
  }

  process.env.COLLABORATION_ENABLED = "true";
  process.env.QUESTS_ENABLED = "true";
  process.env.SECRET_SECTIONS_ENABLED = "true";
  process.env.MAP_LAYERS_ENABLED = "true";
  const { app, prisma, module } = await createTestApp();
  await cleanDatabase(prisma);
  const signIn = async (email: string): Promise<Session> => {
    const auth = await createAuthenticatedUser(prisma, module, { email });
    return {
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
      userId: auth.user.id,
    };
  };
  const owner = await signIn("gm@example.com");
  const player = await signIn("mira@example.com");
  const otherPlayer = await signIn("tomas@example.com");

  const created = await as(owner, "post", "/v1/projects")
    .send({ name: "Saltmere" })
    .expect(201);
  const slug = created.body.slug as string;
  const projectId = created.body.id as string;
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
    secrets: `The ${CANARY} obsidian vela secrets mention [[Harbor Tales]] and betray [[Kael]].`,
  });
  const later = await entity({
    name: "Zqxcanary Later",
    summary: "Known by an earlier name at the cutoff.",
  });
  // Secret records of each kind.
  const secretOne = await entity({
    name: "Zqxcanary Secret One",
    summary: `${CANARY} obsidian summary`,
    secret: true,
  });
  const ally = await entity({
    name: "Hidden Ally",
    summary: `${CANARY} obsidian ally summary`,
    secret: true,
  });
  await post("/lore", {
    title: "Harbor Tales",
    content: "Sailors whisper of [[Hidden Ally]].",
    category: "Legends",
  });
  // In a category that holds no other article.
  const secretLore = await post("/lore", {
    title: "Zqxcanary Lore",
    content: `${CANARY} obsidian lore content`,
    secret: true,
    category: "Zqxcanary Dossiers",
  });
  const secretBond = await post("/relationships", {
    sourceEntitySlug: kael.slug,
    targetEntitySlug: vela.slug,
    label: "Bound to",
    targetLabel: "Bound to",
    meaning: "needs",
    description: `${CANARY} obsidian secret bond`,
    secret: true,
  });
  await post("/relationships", {
    sourceEntitySlug: kael.slug,
    targetEntitySlug: later.slug,
    label: "Trusts",
    targetLabel: "Trusted by",
  });
  const bondToSecret = await post("/relationships", {
    sourceEntitySlug: vela.slug,
    targetEntitySlug: secretOne.slug,
    label: "Knows",
    targetLabel: "Known by",
    meaning: "strong_against",
    description: `${CANARY} obsidian link to a secret entity`,
  });
  // A family with a visible sibling known by an earlier name, a secret
  // parent, and a secret parenthood between two visible characters.
  const family = (source: string, target: string, body: object) =>
    post("/relationships", {
      sourceEntitySlug: source,
      targetEntitySlug: target,
      ...body,
    });
  await family(kael.slug, later.slug, {
    label: "Brother of",
    targetLabel: "Brother of",
  });
  await family(ally.slug, kael.slug, {
    label: "Mother of",
    targetLabel: "Son of",
  });
  await family(vela.slug, kael.slug, {
    label: `${CANARY} raised`,
    targetLabel: `${CANARY} raised by`,
    family: "adoptive_parent",
    secret: true,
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
      description: `${CANARY} obsidian feast`,
      date: "1300-01-01",
      sortOrder: 1,
      secret: true,
    },
  });
  const battle = await prisma.timelineEvent.create({
    data: {
      projectId,
      name: "Zqxcanary Future Battle",
      description: `${CANARY} obsidian after the cutoff`,
      date: `${HIDDEN_YEAR}-01-01`,
      sortOrder: 3,
    },
  });
  // Known only to the year of the cutoff, so it may be after it.
  await prisma.timelineEvent.create({
    data: {
      projectId,
      name: "Zqxcanary Dim Year",
      description: `${CANARY} obsidian perhaps after the cutoff`,
      date: "1500-01-01",
      dateWritten: "1500",
      sortOrder: 4,
    },
  });
  const elder = await entity({
    name: "Zqxcanary Hidden Elder",
    summary: `${CANARY} obsidian elder`,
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
  const harvestId = harvest.id;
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
        endDate: `${HIDDEN_YEAR}-01-01`,
      },
      {
        entityId: later.id,
        name: "Early Name",
        slug: "early-name",
        position: 0,
        startDate: "1000-01-01",
        endDate: `${HIDDEN_YEAR}-01-01`,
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
  // Records everyone sees that run past the cutoff, each with its end in
  // the hidden year: as a date, at a hidden event, and at an event that
  // starts before the cutoff and ends after it.
  const hiddenDate = `${HIDDEN_YEAR}-03-05`;
  const hiddenMonth = {
    endDate: `${HIDDEN_YEAR}-03-01`,
    endDateWritten: `${HIDDEN_YEAR}-03`,
  };
  const reign = await prisma.era.create({
    data: {
      projectId,
      name: "Long Reign",
      slug: "long-reign",
      startDate: 1000,
      endDate: HIDDEN_YEAR,
      endWritten: String(HIDDEN_YEAR),
    },
  });
  const harbor = await entity({ type: "LOCATION", name: "Old Harbor" });
  const inlet = await entity({ type: "LOCATION", name: "Inlet" });
  const voyage = await prisma.timelineEvent.create({
    data: {
      projectId,
      name: "Voyage",
      date: "1400-01-01",
      ...hiddenMonth,
      sortOrder: 2,
      eraId: reign.id,
      locationId: harbor.id,
      travelledFromId: inlet.id,
    },
  });
  await prisma.timelineEventEntity.createMany({
    data: [vela.id, kael.id].map((entityId) => ({
      projectId,
      timelineEventId: voyage.id,
      entityId,
    })),
  });
  await post("/lore", {
    title: "The Voyage Log",
    content: "Written on deck.",
    timelineEventId: voyage.id,
  });
  const guild = await entity({ type: "ORGANIZATION", name: "Dockers" });
  const ends = [
    { date: hiddenDate },
    { eventId: battle.id },
    { eventId: voyage.id },
  ];
  for (const [index, end] of ends.entries()) {
    await post("/relationships", {
      sourceEntitySlug: kael.slug,
      targetEntitySlug: vela.slug,
      label: `Sails with ${index}`,
      targetLabel: `Sails with ${index}`,
      start: { date: "1200-01-01" },
      end,
    });
  }
  await post("/relationships", {
    kind: "membership",
    sourceEntitySlug: vela.slug,
    targetEntitySlug: guild.slug,
    label: "Member of",
    targetLabel: "Has member",
    start: { date: "1200-01-01" },
    end: { dateWritten: hiddenMonth.endDateWritten },
  });
  // One goes by such a name at the cutoff; the other is the player's own.
  const regent = await entity({ name: "Regent" });
  const oren = await entity({ name: "Oren" });
  /** A character of the player's whose names end in HIDDEN_YEAR. */
  const ownDatedId = oren.id;
  await prisma.entityName.createMany({
    data: [regent, oren].flatMap(({ id }, person) =>
      [
        { endDate: hiddenDate },
        { endEventId: battle.id },
        { endEventId: voyage.id },
        // A start the calendar can't place, and an end it can.
        { startDate: "Long ago", ...hiddenMonth },
      ].map((end, index) => ({
        entityId: id,
        name: `Salt Title ${person}${index}`,
        slug: `salt-title-${person}${index}`,
        position: index,
        startDate: "1200-01-01",
        ...end,
      })),
    ),
  });
  await prisma.entityStatus.createMany({
    data: [
      { status: "Born", date: `${BIRTH_YEAR}-01-01` },
      {
        status: "Deceased",
        date: hiddenMonth.endDate,
        dateWritten: hiddenMonth.endDateWritten,
      },
    ].map((status, index) => ({
      entityId: vela.id,
      position: index + 2,
      ...status,
    })),
  });
  await prisma.project.update({
    where: { id: projectId },
    data: {
      publicUntilDate: "1500-01-01",
      visibility: "PUBLIC",
      timelineStart: 1000,
      timelineEnd: HIDDEN_YEAR,
      mapRangeStart: 1000,
      mapRangeEnd: HIDDEN_YEAR,
    },
  });

  // A secret entity's picture, captioned.
  const image = await as(owner, "post", `${world}/images`)
    .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
    .expect(201);
  await post(`/entities/${secretOne.slug}/images`, {
    imageId: image.body.id,
    caption: `${CANARY} obsidian caption`,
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
  const memberId = member.id;
  await prisma.characterAssignment.createMany({
    data: [kael.id, ownDatedId].map((entityId) => ({
      projectId,
      entityId,
      memberId,
    })),
  });

  // Comments and notes about hidden records.
  await post("/comments", {
    targetModel: "Entity",
    targetId: secretOne.id,
    body: `${CANARY} obsidian comment on a secret entity`,
  });
  await post("/notes", {
    title: "GM prep",
    body: `${CANARY} obsidian private note`,
  });
  // Text only authors read anywhere.
  await as(owner, "patch", `${world}/entities/vela`)
    .send({ character: { voiceNotes: `${CANARY} obsidian voice` } })
    .expect(200);
  await as(owner, "put", `${world}/style-guide`)
    .send({ voice: `${CANARY} obsidian style` })
    .expect(200);

  // A sheet whose formula reads a secret linked record.
  const weapons = await post("/entity-types", {
    name: "Weapons",
    fieldSchema: [
      { key: "damage", label: "Damage", type: "number" },
      { key: "kept_in", label: "Kept in", type: "entity_ref" },
    ],
  });
  await as(owner, "put", `${world}/entity-schemas/CHARACTER`)
    .send({
      // A kind only a secret record has, with a field of its own.
      kinds: ["Zqxcanary Traitor", "Sailor"],
      fieldSchema: [
        {
          key: "motive",
          label: "Motive",
          type: "text",
          kind: "Zqxcanary Traitor",
        },
        {
          key: "weapon",
          label: "Weapon",
          type: "entity_ref",
          entityTypeId: weapons.body.id,
        },
        {
          key: "weapon_damage",
          label: "Weapon damage",
          type: "calculated",
          formula: "weapon.damage",
        },
      ],
    })
    .expect(200);
  await post("/entities", {
    type: "ITEM",
    name: "Zqxcanary Blade",
    secret: true,
    item: { itemTypeId: weapons.body.id, fields: { damage: SECRET_DAMAGE } },
  });
  await as(owner, "patch", `${world}/entities/vela`)
    .send({ character: { customFields: { weapon: "zqxcanary-blade" } } })
    .expect(200);
  // A visible character whose species is a secret record.
  const readyMade = await post("/ready-made-types", { types: ["species"] });
  await post("/entities", {
    type: "ITEM",
    name: "Zqxcanary Kin",
    secret: true,
    item: { itemTypeId: readyMade.body.types[0].id },
  });
  await as(owner, "patch", `${world}/entities/kael`)
    .send({ character: { customFields: { species: "zqxcanary-kin" } } })
    .expect(200);
  // A character whose species everyone may see, until its field is hidden.
  await post("/entities", {
    type: "ITEM",
    name: "Marshfolk",
    item: { itemTypeId: readyMade.body.types[0].id },
  });
  await entity({ name: "Orlan", summary: "A ferry pilot." });
  await as(owner, "patch", `${world}/entities/orlan`)
    .send({ character: { customFields: { species: "marshfolk" } } })
    .expect(200);
  // The species' page lists its characters. This one is secret, and the
  // other is shown under an earlier name.
  await entity({ name: "Zqxcanary Marsh Spy", secret: true });
  for (const name of ["zqxcanary-marsh-spy", later.slug]) {
    await as(owner, "patch", `${world}/entities/${name}`)
      .send({ character: { customFields: { species: "marshfolk" } } })
      .expect(200);
  }
  // A visible record whose type hides its sheet from the wiki: its sheet
  // value is the canary.
  const creatures = await post("/entity-types", {
    name: "Creatures",
    fieldSchema: [
      { key: "habitat", label: "Habitat", type: "text" },
      { key: "lair", label: "Lair", type: "text", placement: "sheet" },
    ],
    showSheetOnWiki: false,
  });
  await post("/entities", {
    type: "ITEM",
    name: "Ancient Red Dragon",
    item: {
      itemTypeId: creatures.body.id,
      fields: { habitat: "Mountain caves", lair: `${CANARY} lair` },
    },
  });
  // A secret former name, and an other name that starts after the cutoff.
  await entity({ name: "Zqxcanary Shadow", summary: "A spy." });
  await as(owner, "patch", `${world}/entities/zqxcanary-shadow`)
    .send({ name: "Ben" })
    .expect(200);
  await as(owner, "patch", `${world}/entities/ben`)
    .send({
      namesPatch: { add: [{ name: "Zqxcanary Shadow", secret: true }] },
    })
    .expect(200);
  const anakin = await entity({ name: "Anakin", summary: "A pilot." });
  await prisma.entityName.create({
    data: {
      entityId: anakin.id,
      name: "Zqxcanary Vader",
      slug: "zqxcanary-vader",
      position: 0,
      startDate: `${HIDDEN_YEAR}-01-01`,
      startDateWritten: String(HIDDEN_YEAR),
    },
  });
  // The storyboard, which players don't see.
  const work = await prisma.work.create({
    data: {
      projectId,
      title: "Zqxprep Saga",
      slug: "zqxprep-saga",
      synopsis: `${PREP} obsidian synopsis`,
      chronologicalOrder: 0,
      releaseOrder: 0,
    },
  });
  const chapter = await prisma.chapter.create({
    data: {
      projectId,
      workId: work.id,
      title: "Zqxprep Chapter",
      sequenceNumber: 1,
      notes: `${CANARY} obsidian chapter notes`,
    },
  });
  await prisma.scene.create({
    data: {
      projectId,
      chapterId: chapter.id,
      sequenceNumber: 1,
      title: "Zqxprep Scene",
      // The work doesn't publish its manuscript.
      content: `${PREP} ${CANARY} obsidian scene prose`,
      styleNotes: `${CANARY} obsidian style notes`,
      characters: { create: { entityId: secretOne.id } },
      timelineEventId: council.id,
    },
  });
  await prisma.scene.create({
    data: {
      projectId,
      chapterId: chapter.id,
      sequenceNumber: 2,
      title: "Zqxcanary Later Scene",
      description: `${CANARY} obsidian later scene`,
      timelineEventId: battle.id,
    },
  });
  // A plotline whose title is the GM's preparation, and what only authors
  // see anywhere: its points' guidance, and the structure saved from it.
  await post("/storyboard/plotlines", { name: "Zqxprep Arc" });
  await post("/storyboard/plotlines/zqxprep-arc/points", {
    sequenceNumber: 1,
    title: "Zqxprep Beat",
    guidance: `${CANARY} obsidian guidance`,
    targetPosition: 0.5,
  });
  const structure = await post("/storyboard/structures", {
    name: "Zqxcanary Structure",
    description: `${CANARY} obsidian structure`,
    plotlineSlug: "zqxprep-arc",
  });
  await post("/storyboard/plotlines", {
    name: "Zqxprep Second Arc",
    structureId: structure.body.id,
  });
  // A map with a pin on a secret place.
  const mapImage = await as(owner, "post", `${world}/images`)
    .attach("file", PNG, { filename: "m.png", contentType: "image/png" })
    .expect(201);
  const map = await prisma.map.create({
    data: {
      projectId,
      name: "Harbor Map",
      slug: "harbor-map",
      imageId: mapImage.body.id,
      width: 3,
      height: 2,
    },
  });
  const hideout = await entity({
    type: "LOCATION",
    name: "Zqxcanary Hideout",
    summary: `${CANARY} obsidian hideout`,
    secret: true,
  });
  // On a layer of its own, which is not secret itself.
  const hideoutLayer = await prisma.mapLayer.create({
    data: { projectId, mapId: map.id, name: "Zqxcanary Layer", sortOrder: 9 },
  });
  await prisma.mapPlacement.create({
    data: {
      projectId,
      mapId: map.id,
      entityId: hideout.id,
      layerId: hideoutLayer.id,
      x: 1,
      y: 1,
    },
  });
  // The hideout's card in the tree of everything.
  await prisma.treeLayout.create({
    data: {
      projectId,
      direction: "up",
      places: {
        create: { entityId: hideout.id, forward: 7, side: 7 },
      },
    },
  });
  // The tree of the weapons kept in the hideout, with a level line.
  await prisma.treeLayout.create({
    data: {
      projectId,
      itemTypeId: weapons.body.id,
      linkField: "kept_in",
      linkEntityId: hideout.id,
      levels: { create: { forward: 0, name: "Zqxcanary Rank" } },
    },
  });
  // And a pin on a place everyone sees, so counts differ by reader.
  const dock = await entity({ type: "LOCATION", name: "Saltmere Dock" });
  await prisma.mapPlacement.create({
    data: { projectId, mapId: map.id, entityId: dock.id, x: 0.5, y: 0.5 },
  });
  // A map of the secret place.
  const secretMap = await prisma.map.create({
    data: {
      projectId,
      name: "Zqxcanary Hideout Map",
      slug: "zqxcanary-hideout-map",
      imageId: mapImage.body.id,
      width: 3,
      height: 2,
      locationId: hideout.id,
    },
  });
  // A secret layer. The places on it are open to everyone, so only the
  // layer keeps their pins, the routes to them, and its regions back.
  const onMap = `/maps/${map.slug}`;
  await entity({ type: "LOCATION", name: "Cove" });
  const pier = await entity({ type: "LOCATION", name: "Pier" });
  const layers = await post(`${onMap}/layers`, {
    name: "Zqxcanary Smugglers",
    secret: true,
  });
  const layerId = (layers.body as { id: string; name: string }[]).find(
    (layer) => layer.name === "Zqxcanary Smugglers",
  )!.id;
  const pin = (place: string, body: object) =>
    as(owner, "put", `${world}${onMap}/pins/${place}`)
      .send({ x: 0.3, y: 0.3, ...body })
      .expect(200);
  await pin("cove", { layerId });
  await pin("pier", {});
  await post(`${onMap}/routes`, {
    fromSlug: "saltmere-dock",
    toSlug: "cove",
    name: "Zqxcanary route to a hidden pin",
    waypoints: [],
  });
  await post(`${onMap}/routes`, {
    fromSlug: "saltmere-dock",
    toSlug: "pier",
    name: "Zqxcanary route on the layer",
    waypoints: [],
    layerId,
  });
  // Two layers that each hold only the route of a journey nobody but the
  // authors sees: one of a secret journey, one of a journey after the
  // cutoff. Both ends of each route are pinned for everyone.
  for (const [index, journey] of [
    { layer: "Zqxcanary Secret Crossing", date: "1200-01-01", secret: true },
    { layer: "Zqxcanary Later Crossing", date: "1600-01-01", secret: false },
  ].entries()) {
    const crossing = await prisma.timelineEvent.create({
      data: {
        projectId,
        name: `Crossing ${index}`,
        date: journey.date,
        endDate: journey.date.replace("-01-01", "-02-01"),
        secret: journey.secret,
        sortOrder: 900 + index,
        travelledFromId: dock.id,
        locationId: pier.id,
      },
    });
    const crossingLayer = await prisma.mapLayer.create({
      data: {
        projectId,
        mapId: map.id,
        name: journey.layer,
        sortOrder: 20 + index,
      },
    });
    await prisma.mapRoute.create({
      data: {
        mapId: map.id,
        fromEntityId: dock.id,
        toEntityId: pier.id,
        waypoints: [],
        eventId: crossing.id,
        layerId: crossingLayer.id,
      },
    });
  }
  const triangle = [
    { x: 0.1, y: 0.1 },
    { x: 0.2, y: 0.1 },
    { x: 0.2, y: 0.2 },
  ];
  const conquest = await post("/timeline", {
    name: "Zqxcanary Conquest",
    date: "0500-01-01",
    secret: true,
  });
  await as(owner, "patch", `${world}${onMap}/regions`)
    .send({
      regions: [
        {
          name: "Zqxcanary region on the layer",
          shapes: [{ points: triangle }],
          color: "red",
          layerId,
        },
        {
          name: "Zqxcanary region of a secret place",
          shapes: [{ points: triangle }],
          color: "red",
          entitySlug: hideout.slug,
        },
        // Open to everyone until its borders change at a secret event.
        {
          name: "Saltmere",
          shapes: [
            { points: triangle },
            {
              points: [...triangle, { x: 0.1, y: SECRET_CORNER }],
              start: { eventId: conquest.body.id },
            },
          ],
          color: "red",
        },
      ],
    })
    .expect(200);
  // A custom type only a secret record has, which no sheet links to.
  const relics = await post("/entity-types", { name: "Zqxcanary Relics" });
  await post("/entities", {
    type: "ITEM",
    name: "Zqxcanary Crown",
    secret: true,
    item: { itemTypeId: relics.body.id },
  });
  await addPartsOfHiddenRecords({
    imageId: mapImage.body.id,
    secretMapId: secretMap.id,
    secretIds: [secretOne.id, hideout.id],
    openPlaceIds: [dock.id, pier.id],
    triangle,
  });
  // A tag only a secret record uses.
  await entity({
    name: "Zqxcanary Tagged",
    summary: `${CANARY} obsidian tagged`,
    secret: true,
    tags: ["zqxcanary-tag"],
    kind: "Zqxcanary Traitor",
  });
  await as(owner, "patch", `${world}/entities/kael`)
    .send({ kind: "Sailor" })
    .expect(200);
  // A quest players see, whose giver, place, notes, and flowchart they
  // don't; a hidden quest; a conversation; and a story fact. A Story world refuses to
  // write them, so the world is a tabletop game meanwhile.
  await prisma.project.update({
    where: { id: projectId },
    data: { kind: "TABLETOP" },
  });
  const conversation = await post("/conversations", {
    name: "Zqxcanary Talk",
    notes: `${CANARY} obsidian conversation notes`,
  });
  const patch = (path: string, body: object) =>
    as(owner, "patch", `${world}${path}`).send(body).expect(200);
  const row = (name: string) => name.padEnd(20, "0");
  await patch("/conversations/zqxcanary-talk/lines", {
    lines: [
      {
        id: row("canaryline"),
        kind: "LINE",
        text: `${CANARY} obsidian line about [[Kael]]`,
        direction: `${CANARY} direction`,
        speakerId: vela.id,
        makesTrue: [`${CANARY} phrase`],
      },
      {
        id: row("canaryending"),
        kind: "ENDING",
        parentId: row("canaryline"),
        text: `${CANARY} obsidian line ending`,
      },
    ],
  });
  const hiddenQuest = await post("/quests", {
    name: "Zqxcanary Betrayal",
    summary: `${CANARY} obsidian hidden quest about [[Kael]]`,
    giverId: vela.id,
  });
  await post("/quests", {
    name: "Light the Harbor",
    summary: "Bring oil to [[Kael]].",
    notes: `${CANARY} obsidian quest notes about [[Kael]]`,
    giverId: secretOne.id,
    locationId: hideout.id,
    recommendedLevel: `${CANARY} level`,
    reward: "A lamp",
    chapterId: chapter.id,
    shownToPlayers: true,
  });
  await patch("/quests/light-the-harbor/flow", {
    nodes: [
      {
        id: row("canarychoice"),
        kind: "CHOICE",
        title: `${CANARY} obsidian card`,
        description: `${CANARY} obsidian card about [[Kael]]`,
        characterIds: [kael.id],
        locationId: hideout.id,
        timelineEventId: feast.id,
        makesTrue: [`${CANARY} phrase`],
      },
      {
        id: row("canarytalk"),
        kind: "CONVERSATION",
        conversationId: conversation.body.id,
      },
    ],
    paths: [
      {
        id: row("canarypath"),
        fromNodeId: row("canarychoice"),
        toNodeId: row("canarytalk"),
        label: `${CANARY} obsidian option`,
        onlyIf: [`${CANARY} phrase`],
      },
    ],
  });
  await post("/story-facts", {
    name: `${CANARY} obsidian fact`,
    type: "NUMBER",
    description: `${CANARY} obsidian fact description`,
  });
  await post("/quests", {
    name: "Zqxeveryone Errand",
    summary: `${REVEALED.everyone} obsidian errand`,
    notes: `${CANARY} obsidian errand notes`,
  });

  // Reveals. The players are at the Council; the feast is later.
  const grantedIds: string[] = [];
  const reveal = async (kind: string, id: string, grants: object[]) => {
    grantedIds.push(id);
    await as(owner, "patch", `${world}/knowledge/${kind}/${id}`)
      .send({
        set: grants.map((grant) => ({
          ...grant,
          note: `${CANARY} obsidian how they learned it`,
        })),
      })
      .expect((res) => {
        if (res.status !== 200) {
          throw new Error(`PATCH ${kind}: ${res.status} ${res.text}`);
        }
      });
  };
  await as(owner, "patch", `${world}/players-now`)
    .send({ eventId: council.id })
    .expect(200);
  await prisma.worldMember.create({
    data: { projectId, userId: otherPlayer.userId, role: "PLAYER" },
  });
  await as(otherPlayer, "post", `${world}/notes`)
    .send({
      title: "My own",
      body: `${PRIVATE_WORD} obsidian`,
      audience: "PRIVATE",
    })
    .expect(201);
  await as(otherPlayer, "post", `${world}/notes`)
    .send({
      title: "For all",
      body: "Meet at the lighthouse.",
      audience: "PARTY",
    })
    .expect(201);
  const outsider = await signIn("ilsa@example.com");
  const outsiderMember = await prisma.worldMember.create({
    data: { projectId, userId: outsider.userId, role: "PLAYER" },
  });
  const toKael = { audience: "CHARACTER", character: { id: kael.id } };
  const toSomeoneElse = [
    { audience: "CHARACTER", character: { id: vela.id } },
    { audience: "MEMBER", member: { id: outsiderMember.id } },
  ];
  const atTheFeast = { from: { eventId: feast.id } };
  const notYet = [
    { ...toKael, ...atTheFeast },
    { audience: "MEMBER", member: { id: memberId }, ...atTheFeast },
    { audience: "ALL_PLAYERS", ...atTheFeast },
  ];
  const names = await prisma.entityName.findMany({
    where: { entity: { projectId }, secret: true },
    select: { id: true },
  });
  const statuses = await prisma.entityStatus.findMany({
    where: { entity: { projectId }, secret: true },
    select: { id: true },
  });
  await reveal("lore", secretLore.body.id, [...toSomeoneElse, ...notYet]);
  await reveal("entity", secretOne.id, notYet);
  await reveal("entity", hideout.id, toSomeoneElse);
  await reveal("entity", ally.id, notYet);
  await reveal("event", feast.id, notYet);
  await reveal("era", era.id, toSomeoneElse);
  await reveal("relationship", secretBond.body.id, notYet);
  await reveal("quest", hiddenQuest.body.id, [...toSomeoneElse, ...notYet]);
  for (const { id } of names) await reveal("name", id, notYet);
  for (const { id } of statuses) await reveal("status", id, toSomeoneElse);
  // Revealed to every player, and still hidden: one of its ends is
  // secret, and the other record comes after the story cutoff.
  await reveal("relationship", bondToSecret.body.id, [
    { audience: "ALL_PLAYERS" },
  ]);
  await reveal("event", battle.id, [{ audience: "ALL_PLAYERS" }]);

  // Revealed to the player in each way, with a secrets field that stays
  // with the authors.
  const told = async (word: string, grants: object[]) => {
    const { id } = await entity({
      name: `${word} Envoy`,
      summary: `${word} obsidian envoy`,
      secrets: `${CANARY} obsidian envoy secrets`,
      secret: true,
    });
    await reveal("entity", id, grants);
  };
  await told(REVEALED.character, [toKael]);
  await told(REVEALED.member, [
    { audience: "MEMBER", member: { id: memberId } },
  ]);
  await told(REVEALED.everyone, [{ audience: "ALL_PLAYERS" }]);
  await told(REVEALED.now, [{ ...toKael, from: { eventId: council.id } }]);
  const errand = await prisma.quest.findFirstOrThrow({
    where: { projectId, slug: "zqxeveryone-errand" },
  });
  await reveal("quest", errand.id, [{ audience: "ALL_PLAYERS" }]);
  await prisma.project.update({
    where: { id: projectId },
    data: { kind: "STORY" },
  });
  // Secret sections in every field that can hold one, of the player's own
  // character and of others. Their words link to visible records and show a
  // picture nothing else shows. Next to each is a marker of no section, and
  // one copied from another record, which the API removes from a text it
  // saves but an older release or an undo can store.
  const sectionImage = await as(owner, "post", `${world}/images`)
    .attach("file", PNG, { filename: "s.png", contentType: "image/png" })
    .expect(201);
  const sectionImageId = sectionImage.body.id as string;
  const marker = (id: string) => `<!-- ${MARKER} ${id} -->`;
  const sectioned = async (path: string, fields: string[], key: string) => {
    const id = (field: string) => `${key}${field}`.padEnd(24, "0");
    await patch(path, {
      ...Object.fromEntries(
        fields.map((field) => [
          field,
          [
            "Sailors whisper of [[Hidden Ally]].",
            marker(id(field)),
            "After.",
          ].join("\n\n"),
        ]),
      ),
      sections: fields.map((field) => ({
        id: id(field),
        field,
        body: `${CANARY} obsidian section about [[Kael]] and [[Vela]]\n\n![](image:${sectionImageId})`,
      })),
    });
  };
  // A draft of the player's character that the player began while an author
  // and the owner went on with, extending one history entry. Its words are
  // gone from the character since.
  for (const [writer, backstory] of [
    [player, "Kael grew up at sea."],
    [owner, `Kael is the ${CANARY} obsidian heir.`],
  ] as const) {
    await module
      .get(AuditLedgerService)
      .transact({ type: "user", id: writer.userId }, async (tx, ledger) => {
        const before = await ledger.capture(
          projectId,
          "Entity",
          kael.id,
          "update",
        );
        await tx.entity.update({
          where: { id: kael.id },
          data: { backstory },
        });
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "Entity",
          targetId: kael.id,
          before,
          sitting: { contributorUserIds: [] },
        });
      });
  }
  await sectioned("/entities/vela", ["description"], "vela");
  await sectioned("/entities/vela", ["backstory", "notes"], "vela");
  await sectioned(
    "/entities/kael",
    ["description", "backstory", "notes"],
    "kael",
  );
  await sectioned("/lore/harbor-tales", ["content"], "tales");
  // Replaced by open text, then restored with its section.
  const withSection = await prisma.ledgerEntry.findFirstOrThrow({
    where: { projectId, targetModel: "LoreArticle", operation: "UPDATE" },
    orderBy: { sequence: "desc" },
  });
  const { sections } = (
    await as(owner, "get", `${world}/lore/harbor-tales`).expect(200)
  ).body as { sections: { id: string; field: string; body: string }[] };
  await patch("/lore/harbor-tales", {
    content: "Sailors whisper of [[Hidden Ally]].",
    sections: sections.map(({ id, field, body }) => ({ id, field, body })),
  });
  await as(owner, "post", `${world}/history/${withSection.id}/restore`).expect(
    200,
  );
  await sectioned(`/timeline/${harvest.id}`, ["description"], "harvest");
  // Known only to someone else, or later than the players' present.
  for (const { id, field } of await prisma.textSection.findMany({
    where: { projectId },
    select: { id: true, field: true },
  })) {
    if (field === "notes") {
      // Nobody can share one any more, but an earlier release could.
      await prisma.knowledgeGrant.create({
        data: { projectId, sectionId: id, audience: "ALL_PLAYERS" },
      });
      grantedIds.push(id);
      continue;
    }
    await reveal("section", id, [...toSomeoneElse, ...notYet]);
  }
  const revealedSection = "velarevealed".padEnd(24, "0");
  await patch("/entities/vela", {
    description: [
      "Sailors whisper of [[Hidden Ally]].",
      marker("veladescription".padEnd(24, "0")),
      marker(revealedSection),
    ].join("\n\n"),
    sections: [
      {
        id: revealedSection,
        field: "description",
        body: `${SECTION_WORD} obsidian section about [[Kael]]`,
      },
    ],
  });
  await reveal("section", revealedSection, [
    { ...toKael, from: { eventId: council.id } },
  ]);
  // Told to the player's character too, but in records that stay secret.
  for (const [key, path, field] of [
    ["secretone", `/entities/${secretOne.slug}`, "description"],
    ["secretlore", `/lore/${secretLore.body.slug}`, "content"],
    ["feast", `/timeline/${feast.id}`, "description"],
  ] as const) {
    const id = `${key}section`.padEnd(24, "0");
    await patch(path, {
      [field]: marker(id),
      sections: [
        { id, field, body: `${CANARY} ${HIDDEN_WORD} section told early` },
      ],
    });
    await reveal("section", id, [toKael]);
  }
  grantedIds.push(vela.id, vela.slug, "harbor-tales", kael.id);
  const strayMarkers = ["typedbyhand", "veladescription"]
    .map((name) => `\n\n${marker(name.padEnd(24, "0"))}`)
    .join("");
  await prisma.$executeRaw`UPDATE "entities" SET
      "description" = "description" || ${strayMarkers},
      "backstory" = "backstory" || ${strayMarkers},
      "notes" = "notes" || ${strayMarkers}
      WHERE "id" IN (${vela.id}, ${kael.id})`;
  await prisma.$executeRaw`UPDATE "lore_articles" SET
      "content" = "content" || ${strayMarkers} WHERE "projectId" = ${projectId}`;
  await prisma.$executeRaw`UPDATE "timeline_events" SET
      "description" = "description" || ${strayMarkers} WHERE "id" = ${harvest.id}`;
  // Notes are the authors' own. Those of a visible record link to Vela,
  // show a picture nothing else shows, and hold a section every player was
  // told. A character of the player's and a secret record have notes too.
  const clerk = await entity({ name: "Clerk", summary: "Keeps the rolls." });
  const mate = await entity({ name: "Mate", summary: "The player's own." });
  await prisma.characterAssignment.create({
    data: { projectId, entityId: mate.id, memberId },
  });
  const notesImage = await as(owner, "post", `${world}/images`)
    .attach("file", PNG, { filename: "n.png", contentType: "image/png" })
    .expect(201);
  const notesImageId = notesImage.body.id as string;
  const velaId = vela.id;
  const notesSection = "clerknotes".padEnd(24, "0");
  await patch(`/entities/${clerk.slug}`, {
    notes: [
      `${CANARY} obsidian notes about [[Vela]]`,
      `![](image:${notesImageId})`,
      marker(notesSection),
    ].join("\n\n"),
    sections: [
      {
        id: notesSection,
        field: "notes",
        body: `${CANARY} obsidian notes section`,
      },
    ],
  });
  // As an earlier release could share it.
  await prisma.knowledgeGrant.create({
    data: { projectId, sectionId: notesSection, audience: "ALL_PLAYERS" },
  });
  await patch(`/entities/${mate.slug}`, {
    notes: `${CANARY} obsidian own notes`,
  });
  await patch(`/entities/${secretOne.slug}`, {
    notes: `${CANARY} obsidian secret notes`,
  });
  // The player renames their character, which rewrites the link to it in
  // Vela's secrets and in every section.
  await as(player, "patch", `${world}/entities/kael`)
    .send({ name: "Kael Storm" })
    .expect(200);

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
      prisma.plotline.findMany({
        where: { projectId },
        select: { id: true, slug: true },
      }),
      prisma.plotPoint.findMany({
        where: { projectId },
        select: { id: true },
      }),
      prisma.plotStructure.findMany({
        where: { projectId },
        select: { id: true },
      }),
      prisma.work.findMany({
        where: { projectId },
        select: { id: true, slug: true },
      }),
      prisma.chapter.findMany({ where: { projectId }, select: { id: true } }),
      prisma.scene.findMany({ where: { projectId }, select: { id: true } }),
      prisma.itemType.findMany({
        where: { projectId },
        select: { id: true, slug: true },
      }),
      prisma.quest.findMany({
        where: { projectId },
        select: { id: true, slug: true },
      }),
      prisma.conversation.findMany({
        where: { projectId },
        select: { id: true, slug: true },
      }),
      prisma.map.findMany({
        where: { projectId },
        select: { id: true, slug: true },
      }),
      prisma.mapLayer.findMany({
        where: { projectId },
        select: { id: true },
      }),
      prisma.mapRegion.findMany({
        where: { projectId },
        select: { id: true },
      }),
      prisma.mapRegionShape.findMany({
        where: { projectId },
        select: { id: true },
      }),
      prisma.mapRoute.findMany({
        where: { map: { projectId } },
        select: { id: true },
      }),
    ]);
    return rows
      .flat()
      .flatMap((row) => [
        row.id,
        ...("slug" in row && row.slug ? [row.slug] : []),
      ]);
  };
  const addresses = [
    ...new Set([...(await ids()), "zqxcanary-later", "zqxcanary-tag"]),
  ];
  const grantedAddresses = [
    ...grantedIds,
    ...addresses.filter((address) => address.startsWith("zqx")),
  ];

  /**
   * The values for a route's parameter. A parameter with a fixed set of
   * values refuses every address, so it gets that set.
   */
  function valuesOf(param: string, values: string[]): readonly string[] {
    if (param === ":kind") return KNOWLEDGE_KINDS;
    if (param === ":entityType") return [...BUILT_IN_ENTITY_TYPES, ...values];
    return values;
  }

  /** A route's paths with every parameter but the world's filled. */
  function filled(route: Route, values: string[]): string[] {
    const worldParam = route.path.includes(":projectSlug")
      ? "projectSlug"
      : "slug";
    const base = route.path.replace(new RegExp(`:${worldParam}(?!\\w)`), slug);
    const params = base.match(/:\w+/g) ?? [];
    let paths = [base];
    for (const param of params) {
      paths = paths.flatMap((path) =>
        valuesOf(param, values).map((value) =>
          path.replace(param, encodeURIComponent(value)),
        ),
      );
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

  const QUERY = `?q=${HIDDEN_WORD}&target=Hidden%20Ally&target=Early%20Name&target=Zqxcanary%20Betrayal&target=${HIDDEN_WORD}&entity=elder-name&targetModel=Entity`;

  const workspaceRoutes = () =>
    worldGetRoutes(module).filter(
      (route) => route.access !== "public" && route.access !== "mcp",
    );

  /** Calls every route and records each response with one of the words. */
  async function sweep(
    who: string,
    routes: Route[],
    send: (path: string) => request.Test,
    words: string[] = [CANARY, PREP, MARKER],
    values: string[] = addresses,
  ) {
    const urls = routes.flatMap((route) =>
      filled(route, values).flatMap((path) => [
        `/v1/${path}`,
        `/v1/${path}${QUERY}`,
      ]),
    );
    const readNext = async () => {
      for (let url = urls.pop(); url !== undefined; url = urls.pop()) {
        const res = await send(url);
        if (res.status >= 500) {
          leaks.push(`${who} GET ${url}: status ${res.status}`);
        }
        const sent = sentValues(url);
        record(`${who} GET ${url}`, res.text, sent, words);
        record(
          `${who} GET ${url} headers`,
          JSON.stringify(res.headers),
          sent,
          words,
        );
      }
    };
    await Promise.all(Array.from({ length: SWEEP_CLIENTS }, readNext));
  }

  return {
    app,
    prisma,
    module,
    owner,
    player,
    slug,
    projectId,
    memberId,
    /** Another player, whom nothing but what all players know was revealed to. */
    otherPlayer,
    /** An event before the players' present. */
    harvestId,
    /** A picture only the words of secret sections show. */
    sectionImageId,
    /** A picture only an entity's notes show. */
    notesImageId,
    /** A visible entity that another's notes link to. */
    velaId,
    /** Every id and slug in the world, to fill route and tool parameters. */
    addresses,
    /** The ids and slugs of everything a grant is about. */
    grantedAddresses,
    leaks,
    as,
    record,
    workspaceRoutes,
    sweep,
    async close() {
      delete process.env.COLLABORATION_ENABLED;
      delete process.env.QUESTS_ENABLED;
      delete process.env.SECRET_SECTIONS_ENABLED;
      delete process.env.MAP_LAYERS_ENABLED;
      await app.close();
    },
  };
}
