import { Extension } from "@tiptap/core";
import {
  Mark,
  type Node as PMNode,
  type NodeType,
  type Schema,
} from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";

/*
 * Marks on inline nodes in a text that Yjs shares.
 *
 * Yjs keeps the marks of text, but its ProseMirror binding has no place for
 * the marks of any other inline node, so a bold [[reference]] would come back
 * plain. A shared document therefore also keeps those marks as attributes of
 * the node, which the binding does keep. There is one attribute for each kind
 * of mark, so when one author makes a reference bold while another makes it
 * italic, both changes stay, as they do for text.
 *
 * The two always say the same: an edit changes a node's marks and then its
 * attributes to match, and a node read from Yjs gets its marks from them.
 */

/** Every inline node except text, and every mark, of the schema. */
export const MARKED_NODES = [
  "reference",
  "image",
  "markdownInline",
  "hardBreak",
];
export const KEPT_MARKS = ["bold", "italic", "strike", "link", "code"];

type MarkAttributes = Mark["attrs"] | null;

const attributeFor = (mark: string) => `${mark}Mark`;

/** Whether nodes of this type keep their marks as attributes too. */
function keepsMarks(type: NodeType): boolean {
  return (
    type.isInline && attributeFor(KEPT_MARKS[0]!) in (type.spec.attrs ?? {})
  );
}

/**
 * The attributes that say which marks a node of this type has. There are none
 * for a schema whose documents are not shared.
 */
export function markAttributes(
  type: NodeType,
  marks: readonly Mark[],
): Record<string, MarkAttributes> {
  if (!keepsMarks(type)) return {};
  return Object.fromEntries(
    KEPT_MARKS.map((name) => {
      const mark = marks.find((mark) => mark.type.name === name);
      // Yjs accepts only plain objects, which a mark's attributes may not be.
      return [attributeFor(name), mark ? { ...mark.attrs } : null];
    }),
  );
}

/** The marks a node's attributes say it has. */
function marksFromAttributes(node: PMNode): Mark[] {
  return KEPT_MARKS.flatMap((name) => {
    const attrs = node.attrs[attributeFor(name)] as MarkAttributes;
    return attrs ? node.type.schema.marks[name]!.create(attrs) : [];
  });
}

/** An inline node with the marks its attributes say it has. */
function withOwnMarks(node: PMNode): PMNode {
  return keepsMarks(node.type)
    ? node.mark(Mark.setFrom(marksFromAttributes(node)))
    : node;
}

/** A document read from Yjs, with the marks its inline nodes lost there. */
export function restoreMarks(node: PMNode): PMNode {
  if (node.isLeaf) return withOwnMarks(node);
  const children: PMNode[] = [];
  node.forEach((child) => children.push(restoreMarks(child)));
  return node.type.create(node.attrs, children, node.marks);
}

/**
 * Makes schema.node() give an inline node the marks its attributes say it has.
 * The binding builds every node it reads from Yjs with that function, and
 * passes no marks. It also remembers which node it built for which part of the
 * Yjs document. Adding the marks later would put other nodes in the editor
 * than those, and the binding would then rewrite the blocks around them, which
 * loses what other authors type there at the same time.
 */
function buildWithMarks(schema: Schema) {
  const build = schema.node.bind(schema);
  schema.node = (type, attrs, content, marks) => {
    const node = build(type, attrs, content, marks);
    return marks === undefined ? withOwnMarks(node) : node;
  };
}

/** Adds the attributes, and keeps them and the marks the same. */
export const InlineMarks = Extension.create({
  name: "inlineMarks",

  addGlobalAttributes() {
    // Nothing is read from or written to HTML, which has the marks themselves.
    const attribute = { default: null, rendered: false, parseHTML: () => null };
    return [
      {
        types: MARKED_NODES,
        attributes: Object.fromEntries(
          KEPT_MARKS.map((name) => [attributeFor(name), attribute]),
        ),
      },
    ];
  },

  onBeforeCreate() {
    buildWithMarks(this.editor.schema);
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, _before, { doc, tr }) {
          if (!transactions.some(({ docChanged }) => docChanged)) return null;
          doc.descendants((node, pos) => {
            const attributes = markAttributes(node.type, node.marks);
            for (const [name, value] of Object.entries(attributes))
              if (!sameAttributes(node.attrs[name] as MarkAttributes, value))
                tr.setNodeAttribute(pos, name, value);
          });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});

function sameAttributes(a: MarkAttributes, b: MarkAttributes): boolean {
  if (a === null || b === null) return a === b;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
}
