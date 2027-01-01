"use client";

import Link from "next/link";
import type { LoreArticleSummary, LoreCategory } from "@loreum/types";
import {
  ArrowDown,
  ArrowUp,
  CornerDownRight,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import type { LoreTreeGroup, LoreTreeNode } from "@/lib/lore-tree";
import { cn } from "@/lib/utils";
import { WhenWritable } from "@/lib/project-context";

export type LoreGroup = LoreTreeGroup<LoreArticleSummary, LoreCategory>;
type LoreNode = LoreTreeNode<LoreArticleSummary>;

/** Anchor id of a category's group on the index page. */
export function groupAnchor(category: LoreCategory | null): string {
  return category ? `category-${category.id}` : "uncategorized";
}

const editedFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function flatten(
  nodes: LoreNode[],
  depth = 0,
): { node: LoreNode; depth: number }[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...flatten(node.children, depth + 1),
  ]);
}

const menuTrigger =
  "flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * One category of the lore index: a heading with its count and actions,
 * then ruled rows with sub-articles indented under their parents.
 */
export function LoreCategoryGroup({
  group,
  projectSlug,
  categories,
  position,
  onNewArticle,
  onRename,
  onMove,
  onDelete,
  onMoveArticle,
}: {
  group: LoreGroup;
  projectSlug: string;
  /** All categories in display order, for moving articles. */
  categories: LoreCategory[];
  /** Where the group's category sits in the order, for the move actions. */
  position: { first: boolean; last: boolean };
  onNewArticle: (category: LoreCategory | null) => void;
  onRename: (category: LoreCategory) => void;
  onMove: (category: LoreCategory, direction: -1 | 1) => void;
  onDelete: (category: LoreCategory) => void;
  onMoveArticle: (
    article: LoreArticleSummary,
    category: LoreCategory | null,
  ) => void;
}) {
  const { category } = group;
  const headingId = `${groupAnchor(category)}-heading`;
  const rows = flatten(group.nodes);

  return (
    <section
      id={groupAnchor(category)}
      aria-labelledby={headingId}
      className="scroll-mt-6"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2
          id={headingId}
          className="flex items-baseline gap-2 text-base font-semibold tracking-[-0.01em]"
        >
          {category?.name ?? "Uncategorized"}
          <span className="font-mono text-xs font-normal text-muted-foreground">
            {group.count}
          </span>
        </h2>
        <WhenWritable>
          <DropdownMenu>
            <DropdownMenuTrigger
              className={menuTrigger}
              aria-label={`Actions for ${category?.name ?? "uncategorized articles"}`}
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => onNewArticle(category)}>
                <Plus className="size-4" />
                New article here
              </DropdownMenuItem>
              {category && (
                <>
                  <DropdownMenuItem onClick={() => onRename(category)}>
                    <Pencil className="size-4" />
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={position.first}
                    onClick={() => onMove(category, -1)}
                  >
                    <ArrowUp className="size-4" />
                    Move up
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={position.last}
                    onClick={() => onMove(category, 1)}
                  >
                    <ArrowDown className="size-4" />
                    Move down
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => onDelete(category)}
                  >
                    <Trash2 className="size-4" />
                    Delete category
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </WhenWritable>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-5 text-sm text-muted-foreground">
          No articles in this category yet.
        </p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {rows.map(({ node, depth }) => (
            <LoreRow
              key={node.article.id}
              node={node}
              depth={depth}
              projectSlug={projectSlug}
              categories={categories}
              onMoveArticle={onMoveArticle}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function LoreRow({
  node,
  depth,
  projectSlug,
  categories,
  onMoveArticle,
}: {
  node: LoreNode;
  depth: number;
  projectSlug: string;
  categories: LoreCategory[];
  onMoveArticle: (
    article: LoreArticleSummary,
    category: LoreCategory | null,
  ) => void;
}) {
  const { article, parentElsewhere } = node;
  return (
    <li
      className="flex items-center gap-3 py-2.5 pr-2 transition-colors hover:bg-muted/50"
      style={{ paddingLeft: `${1 + depth * 1.5}rem` }}
    >
      {depth > 0 && (
        <CornerDownRight
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground/70"
        />
      )}
      <div className="min-w-0 flex-1">
        <Link
          href={`/projects/${projectSlug}/lore/${article.slug}`}
          className={cn(
            "block w-fit max-w-full truncate hover:underline hover:decoration-signal hover:underline-offset-4",
            depth === 0 ? "font-medium" : "text-sm",
          )}
        >
          {article.title}
        </Link>
        {parentElsewhere && (
          <p className="truncate text-xs text-muted-foreground">
            Sub-article of {parentElsewhere.title}
          </p>
        )}
      </div>
      {node.children.length > 0 && (
        <span className="hidden shrink-0 rounded-md border px-2 py-0.5 text-xs text-muted-foreground sm:inline">
          {node.children.length}{" "}
          {node.children.length === 1 ? "sub-article" : "sub-articles"}
        </span>
      )}
      <time
        dateTime={article.updatedAt}
        className="hidden shrink-0 font-mono text-xs text-muted-foreground md:inline"
        title="Last edited"
      >
        {editedFormat.format(new Date(article.updatedAt))}
      </time>
      <WhenWritable>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={menuTrigger}
            aria-label={`Move ${article.title} to another category`}
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Move to category</DropdownMenuLabel>
              {categories.map((category) => (
                <DropdownMenuItem
                  key={category.id}
                  disabled={category.id === article.categoryId}
                  onClick={() => onMoveArticle(article, category)}
                >
                  {category.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem
                disabled={article.categoryId === null}
                onClick={() => onMoveArticle(article, null)}
              >
                Uncategorized
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </WhenWritable>
    </li>
  );
}
