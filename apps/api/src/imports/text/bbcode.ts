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

const HIDING_START = new RegExp(`\\[(${HIDING})\\b`, "gi");
const HIDING_END = new RegExp(`\\[/(${HIDING})\\]`, "gi");
const TAG_START = /\[(\/?)([a-z][a-z0-9]*|\*)/gi;
const BLOCK =
  /<\/?(?:p|h[1-4]|ul|ol|li|table|tr|th|td|blockquote|div|pre|hr|br)>/g;
const CODE = /\[code\]([\s\S]*?)\[\/code\]/gi;
const CODE_END = /\[\/code\]/gi;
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

  const lines = source.replace(/\r\n?/g, "\n");
  // Behind the last end, every start would search the rest for one.
  let codeEnd = 0;
  for (const { index, 0: end } of lines.matchAll(CODE_END)) {
    codeEnd = index + end.length;
  }
  const withoutCode =
    lines
      .slice(0, codeEnd)
      .replace(CODE, (_whole, code: string) =>
        keep(`\n\n\`\`\`\n${code.replaceAll("```", "'''").trim()}\n\`\`\`\n\n`),
      ) + lines.slice(codeEnd);
  let text = withoutCode
    // A title ends where another one starts, so a run of "@[" is read once.
    .replace(
      /@\[((?:(?!@\[)[^\]\n])*)\]\(([^():\s]*):([^()\s]*)\)/g,
      (_whole, title: string, _template, id: string) =>
        keep(options.mention(id, title.trim())),
    );

  // The innermost hidden words first, so that one inside another is found.
  for (let depth = 0; depth < 5; depth += 1) {
    const before = text;
    text = replaceInnermostHidden(text, (tag, words) => {
      // "[spoiler]words|what the button says[/spoiler]"
      const parts =
        tag === "spoiler" ? /^([^]*)\|([^|\n]*)$/.exec(words) : null;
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
    for (const tag of tagsIn(bbcode)) {
      html += plainWords(bbcode.slice(from, tag.start));
      from = tag.end;
      html += element(tag, bbcode.slice(tag.start, tag.end));
    }
    html += plainWords(bbcode.slice(from));
    html = withoutSpaceAroundBlocks(html).replace(/([^\n])\n(?!\n)/g, "$1<br>");
    const converted = htmlToMarkdown(html, {
      // Only for text that is nested too deep: BBCode has no comments.
      comment: (words) => keep(options.hide(restore(words))),
      picture: () => "",
    });
    isTooDeep ||= converted.isTooDeep;
    return converted.text;
  }

  function element({ slash, name: tag, value }: Tag, whole: string): string {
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

interface Tag {
  start: number;
  end: number;
  /** "/" for a tag that ends an element. */
  slash: string;
  /** In small letters. */
  name: string;
  value: string | undefined;
}

/** Every tag, such as "[b]", "[/b]", and "[url:value]". */
function* tagsIn(text: string): Generator<Tag> {
  const endOf = tagEnds(text);
  let from = 0;
  for (const { index, 0: written, 1: slash, 2: name } of text.matchAll(
    TAG_START,
  )) {
    // Inside the value of the tag before.
    if (index < from) continue;
    const named = index + written.length;
    const end = endOf(named);
    if (end === -1) continue;
    from = end;
    yield {
      start: index,
      end,
      slash: slash!,
      name: name!.toLowerCase(),
      value: text[named] === "]" ? undefined : text.slice(named + 1, end - 1),
    };
  }
}

/**
 * Finds where a tag ends whose name ends at `named`, or -1 when it doesn't.
 * Ask in the order of the text: a "]" that is still ahead is searched once.
 */
function tagEnds(text: string): (named: number) => number {
  const nextOf = (character: string) => {
    let found = 0;
    return (from: number) => {
      if (found !== -1 && found < from) found = text.indexOf(character, from);
      return found === -1 ? Infinity : found;
    };
  };
  const nextBracket = nextOf("]");
  const nextLine = nextOf("\n");
  return (named) => {
    if (text[named] === "]") return named + 1;
    if (!/[:=|]/.test(text[named] ?? "")) return -1;
    const close = nextBracket(named);
    return close < nextLine(named) ? close + 1 : -1;
  };
}

/** Replaces each hiding element that holds no other one. */
function replaceInnermostHidden(
  text: string,
  replaced: (tag: string, words: string) => string,
): string {
  const starts = [...text.matchAll(HIDING_START)];
  const ends = new Map<string, number[]>();
  for (const { index, 1: tag } of text.matchAll(HIDING_END)) {
    const name = tag!.toLowerCase();
    const known = ends.get(name);
    if (known) known.push(index);
    else ends.set(name, [index]);
  }
  const endOf = tagEnds(text);
  /** By tag, the first end that isn't before the words. */
  const ahead = new Map<string, number>();
  let next = 0;
  let out = "";
  let from = 0;
  for (const { index, 0: written, 1: name } of starts) {
    if (index < from) continue;
    const words = endOf(index + written.length);
    if (words === -1) continue;
    const tag = name!.toLowerCase();
    const closes = ends.get(tag) ?? [];
    let at = ahead.get(tag) ?? 0;
    while (at < closes.length && closes[at]! < words) at += 1;
    ahead.set(tag, at);
    while (next < starts.length && starts[next]!.index < words) next += 1;
    const close = closes[at];
    if (close === undefined || close > (starts[next]?.index ?? Infinity)) {
      continue;
    }
    out += text.slice(from, index) + replaced(tag, text.slice(words, close));
    from = close + `[/${tag}]`.length;
  }
  return out + text.slice(from);
}

/** Without the spaces and the one line break on each side of a block's tag. */
function withoutSpaceAroundBlocks(html: string): string {
  const isSpace = (at: number) => html[at] === " " || html[at] === "\t";
  let out = "";
  let from = 0;
  for (const { index, 0: tag } of html.matchAll(BLOCK)) {
    let end = index;
    while (end > from && isSpace(end - 1)) end -= 1;
    if (end > from && html[end - 1] === "\n") {
      end -= 1;
      while (end > from && isSpace(end - 1)) end -= 1;
    }
    out += html.slice(from, end) + tag;
    from = index + tag.length;
    while (isSpace(from)) from += 1;
    if (html[from] === "\n") from += 1;
  }
  return out + html.slice(from);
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
