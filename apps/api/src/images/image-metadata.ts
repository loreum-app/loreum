import { crc32 } from "zlib";
import sharp from "sharp";
import type { ImageContentType } from "@loreum/types";

/*
 * Removes what a picture file says about itself besides the picture: where
 * and when it was taken, the camera, its owner, editing history, comments,
 * and embedded previews. The picture's own data is copied byte for byte, so
 * nothing is compressed again. Each format keeps a list of the parts that
 * decide how the picture looks, color profile included, and every other part
 * is dropped, so a kind of metadata this file doesn't know is dropped too.
 *
 * Whether a photo is shown turned is itself metadata. It is written back
 * alone, as the only entry of a new EXIF block.
 */

/** The file's structure can't be read, so what it holds can't be checked. */
export class UnreadableImage extends Error {
  constructor(what: string) {
    super(`The image's ${what} can't be read`);
  }
}

/**
 * The file without its metadata. Returns `file` itself when it has none, so
 * the same picture cleaned twice is the same bytes. Throws UnreadableImage,
 * or sharp's own error, for a damaged file.
 */
export async function withoutMetadata(
  file: Buffer,
  contentType: ImageContentType,
): Promise<Buffer> {
  const { orientation = 1 } = await sharp(file).metadata();
  const turned = orientation >= 2 && orientation <= 8 ? orientation : null;
  const clean = Buffer.concat(piecesKept(file, contentType, turned));
  return clean.equals(file) ? file : clean;
}

/**
 * The clean file in pieces, in order: as few views of `file` as what is
 * dropped between them allows, and the parts written anew. With an
 * `orientation`, they include the EXIF block that gives it.
 */
export function piecesKept(
  file: Buffer,
  contentType: ImageContentType,
  orientation: number | null,
): Buffer[] {
  return PARSERS[contentType](file, orientation);
}

/**
 * The most parts (segments, chunks, or blocks) a file may have. At the
 * upload limit of 8 MB that is one per 160 bytes, far more than programs
 * write, and it bounds the memory and time a file takes to read.
 */
export const MAX_PARTS = 50_000;

/**
 * Collects what is kept of a file. Parts kept one after the other become
 * one range, so a list grows only where something between them is dropped
 * or written anew.
 */
class KeptPieces {
  private readonly pieces: Buffer[] = [];
  private start = 0;
  private end = 0;
  private read = 0;

  constructor(private readonly file: Buffer) {}

  /** Counts a part as read, kept or not; throws past MAX_PARTS. */
  count(what: string): void {
    this.read += 1;
    if (this.read > MAX_PARTS) throw new UnreadableImage(what);
  }

  /** Keeps the file's bytes from `start` up to `end`. */
  keep(start: number, end: number): void {
    if (start !== this.end) {
      this.close();
      this.start = start;
    }
    this.end = end;
  }

  /** Adds bytes that the file doesn't have there. */
  add(...written: Buffer[]): void {
    this.close();
    this.pieces.push(...written);
  }

  all(): Buffer[] {
    this.close();
    return this.pieces;
  }

  private close(): void {
    if (this.end > this.start) {
      this.pieces.push(this.file.subarray(this.start, this.end));
    }
    this.start = this.end;
  }
}

type Parser = (file: Buffer, orientation: number | null) => Buffer[];

const PARSERS: Record<ImageContentType, Parser> = {
  "image/jpeg": jpegPieces,
  "image/png": pngPieces,
  "image/webp": webpPieces,
  "image/gif": gifPieces,
};

/** An EXIF block (TIFF) whose only entry is the orientation. */
function orientationTiff(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("II*\0", "latin1");
  tiff.writeUInt32LE(8, 4); // Where the entries start.
  tiff.writeUInt16LE(1, 8); // One entry:
  tiff.writeUInt16LE(0x0112, 10); // Orientation,
  tiff.writeUInt16LE(3, 12); // a 16-bit number,
  tiff.writeUInt32LE(1, 14); // just one,
  tiff.writeUInt16LE(orientation, 18);
  return tiff;
}

/** `length` bytes from `start`, or an error when the file ends before that. */
function part(file: Buffer, start: number, length: number, what: string) {
  if (length < 0 || start + length > file.length) {
    throw new UnreadableImage(what);
  }
  return file.subarray(start, start + length);
}

const startsWith = (data: Buffer, text: string) =>
  data.subarray(0, text.length).toString("latin1") === text;

// JPEG: segments of FF, a marker byte, and a length, with the compressed
// picture after each start of scan.
const JPEG_TEM = 0x01;
const JPEG_SOI = 0xd8;
const JPEG_EOI = 0xd9;
const JPEG_SOS = 0xda;
const JPEG_COMMENT = 0xfe;
const JPEG_APP0 = 0xe0;
const isRestart = (marker: number) => marker >= 0xd0 && marker <= 0xd7;

function jpegPieces(file: Buffer, orientation: number | null): Buffer[] {
  const SEGMENTS = "JPEG segments";
  if (file[0] !== 0xff || file[1] !== JPEG_SOI) {
    throw new UnreadableImage(SEGMENTS);
  }
  let jfif: Buffer | null = null;
  const kept = new KeptPieces(file);
  let at = 2;
  // A file without its end marker is shown by every viewer, so it is kept.
  while (at < file.length) {
    if (file[at] !== 0xff) throw new UnreadableImage(SEGMENTS);
    // Any number of FF bytes can come before a marker.
    while (file[at + 1] === 0xff) at += 1;
    const marker = file[at + 1];
    if (marker === undefined) break;
    kept.count(SEGMENTS);
    if (marker === JPEG_EOI) {
      // What follows the picture isn't part of it, such as the further
      // pictures and video some phones add.
      kept.keep(at, at + 2);
      break;
    }
    // These have no length, and mean something only inside a scan.
    if (marker === JPEG_TEM || isRestart(marker)) {
      at += 2;
      continue;
    }
    if (marker === 0 || marker === JPEG_SOI) {
      throw new UnreadableImage(SEGMENTS);
    }
    const length = part(file, at + 2, 2, SEGMENTS).readUInt16BE(0);
    if (length < 2) throw new UnreadableImage(SEGMENTS);
    const segment = part(file, at, 2 + length, SEGMENTS);
    at += segment.length;
    if (marker === JPEG_APP0) {
      if (startsWith(segment.subarray(4), "JFIF\0")) {
        jfif ??= withoutThumbnail(segment);
      }
    } else if (keepsJpegSegment(marker, segment.subarray(4))) {
      kept.keep(at - segment.length, at);
    }
    if (marker === JPEG_SOS) {
      const end = scanEnd(file, at);
      kept.keep(at, end);
      at = end;
    }
  }
  const first = [file.subarray(0, 2)];
  if (jfif) first.push(jfif);
  if (orientation !== null) {
    const body = Buffer.concat([
      Buffer.from("Exif\0\0", "latin1"),
      orientationTiff(orientation),
    ]);
    const header = Buffer.from([0xff, 0xe1, 0, 0]);
    header.writeUInt16BE(body.length + 2, 2);
    first.push(header, body);
  }
  return [...first, ...kept.all()];
}

/** Application segments other than the color ones, and comments, go. */
function keepsJpegSegment(marker: number, data: Buffer): boolean {
  if (marker === JPEG_COMMENT) return false;
  if (marker < JPEG_APP0 || marker > 0xef) return true;
  return (
    (marker === 0xe2 && startsWith(data, "ICC_PROFILE\0")) ||
    (marker === 0xee && startsWith(data, "Adobe"))
  );
}

/** A JFIF header with its preview picture, if it has one, taken out. */
function withoutThumbnail(segment: Buffer): Buffer {
  const WIDTH_AND_HEIGHT = 16;
  const BARE_LENGTH = 18;
  if (segment.length <= BARE_LENGTH) return segment;
  const bare = Buffer.from(segment.subarray(0, BARE_LENGTH));
  bare.writeUInt16BE(BARE_LENGTH - 2, 2);
  bare.writeUInt16BE(0, WIDTH_AND_HEIGHT);
  return bare;
}

/** Where a scan's compressed data ends: at the next marker, or the file's end. */
function scanEnd(file: Buffer, from: number): number {
  for (let at = from; ; at += 2) {
    at = file.indexOf(0xff, at);
    if (at === -1 || at + 1 >= file.length) return file.length;
    const next = file[at + 1]!;
    // FF 00 is a data byte of FF; restart markers are part of the data.
    if (next !== 0 && !isRestart(next)) return at;
  }
}

/** PNG chunks that decide how the picture, or an animation, looks. */
const PNG_CHUNKS = new Set(
  (
    "IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP cICP mDCV cLLI sBIT bKGD " +
    "hIST pHYs sPLT acTL fcTL fdAT"
  ).split(" "),
);

function pngPieces(file: Buffer, orientation: number | null): Buffer[] {
  const CHUNKS = "PNG chunks";
  const kept = new KeptPieces(file);
  kept.keep(0, part(file, 0, 8, CHUNKS).length);
  let at = 8;
  while (at < file.length) {
    kept.count(CHUNKS);
    const header = part(file, at, 8, CHUNKS);
    const type = header.toString("latin1", 4, 8);
    const chunk = part(file, at, 12 + header.readUInt32BE(0), CHUNKS);
    at += chunk.length;
    if (PNG_CHUNKS.has(type)) kept.keep(at - chunk.length, at);
    if (type === "IHDR" && orientation !== null) {
      kept.add(pngChunk("eXIf", orientationTiff(orientation)));
    }
    if (type === "IEND") break;
  }
  return kept.all();
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}

const WEBP_CHUNKS = new Set([
  "VP8X",
  "VP8 ",
  "VP8L",
  "ALPH",
  "ANIM",
  "ANMF",
  "ICCP",
]);
const WEBP_HAS_EXIF = 0x08;
const WEBP_HAS_XMP = 0x04;
const ZERO_BYTE = Buffer.alloc(1);

function webpPieces(file: Buffer, orientation: number | null): Buffer[] {
  const CHUNKS = "WebP chunks";
  const riff = part(file, 0, 12, CHUNKS);
  const end = Math.min(file.length, 8 + riff.readUInt32LE(4));
  const kept = new KeptPieces(file);
  let at = 12;
  while (at < end) {
    kept.count(CHUNKS);
    const header = part(file, at, 8, CHUNKS);
    const type = header.toString("latin1", 0, 4);
    const size = header.readUInt32LE(4);
    const chunk = part(file, at, 8 + size, CHUNKS);
    const start = at;
    // Chunks of an odd size are followed by one zero byte, which some
    // programs leave out at the end of the file.
    at += chunk.length + (size % 2);
    if (!WEBP_CHUNKS.has(type)) continue;
    if (type === "VP8X") {
      const extended = Buffer.from(chunk);
      const flags = extended.readUInt8(8) & ~(WEBP_HAS_EXIF | WEBP_HAS_XMP);
      extended.writeUInt8(
        orientation === null ? flags : flags | WEBP_HAS_EXIF,
        8,
      );
      kept.add(extended);
    } else {
      kept.keep(start, start + chunk.length);
    }
    if (size % 2) {
      if (file[at - 1] === 0) kept.keep(at - 1, at);
      else kept.add(ZERO_BYTE);
    }
  }
  // Only a file with the extended header can say it is turned.
  if (orientation !== null) {
    const tiff = orientationTiff(orientation);
    const header = Buffer.alloc(8);
    header.write("EXIF", "latin1");
    header.writeUInt32LE(tiff.length, 4);
    kept.add(header, tiff);
  }
  const head = Buffer.from(riff);
  const pieces = kept.all();
  const size = pieces.reduce((sum, { length }) => sum + length, 0);
  head.writeUInt32LE(4 + size, 4);
  return [head, ...pieces];
}

/** GIF application blocks that say how often an animation repeats, and ICC. */
const GIF_APPLICATIONS = new Set(["NETSCAPE2.0", "ANIMEXTS1.0", "ICCRGBG1012"]);
const GIF_EXTENSION = 0x21;
const GIF_IMAGE = 0x2c;
const GIF_TRAILER = 0x3b;
const GIF_COMMENT = 0xfe;
const GIF_APPLICATION = 0xff;

function gifPieces(file: Buffer): Buffer[] {
  const BLOCKS = "GIF blocks";
  // The size of the color table that a packed byte announces.
  const colors = (packed: number) =>
    packed & 0x80 ? 3 * 2 ** ((packed & 0x07) + 1) : 0;
  /** Where the data blocks from `from` on end, past their closing zero. */
  const dataEnd = (from: number) => {
    let at = from;
    for (;;) {
      const size = file[at];
      if (size === undefined) throw new UnreadableImage(BLOCKS);
      at += 1 + size;
      if (size === 0) return at;
    }
  };

  let at = 13 + colors(part(file, 0, 13, BLOCKS)[10]!);
  const kept = new KeptPieces(file);
  kept.keep(0, part(file, 0, at, BLOCKS).length);
  // A file without its trailer is shown by every viewer, so it is kept.
  while (at < file.length) {
    kept.count(BLOCKS);
    const kind = file[at];
    if (kind === GIF_TRAILER) {
      kept.keep(at, at + 1);
      break;
    }
    let end: number;
    let keep = true;
    if (kind === GIF_IMAGE) {
      const packed = part(file, at, 10, BLOCKS)[9]!;
      // One byte for the code size comes before the picture's data.
      end = dataEnd(at + 10 + colors(packed) + 1);
    } else if (kind === GIF_EXTENSION) {
      const label = part(file, at, 2, BLOCKS)[1]!;
      end = dataEnd(at + 2);
      const application = file.toString("latin1", at + 3, at + 14);
      keep =
        label !== GIF_COMMENT &&
        (label !== GIF_APPLICATION || GIF_APPLICATIONS.has(application));
    } else {
      throw new UnreadableImage(BLOCKS);
    }
    if (keep) kept.keep(at, end);
    at = end;
  }
  return kept.all();
}
