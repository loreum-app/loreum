import { parseReferences, type ParsedReference } from "@loreum/references";

/*
 * Markdown with [[...]] references rendered as links. References are swapped
 * for private-use placeholder characters before markdown parses the text,
 * because markdown would otherwise turn an escaped "\[[" into a plain "[["
 * that then looked like a reference. A remark step turns placeholders back
 * into links. The parser skips code, so code never holds a placeholder.
 *
 * Shared by the renderer and by the article outline, so both see the same
 * tree and derive the same heading text and ids.
 */

export const OPEN = "";
export const CLOSE = "";
export const TOKEN = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
export const REF_HREF = "#loreum-ref-";

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

export function tokenize(text: string): {
  text: string;
  refs: ParsedReference[];
  raw: string[];
} {
  // Everything outside reference spans is passed through exactly as written:
  // markdown renders "\[[" as "[[" outside code and keeps code literal, and
  // the parser already ignores references inside code.
  const refs = parseReferences(text);
  const raw = refs.map((r) => text.slice(r.start, r.end));
  let out = "";
  let cursor = 0;
  refs.forEach((ref, i) => {
    out += text.slice(cursor, ref.start) + `${OPEN}${i}${CLOSE}`;
    cursor = ref.end;
  });
  return { text: out + text.slice(cursor), refs, raw };
}

export function remarkReferences(raw: string[]) {
  const restore = (value: string) =>
    value.replace(TOKEN, (_, i: string) => raw[Number(i)] ?? "");

  const walk = (node: MdNode) => {
    if (node.type === "inlineCode" || node.type === "code") {
      if (node.value) node.value = restore(node.value);
      return;
    }
    if (!node.children) return;
    const next: MdNode[] = [];
    for (const child of node.children) {
      if (child.type !== "text" || !child.value?.includes(OPEN)) {
        walk(child);
        next.push(child);
        continue;
      }
      let last = 0;
      for (const match of child.value.matchAll(TOKEN)) {
        const at = match.index ?? 0;
        if (at > last)
          next.push({ type: "text", value: child.value.slice(last, at) });
        next.push({
          type: "link",
          url: `${REF_HREF}${match[1]}`,
          children: [{ type: "text", value: raw[Number(match[1])] ?? "" }],
        });
        last = at + match[0].length;
      }
      if (last < child.value.length) {
        next.push({ type: "text", value: child.value.slice(last) });
      }
    }
    node.children = next;
  };
  return () => (tree: MdNode) => walk(tree);
}
