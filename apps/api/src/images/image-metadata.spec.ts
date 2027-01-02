import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { ImageContentType } from "@loreum/types";
import {
  MAX_PARTS,
  piecesKept,
  UnreadableImage,
  withoutMetadata,
} from "./image-metadata";

/** In every piece of metadata the test pictures carry. */
const TELLTALE = "zqtelltale";

/** A 24 x 12 picture whose four corners differ, so a turn or a flip shows. */
function picture() {
  const corner = (left: number, top: number, background: string) => ({
    input: {
      create: { width: 12, height: 6, channels: 3 as const, background },
    },
    left,
    top,
  });
  return sharp({
    create: { width: 24, height: 12, channels: 3, background: "white" },
  }).composite([
    corner(0, 0, "#cc2222"),
    corner(12, 0, "#22cc22"),
    corner(0, 6, "#2222cc"),
  ]);
}

/** As a phone writes a photo: where it was taken, by whom, and turned. */
const asPhoto = (image: sharp.Sharp, orientation?: number) =>
  image
    .withExif({
      IFD0: { Copyright: TELLTALE, Model: TELLTALE },
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "51/1 30/1 3230/100",
        GPSLongitudeRef: "W",
        GPSLongitude: "0/1 7/1 3950/100",
      },
    })
    .withXmp(
      `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="${TELLTALE}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`,
    )
    .withIccProfile("p3")
    .withMetadata(orientation ? { orientation } : {});

/** The picture as a viewer shows it. */
const shown = (file: Buffer) =>
  sharp(file, { animated: true })
    .autoOrient()
    .raw()
    .toBuffer({ resolveWithObject: true });

/** A GIF extension: its label and data blocks. */
const gifExtension = (label: number, ...blocks: string[]) =>
  Buffer.concat([
    Buffer.from([0x21, label]),
    ...blocks.flatMap((block) => [
      Buffer.from([block.length]),
      Buffer.from(block, "latin1"),
    ]),
    Buffer.from([0]),
  ]);

async function animatedGif() {
  const frame = (background: string) =>
    sharp({ create: { width: 8, height: 4, channels: 3, background } })
      .png()
      .toBuffer();
  return sharp([await frame("red"), await frame("blue")], {
    join: { animated: true },
  })
    .gif()
    .toBuffer();
}

describe("withoutMetadata", () => {
  const photos: [string, ImageContentType, () => sharp.Sharp][] = [
    ["JPEG", "image/jpeg", () => picture().jpeg()],
    [
      "progressive JPEG",
      "image/jpeg",
      () => picture().jpeg({ progressive: true }),
    ],
    ["PNG", "image/png", () => picture().png()],
    ["WebP", "image/webp", () => picture().webp()],
    ["lossless WebP", "image/webp", () => picture().webp({ lossless: true })],
  ];

  describe.each(photos)("of a %s", (_name, type, draw) => {
    it("removes the place, the owner, and the camera, and keeps the picture and its colors", async () => {
      const photo = await asPhoto(draw()).toBuffer();
      const before = await sharp(photo).metadata();
      expect(photo.includes(TELLTALE)).toBe(true);
      expect(before.exif && before.xmp && before.icc).toBeTruthy();

      const clean = await withoutMetadata(photo, type);

      const after = await sharp(clean).metadata();
      expect(clean.includes(TELLTALE)).toBe(false);
      expect({ exif: after.exif, xmp: after.xmp }).toEqual({
        exif: undefined,
        xmp: undefined,
      });
      expect(after.icc).toEqual(before.icc);
      expect(await shown(clean)).toEqual(await shown(photo));
    });

    it("keeps a turned photo turned, and nothing else of its EXIF data", async () => {
      const photo = await asPhoto(draw(), 6).toBuffer();

      const clean = await withoutMetadata(photo, type);

      const { orientation, exif } = await sharp(clean).metadata();
      expect(clean.includes(TELLTALE)).toBe(false);
      expect(orientation).toBe(6);
      // One entry: 26 bytes, after the 6 that announce EXIF data.
      expect(exif!.length).toBeLessThanOrEqual(32);
      const seen = await shown(clean);
      expect([seen.info.width, seen.info.height]).toEqual([12, 24]);
      expect(seen).toEqual(await shown(photo));
    });

    it("returns a file without metadata as it is, a cleaned one included", async () => {
      const plain = await draw().toBuffer();
      const clean = await withoutMetadata(
        await asPhoto(draw(), 8).toBuffer(),
        type,
      );

      expect(await withoutMetadata(plain, type)).toBe(plain);
      expect(await withoutMetadata(clean, type)).toBe(clean);
    });

    it("refuses a file cut off inside its header", async () => {
      const photo = await asPhoto(draw()).toBuffer();

      await expect(
        withoutMetadata(photo.subarray(0, 30), type),
      ).rejects.toThrow();
    });
  });

  it("removes a JPEG's comment, previews, and anything after the picture", async () => {
    const plain = await picture().jpeg().toBuffer();
    const segment = (marker: number, text: string) => {
      const header = Buffer.from([0xff, marker, 0, text.length + 2]);
      return Buffer.concat([header, Buffer.from(text, "latin1")]);
    };
    const jfif = 2 + 2 + plain.readUInt16BE(4);
    const file = Buffer.concat([
      plain.subarray(0, jfif),
      segment(0xe0, `JFXX\0\x10${TELLTALE}`),
      segment(0xe2, `MPF\0${TELLTALE}`),
      segment(0xed, `Photoshop 3.0\0${TELLTALE}`),
      segment(0xfe, TELLTALE),
      plain.subarray(jfif),
      plain,
      Buffer.from(TELLTALE),
    ]);

    expect(await withoutMetadata(file, "image/jpeg")).toEqual(plain);
  });

  it("removes a PNG's text and time, and anything after the picture", async () => {
    const plain = await picture().png().toBuffer();
    // The checksum isn't read for a chunk that is removed.
    const chunk = (type: string, text: string) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(text.length);
      return Buffer.concat([length, Buffer.from(type + text), Buffer.alloc(4)]);
    };
    const afterHeader = 33;
    const file = Buffer.concat([
      plain.subarray(0, afterHeader),
      chunk("vpAg", TELLTALE),
      plain.subarray(afterHeader),
      Buffer.from(TELLTALE),
    ]);

    expect(await withoutMetadata(file, "image/png")).toEqual(plain);
  });

  it("removes a GIF's comments and programs' notes, and keeps its animation", async () => {
    const plain = await animatedGif();
    const afterColors = 13 + 3 * 2 ** ((plain[10]! & 7) + 1);
    const start = plain[10]! & 0x80 ? afterColors : 13;
    const file = Buffer.concat([
      plain.subarray(0, start),
      gifExtension(0xfe, TELLTALE, TELLTALE),
      gifExtension(0xff, "XMP DataXMP", TELLTALE),
      plain.subarray(start),
      Buffer.from(TELLTALE),
    ]);

    const clean = await withoutMetadata(file, "image/gif");

    expect(clean).toEqual(plain);
    expect((await sharp(clean).metadata()).pages).toBe(2);
  });
});

describe("piecesKept", () => {
  const chunk = (type: string) =>
    Buffer.concat([Buffer.alloc(4), Buffer.from(type), Buffer.alloc(4)]);
  const webpChunk = (type: string) =>
    Buffer.concat([Buffer.from(type), Buffer.alloc(4)]);
  const gifHeader = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(7)]);
  const webpFile = (chunks: Buffer) => {
    const head = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
    head.writeUInt32LE(4 + chunks.length, 4);
    return Buffer.concat([head, chunks]);
  };
  const pngSignature = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");

  // The smallest part of each format that is kept, and one that is dropped.
  const formats: {
    type: ImageContentType;
    kept: Buffer;
    dropped: Buffer;
    file: (parts: Buffer) => Buffer;
    example: () => Promise<Buffer>;
  }[] = [
    {
      type: "image/jpeg",
      kept: Buffer.from([0xff, 0xdb, 0, 2]),
      dropped: Buffer.from([0xff, 0xfe, 0, 2]),
      file: (parts) => Buffer.concat([Buffer.from([0xff, 0xd8]), parts]),
      example: () => asPhoto(picture().jpeg(), 6).toBuffer(),
    },
    {
      type: "image/png",
      kept: chunk("IDAT"),
      dropped: chunk("tEXt"),
      file: (parts) => Buffer.concat([pngSignature, parts]),
      example: () => asPhoto(picture().png(), 6).toBuffer(),
    },
    {
      type: "image/webp",
      kept: webpChunk("ALPH"),
      dropped: webpChunk("JUNK"),
      file: webpFile,
      example: () => asPhoto(picture().webp(), 6).toBuffer(),
    },
    {
      type: "image/gif",
      kept: gifExtension(0xf9),
      dropped: gifExtension(0xfe),
      file: (parts) => Buffer.concat([gifHeader, parts]),
      example: animatedGif,
    },
  ];
  const many = (count: number, ...parts: Buffer[]) =>
    Buffer.alloc(
      (count * Buffer.concat(parts).length) / parts.length,
      Buffer.concat(parts),
    );

  describe.each(formats)(
    "of $type",
    ({ type, kept, dropped, file, example }) => {
      it("joins parts kept one after the other into one piece", () => {
        const tiny = file(many(MAX_PARTS, kept));

        const pieces = piecesKept(tiny, type, null);

        expect(pieces.length).toBeLessThanOrEqual(2);
        expect(Buffer.concat(pieces).equals(tiny)).toBe(true);
      });

      it("refuses a file with more parts than MAX_PARTS, kept or dropped", () => {
        for (const parts of [[kept], [dropped], [kept, dropped]]) {
          const tiny = file(many(MAX_PARTS + 2, ...parts));
          expect(() => piecesKept(tiny, type, null)).toThrow(UnreadableImage);
        }
      });

      it("reads no further than the end of a file cut off anywhere", async () => {
        const whole = await example();
        for (let length = 0; length < whole.length; length += 1) {
          // In a larger buffer, as a pooled upload is.
          const cut = whole.subarray(0, length);
          let pieces: Buffer[];
          try {
            pieces = piecesKept(cut, type, null);
          } catch (err) {
            expect(err).toBeInstanceOf(UnreadableImage);
            continue;
          }
          expect(Buffer.concat(pieces).length).toBeLessThanOrEqual(length + 1);
        }
      });
    },
  );

  it("drops a JPEG's restart markers outside a scan, and refuses a file full of them", () => {
    const start = Buffer.from([0xff, 0xd8]);
    const restarts = Buffer.from([0xff, 0xd0, 0xff, 0x01]);
    const end = Buffer.from([0xff, 0xd9]);

    const few = piecesKept(
      Buffer.concat([start, restarts, end]),
      "image/jpeg",
      null,
    );

    expect(Buffer.concat(few)).toEqual(Buffer.concat([start, end]));
    expect(() =>
      piecesKept(
        Buffer.concat([start, Buffer.alloc(8_000_000, restarts)]),
        "image/jpeg",
        null,
      ),
    ).toThrow(UnreadableImage);
  });
});
