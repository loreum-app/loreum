"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import type { LoreArticle, LoreCategory } from "@loreum/types";
import { Layers, Plus } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useLivePage, useLoadBySlug } from "@/lib/live/live-page";
import { LiveRecordPage } from "@/components/live/live-record";
import { clearRecordDrafts } from "@/lib/drafts";
import { extractArticleOutline } from "@/lib/article-outline";
import { sectionsOf } from "@/lib/text-sections";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { Button } from "@loreum/ui/button";
import { HistorySection } from "@/components/history-section";
import { LinkedFromSection } from "@/components/references/linked-from";
import { UnlinkedNamesSection } from "@/components/references/unlinked/unlinked-names-section";
import { WorkspaceComments } from "@/components/comments/workspace-comments";
import { LoadFailure } from "@/components/load-failure";
import { WorkspaceSection } from "@/components/workspace/section";
import { sectionDraftKey } from "@/components/workspace/section-edit";
import { TagsSection } from "@/components/workspace/tags-section";
import {
  OnThisPage,
  SectionSwitcher,
  usePageSections,
} from "@/components/page-sections";
import { CreateLoreArticleDialog } from "@/components/dialogs/create-lore-article-dialog";
import { ArticleHeader, type Crumb } from "./_components/article-header";
import {
  ARTICLE_BODY_ATTRIBUTE,
  ArticleBody,
} from "./_components/article-body";
import {
  ArticleTextSection,
  InfoboxPanel,
  RelatedEntitiesSection,
} from "./_components/article-sections";

/** What the fields of an article's update are called in the article. */
const ARTICLE_NAMES: Record<string, string | null> = {
  parentArticleSlug: "parentArticle",
  timelineEventId: "timelineEvent",
  eraSlug: "era",
  entitySlugs: "entities",
  tags: "loreArticleTags",
  // Grants merge by recipient on the server.
  knowledge: null,
};

const editedFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export default function LoreArticlePage() {
  const params = useRouteParams<{ slug: string; loreSlug: string }>();
  const readOnly = useWorldReadOnly();
  const { project } = useProject();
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

  const [categories, setCategories] = useState<LoreCategory[]>([]);
  const [creatingSubArticle, setCreatingSubArticle] = useState(false);

  const loadArticle = useLoadBySlug<LoreArticle>(
    `${base}/lore`,
    params.loreSlug,
  );
  const live = useLivePage({
    ...(article && {
      page: { kind: "LoreArticle" as const, id: article.id },
      record: { model: "LoreArticle" as const, id: article.id },
    }),
    shown: article,
    load: loadArticle,
    show: (updated) => {
      setArticle(updated);
      setHistoryKey((k) => k + 1);
    },
    saved: article && { ...article },
    names: ARTICLE_NAMES,
  });

  useEffect(() => {
    let stale = false;
    loadArticle()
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
  }, [loadArticle, reloadKey]);

  // Category names for the infobox picker and the sub-article dialog. A
  // failure leaves the pickers without suggestions; typing a name still works.
  useEffect(() => {
    let stale = false;
    api<LoreCategory[]>(`${base}/lore-categories`)
      .then((loaded) => {
        if (!stale) setCategories(loaded);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [base]);

  // The contents list comes from the same heading step the body renders with;
  // the page scan only tracks which heading is in view.
  const outline = useMemo(
    () =>
      article
        ? extractArticleOutline(
            article.content,
            { title: article.title },
            sectionsOf(article),
          )
        : null,
    [article],
  );
  const { activeId } = usePageSections(`[${ARTICLE_BODY_ATTRIBUTE}]`);
  const sections = outline?.contents ?? [];

  /**
   * Saves one section's fields. Rejects on failure so the section shows the
   * error and keeps its form open.
   */
  const patch = async (body: Record<string, unknown>) => {
    if (!article) return;
    const updated = await live.save(body, (sent) =>
      api<LoreArticle>(`${base}/lore/${article.slug}`, {
        method: "PATCH",
        body: JSON.stringify(sent),
      }),
    );
    setHistoryKey((k) => k + 1);
    if (updated.slug !== article.slug) {
      router.replace(`${base}/lore/${updated.slug}`);
    } else {
      // The PATCH response has no ancestor chain; reload for it.
      setReloadKey((k) => k + 1);
    }
  };

  const handleDelete = async () => {
    if (!article) return;
    // Errors propagate to the confirmation dialog, which shows them.
    await api(`${base}/lore/${article.slug}`, { method: "DELETE" });
    clearRecordDrafts([article.id]);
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

  if (notFound || !article || live.hidden) {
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

  const childArticles = article.childArticles ?? [];
  const linkedEntities = (article.entities ?? []).flatMap((link) =>
    link.entity ? [link.entity] : [],
  );
  const draftKey = (section: string) =>
    sectionDraftKey(project.id, article.id, section);

  return (
    <LiveRecordPage live={live} model="LoreArticle" id={article.id}>
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <ArticleHeader
          projectSlug={params.slug}
          articleId={article.id}
          trail={trail}
          title={article.title}
          draftKey={draftKey("title")}
          secret={article.secret}
          onSave={(values) => patch(values)}
          onDelete={handleDelete}
          hasSubArticles={childArticles.length > 0}
        />

        <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <aside className="min-w-0 lg:col-start-2 lg:row-start-1">
            <div className="space-y-8">
              <InfoboxPanel
                projectSlug={params.slug}
                article={article}
                categories={categories.map((c) => c.name)}
                draftKey={draftKey("infobox")}
                onSave={(change) => patch({ ...change })}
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
                  ...(article.timelineEvent
                    ? [
                        {
                          label: "About the event",
                          value: (
                            <Link
                              href={`${base}/timeline`}
                              className="hover:underline"
                            >
                              {article.timelineEvent.name}
                            </Link>
                          ),
                        },
                      ]
                    : []),
                  ...(article.era
                    ? [
                        {
                          label: "About the era",
                          value: (
                            <Link
                              href={`${base}/timeline`}
                              className="hover:underline"
                            >
                              {article.era.name}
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
              <div className="hidden lg:block">
                <OnThisPage sections={sections} activeId={activeId} />
              </div>
            </div>
          </aside>

          <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1">
            <ArticleTextSection
              projectSlug={params.slug}
              content={article.content}
              text={{
                model: "LoreArticle",
                id: article.id,
                field: "content",
                recordName: article.title,
                reload: async () => {
                  setArticle(await loadArticle());
                  setHistoryKey((k) => k + 1);
                },
              }}
              draftKey={draftKey("content")}
              secretSections={sectionsOf(article)}
              onSave={(content, sections) => patch({ content, ...sections })}
            >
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
                  secretSections={sectionsOf(article)}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  This article has no text yet.
                </p>
              )}
            </ArticleTextSection>

            <WorkspaceSection
              title="Sub-articles"
              icon={Layers}
              count={childArticles.length}
              action={
                !readOnly && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setCreatingSubArticle(true)}
                  >
                    <Plus />
                    New sub-article
                  </Button>
                )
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
                  {readOnly
                    ? "No sub-articles."
                    : "No sub-articles. Break a long topic into sub-articles to keep each page focused."}
                </p>
              )}
            </WorkspaceSection>

            <RelatedEntitiesSection
              projectSlug={params.slug}
              entities={linkedEntities}
              draftKey={draftKey("entities")}
              onSave={(entitySlugs) => patch({ entitySlugs })}
            />

            <TagsSection
              projectSlug={params.slug}
              tags={(article.loreArticleTags ?? []).map(({ tag }) => tag)}
              draftKey={draftKey("tags")}
              onSave={(tags) => patch({ tags })}
            />

            <LinkedFromSection
              projectSlug={params.slug}
              targetModel="LoreArticle"
              targetId={article.id}
              reloadKey={historyKey}
            />
            <UnlinkedNamesSection
              projectSlug={params.slug}
              target={{
                model: "LoreArticle",
                id: article.id,
                name: article.title,
              }}
              onChanged={() => setReloadKey((k) => k + 1)}
            />
            <WorkspaceComments
              projectSlug={params.slug}
              targetModel="LoreArticle"
              targetId={article.id}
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
            // Another section of this article can still hold unsaved edits.
            confirmNavigation(() =>
              router.push(`${base}/lore/${created.slug}`),
            );
          }}
        />
      </div>
    </LiveRecordPage>
  );
}
