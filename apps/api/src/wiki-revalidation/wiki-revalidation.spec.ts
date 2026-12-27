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
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { WikiRevalidationService } from "./wiki-revalidation.service";

const REVALIDATE_URL = "http://localhost:3020/api/wiki-revalidate";

describe("Public wiki revalidation after writes (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let revalidation: WikiRevalidationService;
  let cookie: string;
  let csrf: string;
  /** The slugs the API asked the web app to refresh, in order. */
  let refreshed: string[];
  let webAnswers: () => Promise<Response>;

  beforeAll(async () => {
    process.env.WIKI_REVALIDATE_SECRET = "wiki-secret";
    ({ app, prisma, module } = await createTestApp());
    revalidation = module.get(WikiRevalidationService);
    revalidation.coalesceMs = 50;
  });

  afterAll(async () => {
    delete process.env.WIKI_REVALIDATE_SECRET;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    ({ cookie, csrfToken: csrf } = await createAuthenticatedUser(
      prisma,
      module,
    ));
    refreshed = [];
    webAnswers = async () => new Response(null, { status: 204 });
    const realFetch = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (String(url) !== REVALIDATE_URL) return realFetch(url, init);
        expect(init?.headers).toMatchObject({
          authorization: "Bearer wiki-secret",
        });
        refreshed.push(JSON.parse(String(init?.body)).slug);
        return webAnswers();
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function send(method: "post" | "patch" | "put", path: string, body: object) {
    return request(app.getHttpServer())
      [method](`/v1${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send(body);
  }

  async function createWorld(name: string, visibility: string) {
    const res = await send("post", "/projects", { name, visibility }).expect(
      201,
    );
    await revalidation.idle();
    refreshed = [];
    return res.body.slug as string;
  }

  function createCharacter(slug: string, name: string) {
    return send("post", `/projects/${slug}/entities`, {
      type: "CHARACTER",
      name,
    }).expect(201);
  }

  it("asks the web app once to refresh a public world after a burst of edits", async () => {
    const slug = await createWorld("Galaxy", "PUBLIC");

    revalidation.coalesceMs = 1000;
    try {
      await Promise.all([
        createCharacter(slug, "Leia"),
        createCharacter(slug, "Han"),
      ]);
      await revalidation.idle();
    } finally {
      revalidation.coalesceMs = 50;
    }

    expect(refreshed).toEqual([slug]);
  });

  describe("after automatic saves", () => {
    let slug: string;
    let projectId: string;

    beforeEach(async () => {
      slug = await createWorld("Galaxy", "PUBLIC");
      ({ id: projectId } = await prisma.project.findUniqueOrThrow({
        where: { slug },
        select: { id: true },
      }));
    });

    it("waits, and refreshes once when the text's room closes", async () => {
      revalidation.projectAutosaved(projectId);
      revalidation.projectAutosaved(projectId);
      expect(refreshed).toEqual([]);

      await revalidation.flush(projectId);

      expect(refreshed).toEqual([slug]);
    });

    it("refreshes as soon as usual when someone also makes an ordinary change", async () => {
      revalidation.projectAutosaved(projectId);
      revalidation.projectChanged(projectId);

      await revalidation.idle();

      expect(refreshed).toEqual([slug]);
    });

    it("refreshes during a session that goes on", async () => {
      revalidation.autosavedMs = 50;
      try {
        revalidation.projectAutosaved(projectId);
        await revalidation.idle();
      } finally {
        revalidation.autosavedMs = 30_000;
      }

      expect(refreshed).toEqual([slug]);
    });
  });

  it("leaves the web app alone for edits to a private world", async () => {
    const slug = await createWorld("Diary", "PRIVATE");

    await createCharacter(slug, "Leia");
    await revalidation.idle();

    expect(refreshed).toEqual([]);
  });

  it("refreshes a public world's pages when it is made private", async () => {
    const slug = await createWorld("Galaxy", "PUBLIC");

    await send("patch", `/projects/${slug}`, { visibility: "PRIVATE" }).expect(
      200,
    );
    await revalidation.idle();

    expect(refreshed).toEqual([slug]);
  });

  it("refreshes both the old and the new address of a renamed public world", async () => {
    const slug = await createWorld("Galaxy", "PUBLIC");

    const res = await send("patch", `/projects/${slug}`, {
      name: "Far Galaxy",
    }).expect(200);
    await revalidation.idle();

    expect(refreshed.sort()).toEqual([res.body.slug, slug].sort());
  });

  it("refreshes a public world after a theme change, which writes no history", async () => {
    const slug = await createWorld("Galaxy", "PUBLIC");

    await send("patch", `/projects/${slug}`, { theme: "fantasy" }).expect(200);
    await revalidation.idle();

    expect(refreshed).toEqual([slug]);
  });

  it("saves an edit even when the web app can't be reached", async () => {
    const slug = await createWorld("Galaxy", "PUBLIC");
    webAnswers = () => Promise.reject(new Error("connect ECONNREFUSED"));

    const res = await createCharacter(slug, "Leia");
    await revalidation.idle();

    expect(res.body.name).toBe("Leia");
    expect(refreshed).toEqual([slug]);
  });

  it("refreshes the old address when undo reverts a rename", async () => {
    const slug = await createWorld("Galaxy", "PUBLIC");
    const renamed = await send("patch", `/projects/${slug}`, {
      name: "Far Galaxy",
    }).expect(200);
    await revalidation.idle();
    refreshed = [];

    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: {
        projectId: renamed.body.id,
        targetModel: "Project",
        operation: "UPDATE",
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    await send(
      "post",
      `/projects/${renamed.body.slug}/history/${entry.id}/undo`,
      {},
    ).expect(200);
    await revalidation.idle();

    expect(refreshed.sort()).toEqual([renamed.body.slug, slug].sort());
  });

  it("refreshes a world's pages when undo takes it off the wiki", async () => {
    const slug = await createWorld("Galaxy", "PRIVATE");
    const made = await send("patch", `/projects/${slug}`, {
      visibility: "PUBLIC",
    }).expect(200);
    await revalidation.idle();
    refreshed = [];

    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: {
        projectId: made.body.id,
        targetModel: "Project",
        operation: "UPDATE",
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    await send("post", `/projects/${slug}/history/${entry.id}/undo`, {}).expect(
      200,
    );
    await revalidation.idle();

    expect(refreshed).toEqual([slug]);
  });

  it("refreshes the public worlds that credit the owner's profile after a profile change", async () => {
    const credited = await createWorld("Galaxy", "PUBLIC");
    await createWorld("Uncredited", "PUBLIC");
    const hidden = await createWorld("Diary", "PRIVATE");
    for (const world of [credited, hidden]) {
      await send("put", `/projects/${world}/credit`, {
        kind: "PROFILE",
      }).expect(200);
    }
    await revalidation.idle();
    refreshed = [];

    await send("put", "/me/profile", {
      handle: "ada",
      displayName: "Ada Quill",
      bio: null,
      links: [],
      avatarStyle: "NONE",
      avatarImageId: null,
      published: true,
    }).expect(200);
    await revalidation.idle();

    expect(refreshed).toEqual([credited]);
  });

  it("refreshes a public world's pages when its story cutoff changes", async () => {
    const slug = await createWorld("Galaxy", "PUBLIC");

    await send("put", `/projects/${slug}/timeline-config`, {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);
    await revalidation.idle();

    expect(refreshed).toEqual([slug]);
  });
});
