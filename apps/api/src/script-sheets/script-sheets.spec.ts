import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { ScriptSheetSummary, TranslationReview } from "@loreum/types";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import pg from "pg";
import type { Response } from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lockRecord } from "../audit/record-snapshot";
import { batchSizes } from "../prisma/batches";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";
import { readXlsx } from "./read-xlsx";
import { writeXlsx } from "./xlsx";

const HALT = clientId("linehalt");
const SWEAR = clientId("lineswear");
const THANKS = clientId("linethanks");
const TIDE = clientId("linetide");
const LEAVES = clientId("lineleaves");
const ARRIVE = clientId("cardarrive");
const TALK = clientId("cardtalk");
const DECIDE = clientId("carddecide");
const OPEN = clientId("pathopen");

type Row = Record<string, string>;

/** Voice scripts and translation sheets of a small made-up story. */
describe("Voice scripts and translation sheets (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let mara: { id: string; slug: string };
  let quest: string;
  let gate: string;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.QUESTS_ENABLED;
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  /**
   * The quest "Lamp oil", which uses the conversation "At the gate", and the
   * conversation "Harbor", which no quest uses.
   */
  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module, "VIDEO_GAME");
    mara = await world.entity("CHARACTER", "Mara Voss");
    await world
      .call("patch", `/entities/${mara.slug}`, {
        character: { voiceNotes: "Dry and slow." },
      })
      .expect(200);
    gate = await conversation("At the gate", [
      {
        id: HALT,
        kind: "LINE",
        speakerId: mara.id,
        text: "Halt, {player}.",
        direction: "tired",
      },
      {
        id: SWEAR,
        kind: "REPLY",
        parentId: HALT,
        text: "-I swear.",
        onlyIf: ["Has the oil"],
      },
      {
        id: THANKS,
        kind: "LINE",
        parentId: SWEAR,
        speakerId: mara.id,
        text: "Thank you.",
      },
      { id: LEAVES, kind: "ENDING", parentId: THANKS, text: "Let in" },
    ]);
    await conversation("Harbor", [
      { id: TIDE, kind: "LINE", text: "The tide turns." },
    ]);
    const created = await world
      .call("post", "/quests", {
        name: "Lamp oil",
        summary: "Bring oil to [[Mara Voss]].",
      })
      .expect(201);
    quest = created.body.id;
    await world
      .call("patch", "/quests/lamp-oil/flow", {
        nodes: [
          { id: ARRIVE, kind: "STEP", title: "Arrive", x: 0, y: 0 },
          {
            id: TALK,
            kind: "CONVERSATION",
            conversationId: gate,
            x: 0,
            y: 200,
          },
          { id: DECIDE, kind: "CHOICE", title: "Decide", x: 0, y: 400 },
        ],
        paths: [{ id: OPEN, fromNodeId: DECIDE, label: "Open the gate" }],
      })
      .expect(200);
  });

  async function conversation(name: string, lines: object[]) {
    const created = await world
      .call("post", "/conversations", { name })
      .expect(201);
    await changeLines(created.body.slug, { lines });
    return created.body.id as string;
  }
  const changeLines = (slug: string, change: object) =>
    world.call("patch", `/conversations/${slug}/lines`, change).expect(200);
  const reword = (id: string, text: string) =>
    changeLines("at-the-gate", { lines: [{ id, text }] });

  const query = (options: object) =>
    new URLSearchParams(options as Record<string, string>).toString();
  const download = (path: string) =>
    world
      .call("get", path)
      .buffer()
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      });

  /** The rows of a file by their column titles, without empty cells. */
  async function rowsIn(file: Buffer): Promise<Row[]> {
    const [heading, ...rows] = await readXlsx(
      file,
      { maxRows: 1000 },
      { userId: "a test", signal: new AbortController().signal },
    );
    const textOf = (cell: object | undefined) =>
      (cell as { text: string }).text;
    return rows.map(({ cells }) =>
      Object.fromEntries(
        [...cells].map(([column, cell]) => [
          textOf(heading!.cells.get(column)),
          textOf(cell),
        ]),
      ),
    );
  }
  const sheet = async (options: object = {}) =>
    rowsIn(
      (await download(`/script-sheets/file?${query(options)}`).expect(200))
        .body,
    );
  /** Some columns of each row, for a readable comparison. */
  const only = (rows: Row[], ...titles: string[]) =>
    rows.map((row) => titles.map((title) => row[title] ?? ""));

  const summary = async (options: object = {}): Promise<ScriptSheetSummary> =>
    (await world.call("get", `/script-sheets?${query(options)}`).expect(200))
      .body;
  const mark = async (options: object = {}) =>
    world
      .call("post", "/script-sheets/marks", {
        ...options,
        version: (await summary(options)).version,
      })
      .expect(200);

  /** A sheet with these cells under each title. */
  const filled = (
    rows: Row[],
    titles = ["Id", "Original", "Translation (fr)"],
  ) =>
    writeXlsx(
      "Translation",
      titles.map((title) => ({ title, width: 10 })),
      rows.map((row) => titles.map((title) => row[title] ?? "")),
    );
  const french = (texts: [id: string, original: string, french: string][]) =>
    filled(
      texts.map(([Id, Original, text]) => ({
        Id,
        Original,
        "Translation (fr)": text,
      })),
    );
  const upload = (path: string, file: Buffer, fields: object = {}) => {
    const req = world.call("post", `/script-sheets/${path}`);
    for (const [name, value] of Object.entries(fields)) {
      void req.field(name, value as string);
    }
    return req.attach("file", file, "sheet.xlsx");
  };
  const review = async (file: Buffer): Promise<TranslationReview> =>
    (await upload("translations/review", file).expect(200)).body;
  const save = async (file: Buffer, fields: object = {}): Promise<Response> =>
    upload("translations", file, {
      version: (await review(file)).version,
      ...fields,
    }).expect(200);

  describe("a voice script", () => {
    it("names no speaker of another world", async () => {
      const { ownerId } = await prisma.project.findUniqueOrThrow({
        where: { id: world.projectId },
      });
      const stranger = await prisma.entity.create({
        data: {
          type: "CHARACTER",
          name: "Stranger",
          slug: "stranger",
          project: {
            create: { name: "Elsewhere", slug: "elsewhere", ownerId },
          },
        },
      });
      await prisma.conversationLine.update({
        where: { id: TIDE },
        data: { speakerId: stranger.id },
      });

      expect(only(await sheet(), "Id", "Speaker")).toEqual([
        [HALT, "Mara Voss"],
        [SWEAR, "Player"],
        [THANKS, "Mara Voss"],
        [TIDE, "Narrator"],
      ]);
      expect(JSON.stringify(await summary())).not.toMatch(
        new RegExp(`Stranger|${stranger.id}`),
      );
    });

    it("has a row for each spoken line with what an actor needs", async () => {
      expect(await sheet()).toEqual([
        {
          Id: HALT,
          Change: "New",
          Quest: "Lamp oil",
          Conversation: "At the gate",
          Speaker: "Mara Voss",
          Line: "Halt, {player}.",
          Direction: "tired",
          "How they speak": "Dry and slow.",
          After: "Player: -I swear.",
          "Audio file": `mara-voss_${HALT}.wav`,
        },
        {
          Id: SWEAR,
          Change: "New",
          Quest: "Lamp oil",
          Conversation: "At the gate",
          Speaker: "Player",
          Line: "-I swear.",
          "Only if": "Has the oil",
          Before: "Mara Voss: Halt, {player}.",
          After: "Mara Voss: Thank you.",
          "Audio file": `player_${SWEAR}.wav`,
        },
        {
          Id: THANKS,
          Change: "New",
          Quest: "Lamp oil",
          Conversation: "At the gate",
          Speaker: "Mara Voss",
          Line: "Thank you.",
          "How they speak": "Dry and slow.",
          Before: "Player: -I swear.",
          After: "Ending: Let in",
          "Audio file": `mara-voss_${THANKS}.wav`,
        },
        {
          Id: TIDE,
          Change: "New",
          Conversation: "Harbor",
          Speaker: "Narrator",
          Line: "The tide turns.",
          "Audio file": `narrator_${TIDE}.wav`,
        },
      ]);
    });

    it("holds only what the chosen speaker, quest, or conversation says", async () => {
      const ids = async (options: object) =>
        (await sheet(options)).map((row) => row.Id);
      const harbor = (await summary()).conversations[1]!.id;

      expect(await ids({ speaker: mara.id })).toEqual([HALT, THANKS]);
      expect(await ids({ speaker: "player" })).toEqual([SWEAR]);
      expect(await ids({ speaker: "narrator" })).toEqual([TIDE]);
      expect(await ids({ quest })).toEqual([HALT, SWEAR, THANKS]);
      expect(await ids({ conversation: harbor })).toEqual([TIDE]);
      expect(await ids({ quest, speaker: "narrator" })).toEqual([]);
    });

    it("explains a check between two lines", async () => {
      const CHECK = clientId("linecheck");
      await changeLines("at-the-gate", {
        lines: [
          {
            id: CHECK,
            kind: "CHECK",
            parentId: SWEAR,
            text: "Persuasion",
            difficulty: "13",
          },
          { id: THANKS, parentId: CHECK, outcome: "PASS" },
        ],
      });

      const rows = await sheet({ quest });

      expect(only(rows, "Id", "Before", "After")).toEqual([
        [HALT, "", "Player: -I swear."],
        [SWEAR, "Mara Voss: Halt, {player}.", "Check: Persuasion 13"],
        [
          THANKS,
          "Player: -I swear.\nCheck: Persuasion 13, passed",
          "Ending: Let in",
        ],
      ]);
    });

    it("leaves out who a secret speaker is when secrets are turned off", async () => {
      await world
        .call("patch", `/entities/${mara.slug}`, { secret: true })
        .expect(200);
      await mark();
      await changeLines("at-the-gate", { deleteLineIds: [LEAVES, THANKS] });

      const open = await sheet({ quest, secrets: "omit" });

      expect(only(open, "Id", "Speaker", "Line", "Audio file")).toEqual([
        [HALT, "", "Halt, {player}.", `${HALT}.wav`],
        [SWEAR, "Player", "-I swear.", `player_${SWEAR}.wav`],
        [THANKS, "", "", ""],
      ]);
      expect(JSON.stringify(open)).not.toMatch(/Mara|Dry/);
      expect(JSON.stringify(await sheet({ quest }))).toMatch(/Mara.*Dry/);
    });
  });

  describe("notes too long for a script", () => {
    it("are shortened, which the cell says", async () => {
      const notes = "Dry. ".repeat(8_000);
      await world
        .call("patch", `/entities/${mara.slug}`, {
          character: { voiceNotes: notes },
        })
        .expect(200);

      const [halt] = await sheet({ speaker: mara.id });

      expect(halt!["How they speak"]).toBe(
        `${notes.slice(0, 4_000)}… (shortened, see the character's page)`,
      );
    });
  });

  describe("what changed since a mark", () => {
    it("shows new, changed, and removed lines with the older text", async () => {
      expect((await mark()).body).toEqual({ saved: 4 });
      expect(await sheet({ rows: "changes" })).toEqual([]);
      const NEW = clientId("linenew");
      await changeLines("at-the-gate", {
        lines: [
          { id: HALT, text: "Stop, {player}.", direction: "angry" },
          { id: NEW, kind: "LINE", parentId: SWEAR, text: "Rain falls." },
        ],
        deleteLineIds: [LEAVES, THANKS],
      });

      const rows = await sheet({ rows: "changes" });

      expect(
        only(
          rows,
          "Id",
          "Change",
          "Speaker",
          "Line",
          "Older line",
          "Direction",
          "Older direction",
        ),
      ).toEqual([
        [
          HALT,
          "Changed text, direction",
          "Mara Voss",
          "Stop, {player}.",
          "Halt, {player}.",
          "angry",
          "tired",
        ],
        [NEW, "New", "Narrator", "Rain falls.", "", "", ""],
        [THANKS, "Removed", "Mara Voss", "", "Thank you.", "", ""],
      ]);
      expect((await summary()).counts).toEqual({
        texts: 4,
        added: 1,
        changed: 1,
        removed: 1,
        translated: 0,
        outOfDate: 0,
      });

      await mark();
      expect(await sheet({ rows: "changes" })).toEqual([]);
    });

    it("keeps the marks of the lines a filter leaves out", async () => {
      await mark({ speaker: mara.id });

      expect(only(await sheet(), "Id", "Change")).toEqual([
        [HALT, ""],
        [SWEAR, "New"],
        [THANKS, ""],
        [TIDE, "New"],
      ]);
    });

    it("refuses to mark lines that changed since the page showed them", async () => {
      const { version } = await summary();
      await reword(HALT, "Stop.");

      const res = await world
        .call("post", "/script-sheets/marks", { version })
        .expect(409);

      expect(res.body.message).toBe(
        "The story changed since this page showed it. Look at it again, then repeat this.",
      );
      expect((await summary()).hasRecorded).toBe(false);
    });

    it("refuses a mark of a downloaded sheet when a line changed after the download", async () => {
      const file = await download("/script-sheets/file").expect(200);
      const version = file.headers["loreum-sheet-version"];
      expect(version).toBe((await summary()).version);
      const changes = await download("/script-sheets/file?rows=changes");
      expect(changes.headers["loreum-sheet-version"]).toBe(version);
      await reword(HALT, "Stop.");

      await world.call("post", "/script-sheets/marks", { version }).expect(409);

      expect((await summary()).hasRecorded).toBe(false);
    });

    it("lists a line that another speaker got as removed for the first speaker", async () => {
      await mark();
      await changeLines("at-the-gate", {
        lines: [{ id: THANKS, speakerId: null }],
      });

      const removed = await sheet({ speaker: mara.id, rows: "changes" });
      expect(
        only(removed, "Id", "Change", "Speaker", "Line", "Older line"),
      ).toEqual([[THANKS, "Removed", "Mara Voss", "", "Thank you."]]);
      expect((await summary({ speaker: mara.id })).counts).toMatchObject({
        texts: 1,
        changed: 0,
        removed: 1,
      });
      expect(
        only(await sheet({ rows: "changes" }), "Id", "Change", "Speaker"),
      ).toEqual([[THANKS, "Changed speaker", "Narrator"]]);

      const marked = await mark({ speaker: mara.id });
      expect(marked.body).toEqual({ saved: 1 });
      expect(await sheet({ speaker: mara.id, rows: "changes" })).toEqual([]);

      await world.undo(marked).expect(200);
      expect(await sheet({ speaker: mara.id, rows: "changes" })).toEqual(
        removed,
      );
    });

    it.each([
      ["the new speaker's script", { speaker: "narrator" }],
      ["the whole script", {}],
    ])(
      "still shows a line that changed speaker, with its older text, in %s after the first speaker's is marked",
      async (_case, filter) => {
        await mark();
        await changeLines("at-the-gate", {
          lines: [{ id: THANKS, speakerId: null, text: "Thanks." }],
        });

        await mark({ speaker: mara.id });

        expect(
          only(
            await sheet({ ...filter, rows: "changes" }),
            "Id",
            "Change",
            "Line",
            "Older line",
          ),
        ).toEqual([[THANKS, "Changed text, speaker", "Thanks.", "Thank you."]]);
        await mark(filter);
        expect(await sheet({ ...filter, rows: "changes" })).toEqual([]);
        expect((await summary()).counts).toMatchObject({
          added: 0,
          changed: 0,
          removed: 0,
        });
      },
    );

    it("names the texts apart from their marks, for a file that holds them all", async () => {
      const file = await download("/script-sheets/file").expect(200);
      const texts = file.headers["loreum-sheet-texts"];
      expect(texts).toBe((await summary()).textsVersion);

      await mark({ speaker: mara.id });
      expect((await summary()).textsVersion).toBe(texts);

      await reword(HALT, "Stop.");
      expect((await summary()).textsVersion).not.toBe(texts);
    });

    it("keeps the translation of a line that another speaker got", async () => {
      await save(await french([[THANKS, "Thank you.", "Merci."]]));
      await changeLines("at-the-gate", {
        lines: [{ id: THANKS, speakerId: null }],
      });

      await mark({ language: "fr", speaker: mara.id });

      expect((await summary({ language: "fr" })).counts.translated).toBe(1);
    });

    it("lists the lines of a deleted conversation until the next mark", async () => {
      await mark();
      const deleted = await world
        .call("delete", "/conversations/harbor")
        .expect(204);

      expect(
        only(await sheet({ rows: "changes" }), "Conversation", "Older line"),
      ).toEqual([["Harbor", "The tide turns."]]);

      await world.undo(deleted).expect(200);
      expect(await sheet({ rows: "changes" })).toEqual([]);

      await world.call("delete", "/conversations/harbor").expect(204);
      await mark();
      expect(await prisma.scriptTrack.count()).toBe(1);
    });

    it("undoes a mark of several conversations in one step", async () => {
      await mark();
      await reword(HALT, "Stop.");
      const second = await mark();
      const { counts } = await summary();
      expect(counts).toMatchObject({ added: 0, changed: 0 });

      await world.undo(second).expect(200);

      expect(
        only(await sheet({ rows: "changes" }), "Line", "Older line"),
      ).toEqual([["Stop.", "Halt, {player}."]]);
    });

    it("forgets the recordings when asked, and brings them back on undo", async () => {
      await mark();
      const forgotten = await world
        .call("delete", "/script-sheets/recorded")
        .expect(204);
      expect((await summary()).counts.added).toBe(4);

      await world.undo(forgotten).expect(200);

      expect((await summary()).counts.added).toBe(0);
    });
  });

  describe("a translation sheet", () => {
    it("adds the texts of quests to the lines", async () => {
      const rows = await sheet({ language: "fr", quest });

      expect(only(rows, "Id", "Kind", "Original")).toEqual([
        [`${quest}_DisplayName`, "Quest name", "Lamp oil"],
        [`${quest}_Summary`, "Quest summary", "Bring oil to Mara Voss."],
        [`${ARRIVE}_DisplayName`, "Step title", "Arrive"],
        [`${DECIDE}_DisplayName`, "Choice title", "Decide"],
        [`${OPEN}_Label`, "Option", "Open the gate"],
        [HALT, "Line", "Halt, {player}."],
        [SWEAR, "Reply", "-I swear."],
        [THANKS, "Line", "Thank you."],
      ]);
    });

    it("comes back filled in, and is marked as translated", async () => {
      const file = await french([
        [HALT, "Halt, {player}.", "Halte, {player}."],
        [SWEAR, "-I swear.", "-Je le jure."],
        [THANKS, "Thank you.", ""],
      ]);

      expect(await review(file)).toMatchObject({
        language: "fr",
        added: {
          count: 2,
          rows: [
            {
              row: 2,
              id: HALT,
              place: "At the gate",
              original: "Halt, {player}.",
              current: null,
              translation: "Halte, {player}.",
              previous: null,
              missing: [],
              extra: [],
            },
            { row: 3, translation: "-Je le jure." },
          ],
        },
        changed: { count: 0, rows: [] },
        outOfDate: { count: 0, rows: [] },
        mismatched: { count: 0, rows: [] },
        unknown: { count: 0, rows: [] },
        unchanged: 0,
        empty: 1,
        superseded: 0,
      });
      expect((await summary()).languages).toEqual([]);
      expect((await save(file)).body).toEqual({ saved: 2 });

      expect((await summary({ language: "fr" })).counts).toMatchObject({
        translated: 2,
        outOfDate: 0,
      });
      expect(
        only(
          await sheet({ language: "fr", speaker: mara.id }),
          "Change",
          "Translation (fr)",
        ),
      ).toEqual([
        ["", "Halte, {player}."],
        ["New", ""],
      ]);
      expect((await review(file)).unchanged).toBe(2);
    });

    it("saves nothing twice, and names what it replaces", async () => {
      await save(await french([[THANKS, "Thank you.", "Merci."]]));

      const again = await french([[THANKS, "Thank you.", "Je te remercie."]]);

      expect((await review(again)).changed.rows).toMatchObject([
        { previous: "Merci.", translation: "Je te remercie." },
      ]);
    });

    it("marks a translation of an earlier original as out of date", async () => {
      await mark({ language: "fr" });
      await reword(THANKS, "Thank you, stranger.");
      const file = await french([[THANKS, "Thank you.", "Merci."]]);

      expect(await review(file)).toMatchObject({
        added: { count: 0 },
        outOfDate: {
          count: 1,
          rows: [{ original: "Thank you.", current: "Thank you, stranger." }],
        },
      });
      await save(file);

      const rows = await sheet({ language: "fr", rows: "changes" });
      expect(
        only(
          rows,
          "Change",
          "Original",
          "Older original",
          "Translation (fr)",
          "Older translation",
        ),
      ).toEqual([
        ["Changed text", "Thank you, stranger.", "Thank you.", "", "Merci."],
      ]);
    });

    it("shows the original that an older translation was made from", async () => {
      await save(await french([[THANKS, "Thank you.", "Merci."]]));
      await reword(THANKS, "Thank you, stranger.");
      await mark({ language: "fr" });

      const older = async () =>
        only(
          (await sheet({ language: "fr" })).filter(({ Id }) => Id === THANKS),
          "Change",
          "Older original",
          "Older translation",
        );

      expect(await older()).toEqual([["", "Thank you.", "Merci."]]);
      await reword(THANKS, "Many thanks.");
      expect(await older()).toEqual([["Changed text", "Thank you.", "Merci."]]);
    });

    it("keeps an up-to-date translation when an older sheet comes back", async () => {
      await reword(THANKS, "Thank you, stranger.");
      await save(
        await french([[THANKS, "Thank you, stranger.", "Merci, inconnu."]]),
      );

      const older = await french([[THANKS, "Thank you.", "Merci."]]);

      expect(await review(older)).toMatchObject({
        superseded: 1,
        outOfDate: { count: 0 },
      });
      expect((await save(older)).body).toEqual({ saved: 0 });
    });

    it("saves a translation with a wrong variable only when asked", async () => {
      const file = await french([
        [HALT, "Halt, {player}.", "Halte, {joueur}."],
      ]);

      expect((await review(file)).mismatched).toMatchObject({
        count: 1,
        rows: [{ row: 2, missing: ["{player}"], extra: ["{joueur}"] }],
      });
      expect((await save(file)).body).toEqual({ saved: 0 });
      expect((await save(file, { mismatched: "include" })).body).toEqual({
        saved: 1,
      });
    });

    it("lists ids that no text has, and saves the rest", async () => {
      const file = await french([
        ["nosuchline", "Hello.", "Salut."],
        [THANKS, "Thank you.", "Merci."],
      ]);

      expect((await review(file)).unknown).toEqual({
        count: 1,
        rows: [{ row: 2, id: "nosuchline" }],
      });
      expect((await save(file)).body).toEqual({ saved: 1 });
    });

    it("refuses to save when the original changed after the review", async () => {
      const file = await french([[THANKS, "Thank you.", "Merci."]]);
      const { version } = await review(file);
      await reword(THANKS, "Thanks.");

      await upload("translations", file, { version }).expect(409);

      expect(await prisma.scriptTrack.count()).toBe(0);
    });

    it("undoes an upload in one step", async () => {
      const saved = await save(
        await french([
          [THANKS, "Thank you.", "Merci."],
          [TIDE, "The tide turns.", "La marée tourne."],
        ]),
      );

      await world.undo(saved).expect(200);

      expect((await summary({ language: "fr" })).languages).toEqual([]);
    });

    it("gives a restored line its translation back", async () => {
      await save(await french([[THANKS, "Thank you.", "Merci."]]));
      const deleted = await changeLines("at-the-gate", {
        deleteLineIds: [LEAVES, THANKS],
      });
      expect((await summary({ language: "fr" })).counts.translated).toBe(0);

      await world.undo(deleted).expect(200);

      expect((await summary({ language: "fr" })).counts.translated).toBe(1);
    });

    it("deletes a removed line's translation at the next mark", async () => {
      await save(await french([[THANKS, "Thank you.", "Merci."]]));
      await changeLines("at-the-gate", { deleteLineIds: [LEAVES, THANKS] });

      await mark({ language: "fr" });

      expect(
        await prisma.scriptText.findMany({ where: { textId: THANKS } }),
      ).toEqual([]);
    });

    it("is found behind a sheet of the translator's own, and reads past a formula in a blank row", async () => {
      const cell = (text: string) =>
        `<c t="inlineStr"><is><t>${text}</t></is></c>`;
      const own = await french([]);
      const parts = unzipSync(own);
      const xml = (rows: string) =>
        strToU8(`<worksheet><sheetData>${rows}</sheetData></worksheet>`);
      const file = Buffer.from(
        zipSync({
          ...parts,
          "xl/workbook.xml": strToU8(
            '<workbook xmlns:r="r"><sheets><sheet r:id="notes"/><sheet r:id="lines"/></sheets></workbook>',
          ),
          "xl/_rels/workbook.xml.rels": strToU8(
            '<Relationships><Relationship Id="notes" Target="worksheets/notes.xml"/><Relationship Id="lines" Target="worksheets/sheet1.xml"/></Relationships>',
          ),
          "xl/worksheets/notes.xml": xml(`<row>${cell("My notes")}</row>`),
          "xl/worksheets/sheet1.xml": xml(
            `<row>${["Id", "Original", "Translation (fr)"].map(cell).join("")}</row>` +
              `<row>${[THANKS, "Thank you.", "Merci."].map(cell).join("")}</row>` +
              '<row><c r="A3"><f>A2</f></c><c r="C3"><f>COUNTA(C1:C2)</f><v>2</v></c></row>',
          ),
        }),
      );

      expect(await review(file)).toMatchObject({
        added: { count: 1 },
        empty: 0,
      });
    });

    it.each([
      [
        "a sheet without its headings",
        () => filled([], ["Id", "Text"]),
        "The first row has no column called Original. Upload the translation sheet you downloaded, with its first row unchanged.",
      ],
      [
        "a heading that names no language",
        () => filled([], ["Id", "Original", "Translation (French language)"]),
        '"French language" in the heading Translation (French language) isn\'t a language code such as fr or pt-BR.',
      ],
      [
        "the same id twice",
        () =>
          french([
            [HALT, "a", "b"],
            [TIDE, "a", "b"],
            [HALT, "a", "c"],
          ]),
        "Rows 2 and 4 have the same id. Keep one of them.",
      ],
      [
        "a translation without an id",
        () => french([["", "a", "b"]]),
        "Row 2 has a translation but no id. Copy the id from the sheet you downloaded.",
      ],
      [
        "a file that isn't a workbook",
        () => Promise.resolve(Buffer.from("Id,Original")),
        "This file isn't an Excel workbook. Save the sheet as .xlsx and upload that file.",
      ],
    ])("refuses %s", async (_case, file, message) => {
      const res = await upload("translations/review", await file()).expect(400);

      expect(res.body.message).toBe(message);
    });

    it("refuses a file over the size limit", async () => {
      await upload(
        "translations/review",
        Buffer.alloc(10 * 1024 * 1024 + 1),
      ).expect(413);
    });

    it("refuses something that isn't a language code", async () => {
      await world.call("get", "/script-sheets?language=french!").expect(400);
      expect((await sheet({ language: "PT-br" })).length).toBeGreaterThan(0);
    });
  });

  it("puts each language in the game data, with what is out of date", async () => {
    await save(
      await french([
        [THANKS, "Thank you.", "Merci."],
        [TIDE, "The tide turns.", "La marée tourne."],
        [`${quest}_DisplayName`, "Lamp oil", "Huile"],
      ]),
    );
    await reword(THANKS, "Thanks.");
    await world.call("delete", "/conversations/harbor").expect(204);

    const { body } = await download("/export/game-data").expect(200);
    const archive = unzipSync(body as Buffer);
    const json = (path: string) => JSON.parse(strFromU8(archive[path]!));

    // Rows are in the order of their quest's or conversation's id.
    const rows = json("tables/Translations_fr.json") as { Table: string }[];
    expect([...rows].sort((a, b) => b.Table.localeCompare(a.Table))).toEqual([
      {
        Name: `${quest}_DisplayName`,
        Table: "Quests",
        RowId: quest,
        Column: "DisplayName",
        Text: "Huile",
        UpToDate: true,
      },
      {
        Name: THANKS,
        Table: "ConversationLines",
        RowId: THANKS,
        Column: "Text",
        Text: "Merci.",
        UpToDate: false,
      },
    ]);
    expect(json("manifest.json").tables).toContainEqual({
      name: "Translations_fr",
      file: "tables/Translations_fr.json",
      schema: "schemas/Translations_fr.schema.json",
      rows: 2,
      language: "fr",
    });
  });

  it("is in the JSON backup", async () => {
    await save(await french([[THANKS, "Thank you.", "Merci."]]));

    const { body } = await world.call("get", "/export").expect(200);

    expect(body.scriptTracks).toMatchObject([
      {
        language: "fr",
        source: "CONVERSATION",
        sourceId: gate,
        name: "At the gate",
        texts: [
          {
            textId: THANKS,
            sentText: "Thank you.",
            translation: "Merci.",
            translatedFrom: "Thank you.",
          },
        ],
      },
    ]);
  });

  it("says in the history what was marked and translated", async () => {
    await mark({ conversation: gate });
    await reword(THANKS, "Thanks.");
    await mark({ conversation: gate });
    await save(await french([[THANKS, "Thanks.", "Merci."]]));

    const { body } = await world
      .call("get", "/history?targetModel=ScriptTrack")
      .expect(200);

    expect(
      body.entries.map(
        (entry: { record: object; summary: string }) => entry.summary,
      ),
    ).toEqual([
      "Created French translation At the gate",
      "Added marked text Thanks. and removed marked text Thank you.",
      "Created voice script At the gate",
    ]);
  });

  it("locks the world once, and no single track, to forget more of them than a change locks one by one", async () => {
    await mark();
    const size = batchSizes.lock;
    batchSizes.lock = 1;
    // Another change to a record of the world is under way.
    const other = await heldTransaction(prisma, (tx) =>
      lockRecord(tx, {
        projectId: world.projectId,
        model: "Entity",
        targetId: mara.id,
      }),
    );
    try {
      let answered = false;
      const forgetting = world
        .call("delete", "/script-sheets/recorded")
        .then(({ status }) => {
          answered = true;
          return status;
        });
      await sessionsWait(prisma);
      expect(answered).toBe(false);
      await other.commit();

      expect(await forgetting).toBe(204);
      expect(await prisma.scriptTrack.count()).toBe(0);
    } finally {
      batchSizes.lock = size;
    }
  });

  it("goes with its world", async () => {
    await mark();
    await save(await french([[THANKS, "Thank you.", "Merci."]]));
    expect(await prisma.scriptText.count()).toBeGreaterThan(0);

    await world.call("delete", "").expect(204);

    expect(await prisma.scriptTrack.count()).toBe(0);
    expect(await prisma.scriptText.count()).toBe(0);
  });

  it("is for authors only", async () => {
    const player = await world.join("PLAYER", "pat");
    const file = await french([[THANKS, "Thank you.", "Merci."]]);
    await save(file);

    for (const [method, path] of [
      ["get", "/script-sheets"],
      ["get", "/script-sheets/file"],
      ["post", "/script-sheets/marks"],
      ["post", "/script-sheets/translations/review"],
      ["post", "/script-sheets/translations"],
      ["delete", "/script-sheets/recorded"],
      ["delete", "/script-sheets/languages/fr"],
    ] as const) {
      const res = await world.as(player, method, path);
      expect([path, res.status]).toEqual([path, 403]);
    }
    const search = await world.as(player, "get", "/search?q=Merci").expect(200);
    expect(JSON.stringify(search.body.results)).toBe("[]");
  });

  it("doesn't let the previous release mark a change as undone, which it can't undo", async () => {
    await mark();
    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId, targetModel: "ScriptTrack" },
    });
    // It tells the database that it knows story facts, and nothing of these.
    const previous = new pg.Client({
      connectionString: process.env.DATABASE_URL,
      options: "-c loreum.story_facts=on",
    });
    await previous.connect();
    try {
      await expect(
        previous.query(
          `INSERT INTO "ledger_entries" ("id", "projectId", "operation", "targetModel", "targetId", "reversible", "actorType", "actorId")
           VALUES ('undoneentry', $1, 'UNDO', 'ScriptTrack', $2, false, 'USER', 'someone')`,
          [world.projectId, entry.targetId],
        ),
      ).rejects.toMatchObject({ code: "55P03" });
    } finally {
      await previous.end();
    }
  });
});
