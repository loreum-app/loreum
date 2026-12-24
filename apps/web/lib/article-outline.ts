import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Heading, Nodes, Root } from "mdast";
import { segments } from "@loreum/references";
import {
  remarkReferences,
  REF_HREF,
  TOKEN,
  remarkSections,
  tokenize,
  tokenizeSections,
} from "@/components/references/reference-tokens";

/**
 * Article outline: the headings of a lore article's Markdown, with stable
 * anchor ids, and the lead before them. The renderer and the contents list
 * both get their headings from remarkArticleHeadings, run on the same parse,
 * so the ids a contents list links to are the ids on the page.
 *
 * Heading levels are normalized for a page whose title is its only h1: "#"
 * and "##" become sections (h2), "###" subsections (h3), and deeper headings
 * h4, which the contents list leaves out. A first "#" heading that repeats
 * the article title is dropped, since the page already shows the title.
 */

export interface ArticleHeadingOptions {
  /** The article title; a first "#" heading with this text is dropped. */
  title?: string;
}

export interface ArticleHeading {
  /** Anchor id, unique within the article. */
  id: string;
  /** Plain text of the heading; references show their label or target. */
  text: string;
  level: 2 | 3 | 4;
}

export interface ArticleOutline {
  /** Every heading, in document order. */
  headings: ArticleHeading[];
  /** Sections and subsections, for the contents list. */
  contents: (ArticleHeading & { level: 2 | 3 })[];
  /** Markdown before the first heading. */
  lead: string;
}

/** URL-safe anchor for a heading's text. */
export function headingSlug(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-");
  return slug || "section";
}

/** The words a reference shows without knowing what it resolves to. */
export function referenceWords(raw: string): string {
  return segments(raw)
    .map((s) =>
      s.kind === "reference"
        ? (s.reference.label ?? s.reference.target)
        : s.text,
    )
    .join("");
}

function plainText(node: Nodes): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value;
    case "image":
      return node.alt ?? "";
    case "link":
      if (node.url.startsWith(REF_HREF)) {
        return referenceWords(node.children.map(plainText).join(""));
      }
      return node.children.map(plainText).join("");
    default:
      return "children" in node
        ? (node.children as Nodes[]).map(plainText).join("")
        : "";
  }
}

function headingTextOf(node: Heading): string {
  return plainText(node).replace(/\s+/g, " ").trim();
}

/**
 * Remark step that drops a repeated title heading, normalizes heading levels,
 * and gives every heading a unique id (as hast `id`). Run it after the
 * reference step so a heading's references read as their words.
 */
export function remarkArticleHeadings(options: ArticleHeadingOptions = {}) {
  return () => (tree: Root) => {
    const first = tree.children[0];
    if (
      first?.type === "heading" &&
      first.depth === 1 &&
      options.title !== undefined &&
      headingTextOf(first).toLowerCase() ===
        referenceWords(options.title).trim().toLowerCase()
    ) {
      tree.children.shift();
    }

    const used = new Map<string, number>();
    const visit = (node: Nodes) => {
      if (node.type === "heading") {
        const text = headingTextOf(node);
        const base = headingSlug(text);
        const seen = used.get(base) ?? 0;
        used.set(base, seen + 1);
        const id = seen === 0 ? base : `${base}-${seen + 1}`;
        node.depth = node.depth <= 2 ? 2 : node.depth === 3 ? 3 : 4;
        node.data = {
          ...node.data,
          hProperties: { ...node.data?.hProperties, id },
        };
        return;
      }
      if ("children" in node) (node.children as Nodes[]).forEach(visit);
    };
    visit(tree);
  };
}

/**
 * The outline of an article's Markdown, from the same parse and heading step
 * the renderer uses with `outline`. Pass the secret sections the renderer
 * gets, so that both number repeated headings alike.
 */
export function extractArticleOutline(
  markdown: string,
  options: ArticleHeadingOptions = {},
  sections?: readonly { id: string; body: string }[],
): ArticleOutline {
  const { text, raw, bodies } = tokenizeSections(markdown, sections);
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkSections(sections ? bodies : null))
    .use(remarkReferences(raw))
    .use(remarkArticleHeadings(options));
  const parsed = processor.parse(text);
  const firstBlock = parsed.children[0];
  const tree = processor.runSync(parsed) as Root;
  // The heading step removes a repeated title heading from the tree.
  const titleDropped =
    firstBlock !== undefined && tree.children[0] !== firstBlock;

  const headings: ArticleHeading[] = [];
  const collect = (node: Nodes) => {
    if (node.type === "heading") {
      headings.push({
        id: String(node.data?.hProperties?.id),
        text: headingTextOf(node),
        level: node.depth as 2 | 3 | 4,
      });
      return;
    }
    if ("children" in node) (node.children as Nodes[]).forEach(collect);
  };
  collect(tree);

  // The lead runs from the start (or the end of a dropped title heading) to
  // the first remaining heading, sliced from the tokenized text with its
  // references put back.
  const start = titleDropped ? (firstBlock.position?.end.offset ?? 0) : 0;
  const firstHeading = tree.children.find((n) => n.type === "heading");
  const end = firstHeading?.position?.start.offset ?? text.length;
  const lead = text
    .slice(start, Math.max(start, end))
    .replace(TOKEN, (_, i: string) => raw[Number(i)] ?? "")
    .trim();

  return {
    headings,
    contents: headings.filter(
      (h): h is ArticleHeading & { level: 2 | 3 } =>
        h.level === 2 || h.level === 3,
    ),
    lead,
  };
}

/**
 * A Markdown text as one line of plain words, for page descriptions: link
 * text without its URL (inline or by reference), references as their words.
 */
export function markdownPlainText(markdown: string): string {
  const { text, raw } = tokenize(markdown);
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkReferences(raw));
  const tree = processor.runSync(processor.parse(text)) as Root;
  return tree.children
    .map((block) => plainText(block))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
