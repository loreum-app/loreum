/**
 * Builds the lore index: articles grouped by category, in the categories'
 * order, with sub-articles nested under their parent article.
 *
 * Category and parent are independent. A sub-article nests under its parent
 * only when both are filed in the same category; otherwise it is a top-level
 * entry of its own category and `parentElsewhere` names the parent, so the
 * index can say where it belongs.
 */

export interface LoreTreeArticle {
  id: string;
  title: string;
  slug: string;
  categoryId: string | null;
  parentArticleId: string | null;
  /** ISO timestamp of the last edit. */
  updatedAt: string;
}

export interface LoreTreeCategory {
  id: string;
  name: string;
}

export interface LoreTreeNode<A extends LoreTreeArticle = LoreTreeArticle> {
  article: A;
  children: LoreTreeNode<A>[];
  /** The parent article, when it is filed in a different category. */
  parentElsewhere: A | null;
}

export interface LoreTreeGroup<
  A extends LoreTreeArticle = LoreTreeArticle,
  C extends LoreTreeCategory = LoreTreeCategory,
> {
  /** Null for the articles filed in no category. */
  category: C | null;
  nodes: LoreTreeNode<A>[];
  /** Articles in the group at every depth. */
  count: number;
}

export type LoreSort = "title" | "recent";

function compareTitles(a: LoreTreeArticle, b: LoreTreeArticle) {
  return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
}

function comparer(sort: LoreSort) {
  if (sort === "title") return compareTitles;
  return (a: LoreTreeArticle, b: LoreTreeArticle) =>
    b.updatedAt.localeCompare(a.updatedAt) || compareTitles(a, b);
}

/**
 * Groups every article under its category. `categories` must be in display
 * order; every category gets a group, even an empty one, so the index can
 * manage it. Uncategorized articles form a last group, present only when
 * there are some. Siblings are sorted by `sort`.
 */
export function buildLoreTree<
  A extends LoreTreeArticle,
  C extends LoreTreeCategory,
>(articles: A[], categories: C[], sort: LoreSort): LoreTreeGroup<A, C>[] {
  const byId = new Map(articles.map((a) => [a.id, a]));
  const knownCategory = new Set(categories.map((c) => c.id));
  const groupKey = (a: A) =>
    a.categoryId && knownCategory.has(a.categoryId) ? a.categoryId : null;

  const nestedParent = (a: A): A | null => {
    const parent = a.parentArticleId ? byId.get(a.parentArticleId) : undefined;
    return parent && groupKey(parent) === groupKey(a) ? parent : null;
  };

  const childrenOf = new Map<string, A[]>();
  const roots: A[] = [];
  for (const article of articles) {
    const parent = nestedParent(article);
    if (parent) {
      childrenOf.set(parent.id, [
        ...(childrenOf.get(parent.id) ?? []),
        article,
      ]);
    } else {
      roots.push(article);
    }
  }

  const order = comparer(sort);
  const placed = new Set<string>();
  const toNode = (article: A): LoreTreeNode<A> => {
    placed.add(article.id);
    const children = (childrenOf.get(article.id) ?? [])
      .filter((child) => !placed.has(child.id))
      .sort(order)
      .map(toNode);
    const parent = article.parentArticleId
      ? (byId.get(article.parentArticleId) ?? null)
      : null;
    return {
      article,
      children,
      parentElsewhere: parent && !nestedParent(article) ? parent : null,
    };
  };

  const rootNodes = roots.sort(order).map(toNode);
  // Articles caught in a parent loop are never reached from a root; list
  // them at the top level rather than lose them.
  for (const article of [...articles].sort(order)) {
    if (!placed.has(article.id)) rootNodes.push(toNode(article));
  }

  const groups = new Map<string | null, LoreTreeNode<A>[]>();
  for (const node of rootNodes) {
    const key = groupKey(node.article);
    groups.set(key, [...(groups.get(key) ?? []), node]);
  }

  const result: LoreTreeGroup<A, C>[] = categories.map((category) => {
    const nodes = groups.get(category.id) ?? [];
    return { category, nodes, count: countNodes(nodes) };
  });
  const uncategorized = groups.get(null) ?? [];
  if (uncategorized.length) {
    result.push({
      category: null,
      nodes: uncategorized,
      count: countNodes(uncategorized),
    });
  }
  return result;
}

function countNodes(nodes: LoreTreeNode[]): number {
  return nodes.reduce((sum, node) => sum + 1 + countNodes(node.children), 0);
}

/**
 * Keeps the articles whose title contains `query` (ignoring case), with their
 * ancestors in the tree so each match keeps its place. Groups without a match
 * are dropped and counts become match counts. An empty query keeps everything.
 */
export function filterLoreTree<
  A extends LoreTreeArticle,
  C extends LoreTreeCategory,
>(groups: LoreTreeGroup<A, C>[], query: string): LoreTreeGroup<A, C>[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups;

  let matches = 0;
  const keep = (node: LoreTreeNode<A>): LoreTreeNode<A> | null => {
    const children = node.children
      .map(keep)
      .filter((child): child is LoreTreeNode<A> => child !== null);
    const hit = node.article.title.toLowerCase().includes(q);
    if (hit) matches += 1;
    return hit || children.length ? { ...node, children } : null;
  };

  return groups.flatMap((group) => {
    matches = 0;
    const nodes = group.nodes
      .map(keep)
      .filter((node): node is LoreTreeNode<A> => node !== null);
    return nodes.length ? [{ ...group, nodes, count: matches }] : [];
  });
}

/** Ids of an article and everything nested below it, none of which can be its parent. */
export function selfAndDescendants(
  articleId: string,
  articles: Pick<LoreTreeArticle, "id" | "parentArticleId">[],
): Set<string> {
  const blocked = new Set([articleId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const article of articles) {
      if (
        article.parentArticleId &&
        blocked.has(article.parentArticleId) &&
        !blocked.has(article.id)
      ) {
        blocked.add(article.id);
        grew = true;
      }
    }
  }
  return blocked;
}
