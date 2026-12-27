import {
  Extension,
  InputRule,
  Node,
  getSchema,
  mergeAttributes,
  type AnyExtension,
} from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";
import type { Transaction } from "@tiptap/pm/state";
import { formatReference, parseReferences } from "@loreum/references";
import { InlineMarks } from "./inline-marks.js";
import {
  MISSING_SECTION,
  MissingSection,
  SECTION,
  SecretSection,
  SecretSectionEditing,
} from "./secret-sections.js";

// The extensions add their commands to TipTap's types. Without these lines the
// built package would not mention them, and callers could not use the commands.
export type {} from "@tiptap/starter-kit";
export type {} from "@tiptap/extension-table";

/*
 * The document model of the rich text editor. Everything here has a Markdown
 * form (see markdown.ts), and nothing here needs React, so the Markdown
 * conversion can be tested against the same schema the editor uses.
 */

/** A [[Target]] or [[Target|shown text]] reference, edited as one unit. */
export const Reference = Node.create({
  name: "reference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      target: { default: "" },
      label: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-reference-target]",
        getAttrs: (el) => ({
          target: el.getAttribute("data-reference-target") ?? "",
          label: el.getAttribute("data-reference-label"),
        }),
      },
    ];
  },

  renderHTML({ node }) {
    const { target, label } = node.attrs as ReferenceAttributes;
    return [
      "span",
      {
        "data-reference-target": target,
        ...(label ? { "data-reference-label": label } : {}),
      },
      label ?? target,
    ];
  },

  // Copying a reference as plain text keeps its Markdown form.
  renderText({ node }) {
    const { target, label } = node.attrs as ReferenceAttributes;
    return formatReference(target, label);
  },

  addInputRules() {
    return [
      // Typing the closing "]]" of a complete reference turns it into one.
      new InputRule({
        find: /\[\[[^[\]\n]+\]\]$/,
        handler: ({ state, range, match }) => {
          const before = state.doc.textBetween(
            Math.max(0, range.from - 1),
            range.from,
          );
          if (before === "\\") return null;
          const [reference] = parseReferences(match[0]);
          if (!reference) return null;
          const marks = state.doc.resolve(range.from).marks();
          state.tr.replaceWith(
            range.from,
            range.to,
            this.type.create(
              { target: reference.target, label: reference.label },
              null,
              marks,
            ),
          );
        },
      }),
    ];
  },
});

export interface ReferenceAttributes {
  target: string;
  label: string | null;
}

/**
 * An inline image. Uploaded images use the source "image:<id>"; the app
 * resolves that to a URL when it renders.
 */
export const InlineImage = Node.create({
  name: "image",
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: "" },
      alt: { default: "" },
      title: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: "img[src]",
        getAttrs: (el) => ({
          src: el.getAttribute("src") ?? "",
          alt: el.getAttribute("alt") ?? "",
          title: el.getAttribute("title"),
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes(HTMLAttributes)];
  },

  renderText({ node }) {
    return (node.attrs.alt as string) || "";
  },
});

/**
 * Markdown the editor has no visual form for (raw HTML, footnotes, link
 * definitions, task lists), kept exactly as written so saving never drops it.
 */
export const MarkdownBlock = Node.create({
  name: "markdownBlock",
  group: "block",
  atom: true,
  selectable: true,

  addAttributes() {
    return { source: { default: "" } };
  },

  parseHTML() {
    return [
      {
        tag: "pre[data-markdown-source]",
        getAttrs: (el) => ({ source: el.textContent ?? "" }),
      },
    ];
  },

  renderHTML({ node }) {
    return [
      "pre",
      {
        "data-markdown-source": "",
        class: "markdown-source-block",
        title:
          "Markdown the editor shows as written. Switch to Markdown to change it.",
      },
      node.attrs.source as string,
    ];
  },

  renderText({ node }) {
    return node.attrs.source as string;
  },
});

/** The inline counterpart of MarkdownBlock, e.g. raw HTML inside a sentence. */
export const MarkdownInline = Node.create({
  name: "markdownInline",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return { source: { default: "" } };
  },

  parseHTML() {
    return [
      {
        tag: "code[data-markdown-source]",
        getAttrs: (el) => ({ source: el.textContent ?? "" }),
      },
    ];
  },

  renderHTML({ node }) {
    return [
      "code",
      { "data-markdown-source": "", class: "markdown-source-inline" },
      node.attrs.source as string,
    ];
  },

  renderText({ node }) {
    return node.attrs.source as string;
  },
});

/**
 * Markdown details with no visible effect that saving must keep: whether a
 * list is loose (blank lines between items), and a code fence's info string
 * after the language.
 */
const MarkdownDetails = Extension.create({
  name: "markdownDetails",
  addGlobalAttributes() {
    return [
      {
        types: ["bulletList", "orderedList", "listItem"],
        attributes: { spread: { default: false, rendered: false } },
      },
      {
        types: ["codeBlock"],
        attributes: { meta: { default: null, rendered: false } },
      },
    ];
  },
});

// Markdown table cells hold one line of inline text.
const MarkdownTableCell = TableCell.extend({ content: "paragraph" });
const MarkdownTableHeader = TableHeader.extend({ content: "paragraph" });

// Sections stand only at the top level of a text, so nothing can nest them.
const SectionedDocument = Node.create({
  name: "doc",
  topNode: true,
  content: `(block | ${SECTION} | ${MISSING_SECTION})+`,
});

export interface DocumentOptions {
  /** For a field that can hold secret sections. */
  sections?: boolean;
  /**
   * For a document that Yjs shares: tells the changes that come from Yjs from
   * those made in this editor. sharedDocumentExtensions passes it.
   */
  isSharedChange?: (tr: Transaction) => boolean;
}

/**
 * The extensions that define the document; the editor adds UI behaviour on
 * top.
 */
export function documentExtensions({
  sections = false,
  isSharedChange,
}: DocumentOptions = {}): AnyExtension[] {
  return [
    ...(sections
      ? [
          SectionedDocument,
          SecretSection,
          MissingSection,
          SecretSectionEditing.configure(
            isSharedChange ? { isSharedChange } : {},
          ),
        ]
      : []),
    ...(isSharedChange ? [InlineMarks] : []),
    StarterKit.configure({
      ...(sections ? { document: false } : {}),
      // Yjs has its own undo, which leaves other authors' changes alone.
      ...(isSharedChange ? { undoRedo: false } : {}),
      // Markdown has no underline, and code may sit inside bold or a link.
      underline: false,
      code: false,
      link: {
        openOnClick: false,
        autolink: false,
        linkOnPaste: true,
        HTMLAttributes: { target: null, rel: null, class: null },
      },
    }),
    Code.extend({ excludes: "" }),
    Table.configure({ resizable: false }),
    TableRow,
    MarkdownTableHeader,
    MarkdownTableCell,
    Reference,
    InlineImage,
    MarkdownBlock,
    MarkdownInline,
    MarkdownDetails,
  ];
}

/** The editor's schema, for code that works with documents outside an editor. */
export const richTextSchema = getSchema(documentExtensions());
