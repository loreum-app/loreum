import { strToU8, Zip, ZipDeflate } from "fflate";

/**
 * The most files one archive holds: the ZIP format counts them in 16 bits,
 * and the library writes no ZIP64 records.
 */
export const MAX_ZIP_FILES = 65_535;
/**
 * Sizes and offsets in the format are 32 bits, and the largest value marks a
 * ZIP64 archive.
 */
const MAX_ZIP_BYTES = 0xffff_fffe;

/** One file of an archive, written in parts. */
export interface ZipFile {
  write(text: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Writes a ZIP archive to `sink` as its files are given, one after another,
 * so no more than the current part is held in memory. Paths are used as
 * given: build them with FileNames.
 */
export class ZipStream {
  private readonly zip: Zip;
  private readonly paths = new Set<string>();
  private pending: Uint8Array[] = [];
  private failure: Error | null = null;
  private written = 0;

  constructor(
    private readonly sink: { write(chunk: Uint8Array): Promise<void> },
    private readonly modifiedAt: Date,
    /** The most bytes one file holds before compression. */
    private readonly maxFileBytes = MAX_ZIP_BYTES,
  ) {
    this.zip = new Zip((error, chunk) => {
      if (error) this.failure = error;
      else this.pending.push(chunk);
    });
  }

  /** Starts a file. Close it before starting the next. */
  open(path: string): ZipFile {
    if (this.paths.has(path)) {
      throw new Error("An export archive has two files with one path");
    }
    if (this.paths.size >= MAX_ZIP_FILES) {
      throw new Error("An export archive has too many files");
    }
    this.paths.add(path);
    const entry = new ZipDeflate(path, { level: 6 });
    entry.mtime = this.modifiedAt;
    this.zip.add(entry);
    let size = 0;
    return {
      write: async (text) => {
        const bytes = strToU8(text);
        size += bytes.length;
        if (size > this.maxFileBytes) {
          throw new Error("A file in an export archive is too large");
        }
        entry.push(bytes);
        await this.flush();
      },
      close: () => {
        entry.push(new Uint8Array(0), true);
        return this.flush();
      },
    };
  }

  async file(path: string, text: string) {
    const entry = this.open(path);
    await entry.write(text);
    await entry.close();
  }

  /** Writes the archive's directory; nothing can be added after it. */
  async end() {
    this.zip.end();
    await this.flush();
  }

  private async flush() {
    if (this.failure) throw this.failure;
    const chunks = this.pending;
    this.pending = [];
    for (const chunk of chunks) {
      this.written += chunk.length;
      if (this.written > MAX_ZIP_BYTES) {
        throw new Error("An export archive is larger than 4 GB");
      }
      await this.sink.write(chunk);
    }
  }
}
