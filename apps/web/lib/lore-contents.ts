import { segments } from "@loreum/references";

/**
 * Splits a lore article's Markdown into a lead and headed sections, the way a
 * Wikipedia article reads: the text before the first heading is the lead, and
 * the headings make the contents list.
 *
 * Heading levels are normalized for a page whose title is the only h1: "#"
 * and "##" become sections (level 2), "###" subsections (level 3), and deeper
 * headings level 4, which the contents list leaves out. A leading "#" heading
 * that repeats the article title is dropped, since the page already shows it.
 *
 * Only ATX headings ("## Text") split the text. Lines inside fenced code
 * blocks never do.
 */

export interface ArticleHeading {
  /** Anchor id, unique within the article. */
  id: string;
  /** Plain text of the heading, with Markdown and reference syntax removed. */
  text: string;
  level: 2 | 3 | 4;
}

export interface ArticleSection {
  heading: ArticleHeading;
  /** Markdown between this heading and the next. */
  body: string;
}

export interface SplitArticle {
  /** Markdown before the first heading. */
  lead: string;
  sections: ArticleSection[];
  /** Section and subsection headings, in order, for the contents list. */
  contents: (ArticleHeading & { level: 2 | 3 })[];
}

const ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** A heading's words as a reader sees them. */
export function headingText(markdown: string): string {
  return segments(markdown)
    .map((segment) =>
      segment.kind === "reference"
        ? (segment.reference.label ?? segment.reference.target)
        : segment.text
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/(\*\*|__|\*|_|~~|`)/g, "")
            .replace(/\\([\\`*_{}[\]()#+\-.!])/g, "$1"),
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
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

export function splitArticle(markdown: string, title?: string): SplitArticle {
  const lines = markdown.split(/\r?\n/);
  const used = new Map<string, number>();
  const uniqueId = (text: string) => {
    const base = headingSlug(text);
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${seen + 1}`;
  };

  const leadLines: string[] = [];
  const sections: { heading: ArticleHeading; lines: string[] }[] = [];
  let fence: { char: string; length: number } | null = null;
  let titleDropped = false;

  for (const line of lines) {
    const target = sections.at(-1)?.lines ?? leadLines;

    const fenceMatch = FENCE.exec(line);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1]![0] === fence.char &&
        fenceMatch[1]!.length >= fence.length &&
        line.trim() === fenceMatch[1]
      ) {
        fence = null;
      }
      target.push(line);
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
      target.push(line);
      continue;
    }

    const heading = ATX_HEADING.exec(line);
    if (!heading) {
      target.push(line);
      continue;
    }

    const depth = heading[1]!.length;
    const text = headingText(heading[2] ?? "");
    const isFirstContent =
      !titleDropped &&
      sections.length === 0 &&
      leadLines.every((l) => !l.trim());
    if (
      depth === 1 &&
      isFirstContent &&
      title !== undefined &&
      text.toLowerCase() === headingText(title).toLowerCase()
    ) {
      titleDropped = true;
      continue;
    }
    if (!text) {
      target.push(line);
      continue;
    }

    const level: 2 | 3 | 4 = depth <= 2 ? 2 : depth === 3 ? 3 : 4;
    sections.push({
      heading: { id: uniqueId(text), text, level },
      lines: [],
    });
  }

  const finished = sections.map(({ heading, lines: body }) => ({
    heading,
    body: body.join("\n").trim(),
  }));
  return {
    lead: leadLines.join("\n").trim(),
    sections: finished,
    contents: finished
      .map((s) => s.heading)
      .filter(
        (h): h is ArticleHeading & { level: 2 | 3 } =>
          h.level === 2 || h.level === 3,
      ),
  };
}
