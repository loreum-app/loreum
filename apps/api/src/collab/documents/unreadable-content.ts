import {
  ContentAny,
  ContentDeleted,
  ContentFormat,
  ContentString,
  ContentType,
  type Doc,
  Item,
  XmlElement,
  XmlFragment,
  XmlText,
} from "yjs";
import { COLLAB_FRAGMENT } from "@loreum/types";
import type { sharedSchema } from "./markdown-worker";

type Schema = ReturnType<typeof sharedSchema>;
type NodeType = Schema["topNodeType"];

/*
 * Content that no author's editor writes and no save can read: elements and
 * formatting the schema doesn't know, words outside a paragraph, an element
 * where its kind can't be, and objects among words. repairSharedDocument
 * can't repair these, unlike what two honest changes make together.
 */

/**
 * What the document has of it, deleted parts left out. With `before`, only
 * in what was added since: the next clock of each Yjs client then.
 */
export function unreadableItems(
  document: Doc,
  schema: Schema,
  before: ReadonlyMap<number, number> = new Map(),
): Item[] {
  const fragment = document.getXmlFragment(COLLAB_FRAGMENT);
  const found: Item[] = [];
  for (const [client, structs] of document.store.clients) {
    const since = before.get(client) ?? 0;
    for (let at = structs.length - 1; at >= 0; at--) {
      const struct = structs[at]!;
      if (struct.id.clock < since) break;
      if (!(struct instanceof Item) || struct.deleted) continue;
      if (!isReadable(struct, fragment, schema)) found.push(struct);
    }
  }
  return found;
}

function isReadable(
  { parent, parentSub, content }: Item,
  fragment: XmlFragment,
  schema: Schema,
): boolean {
  if (content instanceof ContentDeleted) return true;
  if (parentSub !== null) {
    return parent instanceof XmlElement && content instanceof ContentAny;
  }
  if (parent instanceof XmlText) {
    if (content instanceof ContentFormat) {
      return markName(content.key) in schema.marks;
    }
    const line = parent._item?.parent;
    return (
      content instanceof ContentString &&
      line instanceof XmlFragment &&
      typeOf(line, fragment, schema)?.isTextblock === true
    );
  }
  if (!(parent instanceof XmlFragment) || !(content instanceof ContentType)) {
    return false;
  }
  const parentType = typeOf(parent, fragment, schema);
  const { type } = content;
  if (!parentType) return false;
  if (type instanceof XmlText) return !parentType.isLeaf;
  if (!(type instanceof XmlElement)) return false;
  const childType = schema.nodes[type.nodeName];
  return childType !== undefined && childrenOf(parentType).has(childType);
}

function typeOf(
  parent: XmlFragment,
  fragment: XmlFragment,
  schema: Schema,
): NodeType | undefined {
  if (parent instanceof XmlElement) return schema.nodes[parent.nodeName];
  return parent === fragment ? schema.topNodeType : undefined;
}

/** The binding adds a hash to the name of a mark that can be set twice. */
const markName = (key: string) => key.replace(/--[a-zA-Z0-9+/=]{8}$/, "");

const children = new WeakMap<NodeType, Set<NodeType>>();

/** Every kind of node that can be somewhere in one of this kind. */
function childrenOf(type: NodeType): Set<NodeType> {
  let kinds = children.get(type);
  if (kinds) return kinds;
  kinds = new Set();
  const seen = new Set([type.contentMatch]);
  for (const match of seen) {
    for (let at = 0; at < match.edgeCount; at++) {
      const { type: kind, next } = match.edge(at);
      kinds.add(kind);
      seen.add(next);
    }
  }
  children.set(type, kinds);
  return kinds;
}
