import Image from "next/image";
import { Box, Building2, MapPin, Users, type LucideIcon } from "lucide-react";
import type { EntityType } from "@loreum/types";
import { isUploadedImageUrl } from "@/lib/images";
import { cn } from "@/lib/utils";

export const ENTITY_TYPE_ICONS: Record<EntityType, LucideIcon> = {
  CHARACTER: Users,
  LOCATION: MapPin,
  ORGANIZATION: Building2,
  ITEM: Box,
};

const SIZES = {
  xs: { box: "size-7 rounded-md", icon: "size-3.5", px: 28 },
  sm: { box: "size-10 rounded-lg", icon: "size-4", px: 40 },
  md: { box: "size-14 rounded-lg", icon: "size-5", px: 56 },
} as const;

/**
 * An entity's picture (its profile image) in a fixed-size slot, so nothing
 * shifts when it loads. Without an image the slot shows the entity type's
 * icon. Uploaded images go through the Next image optimiser (the API host is
 * in `images.remotePatterns`); an external URL set directly is shown as is.
 */
export function EntityThumb({
  imageUrl,
  type,
  size = "sm",
  className,
}: {
  imageUrl: string | null;
  type: EntityType;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const { box, icon, px } = SIZES[size];
  const Icon = ENTITY_TYPE_ICONS[type];
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border bg-muted text-muted-foreground",
        box,
        className,
      )}
    >
      {imageUrl ? (
        <Image
          src={imageUrl}
          alt=""
          width={px}
          height={px}
          unoptimized={!isUploadedImageUrl(imageUrl)}
          className="size-full object-cover"
        />
      ) : (
        <Icon aria-hidden className={icon} />
      )}
    </span>
  );
}

/** The large picture slot at the top of an infobox, for one image. */
export function EntityPortrait({
  imageUrl,
  type,
  name,
}: {
  imageUrl: string | null;
  type: EntityType;
  name: string;
}) {
  const Icon = ENTITY_TYPE_ICONS[type];
  return (
    <div className="relative aspect-[3/4] w-full overflow-hidden border-b bg-muted">
      {imageUrl ? (
        <Image
          src={imageUrl}
          alt={name}
          fill
          unoptimized={!isUploadedImageUrl(imageUrl)}
          sizes="(min-width: 1280px) 18rem, (min-width: 768px) 16rem, 100vw"
          className="object-cover"
        />
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-3 text-muted-foreground">
          <Icon aria-hidden className="size-10 opacity-60" />
          <span className="eyebrow">No image yet</span>
        </div>
      )}
    </div>
  );
}
