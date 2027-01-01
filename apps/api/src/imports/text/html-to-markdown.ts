import { Parser } from "htmlparser2";
import { markOfName } from "./hiding-words";
import { oneLine, tidyLines } from "./lines";

export interface HtmlOptions {
  /** Takes what a comment or a spoiler holds and returns what to write in its place. */
  comment: (text: string) => string;
  /** Returns what to write for a picture. */
  picture: (source: string, caption: string) => string;
}

export interface CleanText {
  text: string;
  /** The names of the elements that were left out with what they held. */
  leftOut: string[];
  /** All of it was hidden, because its elements are nested too deep to read. */
  isTooDeep: boolean;
}

/** Left out with everything in them. */
const LEFT_OUT = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "template",
  "svg",
  "math",
  "form",
]);
const BLOCKS = new Set([
  "address",
  "article",
  "aside",
  "center",
  "div",
  "dd",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "header",
  "main",
  "nav",
  "p",
  "section",
]);
/** Only their words are kept. */
const PLAIN = new Set([
  "abbr",
  "big",
  "body",
  "cite",
  "colgroup",
  "col",
  "font",
  "head",
  "html",
  "ins",
  "kbd",
  "label",
  "mark",
  "meta",
  "q",
  "rp",
  "rt",
  "ruby",
  "samp",
  "small",
  "span",
  "sub",
  "sup",
  "tbody",
  "tfoot",
  "thead",
  "time",
  "u",
  "var",
  "wbr",
]);
const EMPHASIS: Record<string, string> = {
  b: "**",
  strong: "**",
  i: "*",
  em: "*",
  s: "~~",
  del: "~~",
  strike: "~~",
};
const FRAMED = new Set([
  ...Object.keys(EMPHASIS),
  "a",
  "blockquote",
  "code",
  "details",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "ol",
  "pre",
  "spoiler",
  "summary",
  "table",
  "td",
  "th",
  "tr",
  "ul",
]);
/** How deep elements that Loreum reads can be nested. Pages nest them 20 to 30 deep. */
const MAX_DEPTH = 60;
/**
 * How many elements of any name can be open at once. An author can type many
 * things like <name>, which never end. The parser's time grows with the
 * square of this.
 */
const MAX_OPEN = 2_000;

interface Frame {
  name: string;
  /** Readers don't see what it holds, such as an element with class="spoiler". */
  hides: boolean;
  attributes: Record<string, string>;
  text: string;
  /** Of a list: how many items it had. Of a table: its rows. */
  items: number;
  rows: string[][];
  /** Of a details element: the words that open it. */
  title: string;
}

const newFrame = (
  name: string,
  attributes: Record<string, string> = {},
  hides = false,
): Frame => ({
  name,
  hides,
  attributes,
  text: "",
  items: 0,
  rows: [],
  title: "",
});

const HIDING_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden/i;

/** Whether an element's own attributes hide it: <div hidden>, class="spoiler", style="display:none". */
const isHiding = (attributes: Record<string, string>) =>
  "hidden" in attributes ||
  HIDING_STYLE.test(attributes.style ?? "") ||
  (attributes.class ?? "").split(/\s+/).some((name) => markOfName(name));

/** Counts the open elements, and stops at the first that is too deep. */
function isNestedTooDeep(html: string): boolean {
  const tooDeep = new Error("Nested too deep");
  let open = 0;
  let known = 0;
  const isKnown = (name: string) =>
    LEFT_OUT.has(name) ||
    BLOCKS.has(name) ||
    PLAIN.has(name) ||
    FRAMED.has(name);
  // The parser closes every element that it opens, also those that never end.
  const parser = new Parser(
    {
      onopentag(name) {
        open += 1;
        if (isKnown(name)) known += 1;
        if (known > MAX_DEPTH || open > MAX_OPEN) throw tooDeep;
      },
      onclosetag(name) {
        open -= 1;
        if (isKnown(name)) known -= 1;
      },
    },
    { decodeEntities: false, lowerCaseTags: true },
  );
  try {
    parser.write(html);
    parser.end();
    return false;
  } catch (error) {
    if (error === tooDeep) return true;
    throw error;
  }
}

/**
 * Markdown without HTML: the elements that Markdown has become Markdown,
 * scripts and frames are left out, and of anything else the words are kept.
 * Nothing that a source names is fetched. Code must be taken out first
 * (keepCode). A text that is nested too deep is hidden as it is typed: read as
 * plain words, it could show what one of its elements hides.
 */
export function htmlToMarkdown(open: string, options: HtmlOptions): CleanText {
  if (!open.includes("<")) {
    return { text: open, leftOut: [], isTooDeep: false };
  }
  if (isNestedTooDeep(open)) {
    return {
      text: options.comment(literal(open)),
      leftOut: [],
      isTooDeep: true,
    };
  }
  const leftOut = new Set<string>();
  const stack: Frame[] = [newFrame("")];
  /** The open elements, each with its frame if it has one. */
  const elements: (Frame | null)[] = [];
  const top = () => stack.at(-1)!;
  const write = (text: string) => {
    top().text += text;
  };
  /** Where the outermost left-out element started, while in one. */
  let skipping: { depth: number; from: number } | null = null;
  let hasEnded = false;
  /** Whether the line that an element is in is a row of a Markdown table. */
  let line = lineAt(open, 0);
  const isInRow = (at: number) => {
    while (line.end < at) line = lineAt(open, line.end + 1);
    return line.isRow;
  };

  const parser = new Parser(
    {
      onopentag(name, attributes) {
        const isRead = !skipping && !LEFT_OUT.has(name);
        const hides = isRead && isHiding(attributes);
        const frame =
          hides || (isRead && FRAMED.has(name))
            ? newFrame(name, attributes, hides)
            : null;
        elements.push(frame);
        if (skipping) return;
        if (!isRead) {
          skipping = { depth: elements.length, from: parser.startIndex };
          return;
        }
        if (name === "br") {
          // A line break would end the row of a Markdown table.
          write(isInRow(parser.startIndex) ? " " : "\\\n");
        } else if (name === "hr") {
          write("\n\n---\n\n");
        } else if (name === "img") {
          const source = attributes.src ?? "";
          write(options.picture(source, oneLine(attributes.alt ?? "")));
        } else if (BLOCKS.has(name)) {
          write("\n\n");
        } else if (!FRAMED.has(name) && !PLAIN.has(name)) {
          // Something like <name> that an author typed.
          write(literal(open.slice(parser.startIndex, parser.endIndex + 1)));
        }
        if (frame) stack.push(frame);
      },
      onclosetag(name, implied) {
        const frame = elements.pop();
        if (skipping) {
          if (elements.length >= skipping.depth) return;
          if (implied) {
            // It never ended, so what follows it is still the author's text.
            const end = hasEnded ? undefined : parser.startIndex;
            write(literal(open.slice(skipping.from, end)));
          } else leftOut.add(name);
          skipping = null;
          return;
        }
        if (frame) writeFrame(stack.pop()!, top(), options);
        if (BLOCKS.has(name)) write("\n\n");
      },
      ontext(text) {
        if (!skipping) write(text);
      },
      oncomment(text) {
        if (!skipping) write(options.comment(text));
      },
    },
    { decodeEntities: false, lowerCaseTags: true },
  );
  parser.write(open);
  hasEnded = true;
  parser.end();

  const text = top()
    // A line break at the end of a paragraph does nothing. A run of them is
    // read from its start only.
    .text.replace(/(?<!\\\n)(?:\\\n)+[ \t]*(?=\n|$)/g, "\n");
  return { text: tidyLines(text), leftOut: [...leftOut], isTooDeep: false };
}

/** Where the line that starts at `from` ends, and whether it is a row of a table. */
function lineAt(text: string, from: number) {
  const next = text.indexOf("\n", from);
  return {
    end: next === -1 ? text.length : next,
    isRow: /^[ \t]*\|/.test(text.slice(from, from + 40)),
  };
}

function writeFrame(frame: Frame, parent: Frame, options: HtmlOptions): void {
  if (frame.hides) {
    // Written first, so that the words keep their form, such as a table's.
    const shown = newFrame(parent.name);
    writeFrame({ ...frame, hides: false }, shown, options);
    const words = [shown.text, ...shown.rows.flat()].filter(Boolean).join(" ");
    const written = options.comment(words);
    if (parent.name === "tr" && (frame.name === "td" || frame.name === "th")) {
      addCell(parent, written);
    } else parent.text += written;
    return;
  }
  const { name, attributes, text } = frame;
  const mark = EMPHASIS[name];
  if (mark) {
    parent.text += wrapped(text, mark);
    return;
  }
  switch (name) {
    case "a": {
      const target = safeAddress(attributes.href);
      const words = oneLine(text);
      parent.text +=
        target && words
          ? `[${words.replace(/[[\]]/g, "\\$&")}](${target})`
          : text;
      return;
    }
    case "summary":
      if (parent.name === "details") parent.title = oneLine(text);
      parent.text += `\n\n${text}\n\n`;
      return;
    case "details":
      parent.text +=
        markOfName(frame.title) === null
          ? `\n\n${text}\n\n`
          : `\n\n${options.comment(text)}\n\n`;
      return;
    case "spoiler":
      parent.text += options.comment(text);
      return;
    case "code":
      parent.text +=
        parent.name === "pre" || !text.trim()
          ? text
          : `\`${plainText(oneLine(text)).replaceAll("`", "'")}\``;
      return;
    case "pre":
      parent.text += `\n\n\`\`\`\n${plainText(text)
        .replaceAll("```", "'''")
        .replace(/^\n|\n$/g, "")}\n\`\`\`\n\n`;
      return;
    case "blockquote":
      parent.text += `\n\n${prefixed(text, "> ")}\n\n`;
      return;
    case "ul":
    case "ol":
      parent.text +=
        parent.name === "li" ? `\n${text.trim()}\n` : `\n\n${text.trim()}\n\n`;
      return;
    case "li": {
      parent.items += 1;
      const bullet = parent.name === "ol" ? `${parent.items}. ` : "- ";
      const lines = text
        .trim()
        .replace(/\n{2,}/g, "\n")
        .split("\n");
      parent.text += `\n${bullet}${lines.join(`\n${" ".repeat(bullet.length)}`)}`;
      return;
    }
    case "td":
    case "th":
      if (parent.name !== "tr") parent.text += `${text}\n\n`;
      else addCell(parent, cellText(text));
      return;
    case "tr":
      if (parent.name !== "table") parent.text += frame.rows.flat().join(" ");
      else if (frame.rows[0]) parent.rows.push(frame.rows[0]);
      return;
    case "table":
      parent.text += `\n\n${text.trim()}\n\n${tableText(frame.rows)}\n\n`;
      return;
    default:
      if (!/^h[1-6]$/.test(name)) {
        // Such as a <div> or <span> that hides what it holds.
        parent.text += text;
      } else if (oneLine(text)) {
        parent.text += `\n\n${"#".repeat(Number(name[1]))} ${oneLine(text)}\n\n`;
      }
  }
}

/** Adds to the one row that a <tr> collects. */
function addCell(row: Frame, cell: string): void {
  row.rows[0] ??= [];
  row.rows[0].push(cell);
}

const cellText = (text: string) => oneLine(text).replace(/(?<!\\)\|/g, "\\|");
const prefixed = (text: string, prefix: string) =>
  text
    .trim()
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => `${prefix}${line}`.trimEnd())
    .join("\n");
const literal = (html: string) =>
  html.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const plainText = (text: string) =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

/** Marks around the words of each paragraph, never around spaces. */
function wrapped(text: string, mark: string): string {
  return text
    .split(/(\n{2,})/)
    .map((part) => {
      const words = part.trim();
      if (!words) return part;
      const at = part.indexOf(words);
      return `${part.slice(0, at)}${mark}${words}${mark}${part.slice(at + words.length)}`;
    })
    .join("");
}

function tableText(rows: readonly string[][]): string {
  if (!rows.length) return "";
  const width = rows.reduce((most, { length }) => Math.max(most, length), 0);
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  const [first, ...rest] = rows;
  // Only the first row is filled up. Markdown reads a shorter one as it is, and
  // one wide row would otherwise make every other row as long.
  return [
    line(Array.from({ length: width }, (_, n) => first![n] ?? "")),
    line(Array<string>(width).fill("---")),
    ...rest.map(line),
  ].join("\n");
}

/** A web or mail address that can be written in a link, or null. */
export function safeAddress(address: string | undefined): string | null {
  const trimmed = plainText(address ?? "").trim();
  if (!/^(?:https?:\/\/|mailto:)[^\s]/i.test(trimmed)) return null;
  return trimmed
    .replace(/[\s<>"\\^`{|}]/g, (character) => encodeURIComponent(character))
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");
}

/**
 * Replaces code and addresses in angle brackets, which hold no HTML, with
 * tokens. `restore` puts them back.
 */
export function keepCode(source: string): {
  text: string;
  restore: (text: string) => string;
} {
  const kept: string[] = [];
  const keep = (code: string) => {
    kept.push(code);
    return `\uE001${kept.length - 1}\uE001`;
  };
  const lines: string[] = [];
  let fence: { mark: string; lines: string[] } | null = null;
  for (const line of source.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      fence.lines.push(line);
      if (
        mark?.startsWith(fence.mark) &&
        !line.replace(/^ {0,3}[`~]+/, "").trim()
      ) {
        lines.push(keep(fence.lines.join("\n")));
        fence = null;
      }
    } else if (mark) fence = { mark, lines: [line] };
    else lines.push(line);
  }
  if (fence) lines.push(keep(fence.lines.join("\n")));
  const text = lines
    .join("\n")
    .replace(/(?<!`)(`{1,20})(?!`)([^\n]{0,1000}?[^`\n])\1(?!`)/g, keep)
    .replace(/<(?:https?:\/\/|mailto:)[^\s<>]{1,2000}>/gi, keep);
  return {
    text,
    restore: (written) =>
      written.replace(
        /\uE001(\d+)\uE001/g,
        (_token, n: string) => kept[Number(n)] ?? "",
      ),
  };
}
