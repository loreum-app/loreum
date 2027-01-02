import { createElement } from "react";
import { Box, Building2, MapPin, Users, type LucideIcon } from "lucide-react";
import type { EntityType, ImageCrop } from "@loreum/types";
import { hexColor } from "@/lib/hex-color";
import { cropStyle } from "@/lib/image-crop";
import { responsiveImage } from "@/lib/images";
import { cn } from "@/lib/utils";
import { EntityTypeIcon } from "@/components/entity-type-icon";

export const ENTITY_TYPE_ICONS: Record<EntityType, LucideIcon> = {
  CHARACTER: Users,
  LOCATION: MapPin,
  ORGANIZATION: Building2,
  ITEM: Box,
};

/** The parts of a custom type that change how its items' icons look. */
export interface CustomTypeLook {
  icon: string | null;
  color: string | null;
}

/**
 * The built-in type's icon in its chosen color, or for a typed item its
 * custom type's icon. A record's own icon replaces either, in the same color.
 */
function TypeIcon({
  type,
  itemType,
  builtInColor,
  ownIcon,
  className,
}: {
  ownIcon?: string | null;
  type: EntityType;
  itemType?: CustomTypeLook | null;
  builtInColor?: string | null;
  className: string;
}) {
  if (ownIcon) {
    return (
      <EntityTypeIcon
        icon={ownIcon}
        color={type === "ITEM" ? itemType?.color : builtInColor}
        className={className}
      />
    );
  }
  if (type === "ITEM" && itemType) {
    return (
      <EntityTypeIcon
        icon={itemType.icon}
        color={itemType.color}
        className={className}
      />
    );
  }
  const color = hexColor(builtInColor);
  return createElement(ENTITY_TYPE_ICONS[type], {
    "aria-hidden": true,
    className,
    style: color ? { color } : undefined,
  });
}

const SIZES = {
  xs: { box: "size-7 rounded-md", icon: "size-3.5", px: 28 },
  sm: { box: "size-10 rounded-lg", icon: "size-4", px: 40 },
  md: { box: "size-14 rounded-lg", icon: "size-5", px: 56 },
  lg: { box: "size-16 rounded-lg", icon: "size-8", px: 64 },
} as const;

/**
 * An entity's picture (its profile image) in a fixed-size slot, so nothing
 * shifts when it loads. Without an image the slot shows the record's own
 * icon, or its type's. Uploaded images load the API's 160-pixel copy; an external URL set
 * directly is shown as is.
 */
export function EntityThumb({
  imageUrl,
  imageCrop,
  type,
  itemType,
  builtInColor,
  ownIcon,
  size = "sm",
  className,
}: {
  imageUrl: string | null;
  /** Where the square crops the profile image; null centers it. */
  imageCrop: ImageCrop | null;
  type: EntityType;
  /** An item's custom type, whose icon and color replace the item icon. */
  itemType?: CustomTypeLook | null;
  /** The color chosen for a built-in type (CHARACTER, LOCATION, ORGANIZATION). */
  builtInColor?: string | null;
  /** The icon chosen for the record itself. */
  ownIcon?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const { box, icon, px } = SIZES[size];
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border bg-muted text-muted-foreground",
        box,
        className,
      )}
    >
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage
        <img
          {...responsiveImage(imageUrl, 160, `${px}px`)}
          alt=""
          width={px}
          height={px}
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
          style={cropStyle(imageCrop)}
        />
      ) : (
        <TypeIcon
          type={type}
          itemType={itemType}
          builtInColor={builtInColor}
          ownIcon={ownIcon}
          className={icon}
        />
      )}
    </span>
  );
}

/** How wide the infobox picture is drawn, for choosing an image size. */
export const INFOBOX_IMAGE_SIZES =
  "(min-width: 1280px) 18rem, (min-width: 768px) 16rem, 100vw";

/**
 * The large picture slot at the top of an infobox, for one image. Renders
 * nothing without an image, as on Wikipedia: the infobox then opens with the
 * entry's name and type.
 */
export function EntityPortrait({
  imageUrl,
  imageCrop,
  name,
}: {
  imageUrl: string | null;
  imageCrop: ImageCrop | null;
  name: string;
}) {
  if (!imageUrl) return null;
  return (
    <div className="relative aspect-3/4 w-full overflow-hidden border-b bg-muted">
      {/* eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage */}
      <img
        {...responsiveImage(imageUrl, 640, INFOBOX_IMAGE_SIZES)}
        alt={name}
        decoding="async"
        className="absolute inset-0 size-full object-cover"
        style={cropStyle(imageCrop)}
      />
    </div>
  );
}
