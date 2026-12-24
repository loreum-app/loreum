// Node and TypeScript read a .js file as CommonJS unless the nearest
// package.json says otherwise. The package builds both formats: the API
// requires it, and the web app imports it. With one format, one of the two
// would load ProseMirror and Yjs twice, whose classes then don't match.
import { mkdirSync, writeFileSync } from "node:fs";
import { URL } from "node:url";

const directory = new URL("../dist/esm/", import.meta.url);
mkdirSync(directory, { recursive: true });
writeFileSync(new URL("package.json", directory), '{ "type": "module" }\n');
