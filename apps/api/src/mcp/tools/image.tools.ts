import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import { ImagesService } from "../../images/images.service";
import { GalleryService } from "../../images/gallery.service";
import { RemoteImageFetcher } from "../../images/remote-image";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import { ToolRegistrar, idArg, slugArg } from "../tool-utils";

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
      description:
        "Store a PNG, JPEG, WebP, or GIF image (at most 8 MB) in this world and return its id, url, width, and height. Pass exactly one of url (a public https address, fetched by Loreum) or data (the bytes as base64). The type is detected from the bytes. Then add it to an entity with add_gallery_image, or show it in Markdown text as ![caption](image:<id>); an image that nothing uses is deleted after a day. Uploads count toward the owner's storage.",
      access: "write",
      openWorld: true,
      // Fetches a URL and stores the file outside the database, which a
      // batch's rollback couldn't undo.
      batchable: false,
      input: z.object({
        url: z
          .string()
          .max(2048)
          .optional()
          .describe(
            "Public https URL of the image. Redirects are followed up to 3 times; private and local network addresses are refused.",
          ),
        data: z
          .string()
          .optional()
          .describe(
            'The image bytes as base64, optionally as a data URL ("data:image/png;base64,...")',
          ),
      }),
    },
    async ({ url, data }) => {
      if ((url === undefined) === (data === undefined)) {
        throw new BadRequestException("Pass either url or data, not both.");
      }
      const buffer =
        url !== undefined
          ? await deps.remoteImages.fetch(url)
          : decodeBase64(data!);
      if (!buffer.length) {
        throw new BadRequestException("The image is empty.");
      }
      return deps.images.upload({ projectId: ctx.projectId }, ctx.ownerId, {
        buffer,
        size: buffer.length,
      });
    },
  );

  reg.tool(
    "add_gallery_image",
    {
      title: "Add image to gallery",
      description:
        "Add an uploaded image (an id from upload_image) to the end of an entity's gallery. It becomes the profile image when the entity has none, unless isProfile is false; isProfile true replaces the current profile image." +
        GALLERY_RESULT,
      access: "write",
      input: z.object({
        entitySlug: slugArg("entity"),
        imageId: idArg("uploaded image"),
        ...galleryEntryFields,
      }),
    },
    async ({ entitySlug, ...entry }) =>
      deps.gallery.add(
        ctx.projectId,
        entitySlug,
        entry,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "update_gallery_image",
    {
      title: "Update gallery image",
      description:
        "Change a gallery image's label, caption, or crop, or make it the profile image. Only the fields you pass change. Image ids are in get_entity's gallery." +
        GALLERY_RESULT,
      access: "write",
      idempotent: true,
      input: z.object({
        entitySlug: slugArg("entity"),
        imageId: idArg("image in the gallery"),
        ...galleryEntryFields,
      }),
    },
    async ({ entitySlug, imageId, ...change }) =>
      deps.gallery.update(
        ctx.projectId,
        entitySlug,
        imageId,
        change,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "reorder_gallery",
    {
      title: "Reorder gallery",
      description:
        "Put an entity's gallery in a new order. imageIds must list every image in the gallery exactly once." +
        GALLERY_RESULT,
      access: "write",
      idempotent: true,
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
    async ({ entitySlug, imageIds }) =>
      deps.gallery.reorder(
        ctx.projectId,
        entitySlug,
        imageIds,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "remove_gallery_image",
    {
      title: "Remove image from gallery",
      description:
        "Take an image out of an entity's gallery. When it was the profile image, the first remaining image becomes the profile image. The removal is recorded in the world's history, and undo_change puts the image back in its place; the image file is deleted only once nothing, including that history entry, refers to it. Confirm with the user before removing." +
        GALLERY_RESULT,
      access: "write",
      destructive: true,
      idempotent: true,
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
