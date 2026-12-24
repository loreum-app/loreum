import { EventEmitter, once } from "events";
import type { Worker } from "worker_threads";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { Response as ExpressResponse } from "express";
import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ManuscriptDownload } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { SharedRedis } from "../redis/shared-redis";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { worldMembersFixture, type Session } from "../test/world-members";
import { WorldAccessService } from "../world-access/world-access.service";
import { principalFromUser } from "../world-access/world-viewer";
import {
  MAX_MANUSCRIPT_CHARACTERS,
  MAX_MANUSCRIPT_PICTURES,
} from "./manuscript/manuscript-source";
import {
  MAX_ARCHIVE_STARTS,
  ProjectExportService,
} from "./project-export.service";

/** The threads that were started to make files. */
const workers = vi.hoisted(
  (): {
    worker: Worker;
    online: Promise<unknown>;
    exit: Promise<unknown>;
  }[] => [],
);
vi.mock("worker_threads", async (importActual) => {
  const actual = await importActual<typeof import("worker_threads")>();
  return {
    ...actual,
    Worker: class extends actual.Worker {
      constructor(...options: ConstructorParameters<typeof Worker>) {
        super(...options);
        // Listens at once, as the thread may start before a test looks.
        workers.push({
          worker: this,
          online: once(this, "online"),
          exit: once(this, "exit"),
        });
      }
    },
  };
});

const DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("manuscript downloads (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: ReturnType<typeof worldMembersFixture>;
  let owner: Session;
  let projectId: string;
  const storage = new InMemoryImageStorage();

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp({ imageStorage: storage }));
    world = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Saltmere, with a season of two episodes that have text and one without. */
  beforeEach(async () => {
    await cleanDatabase(prisma);
    storage.objects.clear();
    workers.length = 0;
    owner = await world.signIn("Odalys Quintero");
    const project = await prisma.project.create({
      data: { name: "Saltmere", slug: "saltmere", ownerId: owner.userId },
    });
    projectId = project.id;
    await prisma.work.create({
      data: {
        projectId,
        title: "Low Water",
        slug: "low-water",
        format: "TV_SEASON",
        chronologicalOrder: 1,
        releaseOrder: 1,
        synopsis: "SYNOPSIS",
      },
    });
    await episode(2, "Flow", ["High [[Location:Pier House|pier]]."]);
    await episode(1, "Ebb", ["Rain on [[Mira]].", "Sun."]);
    await episode(3, "Slack", [null, "  \n"]);
  });

  async function episode(
    sequenceNumber: number,
    title: string,
    scenes: (string | null)[],
  ) {
    const work = await prisma.work.findFirstOrThrow({ where: { projectId } });
    return prisma.chapter.create({
      data: {
        projectId,
        workId: work.id,
        title,
        sequenceNumber,
        notes: "CHAPTER NOTES",
        scenes: {
          create: scenes.map((content, index) => ({
            sequenceNumber: index + 1,
            title: "SCENE TITLE",
            description: "SCENE SUMMARY",
            styleNotes: "STYLE NOTES",
            content,
            wordCount: content?.split(/\s+/).length ?? 0,
          })),
        },
      },
    });
  }

  const setText = (content: string) =>
    prisma.scene.updateMany({
      where: { projectId, chapter: { sequenceNumber: 2 } },
      data: { content },
    });

  async function addImage(id: string, project = projectId) {
    const body = await sharp({
      create: { width: 40, height: 20, channels: 3, background: "#357" },
    })
      .withExif({ IFD0: { Copyright: "CAMERA OWNER" } })
      .jpeg()
      .toBuffer();
    storage.objects.set(`k/${id}`, { body, contentType: "image/jpeg" });
    await prisma.image.create({
      data: {
        id,
        projectId: project,
        storageKey: `k/${id}`,
        contentType: "image/jpeg",
        byteSize: body.length,
        width: 40,
        height: 20,
      },
    });
  }

  const asked = (changes: Partial<ManuscriptDownload> = {}) => ({
    work: "low-water",
    format: "epub",
    layout: "standard",
    headings: "numbered",
    author: "",
    language: "en",
    ...changes,
  });

  function download(changes: Partial<ManuscriptDownload> = {}, by = owner) {
    return world
      .as(by, "post", "/v1/projects/saltmere/export/manuscript")
      .send(asked(changes))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      });
  }

  const unzipped = (body: unknown) =>
    Object.fromEntries(
      Object.entries(unzipSync(body as Buffer)).map(([path, data]) => [
        path,
        strFromU8(data),
      ]),
    );
  const files = async (changes: Partial<ManuscriptDownload> = {}) =>
    unzipped((await download(changes).expect(200)).body);
  const refusal = (res: { body: unknown }) => JSON.parse(String(res.body));

  /** The words of each part of an EPUB, its heading first. */
  const words = (file: Record<string, string>) =>
    Object.entries(file)
      .filter(([path]) => /part-\d+\.xhtml$/.test(path))
      .map(([, page]) =>
        [...page.matchAll(/<(?:h1|p)[^>]*>(.*?)<\/(?:h1|p)>/g)].map(
          (match) => match[1],
        ),
      );

  it("holds the parts that have text, in order, under the format's names, with links as their words", async () => {
    expect(words(await files())).toEqual([
      ["Episode 1: Ebb", "Rain on Mira.", "Sun."],
      ["Episode 2: Flow", "High pier."],
    ]);
  });

  it("holds only the chosen parts, under their titles alone when asked", async () => {
    const flow = await prisma.chapter.findFirstOrThrow({
      where: { projectId, title: "Flow" },
    });

    expect(
      words(await files({ chapterIds: [flow.id], headings: "titles" })),
    ).toEqual([["Flow", "High pier."]]);
  });

  it("holds text with Windows line endings without their carriage returns", async () => {
    await setText("One\r\ntwo.\r\n\r\n```\r\na\r\nb\r\n```\r\n");

    const epub = (await files())["OEBPS/part-2.xhtml"];
    const word = (await files({ format: "docx" }))["word/document.xml"];

    expect(epub).toContain(
      '<p>One two.</p>\n<pre dir="ltr"><code>a\nb</code></pre>',
    );
    expect(epub + word!).not.toMatch(/\r|&#13;/);
  });

  it("doesn't number a title that already has its number", async () => {
    await prisma.chapter.updateMany({
      where: { projectId, title: "Ebb" },
      data: { title: "Episode 1 - Ebb" },
    });
    await prisma.chapter.updateMany({
      where: { projectId, title: "Flow" },
      data: { title: "Episode 21" },
    });

    expect(words(await files()).map(([heading]) => heading)).toEqual([
      "Episode 1 - Ebb",
      "Episode 2: Episode 21",
    ]);
  });

  it("is a whole file of its type, named after the work", async () => {
    const word = await download({ format: "docx" }).expect(200);
    const epub = await download().expect(200);

    expect(word.headers).toMatchObject({
      "content-type": DOCX,
      "content-length": String((word.body as Buffer).length),
      "content-disposition": `attachment; filename="low-water.docx"; filename*=UTF-8''low-water.docx`,
      "cache-control": "private, no-store",
    });
    expect(epub.headers).toMatchObject({
      "content-type": "application/epub+zip",
      "content-disposition": `attachment; filename="low-water.epub"; filename*=UTF-8''low-water.epub`,
    });
    expect(Object.keys(unzipped(word.body))).toContain("word/document.xml");
  });

  describe("what isn't the manuscript", () => {
    it.each(["docx", "epub"] as const)(
      "is in no part of a %s file: notes, summaries, comments, or who made it",
      async (format) => {
        await addImage("pic1");
        await setText(
          "Kept. ![Pier](image:pic1)\n\n<!-- HIDDEN REMARK -->\n\n<!-- loreum:section hiddensection0000000 -->\n\nKept too.",
        );
        const [work, project, person] = await Promise.all([
          prisma.work.findFirstOrThrow({ where: { projectId } }),
          prisma.project.findFirstOrThrow({ where: { id: projectId } }),
          prisma.user.findFirstOrThrow({ where: { id: owner.userId } }),
        ]);

        const everything = Object.entries(await files({ format }))
          .flat()
          .join("\n");

        expect(everything).toContain("Kept too.");
        for (const hidden of [
          "SYNOPSIS",
          "CHAPTER NOTES",
          "SCENE TITLE",
          "SCENE SUMMARY",
          "STYLE NOTES",
          "HIDDEN REMARK",
          "loreum:section",
          "hiddensection",
          "CAMERA OWNER",
          "Location:",
          "Quintero",
          "pic1",
          person.email,
          person.id,
          work.id,
          project.id,
          project.name,
        ]) {
          expect(everything).not.toContain(hidden);
        }
      },
    );

    it("holds the author name as it was typed", async () => {
      const file = await files({ author: "  A. N. Other " });

      expect(file["OEBPS/content.opf"]).toContain(
        "<dc:creator>A. N. Other</dc:creator>",
      );
    });
  });

  describe("pictures", () => {
    it("come from the world's own storage, and any other picture is its caption without a request", async () => {
      const other = await prisma.project.create({
        data: { name: "Other", slug: "other", ownerId: owner.userId },
      });
      await addImage("mine");
      await addImage("theirs", other.id);
      const fetched = vi.spyOn(globalThis, "fetch");
      const opened = vi.spyOn(storage, "get");
      await setText(
        "![Mine](image:mine)\n\n![Theirs](image:theirs)\n\n![Web](http://127.0.0.1:9/a.png)",
      );

      const file = await files();

      expect(
        Object.keys(file).filter((path) => path.includes("picture")),
      ).toEqual(["OEBPS/picture-1.jpg"]);
      expect(words(file)[1]).toEqual([
        "Episode 2: Flow",
        '<img src="picture-1.jpg" alt="Mine"/>',
        "Theirs",
        "Web",
      ]);
      expect(opened.mock.calls).toEqual([["k/mine"]]);
      expect(fetched).not.toHaveBeenCalled();
    });

    it("that are gone from storage or unreadable leave their captions", async () => {
      await addImage("gone");
      await addImage("broken");
      storage.objects.delete("k/gone");
      storage.objects.set("k/broken", {
        body: Buffer.from("not a picture"),
        contentType: "image/jpeg",
      });
      await setText("![Gone](image:gone)\n\n![Broken](image:broken)");

      expect(words(await files())[1]).toEqual([
        "Episode 2: Flow",
        "Gone",
        "Broken",
      ]);
    });
  });

  describe("access", () => {
    it("is for people who may edit the world", async () => {
      const author = await world.join(owner, "saltmere", "AUTHOR", "Ada");
      const player = await world.join(owner, "saltmere", "PLAYER", "Pim");
      const stranger = await world.signIn("Sol");

      await download({}, author).expect(200);
      await download({}, player).expect(403);
      await download({}, stranger).expect(404);
      await prisma.worldMember.update({
        where: { id: author.memberId },
        data: { status: "READ_ONLY" },
      });
      await download({}, author).expect(403);
    });

    it("lets a read-only API key download, as it changes nothing", async () => {
      const made = await world
        .as(owner, "post", "/v1/projects/saltmere/api-keys")
        .send({ name: "Reader", permissions: "READ_ONLY" })
        .expect(201);

      await request(app.getHttpServer())
        .post("/v1/projects/saltmere/export/manuscript")
        .set("Authorization", `Bearer ${made.body.key}`)
        .send(asked())
        .expect(200);
    });

    it("finds no work or chapter of another world", async () => {
      const other = await prisma.project.create({
        data: { name: "Other", slug: "other", ownerId: owner.userId },
      });
      const work = await prisma.work.create({
        data: {
          projectId: other.id,
          title: "Theirs",
          slug: "theirs",
          chronologicalOrder: 1,
          releaseOrder: 1,
          chapters: {
            create: { title: "Theirs", sequenceNumber: 1 },
          },
        },
        include: { chapters: true },
      });

      await download({ work: "theirs" }).expect(404);
      const res = await download({ chapterIds: [work.chapters[0]!.id] });
      expect(res.status).toBe(404);
      expect(refusal(res).message).toBe("Episode not found");
    });

    it.each([
      { format: "pdf" },
      { layout: "wide" },
      { headings: "none" },
      { language: "" },
      { language: 'en"><x' },
      { author: "a".repeat(201) },
      { author: undefined },
      { chapterIds: [] },
    ])("refuses %j", async (changes) => {
      await download(changes as Partial<ManuscriptDownload>).expect(400);
    });
  });

  describe("limits", () => {
    it("refuses a work without text", async () => {
      await prisma.scene.updateMany({
        where: { projectId },
        data: { content: "" },
      });

      const res = await download().expect(422);

      expect(refusal(res)).toEqual({
        statusCode: 422,
        error: "manuscript_empty",
        message:
          "There is no text to download yet. Write a scene's text, or choose other episodes.",
      });
    });

    it("asks for fewer parts when there is too much text, or too many pictures", async () => {
      await setText("a".repeat(MAX_MANUSCRIPT_CHARACTERS));
      const long = await download().expect(422);
      await setText(
        Array.from(
          { length: MAX_MANUSCRIPT_PICTURES + 1 },
          (_, i) => `![](image:p${i})`,
        ).join(" "),
      );
      const illustrated = await download().expect(422);

      expect(refusal(long)).toEqual({
        statusCode: 422,
        error: "manuscript_too_large",
        message:
          "There is too much text for one file. Choose fewer episodes and download them in turn.",
      });
      expect(refusal(illustrated)).toMatchObject({
        error: "manuscript_too_large",
        message: expect.stringContaining("too many pictures"),
      });
    });

    it("has a daily limit of its own", async () => {
      await app
        .get(SharedRedis)
        .zadd(
          `export:archive-starts:manuscript:${projectId}`,
          ...Array.from({ length: MAX_ARCHIVE_STARTS.manuscript }, (_, i) => [
            Date.now() - 1000,
            `start-${i}`,
          ]).flat(),
        );

      const refused = await download().expect(429);

      expect(refusal(refused).error).toBe("download_limit_used");
      await world
        .as(owner, "get", "/v1/projects/saltmere/export/game-data")
        .expect(200);
    });
  });

  describe("a running download", () => {
    /** A client that takes the headers and then reads nothing. */
    function stalledResponse() {
      const res = Object.assign(new EventEmitter(), {
        destroyed: false,
        headersSent: false,
        setHeader: () => res,
        setTimeout: () => res,
        status: () => res,
        write: () => {
          res.headersSent = true;
          return false;
        },
        end: vi.fn(() => res),
        destroy: () => {
          if (res.destroyed) return;
          res.destroyed = true;
          res.emit("close");
        },
      });
      return res;
    }

    async function start(limitMs?: number) {
      const { id, email } = await prisma.user.findUniqueOrThrow({
        where: { id: owner.userId },
      });
      const viewer = await app
        .get(WorldAccessService)
        .resolve(
          "saltmere",
          principalFromUser({ id, email } as Parameters<
            typeof principalFromUser
          >[0]),
          "author",
        );
      const res = stalledResponse();
      const done = app
        .get(ProjectExportService)
        .writeManuscript(
          projectId,
          asked() as ManuscriptDownload,
          { caller: id, reader: await viewer.visibility(), limitMs },
          res as unknown as ExpressResponse,
        );
      return { res, done };
    }

    it("leaves a backup of the same world free to run", async () => {
      const { res, done } = await start();
      try {
        await vi.waitFor(() => expect(res.headersSent).toBe(true), 20_000);

        await world
          .as(owner, "get", "/v1/projects/saltmere/export")
          .expect(200);
        expect(refusal(await download().expect(429)).error).toBe(
          "export_running",
        );
      } finally {
        res.destroy();
        await done;
      }
      expect(res.end).not.toHaveBeenCalled();
      await download().expect(200);
    }, 40_000);

    it("ends as an error before anything is sent when it takes too long", async () => {
      const { res, done } = await start(1);

      await expect(done).rejects.toMatchObject({
        status: 422,
        response: { error: "manuscript_too_large" },
      });
      expect(res.headersSent).toBe(false);
      await download().expect(200);
    });

    it("never starts when the client left while it waited for its turn", async () => {
      const { res, done } = await start();
      res.destroy();

      await expect(done).resolves.toBeUndefined();
      expect(res.headersSent).toBe(false);
      expect(workers).toEqual([]);
      expect(
        await app
          .get(SharedRedis)
          .zcard(`export:archive-starts:manuscript:${projectId}`),
      ).toBe(0);
    });

    it("stops the work when the client leaves while the file is made", async () => {
      await setText("The *tide* went out. ".repeat(100_000));
      const { res, done } = await start();
      await vi.waitFor(() => expect(workers).toHaveLength(1), 20_000);
      const { worker, online, exit } = workers[0]!;
      const finished = vi.fn();
      worker.on("message", finished);
      await online;
      res.destroy();

      await expect(done).resolves.toBeUndefined();
      // The code of a thread that was stopped; one that finishes has 0.
      expect(await exit).toEqual([1]);
      expect(finished).not.toHaveBeenCalled();
      expect(res.headersSent).toBe(false);
      await setText("Short.");
      await download().expect(200);
    }, 40_000);

    it("answers with an error, not part of a file, when storage fails", async () => {
      await addImage("mine");
      await setText("![Mine](image:mine)");
      vi.spyOn(storage, "get").mockRejectedValue(new Error("storage is down"));

      const res = await download().expect(500);

      expect(res.headers["content-disposition"]).toBeUndefined();
      expect(refusal(res).message).toBe("Internal server error");
    });
  });
});
