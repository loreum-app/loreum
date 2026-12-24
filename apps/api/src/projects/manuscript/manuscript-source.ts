import { createHash } from "crypto";
import { buffer } from "stream/consumers";
import { Logger, NotFoundException } from "@nestjs/common";
import sharp from "sharp";
import { segments } from "@loreum/references";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type ManuscriptDownload,
  type WorkFormat,
} from "@loreum/types";
import { Prisma } from "../../../generated/prisma/client";
import { visiblePictureIds } from "../../images/image-visibility";
import { MAX_IMAGE_PIXELS } from "../../images/image-variants";
import type { ImagesService } from "../../images/images.service";
import {
  loadPrefixes,
  type ProjectPrefixes,
} from "../../references/reference-index";
import { composeSections } from "../../sections/section-text";
import type { Visibility } from "../../world-access/visibility";
import { linkWords } from "../export/plain-text";
import {
  xmlSafe,
  type Manuscript,
  type ManuscriptPicture,
  type SceneText,
} from "./manuscript";
import { linkMark, PICTURE_PREFIX } from "./markdown-blocks";

/** What one file may hold, so that writing it has bounded time and memory. */
export const MAX_MANUSCRIPT_CHARACTERS = 3_000_000;
export const MAX_MANUSCRIPT_PICTURES = 200;
const MAX_PICTURE_BYTES = 60 * 1024 * 1024;
/** The longest side of a picture in a file, in pixels. */
const PICTURE_SIDE = 1600;
/** Pictures read from storage and converted at once. */
const PARALLEL_PICTURES = 4;

const PICTURE_MENTION = new RegExp(`${PICTURE_PREFIX}([a-z0-9]{1,64})`, "gi");

const logger = new Logger("Manuscript");

/** Why there is no file: a refusal the person can do something about. */
export class ManuscriptRefused extends Error {
  constructor(
    readonly code: "manuscript_empty" | "manuscript_too_large",
    message: string,
  ) {
    super(message);
  }
}

interface StoredPicture {
  id: string;
  storageKey: string;
}

/** A manuscript whose pictures are still in storage. */
export interface ManuscriptSource {
  workSlug: string;
  /** What several of the work's parts are called: "episodes". */
  partsName: string;
  manuscript: Omit<Manuscript, "pictures">;
  pictures: StoredPicture[];
}

/**
 * Reads the chosen parts of a work. Only a scene's text is read: its title,
 * summary, style notes, and comments aren't part of the manuscript.
 */
export async function readManuscript(
  tx: Prisma.TransactionClient,
  projectId: string,
  options: ManuscriptDownload,
  reader: Visibility,
): Promise<ManuscriptSource> {
  const work = await tx.work.findUnique({
    where: { projectId_slug: { projectId, slug: options.work } },
    select: { id: true, slug: true, title: true, format: true },
  });
  if (!work) throw new NotFoundException("Work not found");
  const partsName = partNouns(work.format).many;

  const chosen = options.chapterIds && [...new Set(options.chapterIds)];
  const where = {
    workId: work.id,
    ...(chosen ? { id: { in: chosen } } : {}),
  };
  if (chosen && (await tx.chapter.count({ where })) < chosen.length) {
    throw new NotFoundException(
      `${WORK_FORMAT_RULES[work.format].part} not found`,
    );
  }
  // Counted before the text is loaded, so its size is never a surprise.
  const [size] = await tx.$queryRaw<{ characters: number }[]>`
    SELECT COALESCE(SUM(char_length(s."content")), 0)::float8 AS characters
    FROM "scenes" s JOIN "chapters" c ON c."id" = s."chapterId"
    WHERE c."workId" = ${work.id}
    ${chosen ? Prisma.sql`AND c."id" = ANY(${chosen})` : Prisma.empty}`;
  if ((size?.characters ?? 0) > MAX_MANUSCRIPT_CHARACTERS) {
    throw tooLarge("text", partsName);
  }

  const chapters = await tx.chapter.findMany({
    where,
    orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
    select: {
      title: true,
      sequenceNumber: true,
      scenes: {
        orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
        select: { content: true, wordCount: true },
      },
    },
  });
  const prefixes = await loadPrefixes(tx, projectId);
  const parts = chapters
    .map((chapter) => ({
      heading: partHeading(chapter, work.format, options.headings),
      scenes: chapter.scenes
        .map((scene) => sceneText(scene.content ?? "", prefixes))
        .filter((scene) => scene.text.trim() !== ""),
    }))
    .filter((part) => part.scenes.length > 0);
  if (parts.length === 0) {
    throw new ManuscriptRefused(
      "manuscript_empty",
      `There is no text to download yet. Write a scene's text, or choose other ${partsName}.`,
    );
  }

  const mentioned = new Set(
    parts.flatMap((part) =>
      part.scenes.flatMap(({ text }) =>
        [...text.matchAll(PICTURE_MENTION)].map((match) => match[1]!),
      ),
    ),
  );
  if (mentioned.size > MAX_MANUSCRIPT_PICTURES) {
    throw tooLarge("pictures", partsName);
  }
  const visible = await visiblePictureIds(tx, projectId, reader, [
    ...mentioned,
  ]);
  const images = await tx.image.findMany({
    where: { projectId, id: { in: [...visible] } },
    select: {
      id: true,
      storageKey: true,
      variants: {
        where: { width: PICTURE_SIDE },
        select: { storageKey: true },
      },
    },
  });
  return {
    workSlug: work.slug,
    partsName,
    manuscript: {
      title: xmlSafe(work.title),
      author: xmlSafe(options.author).trim(),
      language: options.language,
      wordCount: chapters
        .flatMap((chapter) => chapter.scenes)
        .reduce((sum, scene) => sum + scene.wordCount, 0),
      identifier: bookIdentifier(work.id),
      createdAt: new Date(),
      parts,
    },
    pictures: images.map(({ id, storageKey, variants }) => ({
      id,
      storageKey: variants[0]?.storageKey ?? storageKey,
    })),
  };
}

/**
 * The pictures as JPEG, or PNG for one with see-through parts: Word and
 * reading apps show both, and no metadata of the original is copied. One
 * that is gone from storage or can't be read is left out, and the text then
 * has its caption.
 */
export async function loadPictures(
  images: ImagesService,
  { pictures: stored, partsName: parts }: ManuscriptSource,
  deadline: number,
  signal: AbortSignal,
): Promise<Map<string, ManuscriptPicture>> {
  const pictures = new Map<string, ManuscriptPicture>();
  const waiting = [...stored];
  let bytes = 0;
  const convertWaiting = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      signal.throwIfAborted();
      if (Date.now() >= deadline) throw tooLarge("pictures", parts);
      const original = await openPicture(images, next);
      const picture = original && (await convert(next.id, original));
      if (!picture) continue;
      bytes += picture.data.length;
      if (bytes > MAX_PICTURE_BYTES) throw tooLarge("pictures", parts);
      pictures.set(next.id, picture);
    }
  };
  try {
    await Promise.all(
      Array.from({ length: PARALLEL_PICTURES }, convertWaiting),
    );
  } finally {
    // After a failure, the others stop too.
    waiting.length = 0;
  }
  return pictures;
}

async function openPicture(
  images: ImagesService,
  picture: StoredPicture,
): Promise<Buffer | null> {
  try {
    return await buffer(await images.open(picture, picture));
  } catch (error) {
    // The service has logged it.
    if (error instanceof NotFoundException) return null;
    throw error;
  }
}

async function convert(
  id: string,
  original: Buffer,
): Promise<ManuscriptPicture | null> {
  try {
    // sharp reads only an animation's first frame unless told otherwise.
    const input = sharp(original, { limitInputPixels: MAX_IMAGE_PIXELS });
    const { isOpaque } = await input.stats();
    const resized = input.autoOrient().resize({
      width: PICTURE_SIDE,
      height: PICTURE_SIDE,
      fit: "inside",
      withoutEnlargement: true,
    });
    const { data, info } = await (
      isOpaque ? resized.jpeg({ quality: 85 }) : resized.png()
    ).toBuffer({ resolveWithObject: true });
    return {
      type: isOpaque ? "jpg" : "png",
      data,
      width: info.width,
      height: info.height,
    };
  } catch (error) {
    logger.warn(
      `Image ${id} can't be put in a manuscript: ${(error as Error).message}`,
    );
    return null;
  }
}

export function tooLarge(
  what: "text" | "pictures",
  parts: string,
): ManuscriptRefused {
  return new ManuscriptRefused(
    "manuscript_too_large",
    `There ${what === "text" ? "is too much text" : "are too many pictures"} for one file. Choose fewer ${parts} and download them in turn.`,
  );
}

/**
 * The heading of a part, as the work's page names it: "Episode 3: Low
 * Water", or the title alone when it already says so.
 */
function partHeading(
  { title, sequenceNumber }: { title: string; sequenceNumber: number },
  format: WorkFormat,
  headings: ManuscriptDownload["headings"],
): string {
  const words = xmlSafe(title).trim();
  const number = `${WORK_FORMAT_RULES[format].part} ${sequenceNumber}`;
  if (!words) return number;
  const saysSo = new RegExp(`^${number}(?!\\d)`, "i").test(words);
  return headings === "titles" || saysSo ? words : `${number}: ${words}`;
}

function sceneText(content: string, prefixes: ProjectPrefixes): SceneText {
  const words: string[] = [];
  // A scene has no secret sections, so a marker in one stands for nothing.
  const text = segments(composeSections(xmlSafe(content), () => null))
    .map((segment) => {
      if (segment.kind === "text") return segment.text;
      words.push(linkWords(segment.reference, prefixes));
      return linkMark(words.length - 1);
    })
    .join("");
  return { text, words };
}

/**
 * Names the book in reading apps, so a newer download takes the place of
 * the one before. A hash, so the file doesn't hold the work's id.
 */
function bookIdentifier(workId: string): string {
  const hex = createHash("sha256").update(`manuscript:${workId}`).digest("hex");
  // The version and variant bits of a UUID made from a custom hash.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
