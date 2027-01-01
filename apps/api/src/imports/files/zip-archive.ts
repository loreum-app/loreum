import { fromBuffer, type Entry, type ZipFile } from "yauzl";
import { FileRefusal } from "./refusal";

/** The most files an archive may hold. */
const MAX_ENTRIES = 20_000;
/** The most that is unpacked from one archive, counted as it comes out. */
const MAX_UNPACKED_BYTES = 250 * 1024 * 1024;

export interface ZipEntry {
  /** With "/" between folders. Only a label: nothing is written to disk. */
  path: string;
  /** Unpacked, as the archive states it. */
  byteSize: number;
}

/** An uploaded .zip file, held in memory. */
export class ZipArchive {
  private readonly byPath = new Map<string, Entry>();
  private unpacked = 0;

  private constructor(
    private readonly zip: ZipFile,
    private readonly fileName: string,
    private readonly tooLarge: string,
  ) {}

  /**
   * Reads the list of the archive's files and unpacks none of them. `tooLarge`
   * refuses an archive that unpacks to too much, in words for its kind of file.
   */
  static async open(
    bytes: Uint8Array,
    fileName: string,
    tooLarge = `${fileName} is too large when unzipped. Put fewer files in it, and import the rest separately.`,
  ): Promise<ZipArchive> {
    const damaged = (error: Error) =>
      // yauzl's words for a path such as "../a" or "/a".
      /^(absolute path|invalid relative path)/.test(error.message)
        ? new FileRefusal(
            `${fileName} contains a file with an unsafe path, so Loreum can't import it.`,
          )
        : new FileRefusal(
            `${fileName} can't be opened. It may be damaged, or not a .zip file.`,
          );
    const zip = await new Promise<ZipFile>((resolve, reject) => {
      fromBuffer(
        Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        { lazyEntries: true, autoClose: false },
        (error, opened) => (error ? reject(damaged(error)) : resolve(opened)),
      );
    });
    if (zip.entryCount > MAX_ENTRIES) {
      throw new FileRefusal(
        `${fileName} contains more than ${MAX_ENTRIES.toLocaleString("en-US")} files. Make a smaller file.`,
      );
    }
    const archive = new ZipArchive(zip, fileName, tooLarge);
    await new Promise<void>((resolve, reject) => {
      zip.on("error", (error: Error) => reject(damaged(error)));
      zip.on("end", resolve);
      zip.on("entry", (entry: Entry) => {
        try {
          archive.add(entry);
          zip.readEntry();
        } catch (error) {
          reject(error as Error);
        }
      });
      zip.readEntry();
    });
    return archive;
  }

  private add(entry: Entry): void {
    if (entry.fileName.endsWith("/")) return;
    const path = entry.fileName
      .split("/")
      .filter((part) => part !== "" && part !== ".")
      .join("/");
    if (this.byPath.has(path)) {
      throw new FileRefusal(
        `${this.fileName} contains two files with the same name in the same folder. Rename or remove one of them.`,
      );
    }
    this.byPath.set(path, entry);
  }

  get entries(): ZipEntry[] {
    return [...this.byPath].map(([path, entry]) => ({
      path,
      byteSize: entry.uncompressedSize,
    }));
  }

  has(path: string): boolean {
    return this.byPath.has(path);
  }

  /**
   * The contents of one file, or null when it is larger than `maxBytes`.
   * What comes out is counted, whatever size the archive states.
   */
  async read(path: string, maxBytes: number): Promise<Buffer | null> {
    const entry = this.byPath.get(path);
    if (!entry || entry.uncompressedSize > maxBytes) return null;
    if (entry.isEncrypted()) {
      throw new FileRefusal(
        `${this.fileName} has a password. Make a file without a password.`,
      );
    }
    try {
      const stream = await new Promise<NodeJS.ReadableStream>(
        (resolve, reject) => {
          this.zip.openReadStream(entry, (error, opened) =>
            error ? reject(error) : resolve(opened),
          );
        },
      );
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        size += chunk.byteLength;
        this.unpacked += chunk.byteLength;
        if (this.unpacked > MAX_UNPACKED_BYTES) {
          throw new FileRefusal(this.tooLarge);
        }
        // Leaving the loop closes the stream, which stops the unpacking.
        if (size > maxBytes) return null;
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (error instanceof FileRefusal) throw error;
      throw new FileRefusal(
        `${this.fileName} can't be opened, because ${path} in it is damaged.`,
      );
    }
  }
}
