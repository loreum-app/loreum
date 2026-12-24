import type * as Mdast from "mdast";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkStringify, {
  type Options as StringifyOptions,
} from "remark-stringify";
import type { Editor } from "@tiptap/core";
import {
  Fragment,
  type Mark,
  type Node as PMNode,
  type Schema,
} from "@tiptap/pm/model";
import {
  formatReference,
  parseReferences,
  type ParsedReference,
} from "@loreum/references";
import {
  markerId,
  sectionMarker,
  sectionsInText,
  type DraftSection,
} from "@/lib/text-sections";
import {
  MISSING_SECTION,
  SECTION,
  markLoaded,
  type SecretSectionAttributes,
} from "./secret-sections";

/*
 * Markdown <-> editor documents.
 *
 * Parsing uses remark with GFM, the same parser the read-only renderer uses,
 * and handles [[references]] the same way: they are swapped for placeholder
 * characters before Markdown parses the text, so "\[[" escapes and code spans
 * mean the same thing in the editor as on the page.
 *
 * Saving keeps the text as the author wrote it. Every top-level block keeps
 * its source; serializing emits that source byte for byte for each block the
 * user has not changed, and the original whitespace between runs of unchanged
 * blocks. Only changed blocks are written fresh, in the document's own style
 * (bullet marker, emphasis marker) where it has one. So loading and saving an
 * unchanged document returns the identical string, and an edit only rewrites
 * the blocks it touched.
 *
 * A marker line for a secret section becomes a node holding the section's
 * blocks, parsed from the section's own text by the same steps. Saving writes
 * the marker into the text and the blocks into the section, each as above.
 */

interface LoreumReferenceNode extends Mdast.Node {
  type: "loreumReference";
  target: string;
  label: string | null;
}

/** Markdown emitted exactly as given: kept source, or a block written elsewhere. */
interface LoreumRawNode extends Mdast.Node {
  type: "loreumRaw";
  value: string;
}

declare module "mdast" {
  interface PhrasingContentMap {
    loreumReference: LoreumReferenceNode;
    loreumRaw: LoreumRawNode;
  }
  interface RootContentMap {
    loreumReference: LoreumReferenceNode;
    loreumRaw: LoreumRawNode;
  }
  interface BlockContentMap {
    loreumRaw: LoreumRawNode;
  }
}

// Private-use characters: they cannot be typed and Markdown leaves them alone.
const OPEN = "";
const CLOSE = "";
const TOKEN = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");

const parser = unified().use(remarkParse).use(remarkGfm);

export interface SourceBlock {
  /** The block as parsed, compared structurally against the edited document. */
  node: PMNode;
  /** Offsets of the block's Markdown in the source. */
  start: number;
  end: number;
}

/** A parsed Markdown text and what serializing needs to reproduce it. */
export interface MarkdownSnapshot {
  source: string;
  doc: PMNode;
  /** One entry per top-level block of `doc`, in order. */
  blocks: SourceBlock[];
  /** Whitespace after the last block, kept on save. */
  trailing: string;
  style: MarkdownStyle;
  /** Link reference definitions make "[text]" a link, so text must be escaped fully. */
  hasDefinitions: boolean;
  /** The source's line ending, for the blocks written into it. */
  newline: "\n" | "\r\n";
  /** The text of each secret section shown in `doc`, by id. */
  sections: ReadonlyMap<string, MarkdownSnapshot>;
  /** Every section the text was loaded with, shown or not. */
  loadedSections: readonly DraftSection[];
}

export interface MarkdownStyle {
  bullet: "-" | "*" | "+";
  bulletOrdered: "." | ")";
  emphasis: "*" | "_";
  strong: "*" | "_";
  fence: "`" | "~";
  rule: "-" | "*" | "_";
}

const DEFAULT_STYLE: MarkdownStyle = {
  bullet: "-",
  bulletOrdered: ".",
  emphasis: "*",
  strong: "*",
  fence: "`",
  rule: "-",
};

interface Tokenized {
  text: string;
  references: ParsedReference[];
  raw: string[];
  /** Maps an offset in `text` back to the source. */
  toSource: (offset: number) => number;
}

function tokenize(source: string): Tokenized {
  const references = parseReferences(source);
  const raw: string[] = [];
  // After each placeholder: its end in `text`, and how far the source runs ahead.
  const shifts: { at: number; delta: number }[] = [];
  let text = "";
  let cursor = 0;
  let delta = 0;
  references.forEach((reference, i) => {
    const token = `${OPEN}${i}${CLOSE}`;
    text += source.slice(cursor, reference.start) + token;
    raw.push(source.slice(reference.start, reference.end));
    delta += reference.end - reference.start - token.length;
    shifts.push({ at: text.length, delta });
    cursor = reference.end;
  });
  text += source.slice(cursor);

  const toSource = (offset: number) => {
    let lo = 0;
    let hi = shifts.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (shifts[mid]!.at <= offset) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return offset + (found === -1 ? 0 : shifts[found]!.delta);
  };
  return { text, references, raw, toSource };
}

// ── Markdown -> document ──

class DocumentBuilder {
  constructor(
    private readonly schema: Schema,
    private readonly source: string,
    private readonly tokens: Tokenized,
  ) {}

  private restore(value: string): string {
    return value.replace(TOKEN, (_, i: string) => this.tokens.raw[Number(i)]!);
  }

  sourceRange(node: Mdast.Node): [number, number] {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? start;
    return [this.tokens.toSource(start), this.tokens.toSource(end)];
  }

  private sourceOf(node: Mdast.Node): string {
    const [start, end] = this.sourceRange(node);
    return this.source.slice(start, end);
  }

  private keepAsSource(node: Mdast.Node): PMNode {
    return this.schema.nodes.markdownBlock!.create({
      source: this.sourceOf(node),
    });
  }

  block(node: Mdast.RootContent): PMNode {
    const { nodes } = this.schema;
    switch (node.type) {
      case "paragraph":
        return nodes.paragraph!.create(null, this.inline(node.children, []));
      case "heading":
        return nodes.heading!.create(
          { level: node.depth },
          this.inline(node.children, []),
        );
      case "thematicBreak":
        return nodes.horizontalRule!.create();
      case "blockquote":
        return nodes.blockquote!.create(
          null,
          this.blocksOrEmpty(node.children),
        );
      case "list":
        return this.list(node);
      case "code":
        return nodes.codeBlock!.create(
          { language: node.lang ?? null, meta: node.meta ?? null },
          node.value ? this.schema.text(this.restore(node.value)) : null,
        );
      case "table":
        return this.table(node);
      case "html":
        return nodes.markdownBlock!.create({
          source: this.restore(node.value),
        });
      default:
        // Definitions, footnotes, and anything else without a visual form.
        return this.keepAsSource(node);
    }
  }

  private blocksOrEmpty(children: Mdast.RootContent[]): PMNode[] {
    const blocks = children.map((child) => this.block(child));
    return blocks.length ? blocks : [this.schema.nodes.paragraph!.create()];
  }

  private list(node: Mdast.List): PMNode {
    const { nodes } = this.schema;
    // Task lists have no editor form yet; keep them exactly as written.
    if (node.children.some((item) => item.checked != null)) {
      return this.keepAsSource(node);
    }
    const items = node.children.map((item) => {
      const children = item.children.map((child) => this.block(child));
      // A list item starts with a paragraph in the editor; an empty one
      // serializes to nothing, so "- ## Heading" survives.
      if (children[0]?.type !== nodes.paragraph) {
        children.unshift(nodes.paragraph!.create());
      }
      return nodes.listItem!.create({ spread: item.spread ?? false }, children);
    });
    const spread = node.spread ?? false;
    return node.ordered
      ? nodes.orderedList!.create({ start: node.start ?? 1, spread }, items)
      : nodes.bulletList!.create({ spread }, items);
  }

  private table(node: Mdast.Table): PMNode {
    const { nodes } = this.schema;
    const width = Math.max(...node.children.map((row) => row.children.length));
    const rows = node.children.map((row, r) =>
      nodes.tableRow!.create(
        null,
        Array.from({ length: width }, (_, c) => {
          const cell = row.children[c];
          const type = r === 0 ? nodes.tableHeader! : nodes.tableCell!;
          return type.create(
            { align: node.align?.[c] ?? null },
            nodes.paragraph!.create(
              null,
              cell ? this.inline(cell.children, []) : [],
            ),
          );
        }),
      ),
    );
    return nodes.table!.create(null, rows);
  }

  inline(children: Mdast.PhrasingContent[], marks: readonly Mark[]): PMNode[] {
    const { nodes, marks: markTypes } = this.schema;
    const out: PMNode[] = [];
    for (const node of children) {
      switch (node.type) {
        case "text":
          this.text(node.value, marks, out);
          break;
        case "emphasis":
          out.push(
            ...this.inline(
              node.children,
              markTypes.italic!.create().addToSet(marks),
            ),
          );
          break;
        case "strong":
          out.push(
            ...this.inline(
              node.children,
              markTypes.bold!.create().addToSet(marks),
            ),
          );
          break;
        case "delete":
          out.push(
            ...this.inline(
              node.children,
              markTypes.strike!.create().addToSet(marks),
            ),
          );
          break;
        case "link": {
          const link = markTypes.link!.create({
            href: this.restore(node.url),
            title: node.title ? this.restore(node.title) : null,
          });
          const content = this.inline(node.children, link.addToSet(marks));
          // A link without words has no form in the editor.
          if (content.length && content.every(isBreak))
            out.push(
              nodes.markdownInline!.create(
                { source: this.sourceOf(node) },
                null,
                marks,
              ),
            );
          else out.push(...content);
          break;
        }
        case "inlineCode":
          out.push(
            this.schema.text(
              this.restore(node.value),
              markTypes.code!.create().addToSet(marks),
            ),
          );
          break;
        case "break":
          out.push(nodes.hardBreak!.create());
          break;
        case "image":
          out.push(
            nodes.image!.create(
              {
                src: this.restore(node.url),
                alt: this.restore(node.alt ?? ""),
                title: node.title ? this.restore(node.title) : null,
              },
              null,
              marks,
            ),
          );
          break;
        default:
          // Raw HTML, footnote and reference-style links: kept as written.
          out.push(
            nodes.markdownInline!.create(
              { source: this.sourceOf(node) },
              null,
              marks,
            ),
          );
      }
    }
    return out;
  }

  private text(value: string, marks: readonly Mark[], out: PMNode[]) {
    let last = 0;
    for (const match of value.matchAll(TOKEN)) {
      const at = match.index ?? 0;
      if (at > last) out.push(this.schema.text(value.slice(last, at), marks));
      const reference = this.tokens.references[Number(match[1])]!;
      out.push(
        this.schema.nodes.reference!.create(
          { target: reference.target, label: reference.label },
          null,
          marks,
        ),
      );
      last = at + match[0].length;
    }
    if (last < value.length)
      out.push(this.schema.text(value.slice(last), marks));
  }
}

function inferStyle(tree: Mdast.Root, tokens: Tokenized): MarkdownStyle {
  const style: Partial<MarkdownStyle> = {};
  const charAt = (node: Mdast.Node) =>
    tokens.text[node.position?.start.offset ?? -1];
  const visit = (node: Mdast.Nodes) => {
    switch (node.type) {
      case "list": {
        const first = node.children[0];
        if (first?.position) {
          if (node.ordered) {
            const marker = /^\d+([.)])/.exec(
              tokens.text.slice(first.position.start.offset),
            );
            style.bulletOrdered ??=
              marker?.[1] as MarkdownStyle["bulletOrdered"];
          } else {
            style.bullet ??= charAt(first) as MarkdownStyle["bullet"];
          }
        }
        break;
      }
      case "emphasis":
        style.emphasis ??= charAt(node) as MarkdownStyle["emphasis"];
        break;
      case "strong":
        style.strong ??= charAt(node) as MarkdownStyle["strong"];
        break;
      case "thematicBreak":
        style.rule ??= charAt(node) as MarkdownStyle["rule"];
        break;
      case "code":
        if (charAt(node) === "~") style.fence ??= "~";
        else if (charAt(node) === "`") style.fence ??= "`";
        break;
    }
    if ("children" in node) node.children.forEach(visit);
  };
  visit(tree);
  const valid = <K extends keyof MarkdownStyle>(
    key: K,
    allowed: readonly MarkdownStyle[K][],
  ): MarkdownStyle[K] =>
    style[key] && allowed.includes(style[key])
      ? style[key]
      : DEFAULT_STYLE[key];
  return {
    bullet: valid("bullet", ["-", "*", "+"]),
    bulletOrdered: valid("bulletOrdered", [".", ")"]),
    emphasis: valid("emphasis", ["*", "_"]),
    strong: valid("strong", ["*", "_"]),
    fence: valid("fence", ["`", "~"]),
    rule: valid("rule", ["-", "*", "_"]),
  };
}

/**
 * Parses Markdown into a document for `schema`, remembering each block's
 * source. With `sections`, a marker line becomes its section, or a missing
 * section when the list has none for it.
 */
export function parseMarkdown(
  schema: Schema,
  source: string,
  sections: readonly DraftSection[] | null = null,
): MarkdownSnapshot {
  const tokens = tokenize(source);
  const tree = parser.parse(tokens.text);
  const builder = new DocumentBuilder(schema, source, tokens);
  const sectionType = sections && schema.nodes[SECTION];
  const shown = new Map<string, MarkdownSnapshot>();
  const block = (child: Mdast.RootContent): PMNode => {
    const id =
      sectionType && child.type === "html" ? markerId(child.value) : null;
    if (!sectionType || id === null) return builder.block(child);
    const section = sections.find((s) => s.id === id);
    if (!section || shown.has(id)) {
      return schema.nodes[MISSING_SECTION]!.create({ id });
    }
    const body = parseMarkdown(schema, section.body);
    shown.set(id, body);
    return sectionType.create(
      { id, grantCount: section.grantCount },
      body.doc.content,
    );
  };
  const blocks = tree.children.map((child) => {
    const [start, end] = builder.sourceRange(child);
    return { node: block(child), start, end };
  });
  const doc = schema.nodes.doc!.create(
    null,
    blocks.length
      ? blocks.map((b) => b.node)
      : [schema.nodes.paragraph!.create()],
  );
  return {
    source,
    doc,
    blocks,
    trailing: blocks.length ? source.slice(blocks[blocks.length - 1]!.end) : "",
    style: inferStyle(tree, tokens),
    hasDefinitions: tree.children.some(
      (c) => c.type === "definition" || c.type === "footnoteDefinition",
    ),
    newline: source.includes("\r\n") ? "\r\n" : "\n",
    sections: shown,
    loadedSections: sections ?? [],
  };
}

/**
 * Pairs a snapshot with the document an editor actually holds after loading
 * it. Editors may normalise a document on load (adding a trailing paragraph,
 * for instance); the loaded blocks are the ones later edits are compared to.
 */
export function rebaseSnapshot(
  snapshot: MarkdownSnapshot,
  loaded: PMNode,
): MarkdownSnapshot {
  const children = contentBlocks(loaded);
  if (children.length !== snapshot.blocks.length) return snapshot;
  const sections = new Map(snapshot.sections);
  for (const child of children) {
    const body = sections.get(child.attrs.id as string);
    if (child.type.name === SECTION && body) {
      sections.set(child.attrs.id as string, rebaseSnapshot(body, child));
    }
  }
  return {
    ...snapshot,
    doc: loaded,
    sections,
    blocks: snapshot.blocks.map((block, i) => ({
      ...block,
      node: children[i]!,
    })),
  };
}

// ── Document -> Markdown ──

const isBreak = (node: PMNode) => node.type.name === "hardBreak";

/** Headings below the second level and table cells are one line in Markdown. */
const isOneLine = (block: PMNode, parent: PMNode | null) =>
  parent?.type.spec.tableRole !== undefined ||
  (block.type.name === "heading" && (block.attrs.level as number) > 2);

/** A line of text with the line breaks Markdown can hold there. */
function withWritableBreaks(line: PMNode, oneLine: boolean): PMNode {
  const nodes: PMNode[] = [];
  line.forEach((child) => nodes.push(child));
  if (!nodes.some(isBreak)) return line;
  while (nodes.length && isBreak(nodes[nodes.length - 1]!)) nodes.pop();
  if (!oneLine) return line.copy(Fragment.from(nodes));
  const out: PMNode[] = [];
  nodes.forEach((node, i) => {
    if (!isBreak(node)) out.push(node);
    else if (
      out.length &&
      !/\s$/.test(out[out.length - 1]!.text ?? "") &&
      !/^\s/.test(nodes[i + 1]!.text ?? "")
    )
      out.push(line.type.schema.text(" ", node.marks));
  });
  return line.copy(Fragment.from(out));
}

function writableWithin(block: PMNode, parent: PMNode | null): PMNode {
  // The body of a section is written by itself.
  if (block.isLeaf || block.type.spec.code || block.type.name === SECTION)
    return block;
  if (block.isTextblock)
    return withWritableBreaks(block, isOneLine(block, parent));
  const children: PMNode[] = [];
  block.forEach((child) => children.push(writableWithin(child, block)));
  return children.every((child, i) => child === block.child(i))
    ? block
    : block.copy(Fragment.from(children));
}

/**
 * A top-level block as Markdown can hold it. A line break at the end of a line
 * has no form there: a "\" with nothing after it is a character.
 */
const writable = (block: PMNode): PMNode => writableWithin(block, null);

/** A block as it is read back: the parser gives line breaks no marks. */
function withPlainBreaks(node: PMNode): PMNode {
  if (isBreak(node)) return node.type.create();
  if (node.isLeaf) return node;
  const children: PMNode[] = [];
  node.forEach((child) => children.push(withPlainBreaks(child)));
  return children.every((child, i) => child === node.child(i))
    ? node
    : node.copy(Fragment.from(children));
}

/** The words of `blocks` with all that is not text, and nothing on marks. */
function wordsOf(blocks: readonly PMNode[]): string {
  const parts: string[] = [];
  const add = (node: PMNode) => {
    const { source, target, label, src, alt } = node.attrs;
    if (node.isText) parts.push(node.text!);
    else if (source !== undefined) parts.push(source as string);
    else if (target !== undefined)
      parts.push(formatReference(target as string, label as string | null));
    else if (src !== undefined) parts.push(` ${src} ${alt} `);
    else parts.push(" ");
    node.forEach(add);
  };
  blocks.forEach(add);
  return parts.join("").replace(/\s+/g, " ").trim();
}

/** A line of text without bold, italic, and strikethrough. */
function withoutFormatting(line: PMNode): PMNode {
  const nodes: PMNode[] = [];
  line.forEach((child) =>
    nodes.push(
      child.mark(
        child.marks.filter(
          ({ type }) => !["bold", "italic", "strike"].includes(type.name),
        ),
      ),
    ),
  );
  return line.copy(Fragment.from(nodes));
}

/** `block` with `change` made to each line of text in it. */
function mapLines(block: PMNode, change: (line: PMNode) => PMNode): PMNode {
  if (block.isLeaf || block.type.spec.code) return block;
  if (block.isTextblock) return change(block);
  const children: PMNode[] = [];
  block.forEach((child) => children.push(mapLines(child, change)));
  return block.copy(Fragment.from(children));
}

function isEmptyParagraph(node: PMNode): boolean {
  return node.type.name === "paragraph" && node.childCount === 0;
}

/** Top-level blocks that have a Markdown form; empty paragraphs have none. */
function contentBlocks(doc: PMNode): PMNode[] {
  const out: PMNode[] = [];
  doc.forEach((child) => {
    if (!isEmptyParagraph(child)) out.push(child);
  });
  return out;
}

const WRAPPING_MARKS: Record<string, (mark: Mark) => Mdast.PhrasingContent> = {
  bold: () => ({ type: "strong", children: [] }),
  italic: () => ({ type: "emphasis", children: [] }),
  strike: () => ({ type: "delete", children: [] }),
  link: (mark) => ({
    type: "link",
    url: (mark.attrs.href as string | null) ?? "",
    title: (mark.attrs.title as string | null) ?? null,
    children: [],
  }),
};

type Parent = { children: Mdast.PhrasingContent[] };

function inlineToMdast(
  parent: PMNode,
  inTable: boolean,
): Mdast.PhrasingContent[] {
  const root: Parent = { children: [] };
  const stack: { mark: Mark | null; node: Parent }[] = [
    { mark: null, node: root },
  ];
  parent.forEach((child) => {
    const marks = child.marks.filter((m) => m.type.name in WRAPPING_MARKS);
    let keep = 0;
    while (
      keep < marks.length &&
      keep + 1 < stack.length &&
      stack[keep + 1]!.mark!.eq(marks[keep]!)
    ) {
      keep++;
    }
    stack.length = keep + 1;
    for (const mark of marks.slice(keep)) {
      const wrapper = WRAPPING_MARKS[mark.type.name]!(mark);
      stack[stack.length - 1]!.node.children.push(wrapper);
      stack.push({ mark, node: wrapper as Parent });
    }
    const leaf = inlineLeaf(child, inTable);
    if (leaf) stack[stack.length - 1]!.node.children.push(leaf);
  });
  return moveEdgeWhitespaceOut(root.children);
}

function inlineLeaf(
  node: PMNode,
  inTable: boolean,
): Mdast.PhrasingContent | null {
  switch (node.type.name) {
    case "text":
      return node.marks.some((m) => m.type.name === "code")
        ? { type: "inlineCode", value: node.text ?? "" }
        : { type: "text", value: node.text ?? "" };
    case "reference":
      return {
        type: "loreumReference",
        target: node.attrs.target as string,
        label: (node.attrs.label as string | null) || null,
      };
    case "image":
      return {
        type: "image",
        url: node.attrs.src as string,
        alt: (node.attrs.alt as string) || "",
        title: (node.attrs.title as string | null) ?? null,
      };
    case "hardBreak":
      // A table row is one line, so a break there becomes a space.
      return inTable ? { type: "text", value: " " } : { type: "break" };
    case "markdownInline":
      return { type: "loreumRaw", value: node.attrs.source as string };
    default:
      return node.textContent
        ? { type: "text", value: node.textContent }
        : null;
  }
}

/**
 * "** bold**" is not bold in Markdown, so whitespace and line breaks at the
 * edges of emphasis, strong, and strikethrough move outside them. So do line
 * breaks at the edges of a link, where a link of nothing else is not one.
 */
function moveEdgeWhitespaceOut(
  children: Mdast.PhrasingContent[],
): Mdast.PhrasingContent[] {
  const out: Mdast.PhrasingContent[] = [];
  for (const child of children) {
    if ("children" in child) {
      child.children = moveEdgeWhitespaceOut(
        child.children as Mdast.PhrasingContent[],
      ) as typeof child.children;
    }
    if (
      child.type !== "emphasis" &&
      child.type !== "strong" &&
      child.type !== "delete" &&
      child.type !== "link"
    ) {
      out.push(child);
      continue;
    }
    const inner = child.children as Mdast.PhrasingContent[];
    const tail: Mdast.PhrasingContent[] = [];
    for (let first = inner[0]; first; first = inner[0]) {
      const [space, rest] = splitSpace(first, "start", child.type);
      if (space) out.push(space);
      if (rest) {
        inner[0] = rest;
        break;
      }
      inner.shift();
    }
    for (let last = inner.at(-1); last; last = inner.at(-1)) {
      const [space, rest] = splitSpace(last, "end", child.type);
      if (space) tail.unshift(space);
      if (rest) {
        inner[inner.length - 1] = rest;
        break;
      }
      inner.pop();
    }
    if (inner.length) out.push(child);
    out.push(...tail);
  }
  return out;
}

/** What moves out of one side of an inline node, and what is left of it. */
function splitSpace(
  node: Mdast.PhrasingContent,
  side: "start" | "end",
  parent: Mdast.PhrasingContent["type"],
): [Mdast.PhrasingContent | null, Mdast.PhrasingContent | null] {
  if (node.type === "break") return [node, null];
  if (node.type !== "text" || parent === "link") return [null, node];
  const { value } = node;
  // Not /\s*$/, which is quadratic in a long run of inner whitespace.
  const rest = side === "start" ? value.trimStart() : value.trimEnd();
  if (rest === value && value) return [null, node];
  const length = value.length - rest.length;
  const space =
    side === "start" ? value.slice(0, length) : value.slice(rest.length);
  return [
    space ? { type: "text", value: space } : null,
    rest ? { type: "text", value: rest } : null,
  ];
}

function blockToMdast(node: PMNode): Mdast.RootContent | null {
  const blocks = (parent: PMNode) =>
    contentBlocks(parent)
      .map(blockToMdast)
      .filter((b): b is Mdast.RootContent => b !== null);
  switch (node.type.name) {
    case "paragraph":
      return node.childCount
        ? { type: "paragraph", children: inlineToMdast(node, false) }
        : null;
    case "heading":
      return {
        type: "heading",
        depth: node.attrs.level as Mdast.Heading["depth"],
        children: inlineToMdast(node, false),
      };
    case "blockquote":
      return {
        type: "blockquote",
        children: blocks(node) as Mdast.BlockContent[],
      };
    case "bulletList":
    case "orderedList": {
      const ordered = node.type.name === "orderedList";
      const items: Mdast.ListItem[] = [];
      node.forEach((item) =>
        items.push({
          type: "listItem",
          spread: Boolean(item.attrs.spread),
          children: blocks(item) as Mdast.BlockContent[],
        }),
      );
      return {
        type: "list",
        ordered,
        start: ordered ? ((node.attrs.start as number | null) ?? 1) : null,
        spread: Boolean(node.attrs.spread),
        children: items,
      };
    }
    case "codeBlock":
      return {
        type: "code",
        lang: (node.attrs.language as string | null) || null,
        meta: (node.attrs.meta as string | null) || null,
        value: node.textContent,
      };
    case "horizontalRule":
      return { type: "thematicBreak" };
    case "table": {
      const rows: Mdast.TableRow[] = [];
      const align: Mdast.AlignType[] = [];
      node.forEach((row, _, r) => {
        const cells: Mdast.TableCell[] = [];
        row.forEach((cell) => {
          if (r === 0)
            align.push((cell.attrs.align as Mdast.AlignType) ?? null);
          cells.push({
            type: "tableCell",
            children: cell.firstChild
              ? inlineToMdast(cell.firstChild, true)
              : [],
          });
        });
        rows.push({ type: "tableRow", children: cells });
      });
      return { type: "table", align, children: rows };
    }
    case "markdownBlock":
      return { type: "loreumRaw", value: node.attrs.source as string };
    case SECTION:
    case MISSING_SECTION:
      return {
        type: "loreumRaw",
        value: sectionMarker(node.attrs.id as string),
      };
    default:
      return node.textContent
        ? {
            type: "paragraph",
            children: [{ type: "text", value: node.textContent }],
          }
        : null;
  }
}

function stringifyOptions(
  style: MarkdownStyle,
  minimalEscaping: boolean,
): StringifyOptions {
  return {
    bullet: style.bullet,
    bulletOther: style.bullet === "-" ? "*" : "-",
    bulletOrdered: style.bulletOrdered,
    emphasis: style.emphasis,
    strong: style.strong,
    fence: style.fence,
    rule: style.rule,
    ruleRepetition: 3,
    listItemIndent: "one",
    fences: true,
    setext: false,
    handlers: {
      loreumReference: (node: LoreumReferenceNode) =>
        formatReference(node.target, node.label),
      loreumRaw: (node: LoreumRawNode) => node.value,
      // Plain text as typed, with only a literal "[[" escaped so it does not
      // become a reference. Used only when re-parsing proves it reads back
      // the same.
      ...(minimalEscaping
        ? { text: (node: Mdast.Text) => node.value.replaceAll("[[", "\\[[") }
        : {}),
    },
  };
}

function stringify(
  children: Mdast.RootContent[],
  style: MarkdownStyle,
  minimalEscaping: boolean,
): string {
  const out = unified()
    .use(remarkGfm)
    .use(remarkStringify, stringifyOptions(style, minimalEscaping))
    .stringify({ type: "root", children });
  let end = out.length;
  while (end > 0 && out[end - 1] === "\n") end--;
  return out.slice(0, end);
}

/** Markdown for a block, with Markdown's escaping. */
function writeEscaped(block: PMNode, style: MarkdownStyle): string {
  const tree = blockToMdast(block);
  return tree ? stringify([tree], style, false) : "";
}

/** Whether the escaped Markdown for a block has the same words. */
function keepsWords(block: PMNode, style: MarkdownStyle): boolean {
  const written = writeEscaped(block, style);
  const { blocks } = parseMarkdown(block.type.schema, written);
  return wordsOf(blocks.map(({ node }) => node)) === wordsOf([block]);
}

/**
 * `block` as it can be written with escaping. Some things have no Markdown
 * even so: "**a.**" is not bold in front of a letter, and a line that starts
 * with a tag can end the paragraph. A line whose words would change gets
 * spaces for its line breaks or loses its formatting.
 */
function escapable(block: PMNode, style: MarkdownStyle): PMNode {
  // A section is written as its marker.
  if (block.type.name === SECTION || keepsWords(block, style)) return block;
  const simpler = mapLines(block, (line) => {
    const oneLine = withWritableBreaks(line, true);
    const forms = [
      line,
      oneLine,
      withoutFormatting(line),
      withoutFormatting(oneLine),
    ];
    return forms.find((node) => keepsWords(node, style)) ?? line;
  });
  return keepsWords(simpler, style) ? simpler : block;
}

/**
 * Writes one changed block. Text is first written exactly as typed; if that
 * would read back differently (a literal "*" that would start emphasis, for
 * example), the block is written again with Markdown's escaping.
 */
function freshBlock(
  node: PMNode,
  style: MarkdownStyle,
  allowMinimal: boolean,
): string {
  const mdast = blockToMdast(node);
  if (!mdast) return "";
  if (allowMinimal) {
    const minimal = stringify([mdast], style, true);
    const reparsed = parseMarkdown(node.type.schema, minimal).blocks;
    if (reparsed.length === 1 && reparsed[0]!.node.eq(withPlainBreaks(node)))
      return minimal;
  }
  return writeEscaped(escapable(node, style), style);
}

const LIST_TYPES = new Set(["bulletList", "orderedList"]);

/** Whether two blocks have the same Markdown; a section's is its marker. */
function sameBlock(a: PMNode, b: PMNode): boolean {
  return a.type.name === SECTION && b.type.name === SECTION
    ? a.attrs.id === b.attrs.id
    : a.eq(b);
}

/** The source of an unchanged block that moved into or out of a section. */
function sourceElsewhere(
  node: PMNode,
  elsewhere: readonly MarkdownSnapshot[],
): string | null {
  for (const { source, blocks } of elsewhere) {
    const block = blocks.find((b) => writable(b.node).eq(node));
    if (block) return source.slice(block.start, block.end);
  }
  return null;
}

/**
 * Markdown for `doc`, with a marker for each secret section in it. With the
 * snapshot it was loaded from, unchanged blocks are written exactly as they
 * were.
 */
export function serializeMarkdown(
  doc: PMNode,
  snapshot: MarkdownSnapshot | null = null,
): string {
  return writeBlocks(doc, snapshot, [...(snapshot?.sections.values() ?? [])]);
}

/**
 * The secret sections of `doc`, in order, each with its own Markdown. `text`
 * is the document's Markdown; a marker in it that the editor does not show as
 * a section, such as one inside a quote, keeps the section it was loaded with.
 */
export function serializeSections(
  doc: PMNode,
  text: string,
  snapshot: MarkdownSnapshot,
): DraftSection[] {
  const sections: DraftSection[] = [];
  doc.forEach((node) => {
    if (node.type.name !== SECTION) return;
    const { id, grantCount } = node.attrs as SecretSectionAttributes;
    const loaded = snapshot.sections.get(id);
    // A new section is written in the style of the text around it.
    const own = loaded ?? {
      ...snapshot,
      source: "",
      blocks: [],
      trailing: "",
    };
    const elsewhere = [snapshot, ...snapshot.sections.values()].filter(
      (other) => other !== loaded,
    );
    sections.push({ id, body: writeBlocks(node, own, elsewhere), grantCount });
  });
  const shown = new Set(sections.map((section) => section.id));
  return sectionsInText(text, [
    ...sections,
    ...snapshot.loadedSections.filter((section) => !shown.has(section.id)),
  ]);
}

/** Markdown for the blocks of a document or a section. */
function writeBlocks(
  doc: PMNode,
  snapshot: MarkdownSnapshot | null,
  elsewhere: readonly MarkdownSnapshot[],
): string {
  const children = contentBlocks(doc)
    .map(writable)
    .filter((child) => !isEmptyParagraph(child));
  const style = snapshot?.style ?? DEFAULT_STYLE;
  const trailing = snapshot?.trailing ?? "";
  const blocks = snapshot?.blocks ?? [];
  const loaded = blocks.map(({ node }) => writable(node));

  if (!children.length) {
    // An untouched empty or whitespace-only text stays as it was.
    return snapshot && !blocks.length ? snapshot.source : "";
  }

  // Each child is either a run of unchanged source blocks or a changed block.
  type Piece = { first: number; last: number } | { node: PMNode };
  const pieces: Piece[] = [];
  let next = 0;
  for (const child of children) {
    let match = -1;
    for (let q = next; q < blocks.length; q++) {
      if (sameBlock(loaded[q]!, child)) {
        match = q;
        break;
      }
    }
    if (match === -1) {
      pieces.push({ node: child });
      continue;
    }
    next = match + 1;
    const previous = pieces[pieces.length - 1];
    if (previous && "last" in previous && previous.last === match - 1) {
      previous.last = match;
    } else {
      pieces.push({ first: match, last: match });
    }
  }

  const only = pieces[0];
  if (
    snapshot &&
    pieces.length === 1 &&
    only &&
    "first" in only &&
    only.first === 0 &&
    only.last === blocks.length - 1
  ) {
    return snapshot.source;
  }

  // Two lists of the same kind next to each other would merge when written
  // with a blank line between them. Markdown's own writer separates them, so
  // such a document is written fresh as a whole.
  const adjacentLists = children.some(
    (child, i) =>
      i > 0 &&
      LIST_TYPES.has(child.type.name) &&
      child.type === children[i - 1]!.type,
  );
  if (adjacentLists) {
    const all = children
      .map((child) => blockToMdast(escapable(child, style)))
      .filter((b): b is Mdast.RootContent => b !== null);
    return stringify(all, style, false) + trailing;
  }

  const allowMinimal = !snapshot?.hasDefinitions;
  // Written blocks follow the source's line endings.
  const newline = snapshot?.newline ?? "\n";
  const leading =
    snapshot && blocks[0] ? snapshot.source.slice(0, blocks[0].start) : "";
  const parts = pieces.map((piece) =>
    "node" in piece
      ? (sourceElsewhere(piece.node, elsewhere) ??
        freshBlock(piece.node, style, allowMinimal).replaceAll("\n", newline))
      : snapshot!.source.slice(
          blocks[piece.first]!.start,
          blocks[piece.last]!.end,
        ),
  );
  const first = pieces[0]!;
  const keepLeading = "first" in first && first.first === 0;
  return (
    (keepLeading ? leading : "") +
    parts.filter(Boolean).join(newline + newline) +
    trailing
  );
}

/**
 * Replaces an editor's document with `markdown` without recording an undo
 * step, and returns the snapshot to serialize edits against.
 */
export function loadMarkdown(
  editor: Editor,
  markdown: string,
  sections: readonly DraftSection[] | null = null,
): MarkdownSnapshot {
  const snapshot = parseMarkdown(editor.schema, markdown, sections);
  editor
    .chain()
    .command(({ tr }) => {
      markLoaded(tr);
      return true;
    })
    .setMeta("addToHistory", false)
    .setContent(snapshot.doc.toJSON(), { emitUpdate: false })
    .run();
  return rebaseSnapshot(snapshot, editor.state.doc);
}
