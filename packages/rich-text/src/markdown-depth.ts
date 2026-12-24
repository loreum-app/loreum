import type { Node as PMNode } from "@tiptap/pm/model";
import type * as Mdast from "mdast";
import { RichTextError } from "./errors.js";

/*
 * How deeply a text is nested. Converting calls itself for each level, so a
 * text beyond the limit is refused before it is converted. The Markdown
 * parser is slow for such a text, and for some it overflows the stack, so
 * what looks nested is found before it is parsed in full.
 */

export function tooDeep(): RichTextError {
  return new RichTextError("too-complex", "The text is nested too deeply");
}

const NESTED_MARKDOWN = new Set([
  "blockquote",
  "list",
  "footnoteDefinition",
  "emphasis",
  "strong",
  "delete",
  "link",
  "linkReference",
]);

const NESTED_BLOCKS = new Set(["blockquote", "bulletList", "orderedList"]);

/** Whether blocks and formatting are nested more than `limit` levels deep. */
export function isTreeDeeper(tree: Mdast.Root, limit: number): boolean {
  const open: [Mdast.Nodes, number][] = [[tree, 0]];
  for (let next = open.pop(); next; next = open.pop()) {
    const [node, around] = next;
    if (!("children" in node)) continue;
    const depth = around + (NESTED_MARKDOWN.has(node.type) ? 1 : 0);
    if (depth > limit) return true;
    for (const child of node.children) open.push([child, depth]);
  }
  return false;
}

/** Whether the blocks of `doc` are nested more than `limit` levels deep. */
export function isDocumentDeeper(doc: PMNode, limit: number): boolean {
  const open: [PMNode, number][] = [[doc, 0]];
  for (let next = open.pop(); next; next = open.pop()) {
    const [node, around] = next;
    if (node.isTextblock || node.isLeaf) continue;
    const depth = around + (NESTED_BLOCKS.has(node.type.name) ? 1 : 0);
    if (depth > limit) return true;
    node.forEach((child) => open.push([child, depth]));
  }
  return false;
}

// "> ", "- ", "1. " and "[^1]:" at the start of a line.
const MARKER =
  "[ \\t]*(?:>|\\[\\^[^\\]\\n]{1,999}\\]:|(?:[*+-]|\\d{1,9}[.)])(?=[ \\t]))";

/** The line without the "- - -" or "* * *" at its end, which is a rule. */
function withoutRule(line: string): string {
  let start = line.length;
  let mark = "";
  let marks = 0;
  for (let i = line.length - 1; i >= 0; i--) {
    const character = line[i]!;
    if (character === " " || character === "\t" || character === "\r") continue;
    if (mark === "" && (character === "-" || character === "*"))
      mark = character;
    if (character !== mark) break;
    marks++;
    start = i;
  }
  return marks >= 3 ? line.slice(0, start) : line;
}

/**
 * `text` with each line that starts with more than `limit` markers cut off
 * after them, or null when there is no such line. The lines may be code, so
 * only parsing the result tells whether the text is nested that deeply.
 */
export function cutDeepLines(text: string, limit: number): string | null {
  let found = false;
  const deep = new RegExp(`^(?:${MARKER}){${limit + 1}}`);
  const cut = text.replace(
    new RegExp(`${deep.source}.*`, "gm"),
    (line: string) => {
      const markers = deep.exec(withoutRule(line));
      if (!markers) return line;
      found = true;
      return `${markers[0]} a`;
    },
  );
  return found ? cut : null;
}

interface Opened {
  mark: string;
  count: number;
  /** The deepest formatting after it. */
  inside: number;
}

/**
 * Whether pairs of "*", "_", "~" and brackets seem nested more than `limit`
 * levels deep in one paragraph. Marks without a partner don't count.
 */
export function hasDeepFormatting(text: string, limit: number): boolean {
  let opened: Opened[] = [];
  const waiting = new Map<string, number>();
  const push = (one: Opened) => {
    opened.push(one);
    waiting.set(one.mark, (waiting.get(one.mark) ?? 0) + 1);
  };
  const pop = (): Opened => {
    const one = opened.pop()!;
    waiting.set(one.mark, waiting.get(one.mark)! - 1);
    return one;
  };
  const isWord = (character: string | undefined) =>
    character !== undefined && /[\p{L}\p{N}]/u.test(character);
  const isSpace = (character: string | undefined) =>
    character === undefined || /\s/.test(character);
  for (const { 0: found, index } of text.matchAll(
    /\\.|\n[ \t]*\r?\n|\*+|_+|~+|[[\]]/g,
  )) {
    const mark = found[0]!;
    if (mark === "\\") continue;
    if (mark === "\n") {
      opened = [];
      waiting.clear();
      continue;
    }
    const before = text[index - 1];
    const after = text[index + found.length];
    let count = found.length;
    let [opens, closes] = [!isSpace(after), !isSpace(before)];
    if (mark === "_") {
      opens &&= !isWord(before);
      closes &&= !isWord(after);
    }
    if (mark === "[" || mark === "]")
      [opens, closes] = [mark === "[", mark === "]"];
    const partner = mark === "]" ? "[" : mark;
    while (closes && count > 0 && waiting.get(partner)) {
      let inside = 0;
      let last = pop();
      for (; last.mark !== partner; last = pop())
        inside = Math.max(inside, last.inside);
      const used = Math.min(count, last.count);
      // Two marks make text bold, which is one level.
      const depth = Math.max(inside, last.inside) + Math.ceil(used / 2);
      if (depth > limit) return true;
      count -= used;
      if (last.count > used)
        push({ ...last, count: last.count - used, inside: depth });
      else if (opened.length)
        opened.at(-1)!.inside = Math.max(opened.at(-1)!.inside, depth);
    }
    if (opens && count > 0) push({ mark, count, inside: 0 });
  }
  return false;
}
