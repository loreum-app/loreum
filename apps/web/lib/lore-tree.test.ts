import { describe, it, expect } from "vitest";
import {
  buildLoreTree,
  filterLoreTree,
  selfAndDescendants,
  type LoreTreeArticle,
  type LoreTreeGroup,
} from "./lore-tree";

const history = { id: "c-history", name: "History" };
const religion = { id: "c-religion", name: "Religion" };

function article(
  id: string,
  title: string,
  extra: Partial<LoreTreeArticle> = {},
): LoreTreeArticle {
  return {
    id,
    title,
    slug: id,
    categoryId: null,
    parentArticleId: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

/** Titles by group, with nesting shown by indentation. */
function outline(groups: LoreTreeGroup[]) {
  const lines = (nodes: LoreTreeGroup["nodes"], depth: number): string[] =>
    nodes.flatMap((node) => [
      `${"  ".repeat(depth)}${node.article.title}${node.parentElsewhere ? ` (in ${node.parentElsewhere.title})` : ""}`,
      ...lines(node.children, depth + 1),
    ]);
  return groups.map((group) => ({
    category: group.category?.name ?? null,
    count: group.count,
    lines: lines(group.nodes, 0),
  }));
}

describe("building the lore index tree", () => {
  it("groups articles by category in category order, then uncategorized ones", () => {
    const tree = buildLoreTree(
      [
        article("rite", "The Ember Rite", { categoryId: religion.id }),
        article("misc", "Miscellany"),
        article("flood", "The Flood", { categoryId: history.id }),
      ],
      [religion, history],
      "title",
    );

    expect(outline(tree)).toEqual([
      { category: "Religion", count: 1, lines: ["The Ember Rite"] },
      { category: "History", count: 1, lines: ["The Flood"] },
      { category: null, count: 1, lines: ["Miscellany"] },
    ]);
  });

  it("nests sub-articles under a parent in the same category", () => {
    const tree = buildLoreTree(
      [
        article("wars", "The Tide-Wars", { categoryId: history.id }),
        article("siege", "The Siege", {
          categoryId: history.id,
          parentArticleId: "wars",
        }),
        article("raid", "The First Raid", {
          categoryId: history.id,
          parentArticleId: "siege",
        }),
      ],
      [history],
      "title",
    );

    expect(outline(tree)).toEqual([
      {
        category: "History",
        count: 3,
        lines: ["The Tide-Wars", "  The Siege", "    The First Raid"],
      },
    ]);
  });

  it("lists a sub-article filed in another category at the top of that category, naming its parent", () => {
    const tree = buildLoreTree(
      [
        article("wars", "The Tide-Wars", { categoryId: history.id }),
        article("prayers", "Salt Prayers", {
          categoryId: religion.id,
          parentArticleId: "wars",
        }),
      ],
      [history, religion],
      "title",
    );

    expect(outline(tree)).toEqual([
      { category: "History", count: 1, lines: ["The Tide-Wars"] },
      {
        category: "Religion",
        count: 1,
        lines: ["Salt Prayers (in The Tide-Wars)"],
      },
    ]);
  });

  it("keeps empty categories and omits the uncategorized group when nothing is uncategorized", () => {
    const tree = buildLoreTree(
      [article("flood", "The Flood", { categoryId: history.id })],
      [history, religion],
      "title",
    );

    expect(outline(tree)).toEqual([
      { category: "History", count: 1, lines: ["The Flood"] },
      { category: "Religion", count: 0, lines: [] },
    ]);
  });

  it("sorts siblings by most recent edit, breaking ties by title", () => {
    const tree = buildLoreTree(
      [
        article("a", "Alpha", { updatedAt: "2026-01-01T00:00:00.000Z" }),
        article("b", "Beta", { updatedAt: "2026-03-01T00:00:00.000Z" }),
        article("c", "Gamma", { updatedAt: "2026-01-01T00:00:00.000Z" }),
      ],
      [],
      "recent",
    );

    expect(outline(tree)[0]!.lines).toEqual(["Beta", "Alpha", "Gamma"]);
  });

  it("sorts titles ignoring case", () => {
    const tree = buildLoreTree(
      [article("b", "beta"), article("a", "Alpha"), article("c", "Gamma")],
      [],
      "title",
    );

    expect(outline(tree)[0]!.lines).toEqual(["Alpha", "beta", "Gamma"]);
  });

  it("files an article whose category is unknown with the uncategorized ones", () => {
    const tree = buildLoreTree(
      [article("x", "Stray", { categoryId: "deleted-category" })],
      [history],
      "title",
    );

    expect(outline(tree)).toEqual([
      { category: "History", count: 0, lines: [] },
      { category: null, count: 1, lines: ["Stray"] },
    ]);
  });

  it("still lists articles whose parents form a loop", () => {
    const tree = buildLoreTree(
      [
        article("a", "Alpha", { parentArticleId: "b" }),
        article("b", "Beta", { parentArticleId: "a" }),
      ],
      [],
      "title",
    );

    expect(outline(tree)).toEqual([
      { category: null, count: 2, lines: ["Alpha", "  Beta"] },
    ]);
  });
});

describe("filtering the lore index tree", () => {
  const tree = buildLoreTree(
    [
      article("wars", "The Tide-Wars", { categoryId: history.id }),
      article("siege", "The Siege of Saltmere", {
        categoryId: history.id,
        parentArticleId: "wars",
      }),
      article("rite", "The Ember Rite", { categoryId: religion.id }),
    ],
    [history, religion],
    "title",
  );

  it("keeps matching articles with their ancestors and counts only matches", () => {
    expect(outline(filterLoreTree(tree, "SALTMERE"))).toEqual([
      {
        category: "History",
        count: 1,
        lines: ["The Tide-Wars", "  The Siege of Saltmere"],
      },
    ]);
  });

  it("returns the whole tree for a blank query", () => {
    expect(filterLoreTree(tree, "   ")).toBe(tree);
  });

  it("returns no groups when nothing matches", () => {
    expect(filterLoreTree(tree, "dragons")).toEqual([]);
  });
});

describe("articles that cannot become a parent", () => {
  it("blocks the article itself and everything below it", () => {
    const articles = [
      { id: "a", parentArticleId: null },
      { id: "b", parentArticleId: "a" },
      { id: "c", parentArticleId: "b" },
      { id: "d", parentArticleId: null },
    ];

    expect(selfAndDescendants("a", articles)).toEqual(new Set(["a", "b", "c"]));
  });
});
