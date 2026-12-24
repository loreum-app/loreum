import { HiddenParts } from "../text/hidden-parts";
import { hidesByHeading, hidesByName } from "../text/hiding-words";
import { htmlToMarkdown, keepCode } from "../text/html-to-markdown";
import { isMark } from "../proposal";
import { nameKey } from "./names";

/** What the links and pictures of one note mean, given by the whole vault. */
export interface NoteLinks {
  /** What to write for [[target|label]], or for ![[target|label]]. */
  wiki: (target: string, label: string | null, embedded: boolean) => string;
  /** What to write for ![caption](source). */
  picture: (source: string, caption: string) => string;
  /** What to write for [label](address), or null to keep it. */
  link: (address: string, label: string) => string | null;
}

export interface NoteText {
  text: string;
  sections: { id: string; body: string }[];
  /** The parts under headings with these names, in the order they are given. */
  parts: string[];
  /** #tags in the text. */
  tags: string[];
  /** The names of HTML elements that were left out. */
  leftOut: string[];
}

/** Turns one note's Markdown into the Markdown that Loreum keeps. */
export function noteText(
  source: string,
  name: string,
  links: NoteLinks,
  partHeadings: readonly RegExp[],
): NoteText {
  const hidden = new HiddenParts();
  const code = keepCode(source);
  let text = code.text
    .replace(
      /(\\?)(!?)\[\[([^[\]\n|]*?)(?:\\?\|([^[\]\n]*))?\]\]/g,
      (
        whole,
        escaped: string,
        bang: string,
        target: string,
        label: string | undefined,
      ) =>
        escaped
          ? whole
          : links.wiki(target.trim(), label?.trim() || null, bang === "!"),
    )
    .replace(
      /(\\?)(!?)\[([^[\]\n]*)\]\((?:<([^<>\n]+)>|([^()\s]+(?:\([^()\s]*\)[^()\s]*)*))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)/g,
      (
        whole,
        escaped: string,
        bang: string,
        label: string,
        angled: string | undefined,
        bare: string | undefined,
      ) => {
        if (escaped) return whole;
        const address = angled ?? bare ?? "";
        // Written by links.wiki above.
        if (isMark(address)) return whole;
        return bang
          ? links.picture(address, label)
          : (links.link(address, label) ?? whole);
      },
    );

  // Obsidian's own comments.
  text = text.replace(/%%([\s\S]*?)%%/g, (_comment, words: string) =>
    hidden.hide(words),
  );
  text = callouts(text, hidden);

  const html = htmlToMarkdown(text, {
    comment: (words) => hidden.hide(words),
    picture: links.picture,
  });
  const { open, parts } = takeHeadings(html.text, name, hidden, partHeadings);
  const { rest, tags } = takeTags(open);
  const settled = hidden.settle(rest);
  // Parts can hold hidden words too. They follow the text, as sections do.
  const kept = parts.map((part) => {
    const own = hidden.settle(part);
    settled.sections.push(...own.sections);
    const markers = own.sections.map(
      ({ id }) => `<!-- loreum:section ${id} -->`,
    );
    settled.text = [settled.text, ...markers].filter(Boolean).join("\n\n");
    return markers.reduce(
      (words, marker) => words.replace(marker, ""),
      own.text,
    );
  });
  const finish = (words: string) =>
    code
      .restore(words)
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  return {
    text: finish(settled.text),
    sections: settled.sections.map(({ id, body }) => ({
      id,
      body: finish(body),
    })),
    parts: kept.map(finish),
    tags,
    leftOut: html.leftOut,
  };
}

/** Obsidian's boxes, "> [!type] Title". Secret ones are hidden, others are quotations. */
function callouts(text: string, hidden: HiddenParts): string {
  if (!text.includes("[!")) return text;
  const out: string[] = [];
  const lines = text.split("\n");
  for (let at = 0; at < lines.length; at += 1) {
    const start = /^ {0,3}>\s?\[!([^\]\n]+)\][+-]?\s*(.*)$/.exec(lines[at]!);
    if (!start) {
      out.push(lines[at]!);
      continue;
    }
    const title = start[2]!.trim();
    const body: string[] = [];
    while (/^ {0,3}>/.test(lines[at + 1] ?? "")) {
      at += 1;
      body.push(lines[at]!.replace(/^ {0,3}> ?/, ""));
    }
    if (hidesByName(start[1]!) || hidesByHeading(title)) {
      const words = [title && `**${title}**`, body.join("\n")];
      out.push("", hidden.hide(words.filter(Boolean).join("\n\n")), "");
    } else {
      if (title) out.push(`> **${title}**`, ">");
      out.push(...body.map((line) => `> ${line}`.trimEnd()));
    }
  }
  return out.join("\n");
}

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/;

/**
 * Hides what is under secret headings, takes out what is under the headings
 * in `partHeadings`, and drops a first heading that only repeats the name.
 */
function takeHeadings(
  text: string,
  name: string,
  hidden: HiddenParts,
  partHeadings: readonly RegExp[],
): { open: string; parts: string[] } {
  const open: string[] = [];
  const parts = partHeadings.map(() => [] as string[]);
  let into = open;
  let level = 0;
  let secret: string[] | null = null;
  let first = true;
  const endSecret = () => {
    if (secret) into.push("", hidden.hide(secret.join("\n")), "");
    secret = null;
  };
  let secretLevel = 0;
  for (const line of text.split("\n")) {
    const heading = HEADING.exec(line);
    if (heading) {
      const depth = heading[1]!.length;
      const words = heading[2]!;
      if (secret && depth <= secretLevel) endSecret();
      if (!secret && into !== open && depth <= level) into = open;
      if (!secret && hidesByHeading(words)) {
        secret = [line];
        secretLevel = depth;
        first = false;
        continue;
      }
      const part = partHeadings.findIndex((pattern) => pattern.test(words));
      if (!secret && into === open && part !== -1) {
        into = parts[part]!;
        level = depth;
        first = false;
        continue;
      }
      if (first && depth === 1 && nameKey(words) === nameKey(name)) {
        first = false;
        continue;
      }
    }
    if (line.trim()) first = false;
    (secret ?? into).push(line);
  }
  endSecret();
  return { open: open.join("\n"), parts: parts.map((part) => part.join("\n")) };
}

/** The #tags in the text. A line that holds nothing else is taken out. */
function takeTags(text: string): { rest: string; tags: string[] } {
  const tags = new Set<string>();
  const TAG = /(^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;
  const lines = text.split("\n").filter((line) => {
    for (const match of line.matchAll(TAG)) tags.add(match[2]!);
    return !line.includes("#") || line.replace(TAG, "").trim() !== "";
  });
  return { rest: lines.join("\n"), tags: [...tags] };
}
