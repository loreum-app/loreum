import { HiddenParts, withoutHiddenWords } from "../text/hidden-parts";
import { isOnlyMark, markOfHeading } from "../text/hiding-words";
import { htmlToMarkdown, keepCode } from "../text/html-to-markdown";
import { tidyLines } from "../text/lines";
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
  /** Headings and boxes that were hidden though they may not mean it. */
  unclear: string[];
}

/** Turns one note's Markdown into the Markdown that Loreum keeps. */
export function noteText(
  source: string,
  name: string,
  links: NoteLinks,
  partHeadings: readonly RegExp[],
): NoteText {
  const hidden = new HiddenParts();
  const unclear = new Set<string>();
  const hides = (what: string, words: string): boolean => {
    const mark = markOfHeading(words);
    // A box's kind, such as "spoiler", can't be the name of something.
    const isClear = what === "box" && isOnlyMark(words);
    if (mark === "unclear" && !isClear) {
      unclear.add(`The ${what} "${words.slice(0, 80)}"`);
    }
    return mark !== null;
  };
  const code = keepCode(source);
  let text = withReferences(code.text)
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
        if (bang) return links.picture(address, label);
        // Angle brackets would be read as HTML further on.
        const bracketless = angled
          ? `[${label}](${angled.replace(/[\s()]/g, (sign) => `%${sign.charCodeAt(0).toString(16)}`)})`
          : whole;
        return links.link(address, label) ?? bracketless;
      },
    );

  text = withoutHiddenWords(text, (words) => hidden.hide(words));
  text = callouts(containers(text, hidden, hides), hidden, hides);

  const html = htmlToMarkdown(text, {
    comment: (words) => hidden.hide(words),
    picture: links.picture,
  });
  if (html.isTooDeep) unclear.add(TOO_DEEP);
  const { open, parts } = takeHeadings(
    html.text,
    name,
    hidden,
    hides,
    partHeadings,
  );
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
  const finish = (words: string) => tidyLines(code.restore(words));
  return {
    text: finish(settled.text),
    sections: settled.sections.map(({ id, body }) => ({
      id,
      body: finish(body),
    })),
    parts: kept.map(finish),
    tags,
    leftOut: html.leftOut,
    unclear: [...unclear],
  };
}

const DEFINITION =
  /^ {0,3}\[([^[\]\n^][^[\]\n]*)\]:[ \t]*(?:<([^<>\n]+)>|([^\s<][^\s]*))[ \t]*(?:(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\))[ \t]*)?$/;

/**
 * Links and pictures whose address is given further on, "![Dock][1]" with
 * "[1]: dock.png", with the address in them, so that they are read as the
 * others are. Markdown compares the names without case.
 */
function withReferences(text: string): string {
  if (!text.includes("]:")) return text;
  const addresses = new Map<string, string>();
  const lines = text.split("\n").filter((line) => {
    const [, name, angled, bare] = DEFINITION.exec(line) ?? [];
    if (name === undefined) return true;
    const key = nameKey(name);
    if (!addresses.has(key)) addresses.set(key, (angled ?? bare)!);
    return false;
  });
  if (!addresses.size) return text;
  const used = new Set<string>();
  const written = lines
    .join("\n")
    .replace(
      /(\\?)(!?)\[([^[\]\n]+)\](?:\[([^[\]\n]*)\])?(?![[(:])/g,
      (whole, escaped: string, bang: string, label: string, name?: string) => {
        const key = nameKey(name || label);
        const address = addresses.get(key);
        if (escaped || address === undefined) return whole;
        used.add(key);
        return `${bang}[${label}](<${address.replace(/[<>]/g, encodeURIComponent)}>)`;
      },
    );
  // An address that nothing uses is still the author's text.
  const unused = [...addresses].filter(([key]) => !used.has(key));
  return [
    written,
    ...(unused.length ? [""] : []),
    ...unused.map(([key, address]) => `[${key}]: ${address}`),
  ].join("\n");
}

/** Named in a warning about hidden words. */
export const TOO_DEEP = "HTML that is nested too deep to read";

/**
 * Boxes between lines of colons, ":::spoiler" to ":::". The secret ones are
 * hidden, and one that never ends hides all that follows it.
 */
function containers(text: string, hidden: HiddenParts, hides: Hides): string {
  if (!text.includes(":::")) return text;
  const out: string[] = [];
  let secret: string[] | null = null;
  let depth = 0;
  for (const line of text.split("\n")) {
    const said = /^[ \t]*:{3,}(.*)$/.exec(line)?.[1]!.trim();
    if (!secret) {
      const [kind = "", ...title] = (said ?? "")
        .replace(/^[{.]+|\}$/g, "")
        .split(/[\s{[]+/);
      const words = withoutEnd(title.join(" "), "]}");
      if (said && [hides("box", kind), hides("box", words)].includes(true)) {
        secret = words ? [`**${words}**`, ""] : [];
        depth = 1;
      } else out.push(line);
      continue;
    }
    if (said !== undefined) depth += said ? 1 : -1;
    if (depth > 0) secret.push(line);
    else {
      out.push("", hidden.hide(secret.join("\n")), "");
      secret = null;
    }
  }
  if (secret) out.push("", hidden.hide(secret.join("\n")));
  return out.join("\n");
}

/** The words without any of these characters at their end. */
function withoutEnd(words: string, characters: string): string {
  let end = words.length;
  while (end > 0 && characters.includes(words[end - 1]!)) end -= 1;
  return words.slice(0, end);
}

type Hides = (what: string, words: string) => boolean;
/** Quotations nested deeper than this aren't opened to look for boxes. */
const MAX_QUOTES = 20;
/**
 * The most spaces that are written before each line of a quotation. A file can
 * hold one line with a million of them, and a million lines after it.
 */
const MAX_INDENT = 100;

/**
 * Obsidian's boxes, "> [!type] Title", also inside other boxes, quotations,
 * and lists. Secret ones are hidden, others become quotations.
 */
function callouts(
  text: string,
  hidden: HiddenParts,
  hides: Hides,
  depth = 0,
): string {
  if (!text.includes("[!")) return text;
  // Deeper than anyone writes: it can't be read, so it is hidden.
  if (depth > MAX_QUOTES) return hidden.hide(text);
  const out: string[] = [];
  const lines = text.split("\n");
  for (let at = 0; at < lines.length; at += 1) {
    const [, indent, bullet] =
      /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+)?>/.exec(lines[at]!) ?? [];
    if (indent === undefined) {
      out.push(lines[at]!);
      continue;
    }
    const quoted = [lines[at]!.slice(indent.length + (bullet ?? "").length)];
    while (/^[ \t]*>/.test(lines[at + 1] ?? "")) {
      at += 1;
      quoted.push(lines[at]!.trimStart());
    }
    const inner = quoted.map((line) => line.replace(/^> ?/, ""));
    const start = /^\s?\[!([^\]\n]+)\][+-]?(.*)$/.exec(inner[0]!);
    const title = start?.[2]!.trim() ?? "";
    // A box can be named by its type or by its title.
    const isHidden =
      start && [hides("box", start[1]!), hides("box", title)].includes(true);
    if (isHidden) {
      const words = [title && `**${title}**`, inner.slice(1).join("\n")];
      out.push(
        "",
        (bullet ?? "") + hidden.hide(words.filter(Boolean).join("\n\n")),
        "",
      );
      continue;
    }
    const body = callouts(
      (start ? inner.slice(1) : inner).join("\n"),
      hidden,
      hides,
      depth + 1,
    ).split("\n");
    const kept = [
      ...(title ? [`**${title}**`, ""] : []),
      ...(start && inner.length === 1 ? [] : body),
    ];
    for (const [index, line] of kept.entries()) {
      const before = index
        ? " ".repeat(Math.min((bullet ?? "").length, MAX_INDENT))
        : (bullet ?? "");
      out.push(`${indent.slice(0, MAX_INDENT)}${before}> ${line}`.trimEnd());
    }
  }
  return out.join("\n");
}

const HEADING = /^ {0,3}(#{1,6})\s+(\S.*)$/;
const UNDERLINE = /^ {0,3}(?:(=+)|-+)[ \t]*$/;
/** A line in bold is often used as a heading below all others. */
const BOLD_LINE = /^ {0,3}(?:\*\*([^*]+)\*\*|__([^_]+)__):?[ \t]*$/;

/** The heading that starts at this line, in any of the ways to write one. */
function headingAt(
  lines: readonly string[],
  at: number,
): { depth: number; words: string; written: string[] } | null {
  const line = lines[at]!;
  const marked = HEADING.exec(line);
  if (marked) {
    const words = marked[2]!.trimEnd();
    let end = words.length;
    while (words[end - 1] === "#") end -= 1;
    return {
      depth: marked[1]!.length,
      words: words.slice(0, end).trimEnd(),
      written: [line],
    };
  }
  const underline = UNDERLINE.exec(lines[at + 1] ?? "");
  if (underline && /^ {0,3}[^\s>|#-]/.test(line)) {
    return {
      depth: underline[1] ? 1 : 2,
      words: line.trim(),
      written: [line, lines[at + 1]!],
    };
  }
  const bold = BOLD_LINE.exec(line);
  const words = bold?.[1] ?? bold?.[2];
  return words === undefined ? null : { depth: 7, words, written: [line] };
}

/**
 * Hides what is under secret headings, takes out what is under the headings
 * in `partHeadings`, and drops a first heading that only repeats the name.
 */
function takeHeadings(
  text: string,
  name: string,
  hidden: HiddenParts,
  hides: Hides,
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
  const lines = text.split("\n");
  for (let at = 0; at < lines.length; at += 1) {
    const heading = headingAt(lines, at);
    if (!heading) {
      if (lines[at]!.trim()) first = false;
      (secret ?? into).push(lines[at]!);
      continue;
    }
    const { depth, words, written } = heading;
    at += written.length - 1;
    const isFirst = first;
    first = false;
    if (secret && depth <= secretLevel) endSecret();
    if (!secret && into !== open && depth <= level) into = open;
    if (!secret && hides("heading", words)) {
      secret = [...written];
      secretLevel = depth;
      continue;
    }
    const part = partHeadings.findIndex((pattern) => pattern.test(words));
    if (!secret && into === open && part !== -1) {
      into = parts[part]!;
      level = depth;
      continue;
    }
    if (isFirst && depth === 1 && nameKey(words) === nameKey(name)) continue;
    (secret ?? into).push(...written);
  }
  endSecret();
  return { open: open.join("\n"), parts: parts.map((part) => part.join("\n")) };
}

/** The #tags in the text. A line that holds nothing else is taken out. */
function takeTags(text: string): { rest: string; tags: string[] } {
  const tags = new Set<string>();
  const lines = text.split("\n").filter((line) => {
    if (!line.includes("#")) return true;
    const rest = line.replace(
      /(^|\s)#([\p{L}\p{N}_/-]+)/gu,
      (whole, _before, tag: string) => {
        // "#1" is a number and not a tag.
        if (!/[^\p{N}]/u.test(tag)) return whole;
        tags.add(tag);
        return "";
      },
    );
    return rest.trim() !== "";
  });
  return { rest: lines.join("\n"), tags: [...tags] };
}
