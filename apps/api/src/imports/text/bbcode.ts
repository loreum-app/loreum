import { htmlToMarkdown, safeAddress } from "./html-to-markdown";

export interface BbcodeOptions {
  /** Returns what to write for @[title](template:id). */
  mention: (id: string, title: string) => string;
  /** Returns what to write for [img:id]. */
  picture: (id: string) => string;
  /** Returns what to write for [secret:id]. */
  secret: (id: string) => string;
  /** Takes words that readers don't see at once, and returns what to write there. */
  hide: (words: string) => string;
}

/** Tags with the HTML element that means the same. */
const ELEMENTS = new Map(
  Object.entries({
    b: "b",
    i: "i",
    u: "u",
    s: "s",
    p: "p",
    h1: "h1",
    h2: "h2",
    h3: "h3",
    h4: "h4",
    ul: "ul",
    list: "ul",
    ol: "ol",
    li: "li",
    table: "table",
    tr: "tr",
    th: "th",
    td: "td",
    quote: "blockquote",
    aloud: "blockquote",
  }),
);
/** Tags that only change how the page looks. Their words are kept. */
const LAYOUT = new Set([
  "aligncenter",
  "alignleft",
  "alignright",
  "center",
  "col",
  "col3",
  "color",
  "container",
  "dc",
  "font",
  "ins",
  "justify",
  "left",
  "right",
  "row",
  "section",
  "size",
  "small",
  "sub",
  "sup",
  "tooltip",
]);
const LAYOUT_BLOCKS = new Set(["col", "col3", "container", "row", "section"]);
/** Tags that show something Loreum has no copy of. */
const EMBEDS = new Set([
  "articleblock",
  "articletoc",
  "block",
  "embed",
  "map",
  "orgchart",
  "soundcloud",
  "spotify",
  "statblock",
  "timeline",
  "toc",
  "youtube",
]);
/** Tags whose words only some readers see, or see after asking for them. */
const HIDING = "spoiler|subcontainer";

const TAG = /\[(\/?)([a-z][a-z0-9]*|\*)(?:[:=|]([^\]\n]*))?\]/gi;
const BLOCK = "p|h[1-4]|ul|ol|li|table|tr|th|td|blockquote|div|pre|hr|br";
const HIDDEN_TOKEN = /\uE001(\d+)\uE001/g;

/**
 * World Anvil's BBCode as Markdown. `leftOut` names the embedded things that
 * were left out. A tag that isn't known stays as it was typed. `isTooDeep`:
 * a part was hidden, because its tags are nested too deep to read.
 */
export function bbcodeToMarkdown(
  source: string,
  options: BbcodeOptions,
): { text: string; leftOut: string[]; isTooDeep: boolean } {
  const leftOut = new Set<string>();
  let isTooDeep = false;
  /** What is already finished and must not be read again. */
  const finished: string[] = [];
  const keep = (text: string) => {
    finished.push(text);
    return `\uE001${finished.length - 1}\uE001`;
  };
  const restore = (text: string) =>
    text.replace(HIDDEN_TOKEN, (_t, n: string) => finished[Number(n)] ?? "");

  let text = source
    .replace(/\r\n?/g, "\n")
    .replace(/\[code\]([\s\S]*?)\[\/code\]/gi, (_whole, code: string) =>
      keep(`\n\n\`\`\`\n${code.replaceAll("```", "'''").trim()}\n\`\`\`\n\n`),
    )
    .replace(
      /@\[([^\]\n]*)\]\(([^():\s]*):([^()\s]*)\)/g,
      (_whole, title: string, _template, id: string) =>
        keep(options.mention(id, title.trim())),
    );

  // The innermost hidden words first, so that one inside another is found.
  const hiding = new RegExp(
    `\\[(${HIDING})(?:[:=|][^\\]\\n]*)?\\]((?:(?!\\[(?:${HIDING})\\b)[^])*?)\\[/\\1\\]`,
    "gi",
  );
  for (let depth = 0; depth < 5; depth += 1) {
    const before = text;
    text = text.replace(hiding, (_whole, tag: string, words: string) => {
      // "[spoiler]words|what the button says[/spoiler]"
      const parts =
        tag.toLowerCase() === "spoiler"
          ? /^([^]*)\|([^|\n]*)$/.exec(words)
          : null;
      const shown = parts ? `[b]${parts[2]}[/b]\n\n${parts[1]}` : words;
      return keep(options.hide(restore(convert(shown))));
    });
    if (text === before) break;
  }
  // Hidden words that never end: all that follows may be meant.
  const unended = text.search(new RegExp(`\\[(?:${HIDING})\\b`, "i"));
  if (unended !== -1) {
    const words = text.slice(unended).replace(/^\[[^\]\n]*\]?/, "");
    text = text.slice(0, unended) + keep(options.hide(restore(convert(words))));
  }

  function convert(bbcode: string): string {
    let html = "";
    let from = 0;
    for (const match of bbcode.matchAll(TAG)) {
      html += plainWords(bbcode.slice(from, match.index));
      from = match.index + match[0].length;
      html += element(match);
    }
    html += plainWords(bbcode.slice(from));
    html = html
      .replace(
        new RegExp(`[ \\t]*\\n?[ \\t]*(</?(?:${BLOCK})>)[ \\t]*\\n?`, "g"),
        "$1",
      )
      .replace(/([^\n])\n(?!\n)/g, "$1<br>");
    const converted = htmlToMarkdown(html, {
      // Only for text that is nested too deep: BBCode has no comments.
      comment: (words) => keep(options.hide(restore(words))),
      picture: () => "",
    });
    isTooDeep ||= converted.isTooDeep;
    return converted.text;
  }

  function element(match: RegExpMatchArray): string {
    const [whole, slash, name, value] = match as unknown as [
      string,
      string,
      string,
      string | undefined,
    ];
    const tag = name.toLowerCase();
    const same = ELEMENTS.get(tag);
    if (same) return `<${slash}${same}>`;
    if (LAYOUT_BLOCKS.has(tag)) return `<${slash}div>`;
    if (LAYOUT.has(tag)) return "";
    if (EMBEDS.has(tag)) {
      leftOut.add(tag);
      return "";
    }
    switch (tag) {
      case "*":
        return "<li>";
      case "br":
        return "<br>";
      case "hr":
      case "line":
        return "<hr>";
      case "url": {
        if (slash) return "</a>";
        const address = safeAddress(value?.split("|")[0]);
        return `<a href="${address ?? ""}">`;
      }
      case "img":
        return slash
          ? ""
          : keep(options.picture((value ?? "").split("|")[0]!.trim()));
      case "secret":
        return slash
          ? ""
          : keep(options.secret((value ?? "").split("|")[0]!.trim()));
      case "roll":
        return plainWords((value ?? "").split("|")[0]!);
      default:
        return plainWords(whole);
    }
  }

  const markdown = restore(convert(text)).trim();
  return { text: markdown, leftOut: [...leftOut], isTooDeep };
}

/** Words that Markdown and HTML would read as something else, as typed. */
function plainWords(words: string): string {
  return words
    .replace(/[\\`*[\]|]|~~|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\$&")
    .replace(/^([ \t]*)(#{1,6}(?=\s)|[-+](?=\s)|>)/gm, "$1\\$2")
    .replace(/^([ \t]*\d+)([.)])(?=\s)/gm, "$1\\$2")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
