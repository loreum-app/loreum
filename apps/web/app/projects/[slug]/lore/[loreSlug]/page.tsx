"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type {
  LoreArticle,
  LoreArticleSummary,
  LoreCategory,
  LoreInfoboxField,
} from "@loreum/types";
import { Boxes, Layers, Plus, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { appHrefForEntity, invalidateReferences } from "@/lib/references";
import { extractArticleOutline } from "@/lib/article-outline";
import { selfAndDescendants } from "@/lib/lore-tree";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { HistorySection } from "@/components/history-section";
import { LinkedFromSection } from "@/components/references/linked-from";
import { LoadFailure } from "@/components/load-failure";
import { SignalPanel } from "@/components/signal-panel";
import { WorkspaceSection } from "@/components/workspace/section";
import {
  OnThisPage,
  SectionSwitcher,
  usePageSections,
} from "@/components/page-sections";
import { CategoryPicker } from "@/components/lore/category-picker";
import { CreateLoreArticleDialog } from "@/components/dialogs/create-lore-article-dialog";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { ArticleHeader, type Crumb } from "./_components/article-header";
import {
  ARTICLE_BODY_ATTRIBUTE,
  ArticleBody,
} from "./_components/article-body";
import { InfoboxEditor, InfoboxRows } from "./_components/article-infobox";

interface EntityOption {
  id: string;
  name: string;
  slug: string;
  type: string;
}

const editedFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export default function LoreArticlePage() {
  const params = useParams<{ slug: string; loreSlug: string }>();
  const router = useRouter();
  const base = `/projects/${params.slug}`;

  const [article, setArticle] = useState<LoreArticle | null>(null);
  useBreadcrumbLabel(article?.title);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  // Bumped to refetch, e.g. after an undo from the history list.
  const [reloadKey, setReloadKey] = useState(0);
  // Bumped after a save so the history list shows the new entry.
  const [historyKey, setHistoryKey] = useState(0);

  const [allArticles, setAllArticles] = useState<LoreArticleSummary[]>([]);
  const [categories, setCategories] = useState<LoreCategory[]>([]);
  const [allEntities, setAllEntities] = useState<EntityOption[]>([]);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editParentSlug, setEditParentSlug] = useState("");
  const [editInfobox, setEditInfobox] = useState<LoreInfoboxField[]>([]);
  const [editEntitySlugs, setEditEntitySlugs] = useState<string[]>([]);
  const [creatingSubArticle, setCreatingSubArticle] = useState(false);
  const { openCreate, dialog: pickerCreateDialog } = usePickerCreate(
    params.slug,
  );

  useEffect(() => {
    let stale = false;
    api<LoreArticle>(`${base}/lore/${params.loreSlug}`)
      .then((loaded) => {
        if (stale) return;
        setArticle(loaded);
        setLoadError(null);
        setNotFound(false);
      })
      .catch((err: unknown) => {
        if (stale) return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setLoadError(
            err instanceof ApiError ? err.message : "Couldn't load article",
          );
        }
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [base, params.loreSlug, reloadKey]);

  // Options for the edit form: other articles (for the parent), categories,
  // and entities. A failure leaves the pickers empty; the page still works.
  useEffect(() => {
    if (!editing) return;
    let stale = false;
    Promise.all([
      api<LoreArticleSummary[]>(`${base}/lore`),
      api<LoreCategory[]>(`${base}/lore-categories`),
      api<EntityOption[]>(`${base}/entities`),
    ])
      .then(([articles, loadedCategories, entities]) => {
        if (stale) return;
        setAllArticles(articles);
        setCategories(loadedCategories);
        setAllEntities(entities);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? `Couldn't load the edit options: ${err.message}`
            : "Couldn't load the edit options",
        );
      });
    return () => {
      stale = true;
    };
  }, [base, editing]);

  // The contents list comes from the same heading step the body renders with;
  // the page scan only tracks which heading is in view.
  const outline = useMemo(
    () =>
      article
        ? extractArticleOutline(article.content, { title: article.title })
        : null,
    [article],
  );
  const { activeId } = usePageSections(`[${ARTICLE_BODY_ATTRIBUTE}]`);
  const sections = outline?.contents ?? [];

  const startEditing = () => {
    if (!article) return;
    setEditTitle(article.title);
    setEditContent(article.content);
    setEditCategory(article.category ?? "");
    setEditParentSlug(article.parentArticle?.slug ?? "");
    setEditInfobox(article.infobox);
    setEditEntitySlugs(
      (article.entities ?? []).flatMap((link) =>
        link.entity ? [link.entity.slug] : [],
      ),
    );
    setError(null);
    setEditing(true);
  };

  const handleSave = async () => {
    if (!article) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api<LoreArticle>(`${base}/lore/${article.slug}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editTitle.trim(),
          content: editContent.trim(),
          category: editCategory.trim() || null,
          parentArticleSlug: editParentSlug || null,
          infobox: editInfobox
            .map((f) => ({ label: f.label.trim(), value: f.value.trim() }))
            .filter((f) => f.label && f.value),
          entitySlugs: editEntitySlugs,
        }),
      });
      invalidateReferences(params.slug);
      setEditing(false);
      setHistoryKey((k) => k + 1);
      if (updated.slug !== params.loreSlug) {
        router.replace(`${base}/lore/${updated.slug}`);
      } else {
        // The PATCH response has no ancestor chain; reload for it.
        setReloadKey((k) => k + 1);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!article) return;
    // Errors propagate to the confirmation dialog, which shows them.
    await api(`${base}/lore/${article.slug}`, { method: "DELETE" });
    invalidateReferences(params.slug);
    router.push(`${base}/lore`);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (loadError && !article) {
    return (
      <LoadFailure
        message={loadError}
        onRetry={() => {
          setLoading(true);
          setReloadKey((k) => k + 1);
        }}
      />
    );
  }

  if (notFound || !article) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Article not found</p>
      </div>
    );
  }

  const trail: Crumb[] = [
    { label: "Lore", href: `${base}/lore` },
    ...(article.category
      ? [
          {
            label: article.category,
            href: `${base}/lore#category-${article.categoryId}`,
          },
        ]
      : []),
    ...(article.ancestors ?? []).map((ancestor) => ({
      label: ancestor.title,
      href: `${base}/lore/${ancestor.slug}`,
    })),
  ];

  const blockedParents = selfAndDescendants(article.id, allArticles);
  const parentOptions = allArticles
    .filter((a) => !blockedParents.has(a.id))
    .map((a) => ({
      value: a.slug,
      label: a.title,
      sublabel: a.category ?? undefined,
    }));
  const childArticles = article.childArticles ?? [];
  const linkedEntities = (article.entities ?? []).flatMap((link) =>
    link.entity ? [link.entity] : [],
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ArticleHeader
        trail={trail}
        title={article.title}
        editTitle={editTitle}
        onEditTitleChange={setEditTitle}
        editing={editing}
        saving={saving}
        onEdit={startEditing}
        onSave={handleSave}
        onCancel={() => {
          setEditing(false);
          setError(null);
        }}
        onDelete={handleDelete}
        hasSubArticles={childArticles.length > 0}
        error={error}
      />

      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <aside className="lg:col-start-2 lg:row-start-1">
          <div className="space-y-8 lg:sticky lg:top-6">
            <SignalPanel label="Infobox">
              {editing ? (
                <div className="space-y-4 p-4">
                  <div className="space-y-1">
                    <Label>Category</Label>
                    <CategoryPicker
                      categories={categories.map((c) => c.name)}
                      value={editCategory}
                      onValueChange={setEditCategory}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Sub-article of</Label>
                    <div className="flex items-center gap-1.5">
                      <Combobox
                        options={parentOptions}
                        value={editParentSlug}
                        onValueChange={setEditParentSlug}
                        placeholder="None (top level)"
                        searchPlaceholder="Search articles..."
                      />
                      {editParentSlug && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Clear parent article"
                          onClick={() => setEditParentSlug("")}
                        >
                          <X />
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label>Facts</Label>
                    <InfoboxEditor
                      fields={editInfobox}
                      onChange={setEditInfobox}
                    />
                  </div>
                </div>
              ) : (
                <InfoboxRows
                  projectSlug={params.slug}
                  fields={article.infobox}
                  extraRows={[
                    {
                      label: "Category",
                      value: article.category ?? "Uncategorized",
                    },
                    ...(article.parentArticle
                      ? [
                          {
                            label: "Sub-article of",
                            value: (
                              <Link
                                href={`${base}/lore/${article.parentArticle.slug}`}
                                className="underline decoration-signal/60 underline-offset-[3px]"
                              >
                                {article.parentArticle.title}
                              </Link>
                            ),
                          },
                        ]
                      : []),
                    {
                      label: "Last edited",
                      value: (
                        <time dateTime={article.updatedAt}>
                          {editedFormat.format(new Date(article.updatedAt))}
                        </time>
                      ),
                    },
                  ]}
                />
              )}
            </SignalPanel>
            {!editing && (
              <div className="hidden lg:block">
                <OnThisPage sections={sections} activeId={activeId} />
              </div>
            )}
          </div>
        </aside>

        <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1">
          {editing ? (
            <div className="space-y-2">
              <Label htmlFor="lore-content">Article</Label>
              <p className="text-sm text-muted-foreground">
                Open with a short summary. Each ## heading starts a section and
                each ### heading a subsection; the contents list is built from
                them.
              </p>
              <ReferenceTextarea
                projectSlug={params.slug}
                id="lore-content"
                value={editContent}
                onValueChange={setEditContent}
                className="min-h-[480px]"
              />
            </div>
          ) : (
            <div>
              {sections.length > 0 && (
                <div className="sticky top-0 z-10 -mx-4 mb-6 flex h-11 items-center gap-3 border-b bg-background/90 px-4 backdrop-blur sm:-mx-6 sm:px-6 lg:hidden">
                  <span className="eyebrow shrink-0 text-muted-foreground">
                    Contents
                  </span>
                  <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
                  <div className="min-w-0 flex-1">
                    <SectionSwitcher sections={sections} activeId={activeId} />
                  </div>
                </div>
              )}
              {article.content.trim() ? (
                <ArticleBody
                  projectSlug={params.slug}
                  title={article.title}
                  content={article.content}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  This article has no text yet. Use Edit to write it.
                </p>
              )}
            </div>
          )}

          <WorkspaceSection
            title="Sub-articles"
            icon={Layers}
            count={childArticles.length}
            action={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCreatingSubArticle(true)}
              >
                <Plus />
                New sub-article
              </Button>
            }
          >
            {childArticles.length > 0 ? (
              <ul className="divide-y rounded-xl border">
                {childArticles.map((child) => (
                  <li key={child.id}>
                    <Link
                      href={`${base}/lore/${child.slug}`}
                      className="block px-4 py-3 text-sm font-medium transition-colors hover:bg-muted/50"
                    >
                      {child.title}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No sub-articles. Break a long topic into sub-articles to keep
                each page focused.
              </p>
            )}
          </WorkspaceSection>

          <WorkspaceSection
            title="Related entities"
            icon={Boxes}
            count={editing ? editEntitySlugs.length : linkedEntities.length}
          >
            {editing ? (
              <RelatedEntitiesEditor
                allEntities={allEntities}
                selected={editEntitySlugs}
                onChange={setEditEntitySlugs}
                onCreate={(name) =>
                  openCreate({
                    kind: "entity",
                    name,
                    onCreated: (entity) => {
                      setAllEntities((prev) => [...prev, entity]);
                      setEditEntitySlugs((prev) => [...prev, entity.slug]);
                    },
                  })
                }
              />
            ) : linkedEntities.length > 0 ? (
              <ul className="flex flex-wrap gap-1.5">
                {linkedEntities.map((entity) => (
                  <li key={entity.id}>
                    <Link
                      href={appHrefForEntity(params.slug, entity)}
                      className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors hover:bg-muted/50"
                    >
                      {entity.name}
                      <span className="text-xs capitalize text-muted-foreground">
                        {entity.type.toLowerCase()}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No related entities. Use Edit to connect the characters, places,
                and organizations this article is about.
              </p>
            )}
          </WorkspaceSection>

          {(article.loreArticleTags?.length ?? 0) > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {article.loreArticleTags!.map(({ tag }) => (
                <li
                  key={tag.id}
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs"
                >
                  {tag.color && (
                    <span
                      aria-hidden
                      className="size-2 rounded-full"
                      style={{ backgroundColor: tag.color }}
                    />
                  )}
                  {tag.name}
                </li>
              ))}
            </ul>
          )}

          <LinkedFromSection
            projectSlug={params.slug}
            targetModel="LoreArticle"
            targetId={article.id}
            reloadKey={historyKey}
          />
          <HistorySection
            projectSlug={params.slug}
            targetModel="LoreArticle"
            targetId={article.id}
            reloadKey={historyKey}
            onUndone={() => setReloadKey((k) => k + 1)}
          />
        </div>
      </div>

      <CreateLoreArticleDialog
        open={creatingSubArticle}
        onOpenChange={setCreatingSubArticle}
        projectSlug={params.slug}
        categories={categories.map((c) => c.name)}
        defaultCategory={article.category}
        parentArticle={{ slug: article.slug, title: article.title }}
        onCreated={(created) => {
          setCreatingSubArticle(false);
          router.push(`${base}/lore/${created.slug}`);
        }}
      />
      {pickerCreateDialog}
    </div>
  );
}

function RelatedEntitiesEditor({
  allEntities,
  selected,
  onChange,
  onCreate,
}: {
  allEntities: EntityOption[];
  selected: string[];
  onChange: (slugs: string[]) => void;
  /** Opens the create dialog for a new entity named by the search text. */
  onCreate: (name: string) => void;
}) {
  return (
    <div className="space-y-3">
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {selected.map((slug) => (
            <li
              key={slug}
              className="inline-flex items-center gap-1 rounded-md border py-0.5 pl-2.5 pr-1 text-sm"
            >
              {allEntities.find((e) => e.slug === slug)?.name ?? slug}
              <button
                type="button"
                aria-label={`Remove ${allEntities.find((e) => e.slug === slug)?.name ?? slug}`}
                className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                onClick={() => onChange(selected.filter((s) => s !== slug))}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Combobox
        options={allEntities
          .filter((e) => !selected.includes(e.slug))
          .map((e) => ({
            value: e.slug,
            label: e.name,
            sublabel: e.type.toLowerCase(),
          }))}
        value=""
        onValueChange={(slug) => {
          if (slug && !selected.includes(slug)) onChange([...selected, slug]);
        }}
        placeholder="Add an entity..."
        createLabel="New entity"
        onCreate={onCreate}
        searchPlaceholder="Search entities..."
        className="max-w-sm"
      />
    </div>
  );
}
