import { FileRefusal } from "../files/refusal";
import { ZipArchive } from "../files/zip-archive";
import { extensionOf, type InputFile } from "./input";

export interface TreeFile {
  /** With the folders that the archive has, or only the file's name. */
  path: string;
  /** The contents, or null when they are larger than `maxBytes`. */
  read: (maxBytes: number) => Promise<Uint8Array | null>;
}

/** The author's files as one tree of folders, whatever archives hold them. */
export interface FileTree {
  files: TreeFile[];
}

/** Folders and files that programs and systems keep for themselves. */
const OWN = /(?:^|\/)(?:\.|__MACOSX(?:\/|$)|Thumbs\.db$|desktop\.ini$)/i;

export async function openTree(
  inputs: readonly InputFile[],
): Promise<FileTree> {
  const files: TreeFile[] = [];
  for (const { name, bytes } of inputs) {
    if (extensionOf(name) !== "zip") {
      files.push({
        path: name,
        read: (maxBytes) =>
          Promise.resolve(bytes.byteLength > maxBytes ? null : bytes),
      });
      continue;
    }
    const archive = await ZipArchive.open(bytes, name);
    files.push(
      ...archive.entries.map(({ path }) => ({
        path,
        read: (maxBytes: number) => archive.read(path, maxBytes),
      })),
    );
  }
  const own = files.filter(({ path }) => !OWN.test(path));
  if (!own.length) {
    throw new FileRefusal("These files hold nothing that Loreum can read.");
  }
  const root = sharedRoot(own);
  return {
    files: own.map((file) => ({ ...file, path: file.path.slice(root.length) })),
  };
}

/** The folder that everything is in, with its "/", which says nothing. */
function sharedRoot(files: readonly TreeFile[]): string {
  const root = /^[^/]+\//.exec(files[0]!.path)?.[0] ?? "";
  return files.every(({ path }) => path.startsWith(root)) ? root : "";
}
