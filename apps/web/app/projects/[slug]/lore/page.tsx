"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouteParams } from "@/lib/use-route-params";
import { useWorldReadOnly } from "@/lib/project-context";
import type {
  LoreArticle,
  LoreArticleSummary,
  LoreCategory,
} from "@loreum/types";
import { FolderPlus, Plus, ScrollText, Search } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { CreateLoreArticleDialog } from "@/components/dialogs/create-lore-article-dialog";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { LoadFailure } from "@/components/load-failure";
import { ListHeader } from "@/components/workspace/entity-list";
import { buildLoreTree, filterLoreTree, type LoreSort } from "@/lib/lore-tree";
import { CategoryNameDialog } from "./_components/category-name-dialog";
import {
  groupAnchor,
  LoreCategoryGroup,
  type LoreGroup,
} from "./_components/lore-tree-list";

const SORT_LABEL: Record<LoreSort, string> = {
  title: "Title",
  recent: "Recently edited",
};

type CategoryDialog =
  { mode: "create" } | { mode: "rename"; category: LoreCategory };

export default function LorePage() {
  const params = useRouteParams<{ slug: string }>();
  const readOnly = useWorldReadOnly();
  const base = `/projects/${params.slug}`;
  const [articles, setArticles] = useState<LoreArticleSummary[]>([]);
  const [categories, setCategories] = useState<LoreCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<LoreSort>("title");

  const [newArticleCategory, setNewArticleCategory] = useState<
    string | null | undefined
  >(undefined);
  const [categoryDialog, setCategoryDialog] = useState<CategoryDialog | null>(
    null,
  );
  const [deleting, setDeleting] = useState<LoreCategory | null>(null);

  useEffect(() => {
    let stale = false;
    Promise.all([
      api<LoreArticleSummary[]>(`${base}/lore`),
      api<LoreCategory[]>(`${base}/lore-categories`),
    ])
      .then(([loadedArticles, loadedCategories]) => {
        if (stale) return;
        setArticles(loadedArticles);
        setCategories(loadedCategories);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load lore",
        );
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [base, attempt]);

  const reloadCategories = useCallback(
    () => api<LoreCategory[]>(`${base}/lore-categories`).then(setCategories),
    [base],
  );

  /** Runs a change, then refreshes; failures show above the index. */
  const run = async (change: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await change();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Couldn't save the change",
      );
    }
  };

  const tree = useMemo(
    () => buildLoreTree(articles, categories, sort),
    [articles, categories, sort],
  );
  const visible = useMemo(() => filterLoreTree(tree, query), [tree, query]);

  const moveCategory = (category: LoreCategory, direction: -1 | 1) =>
    run(async () => {
      const ids = categories.map((c) => c.id);
      const from = ids.indexOf(category.id);
      const to = from + direction;
      if (from < 0 || to < 0 || to >= ids.length) return;
      [ids[from], ids[to]] = [ids[to]!, ids[from]!];
      setCategories(
        await api<LoreCategory[]>(`${base}/lore-categories/order`, {
          method: "PUT",
          body: JSON.stringify({ categoryIds: ids }),
        }),
      );
    });

  const moveArticle = (
    article: LoreArticleSummary,
    category: LoreCategory | null,
  ) =>
    run(async () => {
      const updated = await api<LoreArticle>(`${base}/lore/${article.slug}`, {
        method: "PATCH",
        body: JSON.stringify({ category: category?.name ?? null }),
      });
      setArticles((prev) =>
        prev.map((a) =>
          a.id === updated.id
            ? {
                ...a,
                category: updated.category,
                categoryId: updated.categoryId,
                updatedAt: updated.updatedAt,
              }
            : a,
        ),
      );
      await reloadCategories();
    });

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <LoadFailure
        message={loadError}
        onRetry={() => {
          setLoading(true);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  const isEmpty = articles.length === 0 && categories.length === 0;
  const newArticleButton = (
    <Button onClick={() => setNewArticleCategory(null)}>
      <Plus />
      New article
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="World"
        title="Lore"
        description="Articles on the history, beliefs, institutions, and workings of your world."
        count={articles.length}
        actions={
          readOnly ? undefined : (
            <>
              <Button
                variant="outline"
                onClick={() => setCategoryDialog({ mode: "create" })}
              >
                <FolderPlus />
                New category
              </Button>
              {newArticleButton}
            </>
          )
        }
      />

      {actionError && (
        <p role="alert" className="mt-6 text-sm text-destructive">
          {actionError}
        </p>
      )}

      {isEmpty ? (
        <div className="mt-8 flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
          <ScrollText className="mb-4 size-10 text-muted-foreground" />
          <p className="mb-1 text-lg font-medium">No lore articles yet</p>
          {!readOnly && (
            <>
              <p className="mb-6 text-sm text-muted-foreground">
                Write articles to document your world&apos;s history, beliefs,
                and institutions.
              </p>
              {newArticleButton}
            </>
          )}
        </div>
      ) : (
        <div className="mt-8 grid gap-10 lg:grid-cols-[13rem_minmax(0,1fr)]">
          <CategoryNav groups={tree} />

          <div className="min-w-0">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative max-w-sm flex-1">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  aria-label="Filter articles"
                  placeholder="Filter articles"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-9"
                />
              </div>
              <div className="flex items-center gap-2 sm:ml-auto">
                <span
                  id="lore-sort-label"
                  className="text-sm text-muted-foreground"
                >
                  Sort by
                </span>
                <Select
                  value={sort}
                  onValueChange={(value) => value && setSort(value as LoreSort)}
                >
                  <SelectTrigger aria-labelledby="lore-sort-label">
                    <SelectValue>{SORT_LABEL[sort]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="title">{SORT_LABEL.title}</SelectItem>
                    <SelectItem value="recent">{SORT_LABEL.recent}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {visible.length === 0 ? (
              <p className="mt-8 text-sm text-muted-foreground">
                No articles match &ldquo;{query}&rdquo;.
              </p>
            ) : (
              <div className="mt-6 space-y-10">
                {visible.map((group) => {
                  const index = group.category
                    ? categories.findIndex((c) => c.id === group.category!.id)
                    : -1;
                  return (
                    <LoreCategoryGroup
                      key={groupAnchor(group.category)}
                      group={group}
                      projectSlug={params.slug}
                      categories={categories}
                      position={{
                        first: index === 0,
                        last: index === categories.length - 1,
                      }}
                      onNewArticle={(category) =>
                        setNewArticleCategory(category?.name ?? null)
                      }
                      onRename={(category) =>
                        setCategoryDialog({ mode: "rename", category })
                      }
                      onMove={moveCategory}
                      onDelete={setDeleting}
                      onMoveArticle={moveArticle}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <CreateLoreArticleDialog
        open={newArticleCategory !== undefined}
        onOpenChange={(open) => {
          if (!open) setNewArticleCategory(undefined);
        }}
        projectSlug={params.slug}
        categories={categories.map((c) => c.name)}
        defaultCategory={newArticleCategory}
        onCreated={(article) => {
          setArticles((prev) => [...prev, article]);
          setNewArticleCategory(undefined);
          void reloadCategories();
        }}
      />

      <CategoryNameDialog
        open={categoryDialog !== null}
        onOpenChange={(open) => {
          if (!open) setCategoryDialog(null);
        }}
        title={
          categoryDialog?.mode === "rename"
            ? `Rename ${categoryDialog.category.name}`
            : "New category"
        }
        description={
          categoryDialog?.mode === "rename"
            ? "Every article in the category moves with it."
            : "Categories group articles on the lore index. New categories go to the end of the list."
        }
        submitLabel={categoryDialog?.mode === "rename" ? "Rename" : "Create"}
        initialName={
          categoryDialog?.mode === "rename" ? categoryDialog.category.name : ""
        }
        onSubmit={async (name) => {
          if (categoryDialog?.mode === "rename") {
            await api(`${base}/lore-categories/${categoryDialog.category.id}`, {
              method: "PATCH",
              body: JSON.stringify({ name }),
            });
            const renamed = categoryDialog.category.id;
            setArticles((prev) =>
              prev.map((a) =>
                a.categoryId === renamed ? { ...a, category: name } : a,
              ),
            );
          } else {
            await api(`${base}/lore-categories`, {
              method: "POST",
              body: JSON.stringify({ name }),
            });
          }
          await reloadCategories();
        }}
      />

      <ConfirmDeleteDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Delete ${deleting?.name ?? "category"}?`}
        description={
          deleting && deleting.articleCount > 0
            ? `Its ${deleting.articleCount} ${deleting.articleCount === 1 ? "article stays and becomes" : "articles stay and become"} uncategorized. You can restore the category from the project history.`
            : "You can restore the category from the project history."
        }
        confirmLabel="Delete category"
        onConfirm={async () => {
          if (!deleting) return;
          await api(`${base}/lore-categories/${deleting.id}`, {
            method: "DELETE",
          });
          const removed = deleting.id;
          setArticles((prev) =>
            prev.map((a) =>
              a.categoryId === removed
                ? { ...a, category: null, categoryId: null }
                : a,
            ),
          );
          await reloadCategories();
        }}
      />
    </div>
  );
}

/** Desktop list of categories with counts, linking to each group. */
function CategoryNav({ groups }: { groups: LoreGroup[] }) {
  return (
    <nav aria-label="Lore categories" className="hidden lg:block">
      <div className="sticky top-6">
        <p className="eyebrow text-muted-foreground">Categories</p>
        <ul className="mt-2.5 space-y-0.5 border-l">
          {groups.map((group) => (
            <li key={groupAnchor(group.category)}>
              <a
                href={`#${groupAnchor(group.category)}`}
                className="-ml-px flex items-center gap-2 border-l border-transparent py-1.5 pl-3.5 text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
              >
                <span className="truncate">
                  {group.category?.name ?? "Uncategorized"}
                </span>
                <span className="ml-auto font-mono text-[11px] tabular-nums">
                  {group.count}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
