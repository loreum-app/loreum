// The API is CommonJS, and Node loads the ESM-only Markdown packages for it
// through require(). The tests run from source under Vite, which would not
// show a build that Node can't load, so this loads the built package as the
// API does and converts a text with it.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  parseMarkdown,
  richTextSchema,
  serializeMarkdown,
} = require("@loreum/rich-text");
const { sectionMarker } = require("@loreum/rich-text/section-markers");
const {
  readSharedDocument,
  sharedDocumentExtensions,
  writeSharedDocument,
} = require("@loreum/rich-text/shared");
const { getSchema } = require("@tiptap/core");
const { Node } = require("@tiptap/pm/model");
const Y = require("yjs");

const source = "See **[[Kael]]**.\n\n* one\n* two\n";
const snapshot = parseMarkdown(richTextSchema, source);
assert.equal(serializeMarkdown(snapshot.doc, snapshot), source);
assert.equal(sectionMarker("a"), "<!-- loreum:section a -->");
// The caller and the package must share one copy of ProseMirror and of Yjs.
assert.ok(snapshot.doc instanceof Node);

const schema = getSchema(sharedDocumentExtensions());
const stored = parseMarkdown(schema, source);
const fragment = new Y.Doc().getXmlFragment("text");
writeSharedDocument(fragment, stored.doc);
assert.ok(fragment.get(0) instanceof Y.XmlElement);
const doc = readSharedDocument(fragment, schema);
assert.equal(serializeMarkdown(doc, stored), source);
