import type { ProposedPicture } from "../proposal";
import type { FileTree, TreeFile } from "./file-tree";
import {
  extensionOf,
  PICTURE_MAX_BYTES,
  PICTURES_MAX,
  PICTURES_MAX_BYTES,
  type ReadOptions,
  type Warnings,
} from "./input";
import { nameKey } from "./names";

const IMPORTED = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);
const OTHER = new Set(["bmp", "avif", "tif", "tiff", "heic", "ico"]);

/** The pictures in the files, of which only the ones that notes show are kept. */
export class PictureShelf {
  /** Those asked for, in the order of their numbers. */
  readonly pictures: ProposedPicture[] = [];
  private readonly files: TreeFile[] = [];
  private readonly numbers = new Map<string, number>();
  private readonly byName = new Map<string, TreeFile[]>();

  constructor(
    tree: FileTree,
    private readonly warnings: Warnings,
  ) {
    for (const file of tree.files) {
      if (!PictureShelf.holds(file.path)) continue;
      const key = nameKey(file.path.split("/").at(-1)!);
      const named = this.byName.get(key);
      if (named) named.push(file);
      else this.byName.set(key, [file]);
    }
  }

  /** Whether the path names a picture. */
  static holds(path: string): boolean {
    const extension = extensionOf(path);
    return IMPORTED.has(extension) || OTHER.has(extension);
  }

  /** The number of the picture that `source` in a folder's note means. */
  find(source: string, fromFolder: string): number | null {
    let path = source;
    try {
      path = decodeURIComponent(source);
    } catch {
      // A name that holds a "%" of its own.
    }
    const parts = path
      .split("/")
      .filter((part) => part && part !== "." && part !== "..");
    const wanted = `/${nameKey(parts.join("/"))}`;
    const named = (this.byName.get(nameKey(parts.at(-1) ?? "")) ?? []).filter(
      (file) => `/${nameKey(file.path)}`.endsWith(wanted),
    );
    const file =
      named.find(({ path }) => path.startsWith(`${fromFolder}/`)) ?? named[0];
    if (!file) return null;
    const known = this.numbers.get(file.path);
    if (known !== undefined) return known;
    this.numbers.set(file.path, this.files.length);
    this.files.push(file);
    this.pictures.push({ file: file.path, byteSize: 0 });
    return this.files.length - 1;
  }

  /** Hands over the contents of the pictures asked for. */
  async fill(keep: ReadOptions["keepPicture"]): Promise<void> {
    let total = 0;
    let kept = 0;
    for (const [number, file] of this.files.entries()) {
      if (OTHER.has(extensionOf(file.path))) {
        this.warnings.add(
          file.path,
          "This picture was left out. Loreum reads PNG, JPEG, WebP, GIF, and SVG pictures.",
        );
        continue;
      }
      const bytes = await file.read(PICTURE_MAX_BYTES);
      if (!bytes?.byteLength) {
        this.warnings.add(
          file.path,
          "This picture was left out, because it is empty or larger than 8 MB.",
        );
        continue;
      }
      total += bytes.byteLength;
      kept += 1;
      if (kept > PICTURES_MAX || total > PICTURES_MAX_BYTES) {
        this.warnings.add(
          file.path,
          "This picture and the ones after it were left out, because one import can hold 2,000 pictures of 150 MB together.",
        );
        break;
      }
      this.pictures[number]!.byteSize = bytes.byteLength;
      await keep(number, bytes);
    }
  }
}
