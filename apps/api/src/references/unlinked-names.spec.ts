import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import request from "supertest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type {
  LinkUnlinkedNamesResult,
  UnlinkedNamePlace,
  UnlinkedNamePlaces,
  UnlinkedNamesSummary,
} from "@loreum/types";
import { WORLD_READ_ONLY_MESSAGE } from "../billing/entitlements.service";
import { PrismaService } from "../prisma/prisma.service";
import { sectionMarker } from "../sections/section-text";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { MAX_LINKED_RECORDS } from "./dto/unlinked-names.dto";

type Method = "get" | "post" | "patch" | "put" | "delete";
type Session = { cookie: string; csrfToken: string; userId: string };

describe("Names written without a link (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let slug: string;
  let projectId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  async function signIn(email: string): Promise<Session> {
    const auth = await createAuthenticatedUser(prisma, module, { email });
    return {
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
      userId: auth.user.id,
    };
  }

  beforeEach(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.SECRET_SECTIONS_ENABLED = "true";
    await cleanDatabase(prisma);
    owner = await signIn("gm@example.com");
    const created = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name: "Ashen Reach" })
      .expect(201);
    slug = created.body.slug;
    projectId = created.body.id;
  });

  afterEach(() => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.SECRET_SECTIONS_ENABLED;
  });

  function as(session: Session, method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
    return body ? req.send(body) : req;
  }
  const call = (method: Method, path: string, body?: object) =>
    as(owner, method, path, body);

  type Made = { id: string; slug: string };
  async function entity(type: string, name: string, fields: object = {}) {
    const res = await call("post", "/entities", { type, name, ...fields });
    expect(res.status).toBe(201);
    return res.body as Made;
  }
  async function article(title: string, content: string, fields: object = {}) {
    const res = await call("post", "/lore", { title, content, ...fields });
    expect(res.status).toBe(201);
    return res.body as Made;
  }

  const entityRef = ({ id }: { id: string }) => ({
    model: "Entity" as const,
    id,
  });

  async function placesOf(target: Made, query = "") {
    const res = await call(
      "get",
      `/references/unlinked/places?targetModel=Entity&targetId=${target.id}${query}`,
    );
    expect(res.status).toBe(200);
    return res.body as UnlinkedNamePlaces;
  }
  async function placesIn(model: string, source: Made) {
    const res = await call(
      "get",
      `/references/unlinked/places?source=${model}:${source.id}`,
    );
    expect(res.status).toBe(200);
    return res.body as UnlinkedNamePlaces;
  }
  async function summary() {
    const res = await call("get", "/references/unlinked").expect(200);
    return res.body as UnlinkedNamesSummary;
  }
  async function link(body: object) {
    const res = await call("post", "/references/unlinked/link", body);
    expect(res.status).toBe(200);
    return res.body as LinkUnlinkedNamesResult;
  }
  const dismiss = (body: object) =>
    call("put", "/references/unlinked/dismissals", body).expect(200);

  async function contentOf({ slug: address }: Made) {
    const res = await call("get", `/lore/${address}`).expect(200);
    return res.body.content as string;
  }
  const sentences = ({ places }: UnlinkedNamePlaces) =>
    places
      .map(({ before, words, after }) => `${before}<${words}>${after}`)
      .sort();

  describe("looking", () => {
    it("shows each place that names a record, with its sentence and the link it would get", async () => {
      const ilsa = await entity("CHARACTER", "Ilsa Vane", {
        names: [{ name: "The Grey Smith" }],
      });
      const forge = await article(
        "The Forge",
        "It is old. Nobody but Ilsa Vane keeps the keys. [[Ilsa Vane]] sleeps there.",
      );
      await article("The Guild", "They hired the Grey Smith at once.");

      const found = await placesOf(ilsa);

      expect(sentences(found)).toEqual([
        "Nobody but <Ilsa Vane> keeps the keys.",
        "They hired <the Grey Smith> at once.",
      ]);
      expect(found).toMatchObject({
        total: 2,
        records: 2,
        linkable: 2,
        dismissed: 0,
      });
      const place = found.places.find(({ words }) => words === "Ilsa Vane")!;
      expect(place).toMatchObject({
        source: { model: "LoreArticle", id: forge.id, title: "The Forge" },
        field: "content",
        inSection: false,
        sure: true,
        candidates: [
          {
            target: { model: "Entity", id: ilsa.id, name: "Ilsa Vane" },
            name: "Ilsa Vane",
            link: "[[Ilsa Vane]]",
            noLink: null,
            warning: null,
            dismissed: null,
          },
        ],
      });
      expect(
        found.places.find(({ words }) => words !== "Ilsa Vane")!.candidates[0]!
          .link,
      ).toBe("[[The Grey Smith|the Grey Smith]]");
    });

    it("lists the names in one record's texts, but not that record's own", async () => {
      await entity("LOCATION", "Saltmere");
      const kael = await entity("CHARACTER", "Kael", {
        description: "Kael sailed from Saltmere.",
        secrets: "He burned Saltmere.",
      });

      const found = await placesIn("Entity", kael);

      expect(
        found.places.map(({ field, words }) => `${field}: ${words}`),
      ).toEqual(["description: Saltmere", "secrets: Saltmere"]);
    });

    it("counts the whole world by record, most places first, and shared names apart", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const ilsa = await entity("CHARACTER", "Ilsa Vane");
      const town = await entity("LOCATION", "Saltmere");
      const ship = await entity("ITEM", "Saltmere");
      await article("One", "Kael met Ilsa Vane. Kael left. Saltmere burned.");
      await article("Two", "Kael came back.");

      const found = await summary();

      expect(
        found.named.map(({ target, ...counts }) => [target.id, counts]),
      ).toEqual([
        [kael.id, { places: 3, records: 2, linkable: 3 }],
        [ilsa.id, { places: 1, records: 1, linkable: 1 }],
      ]);
      expect(found.shared).toHaveLength(1);
      expect(found.shared[0]).toMatchObject({ name: "Saltmere", places: 1 });
      expect(found.shared[0]!.candidates.map(({ id }) => id).sort()).toEqual(
        [town.id, ship.id].sort(),
      );
      expect(found.total).toBe(3);
    });

    it("reads every page of a world with more records than one page holds", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await prisma.loreArticle.createMany({
        data: Array.from({ length: 250 }, (_, i) => ({
          projectId,
          title: `Note ${i}`,
          slug: `note-${i}`,
          content: "Kael was here.",
        })),
      });

      const found = await placesOf(kael);

      expect(found.total).toBe(250);
      expect(found.records).toBe(250);
      expect(found.places).toHaveLength(100);
    });

    it("answers only for records of the world, and refuses a question about nothing", async () => {
      await call(
        "get",
        "/references/unlinked/places?targetModel=Entity&targetId=nobody",
      ).expect(404);
      await call("get", "/references/unlinked/places").expect(400);
      await call("get", "/references/unlinked/places?source=Tag:x").expect(400);
    });
  });

  describe("linking", () => {
    it("links everything sure as one history entry, which one undo takes back", async () => {
      const ilsa = await entity("CHARACTER", "Ilsa Vane");
      const first = "Ilsa Vane's hammer. `Ilsa Vane` and [[Ilsa Vane]].";
      const second = "ILSA VANE laughed.";
      const one = await article("One", first);
      const two = await article("Two", second);
      const before = await prisma.ledgerEntry.count({ where: { projectId } });

      const result = await link({ all: { target: entityRef(ilsa) } });

      expect(result).toEqual({
        linked: 2,
        gone: 0,
        remaining: 0,
        left: [],
        changed: expect.arrayContaining(
          [one, two].map(({ id }) => ({ model: "LoreArticle", id })),
        ),
        historyEntryId: expect.any(String),
        places: null,
      });
      expect(await contentOf(one)).toBe(
        "[[Ilsa Vane]]'s hammer. `Ilsa Vane` and [[Ilsa Vane]].",
      );
      expect(await contentOf(two)).toBe("[[Ilsa Vane|ILSA VANE]] laughed.");
      expect((await placesOf(ilsa)).total).toBe(0);
      const backlinks = await call(
        "get",
        `/references/backlinks?targetModel=Entity&targetId=${ilsa.id}`,
      ).expect(200);
      expect(backlinks.body).toHaveLength(2);
      expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(
        before + 2,
      );

      await call("post", `/history/${result.historyEntryId}/undo`).expect(200);

      expect(await contentOf(one)).toBe(first);
      expect(await contentOf(two)).toBe(second);
    });

    it("links only the chosen place among places that read the same", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const note = await article("One", "Kael slept.\n\nKael slept.");
      const { places } = await placesOf(kael);
      expect(new Set(places.map(({ id }) => id)).size).toBe(2);

      const result = await link({
        places: [{ id: places[1]!.id, target: entityRef(kael) }],
      });

      expect(result).toMatchObject({ linked: 1, gone: 0 });
      expect(await contentOf(note)).toBe("Kael slept.\n\n[[Kael]] slept.");
    });

    it("leaves a place alone whose sentence changed since, and says so", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const note = await article("One", "Kael slept. Then Kael woke at dawn.");
      const { places } = await placesOf(kael);
      await call("patch", `/lore/${note.slug}`, {
        content: "Kael slept. Then Kael woke at noon.",
      }).expect(200);

      const result = await link({
        places: places.map(({ id }) => ({ id, target: entityRef(kael) })),
      });

      expect(result).toMatchObject({ linked: 1, gone: 1 });
      expect(await contentOf(note)).toBe(
        "[[Kael]] slept. Then Kael woke at noon.",
      );
    });

    it("leaves less sure places out of all, and links one when it is chosen", async () => {
      const will = await entity("CHARACTER", "Will");
      const note = await article("One", "Will ran home.");
      const { places, linkable } = await placesOf(will);
      expect(places.map(({ sure }) => sure)).toEqual([false]);
      expect(linkable).toBe(0);

      expect(await link({ all: { target: entityRef(will) } })).toEqual({
        linked: 0,
        gone: 0,
        remaining: 0,
        left: [],
        changed: [],
        historyEntryId: null,
        places: null,
      });
      await link({ places: [{ id: places[0]!.id, target: entityRef(will) }] });

      expect(await contentOf(note)).toBe("[[Will]] ran home.");
    });

    it("links the first place of each text that doesn't link to the record yet", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const one = await article("One", "Kael ran. Kael fell.");
      const two = await article("Two", "[[Kael]] ran. Kael fell.");

      expect(await placesOf(kael)).toMatchObject({
        linkable: 3,
        linkableFirsts: 1,
      });

      const result = await link({
        all: { target: entityRef(kael), firstInEachText: true },
      });

      expect(result.linked).toBe(1);
      expect(await contentOf(one)).toBe("[[Kael]] ran. Kael fell.");
      expect(await contentOf(two)).toBe("[[Kael]] ran. Kael fell.");
    });

    it("links all the names in one record's texts", async () => {
      await entity("CHARACTER", "Kael");
      await entity("CHARACTER", "Ilsa Vane");
      const one = await article("One", "Kael met Ilsa Vane.");
      const two = await article("Two", "Kael waited.");

      await link({ all: { sources: [{ model: "LoreArticle", id: one.id }] } });

      expect(await contentOf(one)).toBe("[[Kael]] met [[Ilsa Vane]].");
      expect(await contentOf(two)).toBe("Kael waited.");
    });

    it("offers a choice for a shared name, and links with the type that tells the records apart", async () => {
      const town = await entity("LOCATION", "Saltmere");
      await entity("CHARACTER", "Saltmere");
      const one = await article("One", "Saltmere burned.");
      const two = await article("Two", "He loved Saltmere.");
      const { places, linkable } = await placesOf(town);
      expect(
        places[0]!.candidates.map((candidate) => candidate.link).sort(),
      ).toEqual([
        "[[Character:Saltmere|Saltmere]]",
        "[[Location:Saltmere|Saltmere]]",
      ]);
      expect(linkable).toBe(0);
      expect((await link({ all: { target: entityRef(town) } })).linked).toBe(0);

      await link({
        all: { target: entityRef(town), sharedName: "Saltmere" },
      });

      expect(await contentOf(one)).toBe(
        "[[Location:Saltmere|Saltmere]] burned.",
      );
      expect(await contentOf(two)).toBe(
        "He loved [[Location:Saltmere|Saltmere]].",
      );
    });

    it("uses another name when two records of a type share one, and offers no link without it", async () => {
      const elder = await entity("CHARACTER", "Kael the Elder", {
        names: [{ name: "Kael" }],
      });
      const younger = await entity("CHARACTER", "Kael");
      await article("One", "Kael knelt.");

      const { places } = await placesOf(elder);

      expect(
        Object.fromEntries(
          places[0]!.candidates.map(({ target, link: text }) => [
            target.id,
            text,
          ]),
        ),
      ).toEqual({
        [elder.id]: "[[Kael the Elder|Kael]]",
        [younger.id]: null,
      });
    });

    it("writes into infobox values, scenes, and secret sections", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const sectionId = "oath".padEnd(24, "0");
      const note = await article(
        "The Oath",
        `Old words.\n\n${sectionMarker(sectionId)}`,
        {
          infobox: [{ label: "Sworn by", value: "Kael alone" }],
          sections: [{ id: sectionId, field: "content", body: "Kael lied." }],
        },
      );
      const found = await placesOf(kael);
      expect(
        found.places.map(({ field, inSection }) => [field, inSection]).sort(),
      ).toEqual([
        ["content", true],
        ["infobox.0", false],
      ]);

      await link({
        places: found.places.map(({ id }) => ({ id, target: entityRef(kael) })),
      });

      const read = await call("get", `/lore/${note.slug}`).expect(200);
      expect(read.body.infobox[0].value).toBe("[[Kael]] alone");
      expect(read.body.sections[0].body).toBe("[[Kael]] lied.");
      expect(read.body.content).toContain(`${sectionMarker(sectionId)}`);
    });

    it("changes a limited number of records at once and says how much is left", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await prisma.loreArticle.createMany({
        data: Array.from({ length: MAX_LINKED_RECORDS + 3 }, (_, i) => ({
          projectId,
          title: `Note ${i}`,
          slug: `note-${i}`,
          content: "Kael was here.",
        })),
      });

      const target = entityRef(kael);
      const { places } = await placesOf(kael);
      await call("post", "/references/unlinked/link", {
        places: places.map(({ id }) => ({ id, target })),
      }).expect(400);

      const first = await link({ all: { target } });
      const second = await link({ all: { target, sources: first.left } });

      expect(first).toMatchObject({ linked: MAX_LINKED_RECORDS, remaining: 3 });
      expect(first.changed).toHaveLength(MAX_LINKED_RECORDS);
      expect(first.left).toHaveLength(3);
      expect(second).toMatchObject({ linked: 3, remaining: 0, left: [] });
      expect((await placesOf(kael)).total).toBe(0);
    }, 60_000);

    it("offers no link that its brackets would break", async () => {
      const file = await entity("ITEM", "[REDACTED]");
      const door = await entity("ITEM", "Door 7]", {
        names: [{ name: "The Vault Door" }],
      });
      const note = await article("One", "Burn the [REDACTED] file. Door 7]");

      const [first] = (await placesOf(file)).places;
      const [second] = (await placesOf(door)).places;

      for (const place of [first, second]) {
        expect(place!.candidates).toMatchObject([
          { link: null, noLink: "brackets" },
        ]);
      }
      expect(
        await link({
          places: [{ id: first!.id, target: entityRef(file) }],
        }),
      ).toMatchObject({ linked: 0, gone: 1 });
      expect(await contentOf(note)).toBe("Burn the [REDACTED] file. Door 7]");
    });

    it("lists the first of many records that share a name, and always the one asked about", async () => {
      await prisma.entity.createMany({
        data: Array.from({ length: 60 }, (_, i) => ({
          projectId,
          type: "CHARACTER" as const,
          name: "Guard",
          slug: `guard-${i}`,
        })),
      });
      const last = await entity("LOCATION", "Guard");
      const note = await article("One", "Guard fell.");

      const { places } = await placesOf(last);

      expect(places[0]).toMatchObject({ moreCandidates: 11 });
      expect(places[0]!.candidates).toHaveLength(50);
      await link({ places: [{ id: places[0]!.id, target: entityRef(last) }] });
      expect(await contentOf(note)).toBe("[[Location:Guard|Guard]] fell.");
    });

    it("never changes a record of another world", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await article("Here", "Kael slept.");
      const [place] = (await placesOf(kael)).places;
      const other = await prisma.project.create({
        data: { ownerId: owner.userId, name: "Elsewhere", slug: "elsewhere" },
      });
      const foreign = await prisma.loreArticle.create({
        data: {
          projectId: other.id,
          title: "There",
          slug: "there",
          content: "Kael slept.",
        },
      });

      const result = await link({
        places: [
          {
            id: place!.id.replace(place!.source.id, foreign.id),
            target: entityRef(kael),
          },
        ],
      });

      expect(result).toMatchObject({ linked: 0, gone: 1 });
      expect(
        await prisma.loreArticle.findUniqueOrThrow({
          where: { id: foreign.id },
        }),
      ).toMatchObject({ content: "Kael slept." });
    });

    it("refuses a request that names no places, both kinds, or a place that is no place", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const target = entityRef(kael);
      for (const body of [
        {},
        { all: {} },
        { all: { target }, places: [{ id: "x", target }] },
        { places: [{ id: "nonsense", target }] },
        { all: { sources: [{ model: "Tag", id: "x" }] } },
      ]) {
        await call("post", "/references/unlinked/link", body).expect(400);
      }
    });
  });

  describe("what readers can't see", () => {
    it("warns about a link to a secret record in open text, leaves it out of all, and links it once the warning was seen", async () => {
      const mask = await entity("CHARACTER", "The Red Mask", { secret: true });
      const open = await article("Rumours", "They fear the Red Mask.");
      await article("Plans", "Unmask the Red Mask.", { secret: true });

      const { places, linkable } = await placesOf(mask);

      const inOpen = places.find(({ source }) => source.id === open.id)!;
      const inSecret = places.find(({ source }) => source.id !== open.id)!;
      expect(inOpen.candidates[0]!.warning).toEqual({
        hidden: "record",
        readers: ["public", "players"],
      });
      expect(inSecret.candidates[0]!.warning).toBeNull();
      expect(linkable).toBe(1);

      expect(await link({ all: { target: entityRef(mask) } })).toMatchObject({
        linked: 1,
      });
      expect(await contentOf(open)).toBe("They fear the Red Mask.");

      const chosen = [{ id: inOpen.id, target: entityRef(mask) }];
      await call("post", "/references/unlinked/link", {
        places: chosen,
      }).expect(409);
      expect(await contentOf(open)).toBe("They fear the Red Mask.");
      await link({ places: chosen, warningsSeen: true });
      expect(await contentOf(open)).toBe(
        "They fear [[The Red Mask|the Red Mask]].",
      );
    });

    it("warns about a secret other name of a record that everyone sees", async () => {
      const kael = await entity("CHARACTER", "Kael", {
        names: [{ name: "The Lost Heir", secret: true }],
      });
      await article("Rumours", "The Lost Heir lives. Kael laughs.");

      const { places } = await placesOf(kael);

      expect(
        places.map(({ words, candidates }) => [words, candidates[0]!.warning]),
      ).toEqual([
        ["The Lost Heir", { hidden: "name", readers: ["public", "players"] }],
        ["Kael", null],
      ]);
    });

    it("never says whose secret name is written where others read it", async () => {
      const corin = await entity("CHARACTER", "Corin", {
        names: [{ name: "Wraith", secret: true }],
      });
      await entity("CHARACTER", "Wraith");
      const open = await article("Rumours", "Wraith came at dawn.");
      const plans = await article("Plans", "Wraith is ours.", { secret: true });
      const target = entityRef(corin);

      const found = await placesOf(corin, "&sharedName=Wraith");
      const meant = (source: Made) => {
        const place = found.places.find((p) => p.source.id === source.id)!;
        return {
          id: place.id,
          ...place.candidates.find((c) => c.target.id === corin.id)!,
        };
      };

      expect(meant(open)).toMatchObject({
        link: null,
        noLink: "hidden",
        warning: { hidden: "name", readers: ["public", "players"] },
      });
      expect(meant(plans)).toMatchObject({ link: "[[Corin|Wraith]]" });
      expect(found.linkable).toBe(0);
      expect(
        await link({ all: { target, sharedName: "Wraith" } }),
      ).toMatchObject({ linked: 0 });
      expect(
        await link({
          places: [{ id: meant(open).id, target }],
          warningsSeen: true,
        }),
      ).toMatchObject({ linked: 0, gone: 1 });
      expect(await contentOf(open)).toBe("Wraith came at dawn.");
    });

    it("never suggests a secret name in place of a shared one", async () => {
      const heir = await entity("CHARACTER", "Kael", {
        names: [{ name: "The Lost Heir", secret: true }],
      });
      await entity("CHARACTER", "Corin", { names: [{ name: "Kael" }] });
      await article("One", "Kael knelt.");

      const { places } = await placesOf(heir);

      expect(
        places[0]!.candidates.map(({ target, link: text }) => [
          target.name,
          text,
        ]),
      ).toEqual([
        ["Kael", null],
        ["Corin", "[[Corin|Kael]]"],
      ]);
    });

    it("counts a shared section, and a played character's secrets, as text that players read", async () => {
      const mask = await entity("CHARACTER", "The Red Mask", { secret: true });
      const player = await signIn("mira@example.com");
      const member = await prisma.worldMember.create({
        data: { projectId, userId: player.userId, role: "PLAYER" },
      });
      const sectionId = "oath".padEnd(24, "0");
      await article("Oath", `Old.\n\n${sectionMarker(sectionId)}`, {
        sections: [
          { id: sectionId, field: "content", body: "The Red Mask lied." },
        ],
      });
      const kael = await entity("CHARACTER", "Kael", {
        secrets: "He serves the Red Mask.",
      });
      const warnings = async () =>
        (await placesOf(mask)).places.map((p) => p.candidates[0]!.warning);
      expect(await warnings()).toEqual([null, null]);

      await prisma.knowledgeGrant.create({
        data: {
          projectId,
          sectionId,
          audience: "MEMBER",
          memberId: member.id,
        },
      });
      await prisma.characterAssignment.create({
        data: { projectId, entityId: kael.id, memberId: member.id },
      });

      expect(await warnings()).toEqual([
        { hidden: "record", readers: ["players"] },
        { hidden: "record", readers: ["players"] },
      ]);
    });

    it("warns about a manuscript only while its work publishes it", async () => {
      const mask = await entity("CHARACTER", "The Red Mask", { secret: true });
      const work = await prisma.work.create({
        data: {
          projectId,
          title: "Book",
          slug: "book",
          chronologicalOrder: 1,
          releaseOrder: 1,
        },
      });
      const chapter = await prisma.chapter.create({
        data: { projectId, workId: work.id, title: "One", sequenceNumber: 1 },
      });
      await prisma.scene.create({
        data: {
          projectId,
          chapterId: chapter.id,
          sequenceNumber: 1,
          content: "The Red Mask bowed.",
        },
      });
      const warning = async () =>
        (await placesOf(mask)).places[0]!.candidates[0]!.warning;
      expect(await warning()).toBeNull();

      await prisma.work.update({
        where: { id: work.id },
        data: { publishManuscript: true },
      });

      expect(await warning()).toEqual({
        hidden: "record",
        readers: ["public"],
      });

      await prisma.project.update({
        where: { id: projectId },
        data: { playersSeeStoryboard: true },
      });

      expect(await warning()).toEqual({
        hidden: "record",
        readers: ["public", "players"],
      });
    });

    it("shows nothing to a player or a stranger, and lets neither change anything", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await article("One", "Kael slept.");
      const [place] = (await placesOf(kael)).places;
      const player = await signIn("mira@example.com");
      await prisma.worldMember.create({
        data: { projectId, userId: player.userId, role: "PLAYER" },
      });
      const stranger = await signIn("who@example.com");
      const target = entityRef(kael);

      for (const [session, refused] of [
        [player, 403],
        [stranger, 404],
      ] as const) {
        const attempts = [
          as(session, "get", "/references/unlinked"),
          as(
            session,
            "get",
            `/references/unlinked/places?targetModel=Entity&targetId=${kael.id}`,
          ),
          as(session, "post", "/references/unlinked/link", {
            places: [{ id: place!.id, target }],
          }),
          as(session, "put", "/references/unlinked/dismissals", {
            targets: [target],
            place: place!.id,
            dismissed: true,
          }),
        ];
        for (const attempt of attempts) {
          const res = await attempt;
          expect(res.status).toBe(refused);
          expect(JSON.stringify(res.body)).not.toContain("slept");
        }
      }
      expect((await placesOf(kael)).total).toBe(1);
    });
  });

  describe("saying no", () => {
    it("is deleted with its world", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await dismiss({
        targets: [entityRef(kael)],
        name: "Kael",
        dismissed: true,
      });
      expect(await prisma.unlinkedNameDismissal.count()).toBe(1);

      await call("delete", "").expect(204);

      expect(await prisma.unlinkedNameDismissal.count()).toBe(0);
    });

    it("remembers a place until its sentence changes, and takes it back", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const note = await article("One", "Kael slept. Then Kael woke.");
      const [place] = (await placesOf(kael)).places;
      const no = { targets: [entityRef(kael)], place: place!.id };

      await dismiss({ ...no, dismissed: true });

      expect(await placesOf(kael)).toMatchObject({ total: 1, dismissed: 1 });
      expect((await summary()).named[0]).toMatchObject({ places: 1 });
      const refused = await placesOf(kael, "&dismissed=true");
      expect(refused.places).toMatchObject([
        { id: place!.id, candidates: [{ dismissed: "place" }] },
      ]);
      await link({ all: { target: entityRef(kael) } });
      expect(await contentOf(note)).toBe("Kael slept. Then [[Kael]] woke.");

      await dismiss({ ...no, dismissed: false });
      expect((await placesOf(kael)).total).toBe(1);

      await dismiss({ ...no, dismissed: true });
      await call("patch", `/lore/${note.slug}`, {
        content: "Kael slept badly.",
      }).expect(200);
      expect((await placesOf(kael)).total).toBe(1);
    });

    it("says how many places read the same, which one no covers", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await article("Watch", "- Kael\n- Kael\n- Kael\n\nKael slept.");
      const { places } = await placesOf(kael);
      expect(places.map(({ alike }) => alike)).toEqual([3, 3, 3, 1]);

      await dismiss({
        targets: [entityRef(kael)],
        place: places[1]!.id,
        dismissed: true,
      });

      expect(await placesOf(kael)).toMatchObject({ total: 1, dismissed: 3 });
    });

    it("refuses a record of another world, and any answer in a read-only world", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const other = await prisma.project.create({
        data: { ownerId: owner.userId, name: "Elsewhere", slug: "elsewhere" },
      });
      const foreign = await prisma.entity.create({
        data: {
          projectId: other.id,
          type: "CHARACTER",
          name: "Bram",
          slug: "bram",
        },
      });
      const no = { name: "Kael", dismissed: true };
      await call("put", "/references/unlinked/dismissals", {
        ...no,
        targets: [entityRef(kael), entityRef(foreign)],
      }).expect(404);

      await prisma.project.update({
        where: { id: projectId },
        data: { readOnlySince: new Date("2026-12-01T00:00:00Z") },
      });
      process.env.BILLING_ENABLED = "true";
      try {
        const refused = await call("put", "/references/unlinked/dismissals", {
          ...no,
          targets: [entityRef(kael)],
        }).expect(403);
        expect(refused.body.message).toBe(WORLD_READ_ONLY_MESSAGE);
      } finally {
        process.env.BILLING_ENABLED = "false";
      }
      expect(await prisma.unlinkedNameDismissal.count()).toBe(0);
    });

    it("stops offering a name everywhere, and keeps the record's other names", async () => {
      const will = await entity("CHARACTER", "Will", {
        names: [{ name: "William Ashdown" }],
      });
      await article("One", "Will ran. William Ashdown fell.");
      await article("Two", "Will slept.");
      const no = { targets: [entityRef(will)], name: "Will" };

      await dismiss({ ...no, dismissed: true });

      const found = await placesOf(will);
      expect(found.places.map(({ words }) => words)).toEqual([
        "William Ashdown",
      ]);
      expect(found.dismissed).toBe(2);
      await dismiss({ ...no, dismissed: false });
      expect((await placesOf(will)).total).toBe(3);
    });

    it("leaves the other record of a shared name on offer", async () => {
      const town = await entity("LOCATION", "Saltmere");
      const ship = await entity("ITEM", "Saltmere");
      const note = await article("One", "Saltmere burned.");
      const [place] = (await placesOf(town)).places;

      await dismiss({
        targets: [entityRef(ship)],
        place: place!.id,
        dismissed: true,
      });

      expect((await placesOf(ship)).total).toBe(0);
      await link({ all: { target: entityRef(town) } });
      expect(await contentOf(note)).toBe(
        "[[Location:Saltmere|Saltmere]] burned.",
      );
    });

    async function guards(count: number) {
      await prisma.entity.createMany({
        data: Array.from({ length: count }, (_, i) => ({
          projectId,
          type: "CHARACTER" as const,
          name: "Guard",
          slug: `guard-${i}`,
        })),
      });
    }

    it.each([
      ["a place", ({ id }: UnlinkedNamePlace) => ({ place: id })],
      ["the name everywhere", () => ({ name: "Guard" })],
    ])(
      "takes a no to %s for as many records as a place offers, and takes it back",
      async (_, no) => {
        await guards(59);
        const asked = await entity("LOCATION", "Guard");
        await article("One", "Guard fell.");
        const [place] = (await placesOf(asked)).places;
        const answer = {
          targets: place!.candidates.map(({ target }) => entityRef(target)),
          ...no(place!),
        };

        await dismiss({ ...answer, dismissed: true });

        expect(answer.targets).toHaveLength(50);
        expect(await placesOf(asked)).toMatchObject({ total: 0, dismissed: 1 });
        expect((await summary()).refused).toHaveLength(50);

        await dismiss({ ...answer, dismissed: false });
        expect(await placesOf(asked)).toMatchObject({ total: 1, dismissed: 0 });
        expect((await summary()).refused).toEqual([]);
      },
    );

    it("answers a no and a link with what the open list has left in the records it asks about", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const note = await article(
        "One",
        "Kael slept. Then Kael woke. Kael ate.",
      );
      await article("Two", "Kael fell.");
      const { places } = await placesOf(kael);
      const target = entityRef(kael);
      const source = { model: "LoreArticle", id: note.id };
      const inNote = async () =>
        (
          await call(
            "get",
            `/references/unlinked/places?targetModel=Entity&targetId=${kael.id}&source=LoreArticle:${note.id}`,
          ).expect(200)
        ).body as UnlinkedNamePlaces;
      const [first, second] = places.filter(
        ({ source }) => source.id === note.id,
      );

      const refused = await dismiss({
        targets: [target],
        place: first!.id,
        dismissed: true,
        shown: { target, sources: [source] },
      });
      expect(refused.body.places).toMatchObject({ total: 2, dismissed: 1 });
      expect(refused.body.places).toEqual(await inNote());

      const linked = await link({
        places: [{ id: second!.id, target }],
        shown: { target },
      });
      expect(linked.places).toMatchObject({ total: 1, dismissed: 1 });
      expect(linked.places).toEqual(await inNote());

      const quiet = await dismiss({
        targets: [target],
        place: first!.id,
        dismissed: false,
      });
      expect(quiet.body).toEqual({ places: null });
    });

    it("stores none of the words", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await article("One", "Kael slept.", { secret: true });
      const [place] = (await placesOf(kael)).places;

      await dismiss({
        targets: [entityRef(kael)],
        place: place!.id,
        dismissed: true,
      });

      const rows = await prisma.unlinkedNameDismissal.findMany();
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toMatch(/kael|slept/i);
    });
  });

  describe("the names left unlinked", () => {
    const refusals = async () =>
      (await summary()).refused.map(({ target, ...refusal }) => ({
        id: target.id,
        ...refusal,
      }));

    it("lists a name whose last place was refused, apart from the open names", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await article("Watch", "- Kael\n- Kael\n\nThen Kael slept.");
      const { places } = await placesOf(kael);
      const no = { targets: [entityRef(kael)], dismissed: true };
      await dismiss({ ...no, place: places[0]!.id });

      const partly = await summary();
      expect(partly.named).toMatchObject([{ places: 1 }]);
      expect(partly.refused).toMatchObject([
        { target: { name: "Kael" }, name: "Kael", never: false, places: 2 },
      ]);

      await dismiss({ ...no, place: places[2]!.id });

      expect(await summary()).toMatchObject({
        named: [],
        shared: [],
        total: 0,
      });
      expect(await refusals()).toEqual([
        { id: kael.id, name: "Kael", never: false, places: 3 },
      ]);

      await dismiss({ ...no, place: places[0]!.id, dismissed: false });
      await dismiss({ ...no, place: places[2]!.id, dismissed: false });
      expect(await refusals()).toEqual([]);
    });

    it("lists a name that is never suggested, also when no text has it, until it is allowed again", async () => {
      const will = await entity("CHARACTER", "Will", {
        names: [{ name: "The Grey Smith", secret: true }],
      });
      const note = await article("One", "Will ran. The Grey Smith fell.");
      const never = { targets: [entityRef(will)], dismissed: true };
      await dismiss({ ...never, name: "Will" });
      await dismiss({ ...never, name: "The Grey Smith" });
      expect(await refusals()).toEqual([
        { id: will.id, name: "The Grey Smith", never: true, places: 1 },
        { id: will.id, name: "Will", never: true, places: 1 },
      ]);

      await call("patch", `/lore/${note.slug}`, {
        content: "Nobody came.",
      }).expect(200);
      expect(await refusals()).toEqual([
        { id: will.id, name: "The Grey Smith", never: true, places: 0 },
        { id: will.id, name: "Will", never: true, places: 0 },
      ]);

      await dismiss({ ...never, name: "Will", dismissed: false });
      expect(await refusals()).toEqual([
        { id: will.id, name: "The Grey Smith", never: true, places: 0 },
      ]);
    });

    it("lists each record of a shared name that was refused, and shows the places of one name alone", async () => {
      const town = await entity("LOCATION", "Saltmere", {
        names: [{ name: "The White Port" }],
      });
      const ship = await entity("ITEM", "Saltmere");
      await article("One", "Saltmere burned. The White Port fell.");
      const { places } = await placesOf(town);
      for (const { id, words } of places) {
        await dismiss({
          targets:
            words === "Saltmere"
              ? [entityRef(town), entityRef(ship)]
              : [entityRef(town)],
          place: id,
          dismissed: true,
        });
      }

      const found = await refusals();
      expect(found).toHaveLength(3);
      expect(found).toEqual(
        expect.arrayContaining([
          { id: town.id, name: "Saltmere", never: false, places: 1 },
          { id: ship.id, name: "Saltmere", never: false, places: 1 },
          { id: town.id, name: "The White Port", never: false, places: 1 },
        ]),
      );
      const ofOneName = await placesOf(
        town,
        "&dismissed=true&name=the%20white%20port",
      );
      expect(ofOneName.places.map(({ words }) => words)).toEqual([
        "The White Port",
      ]);
      expect(ofOneName).toMatchObject({ total: 1, dismissed: 1 });
    });

    it("leaves out a refusal that hides nothing any more, and lists it again when the old name is back", async () => {
      const kael = await entity("CHARACTER", "Kael");
      const bram = await entity("CHARACTER", "Bram");
      const note = await article("One", "Bram slept.");
      const [place] = (await placesOf(bram)).places;
      await dismiss({
        targets: [entityRef(bram)],
        place: place!.id,
        dismissed: true,
      });
      await dismiss({
        targets: [entityRef(kael)],
        name: "Kael",
        dismissed: true,
      });
      expect(await refusals()).toHaveLength(2);

      await call("patch", `/lore/${note.slug}`, {
        content: "Bram slept badly.",
      }).expect(200);
      const renamed = await call("patch", `/entities/${kael.slug}`, {
        name: "Corin",
      }).expect(200);
      expect(await refusals()).toEqual([]);
      expect((await summary()).named).toMatchObject([
        { target: { id: bram.id }, places: 1 },
      ]);

      await call("patch", `/entities/${renamed.body.slug}`, {
        name: "Kael",
      }).expect(200);
      expect(await refusals()).toEqual([
        { id: kael.id, name: "Kael", never: true, places: 0 },
      ]);

      await call("delete", `/entities/${kael.slug}`).expect(204);
      expect(await refusals()).toEqual([]);
    });
  });
});
