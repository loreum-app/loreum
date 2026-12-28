import type * as Mdast from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import {
  xmlSafe,
  type Block,
  type Formatting,
  type Inline,
  type SceneBlocks,
  type SceneText,
  type WrittenSize,
} from "./manuscript";

/*
 * The one place that knows how a scene's text is written: Markdown, as the
 * web app shows it (components/references/reference-markdown.tsx).
 */

// XML forbids both, so xmlSafe has removed any the text had.
const OPEN = "\ufffe";
const CLOSE = "\uffff";
const LINK_MARK = /\ufffe(\d+)\uffff/g;

/** What stands for a text's link number `index` while Markdown is read. */
export const linkMark = (index: number) => `${OPEN}${index}${CLOSE}`;

export const PICTURE_PREFIX = "image:";
const COMMENT = /<!--[\s\S]*?-->/g;
const LINE_BREAK = /^<br\s*\/?>$/i;
const WEB_ADDRESS = /^(https?:\/\/|mailto:)/i;

/** About how many bytes of XML each takes in a Word file, without its text. */
const BYTES = { block: 200, cell: 300, inline: 150, picture: 1500 };

const parser = unified().use(remarkParse).use(remarkGfm).freeze();

/** Reads a scene, and adds what it takes in the file to `size`. */
export function readScene(
  { text, words }: SceneText,
  size: WrittenSize,
): SceneBlocks {
  return new SceneReader(words, size).read(parser.parse(text));
}

class SceneReader {
  private readonly definitions = new Map<string, Mdast.Definition>();
  private readonly noteTexts = new Map<string, Mdast.FootnoteDefinition>();
  private readonly noteIndexes = new Map<string, number>();
  private inNote = false;

  constructor(
    private readonly words: readonly string[],
    private readonly size: WrittenSize,
  ) {}

  read(tree: Mdast.Root): SceneBlocks {
    this.collectDefinitions(tree);
    const blocks = this.blocks(tree.children);
    // Notes refer to no other notes, so the list is complete here.
    this.inNote = true;
    const notes = [...this.noteIndexes.keys()].map((id) =>
      this.blocks(this.noteTexts.get(id)!.children),
    );
    return { blocks, notes };
  }

  private collectDefinitions(node: Mdast.Nodes) {
    if (node.type === "definition" && !this.definitions.has(node.identifier))
      this.definitions.set(node.identifier, node);
    if (
      node.type === "footnoteDefinition" &&
      !this.noteTexts.has(node.identifier)
    )
      this.noteTexts.set(node.identifier, node);
    if ("children" in node)
      for (const child of node.children) this.collectDefinitions(child);
  }

  private blocks(nodes: readonly Mdast.RootContent[]): Block[] {
    return nodes.flatMap((node) => this.block(node));
  }

  private block(node: Mdast.RootContent): Block[] {
    this.size.add(BYTES.block);
    switch (node.type) {
      case "paragraph":
        return this.paragraph(this.inline(node.children));
      case "heading":
        return [
          {
            kind: "heading",
            level: node.depth,
            content: trimmed(this.inline(node.children)),
          },
        ];
      case "blockquote":
        return [{ kind: "quote", blocks: this.blocks(node.children) }];
      case "list":
        return [
          {
            kind: "list",
            ordered: Boolean(node.ordered),
            start: node.start ?? 1,
            items: node.children.map((item) => this.item(item)),
          },
        ];
      case "code":
        return [{ kind: "code", text: this.withWords(node.value) }];
      case "thematicBreak":
        return [{ kind: "rule" }];
      case "table": {
        // Each row is written with as many cells as the longest.
        const columns = Math.max(
          ...node.children.map((row) => row.children.length),
        );
        this.size.add(node.children.length * columns * BYTES.cell);
        return [
          {
            kind: "table",
            align: (node.align ?? []).map((align) => align ?? null),
            rows: node.children.map((row) =>
              row.children.map((cell) => trimmed(this.inline(cell.children))),
            ),
          },
        ];
      }
      case "html": {
        const text = node.value.replace(COMMENT, "");
        return this.paragraph(
          text
            .split("\n")
            .flatMap((line, i): Inline[] => [
              ...(i ? [{ kind: "break" } as const] : []),
              { kind: "text", text: this.withWords(line) },
            ]),
        );
      }
      case "definition":
      case "footnoteDefinition":
        return [];
      default:
        return this.paragraph(this.inline([node as Mdast.PhrasingContent]));
    }
  }

  private paragraph(nodes: Inline[]): Block[] {
    const content = trimmed(nodes);
    return content.length ? [{ kind: "paragraph", content }] : [];
  }

  private item(item: Mdast.ListItem): Block[] {
    const blocks = this.blocks(item.children);
    if (typeof item.checked !== "boolean") return blocks;
    const box: Inline = { kind: "text", text: item.checked ? "☑ " : "☐ " };
    const [first, ...rest] = blocks;
    return first?.kind === "paragraph"
      ? [{ ...first, content: [box, ...first.content] }, ...rest]
      : [{ kind: "paragraph", content: [box] }, ...blocks];
  }

  private inline(
    nodes: readonly Mdast.PhrasingContent[],
    formatting: Formatting = {},
  ): Inline[] {
    return nodes.flatMap((node): Inline[] => {
      this.size.add(BYTES.inline);
      switch (node.type) {
        case "text":
          return this.text(node.value.replace(/[\r\n\t]+/g, " "), formatting);
        case "strong":
          return this.inline(node.children, { ...formatting, bold: true });
        case "emphasis":
          return this.inline(node.children, { ...formatting, italic: true });
        case "delete":
          return this.inline(node.children, { ...formatting, strike: true });
        case "inlineCode":
          return this.text(node.value, { ...formatting, code: true });
        case "break":
          return [{ kind: "break" }];
        case "link":
          return this.inline(node.children, this.linked(node.url, formatting));
        case "linkReference": {
          const url = this.definitions.get(node.identifier)?.url ?? "";
          return this.inline(node.children, this.linked(url, formatting));
        }
        case "image":
          return this.picture(node.url, node.alt, formatting);
        case "imageReference":
          return this.picture(
            this.definitions.get(node.identifier)?.url ?? "",
            node.alt,
            formatting,
          );
        case "footnoteReference":
          return this.note(node, formatting);
        case "html":
          if (LINE_BREAK.test(node.value)) return [{ kind: "break" }];
          return this.text(node.value.replace(COMMENT, ""), formatting);
        // @loreum/rich-text declares these for its own parser. This parser
        // never produces them.
        case "loreumReference":
        case "loreumRaw":
          return [];
      }
    });
  }

  private text(value: string, formatting: Formatting): Inline[] {
    const text = this.withWords(value);
    return text ? [{ kind: "text", text, ...formatting }] : [];
  }

  private withWords(value: string): string {
    return xmlSafe(
      value.replace(LINK_MARK, (_, index) => this.words[Number(index)] ?? ""),
    );
  }

  private linked(url: string, formatting: Formatting): Formatting {
    if (!WEB_ADDRESS.test(url) || !URL.canParse(url)) return formatting;
    const href = strictAddress(new URL(url));
    this.size.add(href.replaceAll("&", "&amp;").length);
    return { ...formatting, href };
  }

  private picture(
    url: string,
    alt: string | null | undefined,
    formatting: Formatting,
  ): Inline[] {
    const caption = this.withWords(alt ?? "").trim();
    if (!url.startsWith(PICTURE_PREFIX)) return this.text(caption, formatting);
    this.size.add(BYTES.picture);
    return [{ kind: "picture", id: url.slice(PICTURE_PREFIX.length), caption }];
  }

  private note(
    node: Mdast.FootnoteReference,
    formatting: Formatting,
  ): Inline[] {
    const id = node.identifier;
    if (this.inNote || !this.noteTexts.has(id))
      return this.text(`[^${node.label ?? id}]`, formatting);
    let index = this.noteIndexes.get(id);
    if (index === undefined)
      this.noteIndexes.set(id, (index = this.noteIndexes.size));
    return [{ kind: "note", index }];
  }
}

/**
 * The address with every character RFC 3986 forbids escaped. Browsers accept
 * more than Word does, which can't open a file with one malformed link.
 */
function strictAddress({ href, host }: URL): string {
  const [address, ...fragment] = href.split("#");
  const strict = [address, ...(fragment.length ? [fragment.join("%23")] : [])]
    .join("#")
    .replace(/%(?![\da-f]{2})/gi, "%25")
    .replace(/[^\w\-.~:/?#[\]@!$&'()*+,;=%]/g, encodeURIComponent);
  // Brackets belong only around an IPv6 host.
  return host.startsWith("[")
    ? strict
    : strict.replace(/[[\]]/g, encodeURIComponent);
}

/** Inline content without blank text and line breaks at its ends. */
function trimmed(nodes: readonly Inline[]): Inline[] {
  const isBlank = (node: Inline | undefined) =>
    node?.kind === "break" ||
    (node?.kind === "text" && !node.code && !node.text.trim());
  let from = 0;
  let to = nodes.length;
  while (from < to && isBlank(nodes[from])) from += 1;
  while (to > from && isBlank(nodes[to - 1])) to -= 1;
  return nodes.slice(from, to);
}
