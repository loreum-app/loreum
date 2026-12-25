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
/** Elements nested deeper than this are read as plain ones. */
const MAX_DEPTH = 40;

interface Frame {
  name: string;
  attributes: Record<string, string>;
  text: string;
  /** Of a list: how many items it had. Of a table: its rows. */
  items: number;
  rows: string[][];
  /** Of a details element: the words that open it. */
  title: string;
}

const newFrame = (name: string, attributes: Record<string, string> = {}) => ({
  name,
  attributes,
  text: "",
  items: 0,
  rows: [],
  title: "",
});

/**
 * Markdown without HTML: the elements that Markdown has become Markdown,
 * scripts and frames are left out, and of anything else the words are kept.
 * Nothing that a source names is fetched. Code must be taken out first
 * (keepCode).
 */
export function htmlToMarkdown(open: string, options: HtmlOptions): CleanText {
  if (!open.includes("<")) return { text: open, leftOut: [] };
  const leftOut = new Set<string>();
  const stack: Frame[] = [newFrame("")];
  const top = () => stack.at(-1)!;
  const write = (text: string) => {
    top().text += text;
  };
  /** Where the outermost left-out element started, while in one. */
  let skipping: { name: string; depth: number; from: number } | null = null;

  const closeFrame = () => {
    const frame = stack.pop()!;
    if (stack.length) writeFrame(frame, top(), options);
    else stack.push(frame);
  };

  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (skipping) {
          if (name === skipping.name) skipping.depth += 1;
          return;
        }
        if (LEFT_OUT.has(name)) {
          skipping = { name, depth: 1, from: parser.startIndex };
          return;
        }
        if (name === "br") {
          // A line break would end the row of a Markdown table.
          const line = open.lastIndexOf("\n", parser.startIndex) + 1;
          write(/^[ \t]*\|/.test(open.slice(line, line + 40)) ? " " : "\\\n");
        } else if (name === "hr") {
          write("\n\n---\n\n");
        } else if (name === "img") {
          const source = attributes.src ?? "";
          write(options.picture(source, oneLine(attributes.alt ?? "")));
        } else if (BLOCKS.has(name)) {
          write("\n\n");
        } else if (FRAMED.has(name)) {
          if (stack.length <= MAX_DEPTH) stack.push(newFrame(name, attributes));
        } else if (!PLAIN.has(name)) {
          // Something like <name> that an author typed.
          write(literal(open.slice(parser.startIndex, parser.endIndex + 1)));
        }
      },
      onclosetag(name, implied) {
        if (skipping) {
          if (name !== skipping.name || --skipping.depth > 0) return;
          if (implied) {
            // It never ended, so what follows it is still the author's text.
            write(literal(open.slice(skipping.from)));
          } else leftOut.add(name);
          skipping = null;
          return;
        }
        if (BLOCKS.has(name)) write("\n\n");
        else if (FRAMED.has(name) && stack.some((f) => f.name === name)) {
          while (top().name !== name) closeFrame();
          closeFrame();
        }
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
  parser.end();
  while (stack.length > 1) closeFrame();

  const text = top()
    // A line break at the end of a paragraph does nothing.
    .text.replace(/(?:\\\n)+[ \t]*(?=\n|$)/g, "\n");
  return { text: tidyLines(text), leftOut: [...leftOut] };
}

function writeFrame(frame: Frame, parent: Frame, options: HtmlOptions): void {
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
      else parent.rows[0] = [...(parent.rows[0] ?? []), cellText(text)];
      return;
    case "tr":
      if (parent.name !== "table") parent.text += frame.rows.flat().join(" ");
      else if (frame.rows[0]) parent.rows.push(frame.rows[0]);
      return;
    case "table":
      parent.text += `\n\n${text.trim()}\n\n${tableText(frame.rows)}\n\n`;
      return;
    default:
      // h1 to h6
      if (oneLine(text)) {
        parent.text += `\n\n${"#".repeat(Number(name[1]))} ${oneLine(text)}\n\n`;
      }
  }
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
  const width = Math.max(...rows.map((row) => row.length));
  const line = (cells: readonly string[]) =>
    `| ${Array.from({ length: width }, (_, n) => cells[n] ?? "").join(" | ")} |`;
  const [first, ...rest] = rows;
  return [
    line(first!),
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
