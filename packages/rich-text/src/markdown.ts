import type * as Mdast from "mdast";
import { unified, type Data, type Processor } from "unified";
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
import { nodeKey } from "./block-matching.js";
import { RichTextError } from "./errors.js";
import { markAttributes } from "./inline-marks.js";
import {
  cutDeepLines,
  hasDeepFormatting,
  hasManyOpenComments,
  isDocumentDeeper,
  isTreeDeeper,
  tooDeep,
  tooManyOpenMarks,
} from "./markdown-depth.js";
import {
  isSectionId,
  markerId,
  sectionMarker,
  sectionsInText,
  type DraftSection,
} from "./section-markers.js";
import {
  MISSING_SECTION,
  SECTION,
  markLoaded,
  type SecretSectionAttributes,
} from "./secret-sections.js";
import { matchSame } from "./sequence-matching.js";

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

/** A table that is written without lining up its columns. */
interface LoreumWideTableNode extends Mdast.Node {
  type: "loreumWideTable";
  align: Mdast.AlignType[];
  children: Mdast.TableRow[];
}

declare module "mdast" {
  interface PhrasingContentMap {
    loreumReference: LoreumReferenceNode;
    loreumRaw: LoreumRawNode;
  }
  interface RootContentMap {
    loreumReference: LoreumReferenceNode;
    loreumRaw: LoreumRawNode;
    loreumWideTable: LoreumWideTableNode;
  }
  interface BlockContentMap {
    loreumRaw: LoreumRawNode;
    loreumWideTable: LoreumWideTableNode;
  }
}

// Private-use characters: Markdown leaves them alone. A text can hold them
// too, so tokenize makes placeholders that the text doesn't have.
const OPEN = "\uE000";
const CLOSE = "\uE001";

const parser = unified().use(remarkParse).use(remarkGfm).freeze();

/** A parser that reads some constructs of Markdown as plain text. */
function parserWithout(...constructs: string[]) {
  return unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(function (this: Processor) {
      const data = this.data();
      (data.micromarkExtensions ??= []).push({ disable: { null: constructs } });
    })
    .freeze();
}

const parserWithoutTables = parserWithout("table");
const FORMATTING = [
  "attention",
  "strikethrough",
  "labelStartImage",
  "labelStartLink",
  "labelEnd",
];
const parserWithoutFormatting = parserWithout("table", ...FORMATTING);
const parserWithoutTags = parserWithout("table", ...FORMATTING, "htmlText");

/**
 * Bounds on what a text is converted to. A short text can stand for a huge
 * table, because every row is as wide as the widest, and the time the parser
 * takes for the tables of a text grows with the square of their cells.
 */
export const MARKDOWN_LIMITS = {
  /**
   * Cells the tables of a text may have, with those added to short rows. A
   * table beyond it is kept as written, as one block.
   */
  tableCells: 20_000,
  /** With more "|" than this, no table of the text is read as one. */
  tablePipes: 10_000,
  /** The same for a text that is open with its tables shown. */
  openTablePipes: 15_000,
  /** Characters a table may take with its columns lined up. */
  alignedTable: 100_000,
  /**
   * Quotes, lists, formatting and links inside one another. Beyond it
   * parseMarkdown and serializeMarkdown throw.
   */
  nesting: 200,
} as const;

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
  newline: Newline;
  /** Whether tables were read as tables, or as plain lines. */
  tables: boolean;
  /** The text of each secret section shown in `doc`, by id. */
  sections: ReadonlyMap<string, MarkdownSnapshot>;
  /** Every section the text was loaded with, shown or not. */
  loadedSections: readonly DraftSection[];
}

type Newline = "\n" | "\r\n";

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
  /** Matches the placeholders, with the number of the reference. */
  placeholder: RegExp;
  /** Maps an offset in `text` back to the source. */
  toSource: (offset: number) => number;
}

/**
 * The start of the placeholders for a text: one that doesn't occur in it,
 * also not once character references such as "&#xE000;" are decoded.
 */
function placeholderStart(source: string): string {
  const decoded = source.replace(
    /&#(?:x([\da-f]{1,6})|(\d{1,7}));/gi,
    (_, hex: string | undefined, decimal: string) => {
      const code = hex ? parseInt(hex, 16) : Number(decimal);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    },
  );
  let start = OPEN;
  while (decoded.includes(start)) start += "x";
  return start;
}

function tokenize(source: string): Tokenized {
  const open = placeholderStart(source);
  const references = parseReferences(source);
  const raw: string[] = [];
  // After each placeholder: its end in `text`, and how far the source runs ahead.
  const shifts: { at: number; delta: number }[] = [];
  let text = "";
  let cursor = 0;
  let delta = 0;
  references.forEach((reference, i) => {
    const token = `${open}${i}${CLOSE}`;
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
  const placeholder = new RegExp(`${open}(\\d+)${CLOSE}`, "g");
  return { text, references, raw, placeholder, toSource };
}

// ── Markdown -> document ──

interface CellBudget {
  /** Table cells that may still be made for a text and its sections. */
  cells: number;
}

interface ParseContext extends CellBudget {
  tables: boolean;
}

class DocumentBuilder {
  /** For each quote and list item around a block, what a line has of it. */
  private readonly around: RegExp[] = [];

  constructor(
    private readonly schema: Schema,
    private readonly source: string,
    private readonly tokens: Tokenized,
    private readonly budget: CellBudget,
  ) {}

  /** An inline node other than text. */
  private leaf(
    name: string,
    attrs: Record<string, unknown> | null,
    marks: readonly Mark[],
  ): PMNode {
    const type = this.schema.nodes[name]!;
    return type.create(
      { ...attrs, ...markAttributes(type, marks) },
      null,
      marks,
    );
  }

  private restore(value: string): string {
    return value.replace(
      this.tokens.placeholder,
      (_, i: string) => this.tokens.raw[Number(i)]!,
    );
  }

  sourceRange(node: Mdast.Node): [number, number] {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? start;
    return [this.tokens.toSource(start), this.tokens.toSource(end)];
  }

  private sourceOf(node: Mdast.Node): string {
    const [start, end] = this.sourceRange(node);
    const [first, ...rest] = this.source.slice(start, end).split("\n");
    // Writing the quotes and list items adds their markers again.
    const lines = rest.map((line) =>
      this.around.reduce((left, marker) => left.replace(marker, ""), line),
    );
    return [first, ...lines].join("\n");
  }

  private inside<T>(marker: RegExp, build: () => T): T {
    this.around.push(marker);
    const built = build();
    this.around.pop();
    return built;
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
          this.inside(/^ {0,3}> ?/, () => this.blocksOrEmpty(node.children)),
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
      const start = item.position?.start.column ?? 0;
      const indent = (item.children[0]?.position?.start.column ?? 0) - start;
      const children = this.inside(
        new RegExp(`^ {0,${Math.max(0, indent)}}`),
        () => item.children.map((child) => this.block(child)),
      );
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
    const width = node.children.reduce(
      (widest, row) => Math.max(widest, row.children.length),
      0,
    );
    const cells = width * node.children.length;
    if (cells > this.budget.cells) return this.keepAsSource(node);
    this.budget.cells -= cells;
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
              this.leaf(
                "markdownInline",
                { source: this.sourceOf(node) },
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
            this.leaf(
              "image",
              {
                src: this.restore(node.url),
                alt: this.restore(node.alt ?? ""),
                title: node.title ? this.restore(node.title) : null,
              },
              marks,
            ),
          );
          break;
        default:
          // Raw HTML, footnote and reference-style links: kept as written.
          out.push(
            this.leaf("markdownInline", { source: this.sourceOf(node) }, marks),
          );
      }
    }
    return out;
  }

  private text(value: string, marks: readonly Mark[], out: PMNode[]) {
    let last = 0;
    for (const match of value.matchAll(this.tokens.placeholder)) {
      const at = match.index ?? 0;
      if (at > last) out.push(this.schema.text(value.slice(last, at), marks));
      const reference = this.tokens.references[Number(match[1])]!;
      out.push(
        this.leaf(
          "reference",
          { target: reference.target, label: reference.label },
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

/** How many "|" are in `text`, apart from those in references. */
function countPipes(text: string): number {
  const count = (part: string) => part.split("|").length - 1;
  return parseReferences(text).reduce(
    (pipes, { start, end }) => pipes - count(text.slice(start, end)),
    count(text),
  );
}

/** Each paragraph of a text as typed, with "x" for what is not plain words. */
function paragraphsOf(text: string, tree: Mdast.Root): string[] {
  const paragraphs: string[] = [];
  const open: Mdast.Nodes[] = [tree];
  for (let node = open.pop(); node; node = open.pop()) {
    if (!("children" in node)) continue;
    if (node.type !== "paragraph" && node.type !== "heading") {
      open.push(...(node.children as Mdast.Nodes[]));
      continue;
    }
    const words = node.children.map((child) =>
      child.type === "text"
        ? text.slice(child.position!.start.offset, child.position!.end.offset)
        : "x",
    );
    paragraphs.push(words.join(""));
  }
  return paragraphs;
}

/**
 * Throws when `text` is nested so deeply, or has so many marks that nothing
 * closes, that parsing it is slow or fails. What looks like marks may be code,
 * which only a parser can tell, so a text that seems too complex is parsed
 * without them first.
 */
function assertNotTooComplex(text: string) {
  const { nesting } = MARKDOWN_LIMITS;
  const cut = cutDeepLines(text, nesting);
  if (cut !== null && isTreeDeeper(parserWithoutTags.parse(cut), nesting))
    throw tooDeep();
  if (
    hasManyOpenComments(text) &&
    paragraphsOf(text, parserWithoutTags.parse(text)).some(hasManyOpenComments)
  )
    throw tooManyOpenMarks();
  if (
    hasDeepFormatting(text, nesting) &&
    paragraphsOf(text, parserWithoutFormatting.parse(text)).some((paragraph) =>
      hasDeepFormatting(paragraph, nesting),
    )
  )
    throw tooDeep();
}

export interface ParseOptions {
  /**
   * Whether to read tables as tables. Left out, the number of "|" in the
   * text and its sections decides. For a document that stays open, pass the
   * `tables` of the snapshot it was made from, or a text that grew would
   * turn its tables into plain lines.
   */
  tables?: boolean;
}

/** Whether to read the tables of a text; throws when it has too many cells. */
function readsTables(
  source: string,
  sections: readonly DraftSection[] | null,
  tables: boolean | undefined,
): boolean {
  const { tablePipes, openTablePipes } = MARKDOWN_LIMITS;
  const pipes = [source, ...(sections ?? []).map(({ body }) => body)].reduce(
    (sum, text) => sum + countPipes(text),
    0,
  );
  if (tables && pipes > openTablePipes)
    throw new RichTextError("too-complex", "The tables have too many cells");
  return tables ?? pipes <= tablePipes;
}

/** The syntax tree of a text; throws when it is nested too deeply. */
function parseTree(tokens: Tokenized, tables: boolean): Mdast.Root {
  assertNotTooComplex(tokens.text);
  const tree = (tables ? parser : parserWithoutTables).parse(tokens.text);
  if (isTreeDeeper(tree, MARKDOWN_LIMITS.nesting)) throw tooDeep();
  return tree;
}

/**
 * The syntax tree of a text, and where in the text an offset in the tree is:
 * the tree has a placeholder for each [[reference]]. Throws RichTextError when
 * the text is too complex.
 */
export function textTree(source: string): {
  tree: Mdast.Root;
  toSource: (offset: number) => number;
} {
  const tokens = tokenize(source);
  const tree = parseTree(tokens, readsTables(source, null, undefined));
  return { tree, toSource: tokens.toSource };
}

/**
 * Throws the RichTextError that parseMarkdown would throw for the same text,
 * sections and options. A document can hold more than its Markdown may, such
 * as a table that grew while it was open, so check what is written before
 * storing it as the only copy. It takes about as long as parsing. The message
 * says whether the tables or the nesting are too much.
 */
export function assertParseable(
  source: string,
  sections: readonly DraftSection[] | null = null,
  { tables }: ParseOptions = {},
): void {
  const read = readsTables(source, sections, tables);
  for (const text of [source, ...(sections ?? []).map(({ body }) => body)])
    parseTree(tokenize(text), read);
}

/**
 * Parses Markdown into a document for `schema`, remembering each block's
 * source. With `sections`, a marker line becomes its section, or a missing
 * section when the list has none for it. Throws RichTextError when the text
 * is nested too deeply to convert, or is asked to be read with tables and has
 * too many cells for that.
 */
export function parseMarkdown(
  schema: Schema,
  source: string,
  sections: readonly DraftSection[] | null = null,
  { tables }: ParseOptions = {},
): MarkdownSnapshot {
  return parseWithin(
    {
      cells: MARKDOWN_LIMITS.tableCells,
      tables: readsTables(source, sections, tables),
    },
    schema,
    source,
    sections,
  );
}

function parseWithin(
  context: ParseContext,
  schema: Schema,
  source: string,
  sections: readonly DraftSection[] | null,
): MarkdownSnapshot {
  const tokens = tokenize(source);
  const tree = parseTree(tokens, context.tables);
  const builder = new DocumentBuilder(schema, source, tokens, context);
  const sectionType = sections && schema.nodes[SECTION];
  const byId = new Map(
    [...(sections ?? [])].reverse().map((section) => [section.id, section]),
  );
  const shown = new Map<string, MarkdownSnapshot>();
  const block = (child: Mdast.RootContent): PMNode => {
    const id =
      sectionType && child.type === "html" ? markerId(child.value) : null;
    if (!sectionType || id === null) return builder.block(child);
    const section = byId.get(id);
    if (!section || shown.has(id)) {
      return schema.nodes[MISSING_SECTION]!.create({ id });
    }
    const body = parseWithin(context, schema, section.body, null);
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
    tables: context.tables,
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

/** Whether it is text outside inline code, which keeps its outer spaces. */
export const isPlainText = (node: PMNode | undefined) =>
  !!node?.isText && !node.marks.some(({ type }) => type.spec.code);

/**
 * The nodes of a line without the spaces at the start and end of each of its
 * rows. Markdown can hold those only as a code, "&#x20;", which people would
 * see in the change history and in exports, and they show nowhere.
 */
function withoutOuterSpaces(nodes: readonly PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  const trimEnd = () => {
    while (isPlainText(out[out.length - 1])) {
      const last = out.pop()!;
      const words = last.text!.replace(/[ \t]+$/, "");
      if (!words) continue;
      out.push(words === last.text ? last : last.cut(0, words.length));
      return;
    }
  };
  for (const node of nodes) {
    if (isBreak(node)) trimEnd();
    const startsRow = !out.length || isBreak(out[out.length - 1]!);
    if (!startsRow || !isPlainText(node)) {
      out.push(node);
      continue;
    }
    const spaces = /^[ \t]*/.exec(node.text!)![0].length;
    if (spaces < node.text!.length) out.push(spaces ? node.cut(spaces) : node);
  }
  trimEnd();
  return out;
}

/** A line of text with the spaces and line breaks Markdown can hold there. */
function withWritableBreaks(line: PMNode, oneLine: boolean): PMNode {
  const all: PMNode[] = [];
  line.forEach((child) => all.push(child));
  let nodes = withoutOuterSpaces(all);
  while (nodes.length && isBreak(nodes[nodes.length - 1]!))
    nodes = withoutOuterSpaces(nodes.slice(0, -1));
  if (!oneLine || !nodes.some(isBreak)) {
    const same =
      nodes.length === all.length && nodes.every((node, i) => node === all[i]);
    return same ? line : line.copy(Fragment.from(nodes));
  }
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

const isEmptyParagraph = (node: PMNode) =>
  node.type.name === "paragraph" && node.childCount === 0;

/**
 * The blocks of a quote or a list item without the empty paragraphs, which
 * have no Markdown. A quote needs a block, and an item starts with a paragraph.
 */
function withoutEmptyParagraphs(parent: PMNode, blocks: PMNode[]): PMNode[] {
  const kept = blocks.filter((block) => !isEmptyParagraph(block));
  const needsParagraph =
    parent.type.name === "listItem"
      ? kept[0]?.type.name !== "paragraph"
      : kept.length === 0;
  const empty = parent.type.schema.nodes.paragraph!.create();
  return needsParagraph ? [empty, ...kept] : kept;
}

/** Whether the next line can be read as more of the last paragraph in `block`. */
const endsInOpenLine = ({ type: { name } }: PMNode) =>
  name === "paragraph" || LIST_TYPES.has(name) || name === "blockquote";

/** Whether `block` is read as rows of a table above it without a blank line. */
const continuesTable = (block: PMNode) =>
  ["paragraph", "table", "markdownBlock", SECTION, MISSING_SECTION].includes(
    block.type.name,
  ) ||
  // It is written as lines of words above a line of "=" or "-".
  (block.type.name === "heading" && block.children.some(isBreak));

/**
 * Whether `block` is read as part of a paragraph above it unless a blank line
 * comes first. An empty first item even makes that paragraph a heading: "-".
 */
function continuesOpenLine(block: PMNode): boolean {
  if (!LIST_TYPES.has(block.type.name)) return continuesTable(block);
  const first = block.firstChild;
  return (
    !first ||
    first.children.every(isEmptyParagraph) ||
    (block.type.name === "orderedList" && (block.attrs.start ?? 1) !== 1)
  );
}

/** Whether two blocks of a list item are read as one without a blank line. */
const needBlankLine = (above: PMNode, below: PMNode) =>
  above.type.name === "table"
    ? continuesTable(below)
    : endsInOpenLine(above) &&
      (continuesOpenLine(below) ||
        (above.type.name === "blockquote" && below.type === above.type));

const writableBlocks = new WeakMap<PMNode, PMNode>();

function writableWithin(block: PMNode, parent: PMNode | null): PMNode {
  // The body of a section is written by itself.
  if (block.isLeaf || block.type.spec.code || block.type.name === SECTION)
    return block;
  // Only what becomes of a line depends on what it is in.
  if (block.isTextblock && parent)
    return withWritableBreaks(block, isOneLine(block, parent));
  let found = writableBlocks.get(block);
  if (!found) {
    found = block.isTextblock
      ? withWritableBreaks(block, isOneLine(block, null))
      : withWritableChildren(block);
    writableBlocks.set(block, found);
  }
  return found;
}

function withWritableChildren(block: PMNode): PMNode {
  let children: PMNode[] = [];
  block.forEach((child) => children.push(writableWithin(child, block)));
  if (block.type.name === "listItem" || block.type.name === "blockquote")
    children = withoutEmptyParagraphs(block, children);
  const written = children.filter((child) => !isEmptyParagraph(child));
  // One blank line between an item's blocks makes the whole item spread.
  if (
    block.type.name === "listItem" &&
    !block.attrs.spread &&
    written.some((child, i) => i > 0 && needBlankLine(written[i - 1]!, child))
  )
    return block.type.create(
      { ...block.attrs, spread: true },
      children,
      block.marks,
    );
  const same =
    children.length === block.childCount &&
    children.every((child, i) => child === block.child(i));
  return same ? block : block.copy(Fragment.from(children));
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

/**
 * What saving and reading makes of `block`, a child of `parent`, apart from the
 * body of a secret section. It has no line break at the end of a line, and no
 * spaces around one.
 */
export const asReadBack = (block: PMNode, parent: PMNode): PMNode =>
  withPlainBreaks(writableWithin(block, parent));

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

/** Neighbouring nodes of a line that all have one kind of formatting. */
interface FormattedSpan {
  mark: string;
  from: number;
  to: number;
}

const FORMATTING_MARKS = ["bold", "italic", "strike"];

function formattedSpans(line: PMNode): FormattedSpan[] {
  const spans: FormattedSpan[] = [];
  for (const mark of FORMATTING_MARKS) {
    let last: FormattedSpan | null = null;
    line.forEach((child, _, i) => {
      if (!child.marks.some(({ type }) => type.name === mark)) return;
      if (last?.to === i) last.to = i + 1;
      else spans.push((last = { mark, from: i, to: i + 1 }));
    });
  }
  return spans.sort((a, b) => a.from - b.from);
}

/** A line of text with only `spans` of its bold, italic, and strikethrough. */
function withOnlySpans(line: PMNode, spans: readonly FormattedSpan[]): PMNode {
  const nodes: PMNode[] = [];
  line.forEach((child, _, i) =>
    nodes.push(
      child.mark(
        child.marks.filter(
          ({ type: { name } }) =>
            !FORMATTING_MARKS.includes(name) ||
            spans.some(
              ({ mark, from, to }) => mark === name && from <= i && i < to,
            ),
        ),
      ),
    ),
  );
  return line.copy(Fragment.from(nodes));
}

/**
 * A line of text with as much of its formatting as `keeps` allows, or null
 * when it does not even allow the line without formatting.
 */
function withKeptSpans(
  line: PMNode,
  keeps: (line: PMNode) => boolean,
): PMNode | null {
  let best = withOnlySpans(line, []);
  if (!keeps(best)) return null;
  const kept: FormattedSpan[] = [];
  const add = (spans: FormattedSpan[]) => {
    if (!spans.length) return;
    const more = withOnlySpans(line, [...kept, ...spans]);
    if (keeps(more)) {
      kept.push(...spans);
      best = more;
    } else if (spans.length > 1) {
      const middle = spans.length >> 1;
      add(spans.slice(0, middle));
      add(spans.slice(middle));
    }
  };
  add(formattedSpans(line));
  return best;
}

/** `block` with `change` made to each line of text in it. */
function mapLines(block: PMNode, change: (line: PMNode) => PMNode): PMNode {
  if (block.isLeaf || block.type.spec.code) return block;
  if (block.isTextblock) return change(block);
  const children: PMNode[] = [];
  block.forEach((child) => children.push(mapLines(child, change)));
  return block.copy(Fragment.from(children));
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
    case "table":
      return tableToMdast(node, cellToMdast);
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

const cellToMdast = (cell: PMNode): Mdast.TableCell => ({
  type: "tableCell",
  children: cell.firstChild ? inlineToMdast(cell.firstChild, true) : [],
});

function tableToMdast(
  table: PMNode,
  toCell: (cell: PMNode) => Mdast.TableCell,
): Mdast.RootContent {
  const rows: Mdast.TableRow[] = [];
  const align: Mdast.AlignType[] = [];
  table.forEach((row, _, r) => {
    const cells: Mdast.TableCell[] = [];
    row.forEach((cell) => {
      if (r === 0) align.push((cell.attrs.align as Mdast.AlignType) ?? null);
      cells.push(toCell(cell));
    });
    rows.push({ type: "tableRow", children: cells });
  });
  return fitsAligned(rows)
    ? { type: "table", align, children: rows }
    : { type: "loreumWideTable", align, children: rows };
}

/** Whether a table stays short enough when each column is made even. */
function fitsAligned(rows: readonly Mdast.TableRow[]): boolean {
  const widths: number[] = [];
  const measure = (node: Mdast.Nodes): number => {
    if ("children" in node)
      return (node.children as Mdast.Nodes[]).reduce(
        (sum, child) => sum + measure(child),
        0,
      );
    if (node.type === "loreumReference")
      return formatReference(node.target, node.label).length;
    if (node.type === "image") return node.url.length + (node.alt?.length ?? 0);
    return "value" in node ? node.value.length : 1;
  };
  for (const row of rows)
    row.children.forEach((cell, column) => {
      widths[column] = Math.max(widths[column] ?? 0, measure(cell));
    });
  const line = widths.reduce((sum, width) => sum + width + 3, 1);
  return line * rows.length <= MARKDOWN_LIMITS.alignedTable;
}

type MarkdownHandler = NonNullable<
  NonNullable<StringifyOptions["handlers"]>["table"]
>;

/**
 * Writes a table with one space around each cell. Only the first row, which
 * decides how many columns are shown, gets the cells it lacks.
 */
function wideTable(
  node: LoreumWideTableNode,
  _parent: unknown,
  state: Parameters<MarkdownHandler>[2],
  info: Parameters<MarkdownHandler>[3],
): string {
  const leaveTable = state.enter("table");
  const rows = node.children.map((row) => {
    const leaveRow = state.enter("tableRow");
    const cells = row.children.map((cell) =>
      state.handle(cell, row, state, info),
    );
    leaveRow();
    return cells;
  });
  leaveTable();
  const width = rows.reduce((widest, row) => Math.max(widest, row.length), 0);
  const [head = [], ...body] = rows;
  const columns = Array.from({ length: width }, (_, i) => i);
  const rule = columns.map((i) => {
    const align = node.align[i];
    const start = align === "left" || align === "center" ? ":" : "-";
    return `${start}-${align === "right" || align === "center" ? ":" : "-"}`;
  });
  return [columns.map((i) => head[i] ?? ""), rule, ...body]
    .map((cells) => `| ${cells.join(" | ")} |`)
    .join("\n");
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
      loreumWideTable: wideTable,
      // Plain text as typed, with only a literal "[[" escaped so it does not
      // become a reference. Used only when re-parsing proves it reads back
      // the same.
      ...(minimalEscaping
        ? { text: (node: Mdast.Text) => node.value.replaceAll("[[", "\\[[") }
        : {}),
    },
  };
}

type WriterExtension = NonNullable<Data["toMarkdownExtensions"]>[number];

/**
 * Leaves the start of a line that could begin a table as it is, for a text
 * whose tables are plain lines: an escape would destroy them.
 */
function keepTableLines(extensions: WriterExtension[]): WriterExtension[] {
  return extensions.map((extension) => ({
    ...extension,
    ...(extension.extensions
      ? { extensions: keepTableLines(extension.extensions) }
      : {}),
    ...(extension.handlers?.table
      ? { unsafe: extension.unsafe?.filter(({ atBreak }) => !atBreak) }
      : {}),
  }));
}

function markdownWriter(
  style: MarkdownStyle,
  minimalEscaping: boolean,
  tables: boolean,
) {
  return unified()
    .use(remarkGfm)
    .use(function (this: Processor) {
      const data = this.data();
      if (!tables)
        data.toMarkdownExtensions = keepTableLines(
          data.toMarkdownExtensions ?? [],
        );
    })
    .use(remarkStringify, stringifyOptions(style, minimalEscaping))
    .freeze();
}

/** Making a writer takes longer than writing a short block with it. */
const writers = new Map<string, ReturnType<typeof markdownWriter>>();

type WrittenForm = Pick<MarkdownSnapshot, "style" | "tables">;

/** There are few styles: each part of one has two or three values. */
const formKey = ({ style, tables }: WrittenForm, minimalEscaping: boolean) =>
  `${Object.values(style).join("")}${minimalEscaping}${tables}`;

function stringify(
  children: (Mdast.RootContent | Mdast.TableCell)[],
  form: WrittenForm,
  minimalEscaping: boolean,
): string {
  const key = formKey(form, minimalEscaping);
  let writer = writers.get(key);
  if (!writer)
    writers.set(
      key,
      (writer = markdownWriter(form.style, minimalEscaping, form.tables)),
    );
  const out = writer.stringify({
    type: "root",
    children: children as Mdast.RootContent[],
  });
  let end = out.length;
  while (end > 0 && out[end - 1] === "\n") end--;
  return out.slice(0, end);
}

/** The blocks `text` is read as, or null when reading it takes too long. */
function readBack(
  text: string,
  schema: Schema,
  tables: boolean,
): PMNode[] | null {
  if (tables && countPipes(text) > MARKDOWN_LIMITS.tablePipes) return null;
  try {
    const { blocks } = parseMarkdown(schema, text, null, { tables });
    return blocks.map(({ node }) => node);
  } catch (error) {
    // Plain words such as ">>>>" can look like something nested too deeply.
    if (error instanceof RichTextError) return null;
    throw error;
  }
}

/**
 * What is written and read back by itself: a block, an item of a list, or a
 * cell of a table. After an edit, only the units that changed are written
 * again, however long their list or table is.
 */
interface Unit {
  write(node: PMNode, form: WrittenForm, minimal: boolean): string;
  /** What `texts` are read as together, or null when that takes too long. */
  read(texts: string[], form: WrittenForm, schema: Schema): PMNode[] | null;
  /** The part of a unit to compare; the rest says nothing on its words. */
  compared(node: PMNode): Fragment;
  /** One line of `node` as a unit that shows how the line is written. */
  ofLine(line: PMNode, node: PMNode): [PMNode, Unit];
  texts: WeakMap<PMNode, Map<string, string>>;
}

const BLOCK: Unit = {
  write: (node, form, minimal) => {
    const tree = blockToMdast(node);
    return tree ? stringify([tree], form, minimal) : "";
  },
  read: (texts, form, schema) =>
    readBack(texts.join("\n\n"), schema, form.tables),
  compared: (node) => Fragment.from(node),
  ofLine: (line) => [line, BLOCK],
  texts: new WeakMap(),
};

/** An item, written as it is in a bulleted list, without the bullet. */
const ITEM: Unit = {
  write: (node, form, minimal) => {
    const list = node.type.schema.nodes.bulletList!.create(null, node);
    return BLOCK.write(list, form, minimal).slice(1);
  },
  read: (texts, form, schema) => {
    // No line of dashes or stars can be part of this marker.
    const text = texts.map((item) => `+${item}`).join("\n");
    const blocks = readBack(text, schema, form.tables);
    return blocks && (blocks.length === 1 ? childrenOf(blocks[0]!) : []);
  },
  // Whether an item is spread also depends on the items around it.
  compared: (node) => node.content,
  ofLine: BLOCK.ofLine,
  texts: new WeakMap(),
};

const CELL: Unit = {
  write: (node, form, minimal) => stringify([cellToMdast(node)], form, minimal),
  read: (texts, form, schema) => {
    const rows = ["", "-", ...texts].map((cell) => `| ${cell} |`);
    const blocks = readBack(rows.join("\n"), schema, form.tables);
    if (!blocks) return null;
    return blocks.length === 1
      ? childrenOf(blocks[0]!)
          .slice(1)
          .flatMap((row) => childrenOf(row))
      : [];
  },
  compared: (node) => node.content,
  ofLine: (line, node) => [node.copy(Fragment.from(line)), CELL],
  texts: new WeakMap(),
};

function childrenOf(node: PMNode): PMNode[] {
  const children: PMNode[] = [];
  node.forEach((child) => children.push(child));
  return children;
}

/**
 * Markdown for each of `nodes`. Text is first written exactly as typed; what
 * would read back differently (a literal "*" that would start emphasis, for
 * example) is written again with Markdown's escaping, and then only its words
 * have to be the same.
 */
function writeUnits(
  nodes: readonly PMNode[],
  unit: Unit,
  form: WrittenForm,
  minimal: boolean,
): string[] {
  const key = formKey(form, minimal);
  const changed = nodes.filter((node) => !unit.texts.get(node)?.has(key));
  const written = changed.map((node) => unit.write(node, form, minimal));
  const failed = unitsReadDifferently(changed, written, unit, form, minimal);
  const again = failed.map((i) => changed[i]!);
  const others = minimal
    ? writeUnits(again, unit, form, false)
    : again.map((node) => unit.write(escapable(node, unit, form), form, false));
  failed.forEach((i, at) => (written[i] = others[at]!));
  changed.forEach((node, i) => {
    let texts = unit.texts.get(node);
    if (!texts) unit.texts.set(node, (texts = new Map()));
    texts.set(key, written[i]!);
  });
  return nodes.map((node) => unit.texts.get(node)!.get(key)!);
}

/**
 * Which of `nodes` don't read back from `written` as the same content, or as
 * the same words when they are escaped. All are read together, and in halves
 * when one of them differs, because starting the parser takes longer than
 * reading a short text.
 */
function unitsReadDifferently(
  nodes: readonly PMNode[],
  written: readonly string[],
  unit: Unit,
  form: WrittenForm,
  minimal: boolean,
): number[] {
  const failed: number[] = [];
  const same = (read: PMNode, node: PMNode) =>
    minimal
      ? unit.compared(read).eq(unit.compared(withPlainBreaks(node)))
      : wordsOf([read]) === wordsOf([node]);
  const check = (from: number, to: number) => {
    if (from >= to) return;
    const texts = written.slice(from, to);
    const read = unit.read(texts, form, nodes[from]!.type.schema);
    if (read?.length === to - from) {
      if (read.every((node, i) => same(node, nodes[from + i]!))) return;
    } else if (to - from === 1 && !minimal) {
      // One node may be read as several blocks with the same words.
      if (!read || wordsOf(read) === wordsOf([nodes[from]!])) return;
    }
    if (to - from === 1) {
      failed.push(from);
      return;
    }
    const middle = (from + to) >> 1;
    check(from, middle);
    check(middle, to);
  };
  check(0, nodes.length);
  return failed;
}

/**
 * `node` as it can be written with escaping. Some things have no Markdown
 * even so: "~~a.~~" is not struck in front of a letter, and a line that starts
 * with a tag can end the paragraph. A line whose words would change gets
 * spaces for its line breaks or loses the formatting that can't be written.
 */
function escapable(node: PMNode, unit: Unit, form: WrittenForm): PMNode {
  const keepsWords = (part: PMNode, as: Unit) =>
    !unitsReadDifferently(
      [part],
      [as.write(part, form, false)],
      as,
      form,
      false,
    ).length;
  const simpler = mapLines(node, (line) => {
    const keeps = (changed: PMNode) =>
      keepsWords(...unit.ofLine(changed, node));
    const oneLine = withWritableBreaks(line, true);
    return (
      [line, oneLine].find(keeps) ??
      withKeptSpans(line, keeps) ??
      withKeptSpans(oneLine, keeps) ??
      line
    );
  });
  return keepsWords(simpler, unit) ? simpler : node;
}

const LIST_TYPES = new Set(["bulletList", "orderedList"]);

/**
 * Writes changed blocks, with escaping only where it is needed, or everywhere
 * for a text whose links can depend on definitions elsewhere in it. A list
 * gets another marker than a list of its kind right before it.
 */
function freshBlocks(
  nodes: readonly PMNode[],
  form: WrittenForm,
  minimal: boolean,
): string[] {
  const isWhole = ({ type: { name } }: PMNode) =>
    !LIST_TYPES.has(name) &&
    !(name === "table" && form.tables) &&
    name !== SECTION &&
    name !== MISSING_SECTION;
  const whole = writeUnits(
    nodes.filter(isWhole),
    BLOCK,
    form,
    minimal,
  ).values();
  let marker: string | null = null;
  return nodes.map((node) => {
    const before = marker;
    marker = null;
    if (isWhole(node)) return whole.next().value!;
    if (node.type.name === "table") return writeTable(node, form, minimal);
    if (!LIST_TYPES.has(node.type.name))
      return sectionMarker(node.attrs.id as string);
    marker = listMarker(node, form.style, before);
    return writeList(node, marker, form, minimal);
  });
}

function writeTable(
  table: PMNode,
  form: WrittenForm,
  minimal: boolean,
): string {
  const cells = childrenOf(table).flatMap(childrenOf);
  const texts = writeUnits(cells, CELL, form, minimal).values();
  const tree = tableToMdast(table, () => ({
    type: "tableCell",
    children: [{ type: "loreumRaw", value: texts.next().value! }],
  }));
  return stringify([tree], form, minimal);
}

/** The bullet of a list, or what follows the numbers of an ordered one. */
function listMarker(
  list: PMNode,
  { bullet, bulletOrdered, rule }: MarkdownStyle,
  before: string | null,
): string {
  if (list.type.name === "orderedList")
    return bulletOrdered !== before
      ? bulletOrdered
      : before === "."
        ? ")"
        : ".";
  // "- ---" is a line, not an item with a line in it.
  const startsWithRule =
    bullet === rule &&
    childrenOf(list).some(
      (item) => contentBlocks(item)[0]?.type.name === "horizontalRule",
    );
  if (bullet !== before && !startsWithRule) return bullet;
  return bullet === "-" ? "*" : "-";
}

function writeList(
  list: PMNode,
  marker: string,
  form: WrittenForm,
  minimal: boolean,
): string {
  const start = (list.attrs.start as number | null | undefined) ?? 1;
  const first = start < 0 ? 1 : start;
  const items = writeUnits(childrenOf(list), ITEM, form, minimal);
  const lines =
    list.type.name === "bulletList"
      ? items.map((item) => marker + item)
      : items.map((item, i) => {
          const number = `${first + i}${marker}`;
          // The lines of an item start below its first word.
          const indent = " ".repeat(number.length - 1);
          return number + item.replace(/(\r?\n|\r)(?=[^\r\n])/g, `$1${indent}`);
        });
  return lines.join(list.attrs.spread ? "\n\n" : "\n");
}

/** Whether two blocks have the same Markdown; a section's is its marker. */
function sameBlock(a: PMNode, b: PMNode): boolean {
  return a.type.name === SECTION && b.type.name === SECTION
    ? a.attrs.id === b.attrs.id
    : a.eq(b);
}

interface BlockKeys {
  /** The key of each block. */
  keys: string[];
  /** The first block with each key. */
  first: Map<string, SourceBlock>;
}

const keysOfBlocks = new WeakMap<readonly SourceBlock[], BlockKeys>();

const blockKey = (node: PMNode) =>
  node.type.name === SECTION
    ? sectionMarker(node.attrs.id as string)
    : nodeKey(node);

/** The keys of a snapshot's blocks, which are made once for each snapshot. */
function blockKeys(blocks: readonly SourceBlock[]): BlockKeys {
  let found = keysOfBlocks.get(blocks);
  if (!found) {
    const keys = blocks.map(({ node }) => blockKey(writable(node)));
    const first = new Map<string, SourceBlock>();
    keys.forEach((key, i) => {
      if (!first.has(key)) first.set(key, blocks[i]!);
    });
    keysOfBlocks.set(blocks, (found = { keys, first }));
  }
  return found;
}

/** The source of an unchanged block that moved into or out of a section. */
function sourceElsewhere(
  node: PMNode,
  elsewhere: readonly MarkdownSnapshot[],
): string | null {
  if (!elsewhere.some(({ blocks }) => blocks.length)) return null;
  const key = blockKey(node);
  for (const { source, blocks } of elsewhere) {
    const block = blockKeys(blocks).first.get(key);
    if (block && writable(block.node).eq(node))
      return source.slice(block.start, block.end);
  }
  return null;
}

/**
 * Markdown for `doc`, with a marker for each secret section in it. With the
 * snapshot it was loaded from, unchanged blocks are written exactly as they
 * were. Throws RichTextError when what it would write can't be read back: the
 * document is nested too deeply, or a section has no valid id.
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
 * Throws RichTextError when two sections have one id, because only one body
 * could be saved.
 */
export function serializeSections(
  doc: PMNode,
  text: string,
  snapshot: MarkdownSnapshot,
): DraftSection[] {
  const sections: DraftSection[] = [];
  const shown = new Set<string>();
  doc.forEach((node) => {
    if (node.type.name !== SECTION) return;
    const { id, grantCount } = node.attrs as SecretSectionAttributes;
    if (!isSectionId(id))
      throw new RichTextError("damaged", "A secret section has no valid id");
    if (shown.has(id))
      throw new RichTextError("damaged", "Two secret sections have one id");
    shown.add(id);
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
  return sectionsInText(text, [
    ...sections,
    ...snapshot.loadedSections.filter((section) => !shown.has(section.id)),
  ]);
}

const lineEndings = (text: string, newline: Newline) =>
  text.replace(/\r?\n/g, newline);

/** Markdown for the blocks of a document or a section. */
function writeBlocks(
  doc: PMNode,
  snapshot: MarkdownSnapshot | null,
  elsewhere: readonly MarkdownSnapshot[],
): string {
  if (isDocumentDeeper(doc, MARKDOWN_LIMITS.nesting)) throw tooDeep();
  const children = contentBlocks(doc)
    .map(writable)
    .filter((child) => !isEmptyParagraph(child));
  const {
    style = DEFAULT_STYLE,
    tables = true,
    hasDefinitions = false,
    newline = "\n",
  } = snapshot ?? {};
  const trailing = snapshot?.trailing ?? "";
  const blocks = snapshot?.blocks ?? [];

  if (!children.length) {
    // An untouched empty or whitespace-only text stays as it was.
    return snapshot && !blocks.length ? snapshot.source : "";
  }

  // Each child is either a run of unchanged source blocks or a changed block.
  type Piece = { first: number; last: number } | { node: PMNode };
  const pieces: Piece[] = [];
  const matches = new Map(
    matchSame({
      before: blocks.length,
      after: children.length,
      same: (block, child) =>
        sameBlock(writable(blocks[block]!.node), children[child]!),
      beforeKey: (block) => blockKeys(blocks).keys[block]!,
      afterKey: (child) => blockKey(children[child]!),
      weight: (key) => key.length,
    }).map(([block, child]) => [child, block]),
  );
  children.forEach((child, i) => {
    const match = matches.get(i);
    if (match === undefined) {
      pieces.push({ node: child });
      return;
    }
    const previous = pieces[pieces.length - 1];
    if (previous && "last" in previous && previous.last === match - 1) {
      previous.last = match;
    } else {
      pieces.push({ first: match, last: match });
    }
  });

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
    const written = freshBlocks(children, { style, tables }, false);
    return (
      lineEndings(written.filter(Boolean).join("\n\n"), newline) + trailing
    );
  }

  const leading =
    snapshot && blocks[0] ? snapshot.source.slice(0, blocks[0].start) : "";
  const moved = pieces.map((piece) =>
    "node" in piece ? sourceElsewhere(piece.node, elsewhere) : null,
  );
  const changed = pieces.flatMap((piece, i) =>
    "node" in piece && moved[i] === null ? [piece.node] : [],
  );
  const fresh = freshBlocks(
    changed,
    { style, tables },
    !hasDefinitions,
  ).values();
  const parts = pieces.map((piece, i) =>
    "node" in piece
      ? // A block that is kept as source may have either line ending.
        (moved[i] ?? lineEndings(fresh.next().value!, newline))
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
