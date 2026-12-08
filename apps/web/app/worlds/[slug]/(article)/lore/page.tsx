import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type {
  WikiLoreCategory,
  WikiLoreListItem,
  WikiOverview,
} from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { buildLoreTree, type LoreTreeNode } from "@/lib/lore-tree";
import { WikiPageHeader, WikiSection } from "@/components/wiki/parts";
import { loreCategoryAnchor } from "@/components/wiki/lore";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return {};
  return {
    title: "Lore",
    description: `Lore articles in the ${world.name} wiki.`,
  };
}

type Node = LoreTreeNode<WikiLoreListItem>;

function flatten(nodes: Node[], depth = 0): { node: Node; depth: number }[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...flatten(node.children, depth + 1),
  ]);
}

export default async function LoreListPage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const [world, articles, categories] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiLoreListItem[]>(`/worlds/${slug}/lore`),
    wikiGet<WikiLoreCategory[]>(`/worlds/${slug}/lore-categories`),
  ]);
  if (!world || !articles || !categories) notFound();

  // Categories without articles have nothing to show readers.
  const groups = buildLoreTree(articles, categories, "title").filter(
    (group) => group.count > 0,
  );

  return (
    <>
      <WikiPageHeader
        trail={[
          { label: world.name, href: `/worlds/${slug}` },
          { label: "Lore" },
        ]}
        title="Lore"
        lede={`${articles.length} ${articles.length === 1 ? "article" : "articles"} about the history, beliefs, and institutions of ${world.name}.`}
      />
      {articles.length === 0 ? (
        <p className="py-10 text-muted-foreground">No lore articles yet.</p>
      ) : (
        groups.map((group) => (
          <WikiSection
            key={group.category?.id ?? "uncategorized"}
            id={loreCategoryAnchor(group.category?.name ?? null)}
            title={group.category?.name ?? "Uncategorized"}
            meta={`${group.count}`}
          >
            <ul className="divide-y">
              {flatten(group.nodes).map(({ node, depth }) => (
                <li
                  key={node.article.id}
                  style={{ paddingLeft: `${depth * 1.5}rem` }}
                >
                  <Link
                    href={`/worlds/${slug}/lore/${node.article.slug}`}
                    className="group block py-3.5"
                  >
                    <p
                      className={
                        depth === 0
                          ? "font-medium group-hover:underline group-hover:decoration-signal group-hover:underline-offset-4"
                          : "text-sm font-medium group-hover:underline group-hover:decoration-signal group-hover:underline-offset-4"
                      }
                    >
                      {depth > 0 && (
                        <span
                          aria-hidden
                          className="mr-2 text-muted-foreground"
                        >
                          ↳
                        </span>
                      )}
                      {node.article.title}
                    </p>
                    {node.parentElsewhere && (
                      <p className="text-xs text-muted-foreground">
                        Sub-article of {node.parentElsewhere.title}
                      </p>
                    )}
                    {node.article.excerpt && (
                      <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                        {node.article.excerpt}
                      </p>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </WikiSection>
        ))
      )}
    </>
  );
}
