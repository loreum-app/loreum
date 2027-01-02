import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INestApplication } from "@nestjs/common";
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
import { VisibilityVersions } from "./visibility-versions";

/*
 * What each reader calls a record whose names change at secret events, in a
 * world whose story is shown up to 1500. In story order: the Fair in 1200,
 * the secret Tryst in 1250, the Joust and the secret Coup in 1300, and the
 * Return in 1800, after the cutoff. Every name is a word of its own.
 */
type EventName = "Fair" | "Tryst" | "Joust" | "Coup" | "Return";
interface OtherName {
  name: string;
  from?: EventName;
  until?: EventName;
  secret?: true;
}
const PLACES: { main: string; names: OtherName[] }[] = [
  // The main name could be the one it goes back to at the Return.
  {
    main: "Ardent",
    names: [{ name: "Birchwick", from: "Coup", until: "Return" }],
  },
  {
    main: "Cindral",
    names: [
      { name: "Dunmoor", until: "Fair" },
      { name: "Elmsreach", from: "Coup", until: "Return" },
    ],
  },
  {
    main: "Fenwold",
    names: [
      { name: "Gildport", until: "Coup", secret: true },
      { name: "Hollowby", from: "Coup", until: "Return" },
    ],
  },
  // An open name from the same day as the secret one.
  {
    main: "Ironsea",
    names: [
      { name: "Juniper", from: "Coup" },
      { name: "Kestrel", from: "Joust" },
    ],
  },
  // Two names in a row from secret events.
  {
    main: "Larkmoor",
    names: [
      { name: "Maplewick", until: "Tryst" },
      { name: "Nettleby", from: "Tryst", until: "Coup" },
      { name: "Oakhurst", from: "Coup", until: "Return" },
    ],
  },
  // Never called by the main name again after the Coup.
  {
    main: "Pinefall",
    names: [
      { name: "Quarryton", from: "Coup", until: "Return" },
      { name: "Rookhaven", from: "Return" },
    ],
  },
  { main: "Saltby", names: [{ name: "Thornwick", from: "Coup" }] },
];
/** Played by the player who wasn't told of the Coup. */
const CHARACTER = {
  main: "Umber",
  names: [{ name: "Vexley", from: "Coup", until: "Return" }] as OtherName[],
};
/** The label of a relationship between Saltby and Ardent. */
const PACT = "zqpact";
/** A lore article that every place's and character's summary links to. */
const LEDGER = "Ledger";
const WORDS = [...PLACES, CHARACTER].flatMap(({ main, names }) => [
  main,
  ...names.map(({ name }) => name),
]);
const MAIN_NAMES = PLACES.map(({ main }) => main);

type Session = { cookie: string; csrfToken: string; userId: string };

describe("Names at the story cutoff (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let untold: Session;
  let told: Session;
  let projectId: string;
  let ledgerId: string;
  const slug = "saltmere";
  const before = process.env.COLLABORATION_ENABLED;

  const get = (session: Session | null, path: string) => {
    const root = session ? `/v1/projects/${slug}` : `/v1/worlds/${slug}`;
    const req = request(app.getHttpServer()).get(root + path);
    return session ? req.set("Cookie", session.cookie) : req;
  };
  const write = (method: "post" | "put", path: string, body: object) =>
    request(app.getHttpServer())
      [method](path)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send(body);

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
    untold = await signIn("untold@example.com");
    told = await signIn("told@example.com");
    const world = await write("post", "/v1/projects", {
      name: "Saltmere",
      visibility: "PUBLIC",
    }).expect(201);
    projectId = world.body.id;
    const root = `/v1/projects/${slug}`;

    const events = {} as Record<EventName, string>;
    for (const [name, date, secret] of [
      ["Fair", "1200-01-01", false],
      ["Tryst", "1250-01-01", true],
      ["Joust", "1300-01-01", false],
      ["Coup", "1300-01-01", true],
      ["Return", "1800-01-01", false],
    ] as const) {
      const event = await write("post", `${root}/timeline`, {
        name,
        date,
        secret,
        sortOrder: 1,
      }).expect(201);
      events[name] = event.body.id;
    }
    const create = async (
      type: "LOCATION" | "CHARACTER",
      { main, names }: { main: string; names: OtherName[] },
      character?: object,
    ) => {
      const entity = await write("post", `${root}/entities`, {
        type,
        name: main,
        summary: `Listed in the [[${LEDGER}]].`,
        character,
        names: names.map(({ name, from, until, secret }) => ({
          name,
          secret,
          start: from && { eventId: events[from] },
          end: until && { eventId: events[until] },
        })),
      }).expect(201);
      return entity.body.id as string;
    };
    const ledger = await write("post", `${root}/lore`, {
      title: LEDGER,
      content: "Every place pays its dues.",
    }).expect(201);
    ledgerId = ledger.body.id;
    for (const place of PLACES) await create("LOCATION", place);
    await write("put", `${root}/entity-schemas/CHARACTER`, {
      fieldSchema: MAIN_NAMES.map((name, n) => ({
        key: `place_${n}`,
        label: `Place ${n}`,
        type: "entity_ref",
      })),
    }).expect(200);
    const characterId = await create("CHARACTER", CHARACTER, {
      customFields: Object.fromEntries(
        MAIN_NAMES.map((name, n) => [`place_${n}`, name.toLowerCase()]),
      ),
    });
    await write("post", `${root}/timeline`, {
      name: "Market",
      date: "1400-01-01",
      sortOrder: 2,
      locationSlug: "saltby",
      entitySlugs: ["umber"],
    }).expect(201);
    await write("post", `${root}/relationships`, {
      sourceEntitySlug: "saltby",
      targetEntitySlug: "ardent",
      label: PACT,
      targetLabel: PACT,
    }).expect(201);
    await prisma.map.create({
      data: { projectId, name: "Realms", slug: "realms", width: 3, height: 2 },
    });
    for (const [n, main] of MAIN_NAMES.entries()) {
      await write("put", `${root}/maps/realms/pins/${main.toLowerCase()}`, {
        x: (n + 1) / 10,
        y: 0.5,
      }).expect(200);
    }

    const join = async ({ userId }: Session) =>
      (
        await prisma.worldMember.create({
          data: { projectId, userId, role: "PLAYER", canConnectAi: true },
        })
      ).id;
    await prisma.characterAssignment.create({
      data: { projectId, entityId: characterId, memberId: await join(untold) },
    });
    await prisma.knowledgeGrant.create({
      data: {
        projectId,
        timelineEventId: events.Coup,
        audience: "MEMBER",
        memberId: await join(told),
      },
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { publicUntilDate: "1500-01-01" },
    });
    await module.get(VisibilityVersions).changed(projectId);
  }, 60_000);

  afterAll(async () => {
    if (before === undefined) delete process.env.COLLABORATION_ENABLED;
    else process.env.COLLABORATION_ENABLED = before;
    await app.close();
  });

  const wordsIn = (value: unknown) => {
    const text = JSON.stringify(value).toLowerCase();
    return [...WORDS, PACT].filter((word) => text.includes(word.toLowerCase()));
  };
  const eachWord = async (matches: (word: string) => Promise<boolean>) => {
    const found: string[] = [];
    for (const word of WORDS) if (await matches(word)) found.push(word);
    return found;
  };

  /** The words a reader gets, by the way they read. */
  async function reads(session: Session | null) {
    const pages: unknown[] = [];
    const addresses = await eachWord(async (word) => {
      const page = await get(session, `/entities/${word.toLowerCase()}`);
      expect([200, 404]).toContain(page.status);
      if (page.status === 200) pages.push(page.body);
      return page.status === 200;
    });
    const links = await get(
      session,
      `/references/resolve?${WORDS.map((word) => `target=${word}`).join("&")}`,
    ).expect(200);
    const search = async (word: string) =>
      (await get(session, `/search?q=${word}`).expect(200)).body as {
        results: unknown[];
        total: number;
      };
    return {
      list: wordsIn((await get(session, "/entities").expect(200)).body),
      addresses,
      pages: wordsIn(pages),
      // The wiki searches in an index the browser loads.
      search: session
        ? await eachWord(async (word) => (await search(word)).total > 0)
        : wordsIn((await get(session, "/search-index").expect(200)).body),
      links: WORDS.filter((word) => links.body[word].status === "resolved"),
      map: wordsIn((await get(session, "/maps/realms").expect(200)).body.pins),
      galaxy: wordsIn((await get(session, "/galaxy").expect(200)).body),
      linkedFrom: wordsIn(
        (
          await get(
            session,
            `/references/backlinks?targetModel=LoreArticle&targetId=${ledgerId}`,
          ).expect(200)
        ).body,
      ),
    };
  }

  /** The same through MCP. */
  async function mcpReads(session: Session) {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, session.userId, {
        name: "mcp",
        permissions: "READ_ONLY",
      });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    const call = async (name: string, args: object) => {
      const { message } = await client.rpc("tools/call", {
        name,
        arguments: args,
      });
      return message!.result!;
    };
    const pages: unknown[] = [];
    const addresses = await eachWord(async (word) => {
      const page = await call("get_entity", { entitySlug: word.toLowerCase() });
      if (!page.isError) pages.push(page.content);
      return !page.isError;
    });
    return {
      list: wordsIn((await call("list_entities", {})).content),
      addresses,
      pages: wordsIn(pages),
      search: await eachWord(
        async (word) =>
          wordsIn((await call("search_project", { query: word })).content)
            .length > 0,
      ),
      map: wordsIn((await call("get_map", { mapSlug: "realms" })).content),
      travels: await eachWord(
        async (word) =>
          !(
            await call("get_map", {
              mapSlug: "realms",
              entitySlug: word.toLowerCase(),
            })
          ).isError,
      ),
      linkedFrom: wordsIn(
        (await call("get_lore_article", { articleSlug: "ledger" })).content,
      ),
    };
  }

  // Left out: Ardent, Cindral, and Fenwold, with the pact that names one.
  const SHOWN = ["Kestrel", "Maplewick", "Pinefall", "Saltby"];
  const TOLD = [
    "Birchwick",
    "Elmsreach",
    "Hollowby",
    "Juniper",
    "Oakhurst",
    "Quarryton",
    "Thornwick",
  ];
  /** With the open names that these places also have. */
  const TOLD_NAMES = WORDS.filter((word) =>
    [...TOLD, "Dunmoor", "Kestrel"].includes(word),
  );

  it("gives a signed-out reader the last name from before a secret event, and leaves out a record whose name would be a later one", async () => {
    expect(await reads(null)).toEqual({
      list: SHOWN,
      addresses: SHOWN,
      pages: SHOWN,
      search: SHOWN,
      links: SHOWN,
      map: SHOWN,
      galaxy: SHOWN,
      linkedFrom: SHOWN,
    });
  }, 60_000);

  it("gives a player who wasn't told the same, and their own character by its main name", async () => {
    const withOwn = [...SHOWN, "Umber"];

    expect(await reads(untold)).toEqual({
      list: withOwn,
      addresses: withOwn,
      pages: withOwn,
      search: withOwn,
      links: withOwn,
      map: SHOWN,
      galaxy: withOwn,
      linkedFrom: withOwn,
    });
    expect(await mcpReads(untold)).toEqual({
      list: withOwn,
      addresses: withOwn,
      pages: withOwn,
      search: withOwn,
      map: SHOWN,
      travels: ["Umber"],
      linkedFrom: withOwn,
    });
  }, 60_000);

  it("gives a player who was told of the event the names that start at it", async () => {
    const displayed = [...TOLD, "Vexley"];
    const names = [...TOLD_NAMES, "Vexley"];

    expect(await reads(told)).toEqual({
      list: names,
      addresses: displayed,
      pages: [...names, PACT],
      search: names,
      links: names,
      map: TOLD,
      galaxy: [...names, PACT],
      linkedFrom: displayed,
    });
    expect(await mcpReads(told)).toEqual({
      list: names,
      addresses: displayed,
      pages: [...names, PACT],
      search: names,
      map: TOLD,
      travels: ["Vexley"],
      linkedFrom: displayed,
    });
  }, 60_000);

  it("gives an author every name", async () => {
    expect(await reads(owner)).toEqual({
      list: WORDS,
      addresses: WORDS,
      pages: [...WORDS, PACT],
      search: WORDS,
      links: WORDS,
      map: MAIN_NAMES,
      galaxy: [...WORDS, PACT],
      linkedFrom: [...MAIN_NAMES, "Umber"],
    });
    expect(await mcpReads(owner)).toEqual({
      list: WORDS,
      addresses: WORDS,
      pages: [...WORDS, PACT],
      search: WORDS,
      map: MAIN_NAMES,
      travels: ["Umber"],
      linkedFrom: [...MAIN_NAMES, "Umber"],
    });
  }, 60_000);

  it("heads a wiki page with the name that lists give the record", async () => {
    const list = (await get(null, "/entities").expect(200)).body as {
      name: string;
      slug: string;
    }[];
    const headings = [];
    for (const { slug: address } of list) {
      const { body } = await get(null, `/entities/${address}`).expect(200);
      headings.push(body.asOf.displayName ?? body.name);
    }

    expect(headings).toEqual(list.map(({ name }) => name));
    expect(headings).toEqual(SHOWN);
  });

  it("counts and answers for a record it leaves out as for one that doesn't exist", async () => {
    const overview = await get(null, "").expect(200);
    const answer = async (session: Session | null, address: string) => {
      const { status, body } = await get(session, `/entities/${address}`);
      return { status, message: body.message };
    };

    expect(
      overview.body.types.find(
        ({ label }: { label: string }) => label === "Locations",
      ).count,
    ).toBe(SHOWN.length);
    for (const session of [null, untold]) {
      expect(await answer(session, "ardent")).toEqual(
        await answer(session, "no-such-place"),
      );
    }
  });
});
