import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AppConfig } from "../config/app.config";
import { Tx } from "../audit/record-snapshot";

/**
 * The image an entity shows, by one rule for every response: its gallery's
 * profile image when it has one, otherwise the external URL stored in
 * Entity.imageUrl, otherwise none. URLs of uploaded images are built here
 * from current configuration and never stored, so changing the API's public
 * URL changes every returned URL without touching data.
 *
 * The two never compete for long: setting an external URL clears the profile
 * flag (EntitiesService.update), and choosing a profile image makes it win.
 */
export function effectiveImageUrl(
  storedUrl: string | null,
  profileImageId: string | null | undefined,
  urlFor: (imageId: string) => string,
): string | null {
  return profileImageId ? urlFor(profileImageId) : storedUrl;
}

type Plain = Record<string, unknown>;

function isPlainObject(value: unknown): value is Plain {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** An entity as read models select it: an id next to an imageUrl field. */
function isEntityLike(value: Plain): value is Plain & { id: string } {
  return typeof value.id === "string" && "imageUrl" in value;
}

/**
 * Applies effectiveImageUrl() to read results. Entity rows appear at any
 * depth in response shapes (relationship ends, scene characters, reference
 * targets), so this walks a result, finds every object with an `id` and an
 * `imageUrl`, looks up the profile images of those ids in one query, and
 * returns a copy with each imageUrl replaced. Ids are unique across tables,
 * so an object of another model (a lore reference target with imageUrl
 * null) has no profile image and keeps its value.
 */
@Injectable()
export class EntityImageUrls {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
  ) {}

  /** The URL of an uploaded image under the current configuration. */
  urlFor(imageId: string): string {
    return this.config.imageUrl(imageId);
  }

  async resolve<T>(value: T, db: Tx = this.prisma): Promise<T> {
    const ids = new Set<string>();
    collect(value, ids);
    if (!ids.size) return value;

    const profiles = await db.entityImage.findMany({
      where: { entityId: { in: [...ids] }, isProfile: true },
      select: { entityId: true, imageId: true },
    });
    const profileOf = new Map(profiles.map((p) => [p.entityId, p.imageId]));
    return rewrite(value, (entity) =>
      effectiveImageUrl(
        (entity.imageUrl as string | null) ?? null,
        profileOf.get(entity.id),
        (id) => this.urlFor(id),
      ),
    ) as T;
  }
}

function collect(value: unknown, ids: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collect(item, ids);
  } else if (isPlainObject(value)) {
    if (isEntityLike(value)) ids.add(value.id);
    for (const child of Object.values(value)) collect(child, ids);
  }
}

function rewrite(
  value: unknown,
  imageUrlOf: (entity: Plain & { id: string }) => string | null,
): unknown {
  if (Array.isArray(value)) return value.map((v) => rewrite(v, imageUrlOf));
  if (!isPlainObject(value)) return value;
  const copy: Plain = {};
  for (const [key, child] of Object.entries(value)) {
    copy[key] = rewrite(child, imageUrlOf);
  }
  if (isEntityLike(value)) copy.imageUrl = imageUrlOf(value);
  return copy;
}
