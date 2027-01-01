import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

type Method = "get" | "post" | "patch" | "put" | "delete";

describe("Lore organization: categories, hierarchy, and infobox (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Lore World" });
    projectSlug = res.body.slug;
    projectId = res.body.id;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createArticle(title: string, extra: object = {}) {
    const res = await call("post", "/lore", {
      title,
      content: `${title} text.`,
      ...extra,
    }).expect(201);
    return res.body as { id: string; slug: string; category: string | null };
  }

  async function categories() {
    const res = await call("get", "/lore-categories").expect(200);
    return res.body as {
      id: string;
      name: string;
      sortOrder: number;
      articleCount: number;
    }[];
  }

  async function latestEntry(targetModel: string, targetId: string) {
    const res = await call(
      "get",
      `/history?targetModel=${targetModel}&targetId=${targetId}`,
    ).expect(200);
    return res.body.entries[0] as { id: string; operation: string };
  }

  describe("categories", () => {
    it("files an article under an existing category when the name differs only by case", async () => {
      await call("post", "/lore-categories", { name: "History" }).expect(201);

      const article = await createArticle("The Flood", {
        category: "  history ",
      });

      expect(article.category).toBe("History");
      expect(await categories()).toEqual([
        {
          id: expect.any(String),
          name: "History",
          sortOrder: 0,
          articleCount: 1,
        },
      ]);
    });

    it("creates a category at the end of the order the first time an article names it", async () => {
      await call("post", "/lore-categories", { name: "History" }).expect(201);

      await createArticle("The Ember Rite", { category: "Religion" });

      expect(
        (await categories()).map(({ name, sortOrder, articleCount }) => ({
          name,
          sortOrder,
          articleCount,
        })),
      ).toEqual([
        { name: "History", sortOrder: 0, articleCount: 0 },
        { name: "Religion", sortOrder: 1, articleCount: 1 },
      ]);
    });

    it("refuses a new category whose name matches an existing one ignoring case", async () => {
      await call("post", "/lore-categories", { name: "History" }).expect(201);

      const res = await call("post", "/lore-categories", {
        name: "HISTORY",
      }).expect(409);

      expect(res.body.message).toBe(
        'A lore category called "History" already exists.',
      );
    });

    it("accepts names that differ only where a search pattern has a wildcard", async () => {
      await call("post", "/lore-categories", { name: "Old-lore" }).expect(201);
      await call("post", "/lore-categories", { name: "Old_lore" }).expect(201);
      await call("post", "/lore-categories", { name: "50%" }).expect(201);
      expect((await categories()).map(({ name }) => name)).toEqual([
        "Old-lore",
        "Old_lore",
        "50%",
      ]);
    });

    it("shows a renamed category on every article filed in it", async () => {
      const created = await call("post", "/lore-categories", {
        name: "Histroy",
      }).expect(201);
      const article = await createArticle("The Flood", { category: "Histroy" });

      await call("patch", `/lore-categories/${created.body.id}`, {
        name: "History",
      }).expect(200);

      const res = await call("get", `/lore/${article.slug}`).expect(200);
      expect(res.body.category).toBe("History");
    });

    it("puts categories in the order given", async () => {
      const a = await call("post", "/lore-categories", { name: "A" });
      const b = await call("post", "/lore-categories", { name: "B" });
      const c = await call("post", "/lore-categories", { name: "C" });

      await call("put", "/lore-categories/order", {
        categoryIds: [c.body.id, a.body.id, b.body.id],
      }).expect(200);

      expect(
        (await categories()).map(({ name, sortOrder }) => [name, sortOrder]),
      ).toEqual([
        ["C", 0],
        ["A", 1],
        ["B", 2],
      ]);
    });

    it("refuses an order that leaves out a category, changing nothing", async () => {
      const a = await call("post", "/lore-categories", { name: "A" });
      await call("post", "/lore-categories", { name: "B" });

      await call("put", "/lore-categories/order", {
        categoryIds: [a.body.id],
      }).expect(409);

      expect((await categories()).map((c) => c.name)).toEqual(["A", "B"]);
    });

    it("leaves a deleted category's articles uncategorized, and undo files them back", async () => {
      const created = await call("post", "/lore-categories", {
        name: "History",
      });
      const article = await createArticle("The Flood", { category: "History" });

      await call("delete", `/lore-categories/${created.body.id}`).expect(204);
      const afterDelete = await call("get", `/lore/${article.slug}`).expect(
        200,
      );
      expect(afterDelete.body.category).toBeNull();

      const entry = await latestEntry("LoreCategory", created.body.id);
      expect(entry.operation).toBe("DELETE");
      await call("post", `/history/${entry.id}/undo`).expect(200);

      const restored = await call("get", `/lore/${article.slug}`).expect(200);
      expect(restored.body.category).toBe("History");
      expect((await categories()).map((c) => c.name)).toEqual(["History"]);
    });
  });

  describe("reordering categories", () => {
    async function createCategories(...names: string[]) {
      const ids: string[] = [];
      for (const name of names) {
        const res = await call("post", "/lore-categories", { name }).expect(
          201,
        );
        ids.push(res.body.id as string);
      }
      return ids;
    }

    async function orderEntries() {
      const res = await call(
        "get",
        `/history?targetModel=LoreCategoryOrder&targetId=${projectId}`,
      ).expect(200);
      return res.body.entries as {
        id: string;
        operation: string;
        beforeData: unknown;
        afterData: unknown;
      }[];
    }

    const names = async () => (await categories()).map((c) => c.name);

    it("records a reorder as one ledger entry for the whole order", async () => {
      const [a, b, c] = await createCategories("A", "B", "C");

      await call("put", "/lore-categories/order", {
        categoryIds: [c, b, a],
      }).expect(200);

      expect(await orderEntries()).toEqual([
        expect.objectContaining({
          operation: "UPDATE",
          beforeData: {
            name: "Lore category order",
            categories: ["A", "B", "C"],
          },
          afterData: {
            name: "Lore category order",
            categories: ["C", "B", "A"],
          },
        }),
      ]);
      const categoryUpdates = await call(
        "get",
        "/history?targetModel=LoreCategory",
      ).expect(200);
      expect(
        categoryUpdates.body.entries.map(
          (e: { operation: string }) => e.operation,
        ),
      ).toEqual(["CREATE", "CREATE", "CREATE"]);
    });

    it("restores the whole previous order with one undo", async () => {
      const [a, b, c, d] = await createCategories("A", "B", "C", "D");
      await call("put", "/lore-categories/order", {
        categoryIds: [d, c, a, b],
      }).expect(200);

      const [entry] = await orderEntries();
      await call("post", `/history/${entry!.id}/undo`).expect(200);

      expect(await names()).toEqual(["A", "B", "C", "D"]);
    });

    it("refuses to undo a reorder after a later reorder, keeping the later order", async () => {
      const [a, b, c] = await createCategories("A", "B", "C");
      await call("put", "/lore-categories/order", {
        categoryIds: [b, a, c],
      }).expect(200);
      await call("put", "/lore-categories/order", {
        categoryIds: [c, b, a],
      }).expect(200);

      const entries = await orderEntries();
      const first = entries[entries.length - 1]!;
      const res = await call("post", `/history/${first.id}/undo`).expect(409);

      expect(res.body.message).toBe(
        "This item was changed after this entry; undo the later change first.",
      );
      expect(await names()).toEqual(["C", "B", "A"]);
    });

    it("refuses to undo a reorder after a category was added", async () => {
      const [a, b] = await createCategories("A", "B");
      await call("put", "/lore-categories/order", {
        categoryIds: [b, a],
      }).expect(200);
      await createCategories("C");

      const [entry] = await orderEntries();
      const res = await call("post", `/history/${entry!.id}/undo`).expect(409);

      expect(res.body.message).toBe(
        "This reorder can't be undone: the order changed after it (items were moved, added, or removed). Undo the later change first.",
      );
      expect(await names()).toEqual(["B", "A", "C"]);
    });
  });

  describe("undoing category changes", () => {
    it("restores an earlier category name on undo of a rename", async () => {
      const created = await call("post", "/lore-categories", {
        name: "History",
      });
      await call("patch", `/lore-categories/${created.body.id}`, {
        name: "Annals",
      }).expect(200);

      const entry = await latestEntry("LoreCategory", created.body.id);
      await call("post", `/history/${entry.id}/undo`).expect(200);

      expect((await categories()).map((c) => c.name)).toEqual(["History"]);
    });

    it("refuses to undo a rename when another category now has that name in a different case", async () => {
      const created = await call("post", "/lore-categories", {
        name: "History",
      });
      await call("patch", `/lore-categories/${created.body.id}`, {
        name: "Annals",
      }).expect(200);
      await call("post", "/lore-categories", { name: "HISTORY" }).expect(201);

      const entry = await latestEntry("LoreCategory", created.body.id);
      const res = await call("post", `/history/${entry.id}/undo`).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: another lore category is already called "HISTORY". Rename it first.',
      );
      expect((await categories()).map((c) => c.name)).toEqual([
        "Annals",
        "HISTORY",
      ]);
    });

    it("refuses to undo a category deletion when its name is taken in a different case", async () => {
      const created = await call("post", "/lore-categories", {
        name: "History",
      });
      await call("delete", `/lore-categories/${created.body.id}`).expect(204);
      await call("post", "/lore-categories", { name: "history" }).expect(201);

      const entry = await latestEntry("LoreCategory", created.body.id);
      const res = await call("post", `/history/${entry.id}/undo`).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: another lore category is already called "history". Rename it first.',
      );
    });
  });

  describe("moving articles between categories", () => {
    it("moves an article to another category and undo moves it back", async () => {
      await call("post", "/lore-categories", { name: "History" });
      await call("post", "/lore-categories", { name: "Religion" });
      const article = await createArticle("The Ember Rite", {
        category: "History",
      });

      const moved = await call("patch", `/lore/${article.slug}`, {
        category: "Religion",
      }).expect(200);
      expect(moved.body.category).toBe("Religion");

      const entry = await latestEntry("LoreArticle", article.id);
      await call("post", `/history/${entry.id}/undo`).expect(200);

      const res = await call("get", `/lore/${article.slug}`).expect(200);
      expect(res.body.category).toBe("History");
      expect(
        (await categories()).map(({ name, articleCount }) => [
          name,
          articleCount,
        ]),
      ).toEqual([
        ["History", 1],
        ["Religion", 0],
      ]);
    });

    it("uncategorizes an article when the category is null", async () => {
      const article = await createArticle("The Flood", { category: "History" });

      const res = await call("patch", `/lore/${article.slug}`, {
        category: null,
      }).expect(200);

      expect(res.body.category).toBeNull();
      expect(res.body.categoryId).toBeNull();
    });

    it("filters the article list by category name ignoring case", async () => {
      await createArticle("The Flood", { category: "History" });
      await createArticle("The Ember Rite", { category: "Religion" });

      const res = await call("get", "/lore?category=history").expect(200);

      expect(res.body.map((a: { title: string }) => a.title)).toEqual([
        "The Flood",
      ]);
    });
  });

  describe("hierarchy", () => {
    it("refuses to make an article its own parent", async () => {
      const article = await createArticle("Religions");

      const res = await call("patch", `/lore/${article.slug}`, {
        parentArticleSlug: article.slug,
      }).expect(400);

      expect(res.body.message).toBe("An article cannot be its own parent");
    });

    it("refuses to place an article under one of its descendants", async () => {
      const top = await createArticle("Religions");
      const middle = await createArticle("The Ember Choir", {
        parentArticleSlug: top.slug,
      });
      const bottom = await createArticle("The Ember Rite", {
        parentArticleSlug: middle.slug,
      });

      const res = await call("patch", `/lore/${top.slug}`, {
        parentArticleSlug: bottom.slug,
      }).expect(400);

      expect(res.body.message).toBe("Circular hierarchy detected");
      const unchanged = await call("get", `/lore/${top.slug}`).expect(200);
      expect(unchanged.body.parentArticleId).toBeNull();
    });

    it("returns an article's parent chain from the top-level article down", async () => {
      const top = await createArticle("Religions");
      const middle = await createArticle("The Ember Choir", {
        parentArticleSlug: top.slug,
      });
      const bottom = await createArticle("The Ember Rite", {
        parentArticleSlug: middle.slug,
      });

      const res = await call("get", `/lore/${bottom.slug}`).expect(200);

      expect(res.body.ancestors).toEqual([
        { id: top.id, title: "Religions", slug: "religions" },
        { id: middle.id, title: "The Ember Choir", slug: "the-ember-choir" },
      ]);
    });

    it("files a sub-article in its own category, independently of its parent", async () => {
      const parent = await createArticle("The Tide-Wars", {
        category: "History",
      });

      const child = await createArticle("The Siege of Saltmere", {
        category: "Battles",
        parentArticleSlug: parent.slug,
      });

      expect(child.category).toBe("Battles");
      const res = await call("get", `/lore/${parent.slug}`).expect(200);
      expect(res.body.category).toBe("History");
      expect(res.body.childArticles).toEqual([
        {
          id: child.id,
          title: "The Siege of Saltmere",
          slug: "the-siege-of-saltmere",
        },
      ]);
    });
  });

  describe("infobox", () => {
    it("stores trimmed infobox fields in order and removes them with an empty list", async () => {
      const article = await createArticle("The Ember Choir", {
        infobox: [
          { label: " Founded ", value: "Year 412 " },
          { label: "Seat", value: "The caldera" },
        ],
      });

      const stored = await call("get", `/lore/${article.slug}`).expect(200);
      expect(stored.body.infobox).toEqual([
        { label: "Founded", value: "Year 412" },
        { label: "Seat", value: "The caldera" },
      ]);

      const cleared = await call("patch", `/lore/${article.slug}`, {
        infobox: [],
      }).expect(200);
      expect(cleared.body.infobox).toEqual([]);
    });

    it("rejects an infobox field without a label", async () => {
      await call("post", "/lore", {
        title: "The Ember Choir",
        content: "A choir.",
        infobox: [{ label: "", value: "Year 412" }],
      }).expect(400);
    });

    it("restores the earlier infobox on undo", async () => {
      const article = await createArticle("The Ember Choir", {
        infobox: [{ label: "Founded", value: "Year 412" }],
      });
      await call("patch", `/lore/${article.slug}`, {
        infobox: [{ label: "Founded", value: "Year 9" }],
      }).expect(200);

      const entry = await latestEntry("LoreArticle", article.id);
      await call("post", `/history/${entry.id}/undo`).expect(200);

      const res = await call("get", `/lore/${article.slug}`).expect(200);
      expect(res.body.infobox).toEqual([
        { label: "Founded", value: "Year 412" },
      ]);
    });
  });
});
