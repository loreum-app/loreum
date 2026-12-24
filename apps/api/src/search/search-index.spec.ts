import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { fillSearchIndex, restartSearchFill } from "./search-fill";
import { foldText, nameKeyOf, wordsOf } from "./search-text";

const SOURCES = ["entities", "lore_articles"];

describe("The search index (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let projectId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module);
    const project = await prisma.project.create({
      data: { name: "Saltmere", slug: "saltmere", ownerId: user.id },
    });
    projectId = project.id;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  const entity = (name: string, summary: string) =>
    prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name,
        slug: name.toLowerCase(),
        summary,
      },
    });

  /** The indexed text of each record, by field. */
  const indexed = async () => {
    const rows = await prisma.searchEntry.findMany({
      orderBy: [{ recordId: "asc" }, { field: "asc" }, { chunk: "asc" }],
      select: { field: true, text: true },
    });
    return rows.map((row) => `${row.field}: ${row.text}`).sort();
  };

  /** Runs `write` as if the index's triggers had not been there yet. */
  async function beforeTheIndex(write: () => Promise<unknown>) {
    for (const action of ["DISABLE", "ENABLE"]) {
      if (action === "ENABLE") await write();
      for (const table of SOURCES) {
        await prisma.$executeRaw`${Prisma.raw(
          `ALTER TABLE "${table}" ${action} TRIGGER "search_sync"`,
        )}`;
      }
    }
  }

  const startFill = () =>
    prisma.searchFill.createMany({
      data: SOURCES.map((source) => ({ source })),
    });

  it("folds and splits text by the same rules in SQL and in TypeScript", async () => {
    const samples = [
      "Kael's Rest, the O’Brien house",
      "ÉOWYN of Łódź; Straße, Ærøskøbing & Þór",
      "Ёлка и ΆΘΗΝΑ — שָׁלוֹם مُحَمَّد",
      "東京タワー 한국어 ที่นี่ दिल्ली मीरा ⅫⅣ x² ﬁn",
      "Işıl İzmir ŧ ħ đ",
      "snake_case, [link](https://example.com) 3.14 “quoted”",
    ];
    for (const sample of samples) {
      const [row] = await prisma.$queryRaw<
        { folded: string; words: string[]; key: string }[]
      >`SELECT search_fold(${sample}) AS folded,
          ARRAY(SELECT search_split(search_fold(${sample}))) AS words,
          search_name_key(search_fold(${sample})) AS key`;
      const folded = foldText(sample);

      expect(row).toEqual({
        folded,
        words: wordsOf(folded),
        key: nameKeyOf(folded),
      });
    }
  });

  it("keeps the open text of a record and the text only authors read in rows of their own", async () => {
    await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Vela",
        slug: "vela",
        summary: "A harbor master.",
        secrets: "She betrays the harbor.",
        description:
          "Before.\n\n<!-- loreum:section velasection00000000000000 -->\n\nAfter.",
      },
    });

    const rows = await prisma.searchEntry.findMany({
      orderBy: { field: "asc" },
      select: { field: true, text: true, authorsOnly: true, isName: true },
    });

    expect(rows).toEqual([
      {
        field: "description",
        text: "Before.\n\n\n\nAfter.",
        authorsOnly: false,
        isName: false,
      },
      { field: "name", text: "Vela", authorsOnly: false, isName: true },
      {
        field: "secrets",
        text: "She betrays the harbor.",
        authorsOnly: true,
        isName: false,
      },
      {
        field: "summary",
        text: "A harbor master.",
        authorsOnly: false,
        isName: false,
      },
    ]);
  });

  it("marks every row of a record that becomes secret in the same transaction", async () => {
    const vela = await entity("Vela", "A harbor master.");

    const secret = await prisma.$transaction(async (tx) => {
      await tx.entity.update({
        where: { id: vela.id },
        data: { secret: true },
      });
      return tx.searchEntry.findMany({ select: { secret: true } });
    });

    expect(secret).toEqual([{ secret: true }, { secret: true }]);
  });

  it("runs on a change to each column the index reads, and to no other", async () => {
    // A column is read when a value in it changes what search_parts returns.
    const columns = await prisma.$queryRaw<
      { name: string; read: boolean; watched: boolean }[]
    >`
      SELECT t.tgrelid::regclass || '.' || a.attname AS name,
        a.attnum = ANY(t.tgattr::int2[]) AS watched,
        (SELECT array_agg(p::text) FROM search_parts(
          t.tgrelid::regclass::text,
          jsonb_build_object(a.attname, CASE a.atttypid::regtype::text
            WHEN 'boolean' THEN 'true'::jsonb
            WHEN 'jsonb' THEN '{"key": "word"}'::jsonb
            ELSE '"word"'::jsonb END)
        ) p) IS DISTINCT FROM (SELECT array_agg(p::text) FROM search_parts(
          t.tgrelid::regclass::text, '{}'
        ) p) AS read
      FROM pg_trigger t
      JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum > 0
        AND NOT a.attisdropped
        AND a.attname <> search_key(t.tgrelid::regclass::text)
      WHERE t.tgname = 'search_sync'`;

    expect(columns.length).toBeGreaterThan(200);
    expect(columns.filter(({ read, watched }) => read !== watched)).toEqual([]);
  });

  it("removes a deleted world from the index and keeps the other worlds", async () => {
    await entity("Vela", "A pilot.");
    const { ownerId } = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    const other = await prisma.project.create({
      data: { name: "Highreach", slug: "highreach", ownerId },
    });
    await prisma.loreArticle.create({
      data: {
        projectId: other.id,
        title: "The Fall",
        slug: "the-fall",
        content: "Long ago.",
      },
    });

    await prisma.project.delete({ where: { id: projectId } });

    expect(await indexed()).toEqual(["content: Long ago.", "name: The Fall"]);
  });

  it("splits a long text without cutting a word in two", async () => {
    const words = Array.from({ length: 4000 }, (_, at) => `word${at}`);
    await prisma.loreArticle.create({
      data: {
        projectId,
        title: "Long",
        slug: "long",
        content: words.join(" "),
      },
    });

    const pieces = await prisma.searchEntry.findMany({
      where: { field: "content" },
      orderBy: { chunk: "asc" },
      select: { text: true },
    });

    expect(pieces.length).toBeGreaterThan(3);
    expect(
      new Set(pieces.flatMap(({ text }) => text.split(" ").filter(Boolean))),
    ).toEqual(new Set(words));
  });

  it("fills in records from before the index, and changes nothing when run again", async () => {
    await beforeTheIndex(async () => {
      for (let at = 0; at < 230; at += 1) {
        await entity(`Old ${at}`, `Summary ${at}`);
      }
    });
    await startFill();
    expect(await indexed()).toEqual([]);

    expect(await fillSearchIndex(prisma)).toBe(230);
    const filled = await indexed();
    expect(filled).toHaveLength(460);
    expect(await fillSearchIndex(prisma)).toBe(0);

    await restartSearchFill(prisma);
    expect(await fillSearchIndex(prisma)).toBe(230);
    expect(await indexed()).toEqual(filled);
  });

  it("goes on where it stopped", async () => {
    await beforeTheIndex(async () => {
      for (let at = 0; at < 150; at += 1) await entity(`Old ${at}`, "Text");
    });
    await startFill();
    let batches = 0;

    const first = await fillSearchIndex(prisma, () => batches++ === 1);
    const second = await fillSearchIndex(prisma);

    expect([first, second]).toEqual([100, 50]);
    expect(await prisma.searchEntry.count()).toBe(300);
  });

  it("indexes each record once when a rebuild and the scheduled job run at the same time", async () => {
    await beforeTheIndex(async () => {
      for (let at = 0; at < 330; at += 1) await entity(`Old ${at}`, "Text");
    });
    await startFill();

    const counts = await Promise.all([
      fillSearchIndex(prisma),
      fillSearchIndex(prisma),
      fillSearchIndex(prisma),
    ]);

    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(330);
    expect(await prisma.searchEntry.count()).toBe(660);
    expect(await prisma.searchFill.count({ where: { finishedAt: null } })).toBe(
      0,
    );
  });

  it("removes rows whose record is gone, and keeps a record saved during the fill", async () => {
    const gone = await entity("Gone", "A ghost.");
    await beforeTheIndex(async () => {
      await prisma.entity.delete({ where: { id: gone.id } });
      await entity("Kept", "Old words.");
    });
    await startFill();
    await prisma.entity.updateMany({
      where: { name: "Kept" },
      data: { summary: "New words." },
    });

    await fillSearchIndex(prisma);

    expect(await indexed()).toEqual(["name: Kept", "summary: New words."]);
  });

  it("waits for a record that someone is saving, and indexes what they saved", async () => {
    let id = "";
    await beforeTheIndex(async () => {
      ({ id } = await entity("Vela", "Old words."));
    });
    await startFill();
    let filling: Promise<number> | undefined;

    await prisma.$transaction(async (tx) => {
      await tx.entity.update({
        where: { id },
        data: { summary: "New words." },
      });
      filling = fillSearchIndex(prisma);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(await filling).toBe(1);
    expect(await indexed()).toEqual(["name: Vela", "summary: New words."]);
  });
});
