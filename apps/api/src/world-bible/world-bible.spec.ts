import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { WorldBible, WorldBibleRecord } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";
import { RECORDS_PER_PART } from "./world-bible.service";

/*
 * What a world bible holds and who may ask for which copy. That no copy for
 * players or the public holds a secret is the canary leak test's
 * (canary-leak-pages.spec.ts).
 */

describe("World bible (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let people: ReturnType<typeof worldMembersFixture>;
  let owner: Session;
  let slug: string;
  let projectId: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    people = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.QUESTS_ENABLED;
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await people.signIn("Mira");
    const world = await people
      .as(owner, "post", "/v1/projects")
      .send({ name: "Saltwind Reach", kind: "VIDEO_GAME" })
      .expect(201);
    slug = world.body.slug as string;
    projectId = world.body.id as string;
  });

  const add = async (path: string, body: object) =>
    (
      await people
        .as(owner, "post", `/v1/projects/${slug}${path}`)
        .send(body)
        .expect(201)
    ).body as { id: string; slug: string };

  const get = (query = "", session: Session = owner) =>
    people.as(session, "get", `/v1/projects/${slug}/world-bible${query}`);

  const bible = async (query = "", session: Session = owner) =>
    (await get(query, session).expect(200)).body as WorldBible;

  const records = (from: WorldBible): WorldBibleRecord[] =>
    from.chapters.flatMap((chapter) => chapter.records);

  const names = (from: WorldBible) =>
    from.chapters.map(({ title, records: held }) => [
      title,
      held.map((record) => record.name),
    ]);

  /** A character everyone sees, a secret one, and a plotline. */
  async function addPeople() {
    await add("/entities", {
      type: "CHARACTER",
      name: "Orla Venn",
      description: "Keeps the lamp with [[Tam Reed]] and [[Gull Rock]].",
      secrets: "Orla sank the ferry.",
    });
    await add("/entities", {
      type: "CHARACTER",
      name: "Tam Reed",
      secret: true,
    });
    await add("/entities", { type: "LOCATION", name: "Gull Rock" });
    await add("/storyboard/plotlines", { name: "The lamp goes out" });
  }

  it("leaves secrets out unless an author asks for the authors' copy", async () => {
    await addPeople();

    const unasked = await bible();
    const authors = await bible("?audience=authors");

    expect(unasked.audience).toBe("players");
    expect(names(unasked)).toEqual([
      ["Characters", ["Orla Venn"]],
      ["Locations", ["Gull Rock"]],
    ]);
    expect(JSON.stringify(unasked)).not.toContain("sank the ferry");
    expect(names(authors)).toEqual([
      ["Characters", ["Orla Venn", "Tam Reed"]],
      ["Locations", ["Gull Rock"]],
      ["Plotlines", ["The lamp goes out"]],
    ]);
    const [orla, tam] = records(authors);
    expect(orla!.texts).toContainEqual({
      id: orla!.id,
      field: "secrets",
      label: "Secrets",
      text: "Orla sank the ferry.",
      secret: true,
    });
    expect([orla!.secret, tam!.secret]).toEqual([false, true]);
  });

  it("gives a player what they can read and refuses them a choice of audience", async () => {
    await addPeople();
    const player: Member = await people.join(owner, slug, "PLAYER", "Tobin");
    const tam = await prisma.entity.findFirstOrThrow({
      where: { projectId, slug: "tam-reed" },
    });
    await prisma.characterAssignment.create({
      data: { projectId, entityId: tam.id, memberId: player.memberId },
    });

    const own = await bible("", player);

    expect(own.audience).toBeNull();
    // Their own character is shown to them though it is secret.
    expect(names(own)).toEqual([
      ["Characters", ["Orla Venn", "Tam Reed"]],
      ["Locations", ["Gull Rock"]],
    ]);
    for (const audience of ["authors", "players", "public"]) {
      await get(`?audience=${audience}`, player).expect(403);
    }
  });

  it("gives a player their own character's secrets and nobody else's", async () => {
    await addPeople();
    const own = await add("/entities", {
      type: "CHARACTER",
      name: "Bree Holt",
      secrets: "Bree forged the ledger.",
      character: { voiceNotes: "Lies when tired." },
    });
    const player: Member = await people.join(owner, slug, "PLAYER", "Tobin");
    await prisma.characterAssignment.create({
      data: { projectId, entityId: own.id, memberId: player.memberId },
    });

    const copy = await bible("", player);

    const [bree, orla] = records(copy);
    expect(bree).toMatchObject({
      name: "Bree Holt",
      texts: [
        {
          field: "secrets",
          label: "Secrets",
          text: "Bree forged the ledger.",
        },
      ],
    });
    expect([orla!.name, orla!.texts.map(({ field }) => field)]).toEqual([
      "Orla Venn",
      ["description"],
    ]);
    // Author-only text, even on the player's own character.
    expect(JSON.stringify(copy)).not.toContain("Lies when tired");
    const everyone = await bible("?audience=players");
    expect(JSON.stringify(everyone)).not.toContain("forged the ledger");
  });

  it("prints notes in the authors' copy only, on a player's own character too", async () => {
    const own = await add("/entities", {
      type: "CHARACTER",
      name: "Bree Holt",
      backstory: "Born on the ferry.",
      notes: "Dies in the flood.",
    });
    const player: Member = await people.join(owner, slug, "PLAYER", "Tobin");
    await prisma.characterAssignment.create({
      data: { projectId, entityId: own.id, memberId: player.memberId },
    });

    const labels = (from: WorldBible) =>
      records(from)[0]!.texts.map(({ label, text }) => [label, text]);

    const backstory = ["Backstory", "Born on the ferry."];
    expect(labels(await bible("?audience=authors"))).toEqual([
      backstory,
      ["Notes", "Dies in the flood."],
    ]);
    expect(labels(await bible("?audience=players"))).toEqual([backstory]);
    expect(labels(await bible("?audience=public"))).toEqual([backstory]);
    expect(labels(await bible("", player))).toEqual([backstory]);
  });

  it("lists each map's own places, without the ones a reader doesn't get", async () => {
    const place = (name: string, secret = false) =>
      add("/entities", { type: "LOCATION", name, secret });
    const [gull, ferry, cave] = [
      await place("Gull Rock"),
      await place("Ferry Stairs"),
      await place("Smugglers' Cave", true),
    ];
    const map = (name: string, pins: { id: string }[]) =>
      prisma.map.create({
        data: {
          projectId,
          name,
          slug: name.toLowerCase(),
          width: 800,
          height: 600,
          placements: {
            create: pins.map(({ id }) => ({
              entityId: id,
              x: 0.25,
              y: 0.5,
            })),
          },
        },
      });
    await map("Coast", [gull, ferry, cave]);
    await map("Harbor", [ferry]);
    await map("Moor", []);

    const pinsIn = (from: WorldBible) =>
      from.chapters
        .find(({ title }) => title === "Maps")!
        .records.map(({ name, pins }) => [name, pins!.map((pin) => pin.name)]);

    expect(pinsIn(await bible("?audience=players"))).toEqual([
      ["Coast", ["Ferry Stairs", "Gull Rock"]],
      ["Harbor", ["Ferry Stairs"]],
      ["Moor", []],
    ]);
    const authors = await bible("?audience=authors");
    expect(pinsIn(authors)[0]).toEqual([
      "Coast",
      ["Ferry Stairs", "Gull Rock", "Smugglers' Cave"],
    ]);
    const coast = records(authors).find(({ name }) => name === "Coast");
    expect(coast!.pins![1]).toEqual({
      id: gull.id,
      name: "Gull Rock",
      x: 0.25,
      y: 0.5,
    });
  });

  it("treats an author who views the world as a player as that player", async () => {
    await addPeople();
    const player = await people.join(owner, slug, "PLAYER", "Tobin");

    const seen = await get().set("Loreum-View-As", player.memberId).expect(200);

    expect(names(seen.body as WorldBible)).toEqual([
      ["Characters", ["Orla Venn"]],
      ["Locations", ["Gull Rock"]],
    ]);
    await get("?audience=authors")
      .set("Loreum-View-As", player.memberId)
      .expect(403);
  });

  it("answers someone outside the world as if it didn't exist", async () => {
    await get("", await people.signIn("Ilsa")).expect(404);
  });

  it("shows the public the storyboard and no quests, and players the quests shown to them", async () => {
    await add("/storyboard/plotlines", { name: "The lamp goes out" });
    await add("/quests", { name: "Bring oil", shownToPlayers: true });
    await add("/quests", { name: "Betray Orla", notes: "She knows." });

    expect(names(await bible("?audience=public"))).toEqual([
      ["Plotlines", ["The lamp goes out"]],
    ]);
    expect(names(await bible("?audience=players"))).toEqual([
      ["Quests", ["Bring oil"]],
    ]);
    const quests = records(await bible("?audience=authors&without=story"));
    expect(quests.map(({ name, secret }) => [name, secret])).toEqual([
      ["Betray Orla", true],
      ["Bring oil", false],
    ]);
  });

  it("prints the story for players only while they may open it, and then as the public reads it", async () => {
    const spy = await add("/entities", {
      type: "CHARACTER",
      name: "Tam Reed",
      secret: true,
    });
    await add("/entities", { type: "CHARACTER", name: "Orla Venn" });
    const work = await add("/storyboard/works", {
      title: "Tides",
      chronologicalOrder: 1,
      releaseOrder: 1,
    });
    const chapter = await add(`/storyboard/works/${work.slug}/chapters`, {
      title: "Departure",
      sequenceNumber: 1,
      notes: "Cut this chapter.",
    });
    await add("/storyboard/scenes", {
      chapterId: chapter.id,
      sequenceNumber: 1,
      title: "Setting sail",
      description: "They leave the harbor.",
      content: "An unpublished draft.",
      characterSlugs: ["orla-venn", "tam-reed"],
    });
    const player: Member = await people.join(owner, slug, "PLAYER", "Tobin");
    await prisma.characterAssignment.create({
      data: { projectId, entityId: spy.id, memberId: player.memberId },
    });

    expect(names(await bible("", player))).toEqual([
      ["Characters", ["Orla Venn", "Tam Reed"]],
    ]);

    await people
      .as(owner, "patch", `/v1/projects/${slug}`)
      .send({ playersSeeStoryboard: true })
      .expect(200);

    const own = await bible("", player);
    expect(names(own)).toEqual([
      ["Characters", ["Orla Venn", "Tam Reed"]],
      ["Works", ["Tides"]],
    ]);
    const story = (from: WorldBible) =>
      from.chapters.find(({ title }) => title === "Works");
    expect(story(own)).toEqual(story(await bible("?audience=public")));
    expect(JSON.stringify(story(own))).toContain("Orla Venn");
    expect(JSON.stringify(story(own))).not.toMatch(
      /Tam Reed|Cut this chapter|unpublished draft/,
    );
    expect(names(await bible("?audience=players"))).toEqual([
      ["Characters", ["Orla Venn"]],
      ["Works", ["Tides"]],
    ]);
  });

  it("leaves out the contents and details an author turns off, and still offers them", async () => {
    await add("/entities", {
      type: "CHARACTER",
      name: "Orla Venn",
      backstory: "Born on the ferry.",
      character: { species: "Human" },
    });
    await add("/lore", { title: "Tides", content: "Twice a day." });

    const all = await bible();
    const some = await bible("?without=lore,backstory,facts");

    const [before] = records(all);
    expect(before!.facts).toEqual([{ label: "Species", value: "Human" }]);
    expect(before!.texts.map((text) => text.label)).toEqual(["Backstory"]);
    expect(names(some)).toEqual([["Characters", ["Orla Venn"]]]);
    const [after] = records(some);
    expect([after!.facts, after!.texts]).toEqual([[], []]);
    expect(some.available).toEqual([
      { key: "characters", title: "Characters", count: 1 },
      { key: "lore", title: "Lore", count: 1 },
    ]);
  });

  it("resolves references only to records in the same part", async () => {
    await addPeople();

    const withPlaces = await bible();
    const withoutPlaces = await bible("?without=locations");

    // Tam Reed is secret, so nothing says that such a record exists.
    expect(Object.keys(withPlaces.references)).toEqual(["Gull Rock"]);
    expect(withoutPlaces.references).toEqual({});
  });

  it("orders the timeline by date and leaves out what comes after the public's cutoff", async () => {
    await prisma.timelineEvent.createMany({
      data: [
        { name: "Landing", date: "1200-01-01", sortOrder: 2 },
        { name: "First lamp", date: "1100-01-01", sortOrder: 3 },
        { name: "The flood", date: "1300-01-01", sortOrder: 1 },
      ].map((event) => ({ ...event, projectId })),
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { publicUntilDate: "1250-01-01" },
    });

    const wiki = await bible("?audience=public");
    const authors = await bible("?audience=authors");

    expect(names(wiki)).toEqual([["Timeline", ["First lamp", "Landing"]]]);
    expect(wiki.until).toBe("1250-01-01");
    expect(names(authors)).toEqual([
      ["Timeline", ["First lamp", "Landing", "The flood"]],
    ]);
    expect(authors.until).toBeNull();
  });

  it("splits a large world into parts that hold every record once", async () => {
    const count = RECORDS_PER_PART + 20;
    const name = (index: number) => `Keeper ${String(index).padStart(4, "0")}`;
    await prisma.entity.createMany({
      data: Array.from({ length: count }, (_, index) => ({
        projectId,
        type: "CHARACTER" as const,
        name: name(index),
        slug: `keeper-${index}`,
      })),
    });
    await add("/lore", { title: "Tides", content: "Twice a day." });

    const first = await bible();
    const last = await bible("?part=99");

    expect([first.total, first.part, first.parts]).toEqual([count + 1, 1, 2]);
    expect(last.part).toBe(2);
    expect(last.contents).toBe(first.contents);
    expect(first.outline).toEqual([
      { title: "Characters", count, firstPart: 1, lastPart: 2 },
      { title: "Lore", count: 1, firstPart: 2, lastPart: 2 },
    ]);
    expect(
      [...records(first), ...records(last)].map((record) => record.name),
    ).toEqual([...Array.from({ length: count }, (_, i) => name(i)), "Tides"]);

    // A record before the cut moves every later one along by one place.
    await add("/entities", { type: "CHARACTER", name: "Abbot Ferris" });
    expect((await bible("?part=2")).contents).not.toBe(first.contents);
  });
});
