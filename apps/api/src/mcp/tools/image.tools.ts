import { BadRequestException, Logger } from "@nestjs/common";
import { z } from "zod";
import { ImagesService } from "../../images/images.service";
import { GalleryService } from "../../images/gallery.service";
import { RemoteImageFetcher } from "../../images/remote-image";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import { ToolRegistrar, idArg, slugArg, toolErrorMessage } from "../tool-utils";

/** Images one upload_image call may carry, and how many it stores at once. */
const MAX_IMAGES_PER_CALL = 10;
const UPLOAD_CONCURRENCY = 4;

const logger = new Logger("McpImageTools");

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Decodes plain base64 or a base64 data URL. */
function decodeBase64(data: string): Buffer {
  const payload = data.replace(/^data:[^,]*;base64,/, "").replace(/\s+/g, "");
  if (!BASE64.test(payload) || payload.length % 4 === 1) {
    throw new BadRequestException(
      "data must be the image's bytes encoded as base64.",
    );
  }
  return Buffer.from(payload, "base64");
}

const urlArg = z
  .string()
  .max(2048)
  .describe(
    "Public https URL of the image. Redirects are followed up to 3 times; private and local network addresses are refused.",
  );
const dataArg = z
  .string()
  .describe(
    'The image bytes as base64, optionally as a data URL ("data:image/png;base64,...")',
  );

/** Runs `task` over `items`, at most `limit` at a time, keeping input order. */
async function mapWithLimit<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

const cropArg = z
  .object({
    x: z
      .number()
      .min(0)
      .max(100)
      .describe("0 shows the left edge, 100 the right edge, 50 centers"),
    y: z
      .number()
      .min(0)
      .max(100)
      .describe("0 shows the top edge, 100 the bottom edge, 50 centers"),
  })
  .describe(
    "Which part of the image frames that crop it (avatars, the gallery frame) keep in view, as percentages",
  );

const galleryEntryFields = {
  label: z
    .string()
    .max(60)
    .nullable()
    .optional()
    .describe('Short tab label, e.g. "Clone Wars"; null or "" clears it'),
  caption: z
    .string()
    .max(1000)
    .nullable()
    .optional()
    .describe('Caption shown under the image; null or "" clears it'),
  isProfile: z
    .boolean()
    .optional()
    .describe(
      "true makes this the profile image that lists and avatars show; false leaves the entity without one",
    ),
  crop: cropArg.optional(),
};

const GALLERY_RESULT =
  " Returns the whole gallery in display order (imageId, url, label, caption, position, isProfile, crop, and size per image).";

export function registerImageTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    images: ImagesService;
    gallery: GalleryService;
    remoteImages: RemoteImageFetcher;
  },
) {
  reg.tool(
    "upload_image",
    {
      title: "Upload image",
      description: `Store PNG, JPEG, WebP, GIF, or SVG images (at most 8 MB each) in this world. For one image pass url (a public https address, fetched by Loreum) or data (the bytes as base64); it returns the image's id, url, width, height, contentType, and byteSize. For up to ${MAX_IMAGES_PER_CALL} images pass images, a list of { url } or { data }; it returns { results } in the same order, each either { ok: true, ...the same fields } or { ok: false, error }, and stores the images that succeed even when others fail. The type is detected from the bytes. An SVG is stored as a PNG picture 2048 pixels on its longer side; it may link only to parts of itself and to embedded PNG, JPEG, GIF, or WebP data. Then add an image to an entity with the gallery tool, make it a map with the maps tool, or show it in Markdown text as ![caption](image:<id>); an image that nothing uses is deleted after a day. Uploads count toward the owner's storage, and a player's uploads from the last day that are in no gallery may total at most 16 MB.`,
      access: "write",
      // Players upload pictures for their characters' galleries.
      roles: "players",
      openWorld: true,
      takesFiles: true,
      input: z.object({
        url: urlArg.optional(),
        data: dataArg.optional(),
        images: z
          .array(z.object({ url: urlArg.optional(), data: dataArg.optional() }))
          .min(1)
          .max(MAX_IMAGES_PER_CALL)
          .optional()
          .describe(
            `Several images to store, up to ${MAX_IMAGES_PER_CALL}, each { url } or { data }`,
          ),
      }),
    },
    async ({ url, data, images }) => {
      const given = [url, data, images].filter((v) => v !== undefined).length;
      if (given !== 1) {
        throw new BadRequestException(
          "Pass exactly one of url, data, or images.",
        );
      }
      if (!images) return store({ url, data });
      const results = await mapWithLimit(
        images,
        UPLOAD_CONCURRENCY,
        async (image) => {
          try {
            return { ok: true as const, ...(await store(image)) };
          } catch (err) {
            return { ok: false as const, error: toolErrorMessage(err, logger) };
          }
        },
      );
      return { results };
    },
  );

  async function store(image: { url?: string; data?: string }) {
    if ((image.url === undefined) === (image.data === undefined)) {
      throw new BadRequestException("Pass either url or data, not both.");
    }
    const buffer =
      image.url !== undefined
        ? await deps.remoteImages.fetch(image.url)
        : decodeBase64(image.data!);
    if (!buffer.length) {
      throw new BadRequestException("The image is empty.");
    }
    return deps.images.upload(
      { projectId: ctx.projectId },
      ctx.userId,
      { buffer, size: buffer.length },
      { byPlayer: reg.isPlayer },
    );
  }

  reg.operation(
    "add_gallery_image",
    {
      description:
        "Add an uploaded image (an id from upload_image) to the end of an entity's gallery. It becomes the profile image when the entity has none, unless isProfile is false; isProfile true replaces the current profile image." +
        GALLERY_RESULT,
      forPlayers: true,
      input: z.object({
        entitySlug: slugArg("entity"),
        imageId: idArg("uploaded image"),
        ...galleryEntryFields,
      }),
    },
    async ({ entitySlug, ...entry }) => {
      await reg.checkGalleryEdit(entitySlug);
      return deps.gallery.add(
        ctx.projectId,
        entitySlug,
        entry,
        auditContextFromMcp(ctx),
        reg.isPlayer ? ctx.userId : null,
      );
    },
  );

  reg.operation(
    "update_gallery_image",
    {
      description:
        "Change a gallery image's label, caption, or crop, or make it the profile image. Only the fields you pass change. Image ids are in get_entity's gallery." +
        GALLERY_RESULT,
      forPlayers: true,
      input: z.object({
        entitySlug: slugArg("entity"),
        imageId: idArg("image in the gallery"),
        ...galleryEntryFields,
      }),
    },
    async ({ entitySlug, imageId, ...change }) => {
      await reg.checkGalleryEdit(entitySlug);
      return deps.gallery.update(
        ctx.projectId,
        entitySlug,
        imageId,
        change,
        auditContextFromMcp(ctx),
      );
    },
  );

  reg.operation(
    "reorder_gallery",
    {
      description:
        "Put an entity's gallery in a new order. imageIds must list every image in the gallery exactly once." +
        GALLERY_RESULT,
      forPlayers: true,
      input: z.object({
        entitySlug: slugArg("entity"),
        imageIds: z
          .array(z.string().min(1).max(64))
          .max(100)
          .describe(
            "Every image id in the gallery, once each, in the new order",
          ),
      }),
    },
    async ({ entitySlug, imageIds }) => {
      await reg.checkGalleryEdit(entitySlug);
      return deps.gallery.reorder(
        ctx.projectId,
        entitySlug,
        imageIds,
        auditContextFromMcp(ctx),
      );
    },
  );

  reg.operation(
    "remove_gallery_image",
    {
      description:
        "Take an image out of an entity's gallery. When it was the profile image, the first remaining image becomes the profile image. The removal is recorded in the world's history, and undo_change puts the image back in its place; the image file is deleted only once nothing, including that history entry, refers to it. Confirm with the user before removing." +
        GALLERY_RESULT,
      input: z.object({
        entitySlug: slugArg("entity"),
        imageId: idArg("image in the gallery"),
      }),
    },
    async ({ entitySlug, imageId }) =>
      deps.gallery.remove(
        ctx.projectId,
        entitySlug,
        imageId,
        auditContextFromMcp(ctx),
      ),
  );
}
