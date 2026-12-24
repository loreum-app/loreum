import { z } from "zod";
import { Visibility } from "../../world-access/visibility";
import { BadRequestException } from "@nestjs/common";
import { LoreService } from "../../lore/lore.service";
import { LoreCategoriesService } from "../../lore/lore-categories.service";
import { CATEGORY_NAME_MAX } from "../../lore/dto/lore-category.dto";
import { PROSE_MAX } from "../../common/prose-limits";
import { INFOBOX_LIMITS } from "../../lore/dto/lore-infobox-field.dto";
import { CreateLoreArticleDto } from "../../lore/dto/create-lore-article.dto";
import { UpdateLoreArticleDto } from "../../lore/dto/update-lore-article.dto";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import {
  ToolRegistrar,
  slugArg,
  textResult,
  referenceSafeName,
  secretArg,
  expectedTexts,
  sectionsArg,
  shownTextsArg,
} from "../tool-utils";

function shapeArticle<
  T extends {
    entities?: {
      entity: { id: string; name: string; slug: string; type: string };
    }[];
    loreArticleTags?: { tag: { name: string } }[];
    parentArticle?: { id: string; title: string; slug: string } | null;
    childArticles?: { id: string; title: string; slug: string }[];
  },
>(a: T) {
  const { entities, loreArticleTags, parentArticle, childArticles, ...rest } =
    a;
  return {
    ...rest,
    entities: entities?.map((e) => e.entity) ?? [],
    tags: loreArticleTags?.map((t) => t.tag.name) ?? [],
    parentArticle: parentArticle ?? null,
    childArticles: childArticles ?? [],
  };
}

const infoboxArg = z
  .array(
    z.object({
      label: z.string().min(1).max(INFOBOX_LIMITS.label),
      value: z.string().min(1).max(INFOBOX_LIMITS.value),
    }),
  )
  .max(INFOBOX_LIMITS.fields)
  .describe(
    'Infobox facts shown beside the article, e.g. [{label: "Founded", value: "Year 412"}]. Replaces the whole list; [] removes it.',
  );

const categoryHint =
  "Category name, matched ignoring case. An unknown name creates the category; list_lore_categories shows the existing ones.";

export function registerLoreTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  lore: LoreService,
  categories: LoreCategoriesService,
) {
  /** A category's id from its name, ignoring case. */
  const categoryIdByName = async (name: string) => {
    const all = await categories.list(ctx.projectId, Visibility.all());
    const key = name.trim().toLowerCase();
    const found = all.find((c) => c.name.toLowerCase() === key);
    if (!found) {
      throw new BadRequestException(
        `No lore category is called "${name}". Existing categories: ${all.map((c) => `"${c.name}"`).join(", ") || "none"}.`,
      );
    }
    return { found, all };
  };

  reg.tool(
    "list_lore_categories",
    {
      title: "List lore categories",
      description:
        "The categories that organize lore articles, in the order the lore index shows them, with how many articles each holds.",
      access: "read",
      input: z.object({}),
    },
    async () => categories.list(ctx.projectId, await reg.visibility()),
  );

  reg.operation(
    "create_lore_category",
    {
      description:
        "Create an empty lore category at the end of the lore index order. Names are unique ignoring case. Naming a new category when creating or updating an article also creates it.",
      input: z.object({
        name: z.string().min(1).max(CATEGORY_NAME_MAX),
      }),
    },
    async ({ name }) =>
      categories.create(ctx.projectId, name, auditContextFromMcp(ctx)),
  );

  reg.operation(
    "update_lore_category",
    {
      description:
        "Rename a lore category. Every article filed in it moves with it.",
      input: z.object({
        category: z.string().min(1).describe("Current category name"),
        name: z.string().min(1).max(CATEGORY_NAME_MAX).describe("New name"),
      }),
    },
    async ({ category, name }) => {
      const { found } = await categoryIdByName(category);
      return categories.rename(
        ctx.projectId,
        found.id,
        name,
        auditContextFromMcp(ctx),
      );
    },
  );

  reg.operation(
    "delete_lore_category",
    {
      description:
        "Delete a lore category. Its articles are kept and become uncategorized. The delete is recorded in the world's history, and undo_change restores the category and files its articles in it again. Confirm with the user before deleting.",
      input: z.object({
        category: z
          .string()
          .min(1)
          .describe("Category name, matched ignoring case"),
      }),
    },
    async ({ category }) => {
      const { found } = await categoryIdByName(category);
      await categories.delete(
        ctx.projectId,
        found.id,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted lore category "${found.name}".`);
    },
  );

  reg.operation(
    "reorder_lore_categories",
    {
      description:
        "Set the order of lore categories in the lore index. Pass every category name exactly once, in the new order.",
      input: z.object({
        categories: z
          .array(z.string().min(1))
          .min(1)
          .max(500)
          .describe("All category names, in the new order"),
      }),
    },
    async ({ categories: names }) => {
      const all = await categories.list(ctx.projectId, Visibility.all());
      const byName = new Map(all.map((c) => [c.name.toLowerCase(), c.id]));
      const unknown = names.filter((n) => !byName.has(n.trim().toLowerCase()));
      if (unknown.length) {
        throw new BadRequestException(
          `Unknown lore categories: ${unknown.map((n) => `"${n}"`).join(", ")}.`,
        );
      }
      return categories.reorder(
        ctx.projectId,
        names.map((n) => byName.get(n.trim().toLowerCase())!),
        auditContextFromMcp(ctx),
      );
    },
  );

  reg.tool(
    "list_lore_articles",
    {
      title: "List lore articles",
      description:
        "Lore articles are the world's encyclopedia: history, cultures, magic systems, religions, technology. Returns titles, slugs, categories, and parent articles (not the body). Filter by category name, title text, or linked entity.",
      access: "read",
      input: z.object({
        q: z.string().max(200).optional().describe("Title contains this text"),
        category: z.string().max(100).optional(),
        entitySlug: slugArg("entity")
          .optional()
          .describe("Only articles linked to this entity"),
      }),
    },
    async ({ q, category, entitySlug }) =>
      lore.findAllByProject(
        ctx.projectId,
        { q, category, entity: entitySlug },
        await reg.visibility(),
      ),
  );

  reg.tool(
    "get_lore_article",
    {
      title: "Get lore article",
      description:
        "Full markdown content of one lore article plus its category, infobox, parent chain (ancestors), sub-articles (childArticles), linked entities, tags, and the secret sections of its text (sections: id, field, body, and grantCount; the text has a marker line where each belongs).",
      access: "read",
      linkedFrom: "LoreArticle",
      input: z.object({ articleSlug: slugArg("lore article") }),
    },
    async ({ articleSlug }) =>
      shapeArticle(await lore.findBySlug(ctx.projectId, articleSlug)),
  );

  reg.operation(
    "create_lore_article",
    {
      description:
        "Write a new lore article (markdown). Open with a lead paragraph, then use ## and ### headings for sections; the article page builds its contents list from them. Link it to the entities it discusses via entitySlugs so it appears on their pages. Set parentArticleSlug to make it a sub-article of a broader article. Set timelineEventId or eraSlug when the article is about a moment or period of history, so the timeline lists it there.",
      references: "LoreArticle",
      input: z.object({
        title: referenceSafeName("title", 200),
        content: z
          .string()
          .min(1)
          .max(PROSE_MAX)
          .describe(
            `Article body in markdown, at most ${PROSE_MAX} characters`,
          ),
        sections: sectionsArg("content"),
        category: z
          .string()
          .max(CATEGORY_NAME_MAX)
          .optional()
          .describe(`e.g. History, Religion, Magic. ${categoryHint}`),
        entitySlugs: z
          .array(z.string())
          .max(100)
          .optional()
          .describe("Slugs of entities this article is about"),
        tags: z.array(z.string().min(1).max(50)).max(50).optional(),
        parentArticleSlug: z
          .string()
          .optional()
          .describe("Parent article slug for hierarchy"),
        timelineEventId: z
          .string()
          .optional()
          .describe(
            "Id of the timeline event the article is about; the timeline lists the article there",
          ),
        eraSlug: z
          .string()
          .optional()
          .describe(
            "Slug of the era the article is about; the timeline lists the article with the era",
          ),
        infobox: infoboxArg.optional(),
        secret: secretArg,
      }),
    },
    async (input) =>
      shapeArticle(
        await lore.create(
          ctx.projectId,
          input as CreateLoreArticleDto,
          auditContextFromMcp(ctx),
        ),
      ),
  );

  reg.operation(
    "update_lore_article",
    {
      description:
        "Partially update a lore article. Passing content replaces the whole body, so read it first with get_lore_article and send the complete new text. entitySlugs/tags replace the existing sets when provided.",
      references: "LoreArticle",
      input: z.object({
        articleSlug: slugArg("lore article"),
        title: z.string().min(1).max(200).optional(),
        content: z.string().min(1).max(PROSE_MAX).optional(),
        shownTexts: shownTextsArg("get_lore_article", ["content"]),
        sections: sectionsArg("content"),
        category: z
          .string()
          .max(CATEGORY_NAME_MAX)
          .nullable()
          .optional()
          .describe(
            `${categoryHint} null removes the article from its category.`,
          ),
        entitySlugs: z.array(z.string()).max(100).optional(),
        tags: z.array(z.string().min(1).max(50)).max(50).optional(),
        parentArticleSlug: z
          .string()
          .nullable()
          .optional()
          .describe("Parent article slug; null to unset"),
        timelineEventId: z
          .string()
          .nullable()
          .optional()
          .describe(
            "Id of the timeline event the article is about; null to unset",
          ),
        eraSlug: z
          .string()
          .nullable()
          .optional()
          .describe("Slug of the era the article is about; null to unset"),
        infobox: infoboxArg.optional(),
        secret: secretArg,
      }),
    },
    async ({ articleSlug, shownTexts, ...updates }) =>
      shapeArticle(
        await lore.update(
          ctx.projectId,
          articleSlug,
          {
            ...updates,
            ...expectedTexts(shownTexts),
          } as UpdateLoreArticleDto,
          auditContextFromMcp(ctx),
        ),
      ),
  );

  reg.operation(
    "delete_lore_article",
    {
      description:
        "Delete a lore article with its entity and tag links. Its sub-articles are kept and become top-level articles. The delete is recorded in the world's history, and undo_change restores the article with its links. Confirm with the user before deleting.",
      input: z.object({ articleSlug: slugArg("lore article") }),
    },
    async ({ articleSlug }) => {
      await lore.delete(ctx.projectId, articleSlug, auditContextFromMcp(ctx));
      return textResult(`Deleted lore article "${articleSlug}".`);
    },
  );
}
