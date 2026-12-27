import type * as Mdast from "mdast";
import { RichTextError } from "./errors.js";
import { textTree } from "./markdown.js";

/** How a space at the edge of a line was written before 0.17. */
export const SPACE_CODE = "&#x20;";

/** A stretch of a line of text, by its place in the source. */
interface Stretch {
  kind: "space" | "code" | "words" | "end of row";
  start: number;
  end: number;
}

/**
 * The text without the codes "&#x20;" at the start and end of its lines, and
 * without the spaces beside those codes. They show nowhere, and the editor
 * wrote them for spaces that it now leaves out. Codes in code blocks, inline
 * code, and HTML stay, as do those that keep Markdown from reading a line
 * another way, such as before "# ". So does the whole text when it is too
 * complex to parse. Everything else is returned as it was.
 */
export function withoutEdgeSpaceCodes(source: string): string {
  if (!source.includes(SPACE_CODE)) return source;
  try {
    const { tree, toSource } = textTree(source);
    const meaning = meaningOf(tree);
    const readsTheSame = (text: string) =>
      meaningOf(textTree(text).tree) === meaning;
    const edges = linesOf(tree).flatMap((line) =>
      codedEdges(stretchesOf(line, source, toSource)),
    );
    const all = edges.reduceRight(without, source);
    if (readsTheSame(all)) return all;
    let cleaned = source;
    // From the end, so that the places of the others stay right.
    for (const edge of [...edges].reverse()) {
      const next = without(cleaned, edge);
      if (readsTheSame(next)) cleaned = next;
    }
    return cleaned;
  } catch (error) {
    if (!(error instanceof RichTextError)) throw error;
    return source;
  }
}

interface Edge {
  start: number;
  end: number;
}

const without = (text: string, { start, end }: Edge) =>
  text.slice(0, start) + text.slice(end);

type Line = Mdast.Paragraph | Mdast.Heading | Mdast.TableCell;

const isLine = (node: Mdast.Nodes): node is Line =>
  node.type === "paragraph" ||
  node.type === "heading" ||
  node.type === "tableCell";

function linesOf(node: Mdast.Nodes): Line[] {
  if (isLine(node)) return [node];
  return "children" in node ? node.children.flatMap(linesOf) : [];
}

/** What a line of text is made of, in order. */
function stretchesOf(
  line: Line,
  source: string,
  toSource: (offset: number) => number,
): Stretch[] {
  const stretches: Stretch[] = [];
  const visit = (node: Mdast.PhrasingContent) => {
    if ("children" in node) {
      node.children.forEach(visit);
      return;
    }
    const start = toSource(node.position!.start.offset!);
    const end = toSource(node.position!.end.offset!);
    if (node.type !== "text") {
      const kind = node.type === "break" ? "end of row" : "words";
      stretches.push({ kind, start, end });
      return;
    }
    // A row inside a quote or list starts after its markers.
    const parts =
      /(\r?\n|\r)[ \t>]*|(&#x20;)|([ \t]+)|(?:(?!&#x20;)[^ \t\r\n])+/g;
    for (const part of source.slice(start, end).matchAll(parts)) {
      const at = start + part.index;
      stretches.push({
        kind: part[1]
          ? "end of row"
          : part[2]
            ? "code"
            : part[3]
              ? "space"
              : "words",
        start: at,
        end: at + part[0].length,
      });
    }
  };
  line.children.forEach(visit);
  return stretches;
}

/** The runs of spaces at the edges of the rows that hold a code. */
function codedEdges(stretches: Stretch[]): Edge[] {
  const rows: Stretch[][] = [[]];
  for (const stretch of stretches) {
    if (stretch.kind === "end of row") rows.push([]);
    else rows.at(-1)!.push(stretch);
  }
  return rows.flatMap((row) => {
    const kinds = row.map(({ kind }) => kind);
    const first = kinds.indexOf("words");
    if (first === -1) return edgesIn(row);
    const last = kinds.lastIndexOf("words");
    return [...edgesIn(row.slice(0, first)), ...edgesIn(row.slice(last + 1))];
  });
}

/** One edge for each stretch, since formatting marks can stand between them. */
const edgesIn = (spaces: Stretch[]): Edge[] =>
  spaces.some(({ kind }) => kind === "code") ? spaces : [];

/** A node of the tree without its place, and apart from what's inside it. */
const written = (node: object) =>
  JSON.stringify({ ...node, position: undefined, children: undefined });

/**
 * What a text says, apart from spaces at the edges of its rows and from
 * paragraphs with nothing but those.
 */
function meaningOf(node: Mdast.Nodes): string {
  if (!isLine(node)) {
    const inside = "children" in node ? (node.children as Mdast.Nodes[]) : [];
    return `${written(node)}[${inside.map(meaningOf).join("")}]`;
  }
  const words = wordsOf(node.children);
  if (node.type === "paragraph" && words.length === 0) return "";
  return written(node) + JSON.stringify(words);
}

/**
 * The inline content of a line, letter by letter with the formatting each has,
 * without the spaces at the edges of its rows.
 */
function wordsOf(children: readonly Mdast.PhrasingContent[]): unknown[] {
  const out: { text: string; marks: string }[] = [];
  const isSpace = (text: string | undefined) => text === " " || text === "\t";
  const trimEnd = () => {
    while (isSpace(out.at(-1)?.text)) out.pop();
  };
  const add = (text: string, marks: string) => {
    if (text === "\n") trimEnd();
    const startsRow = out.length === 0 || out.at(-1)!.text === "\n";
    if (!startsRow || !isSpace(text)) out.push({ text, marks });
  };
  const visit = (node: Mdast.PhrasingContent, marks: string) => {
    if ("children" in node) {
      for (const child of node.children) visit(child, marks + written(node));
    } else if (node.type === "text") {
      for (const letter of node.value.replace(/\r\n?/g, "\n"))
        add(letter, marks);
    } else if (node.type === "break") {
      add("\n", "break");
    } else {
      add(written(node), marks);
    }
  };
  for (const child of children) visit(child, "");
  trimEnd();
  return out;
}
