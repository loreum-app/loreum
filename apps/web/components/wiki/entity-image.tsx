import { createElement } from "react";
import Image from "next/image";
import { Box, Building2, MapPin, Users, type LucideIcon } from "lucide-react";
import type { EntityType } from "@loreum/types";
import { cn } from "@/lib/utils";
import { EntityTypeIcon } from "@/components/entity-type-icon";

export const ENTITY_TYPE_ICONS: Record<EntityType, LucideIcon> = {
  CHARACTER: Users,
  LOCATION: MapPin,
  ORGANIZATION: Building2,
  ITEM: Box,
};

/** The parts of a custom type that change how its items' icons look. */
interface CustomTypeLook {
  icon: string | null;
  color: string | null;
}

/** The built-in type's icon, or for a typed item its custom type's icon. */
function TypeIcon({
  type,
  itemType,
  className,
}: {
  type: EntityType;
  itemType?: CustomTypeLook | null;
  className: string;
}) {
  if (type === "ITEM" && itemType) {
    return (
      <EntityTypeIcon
        icon={itemType.icon}
        color={itemType.color}
        className={className}
      />
    );
  }
  return createElement(ENTITY_TYPE_ICONS[type], {
    "aria-hidden": true,
    className,
  });
}

const SIZES = {
  xs: { box: "size-7 rounded-md", icon: "size-3.5", px: 28 },
  sm: { box: "size-10 rounded-lg", icon: "size-4", px: 40 },
  md: { box: "size-14 rounded-lg", icon: "size-5", px: 56 },
} as const;

/**
 * An entity's picture in a fixed-size slot, so nothing shifts when it loads.
 * Without an image the slot shows the entity type's icon. Images are not
 * optimised by Next yet because `imageUrl` can point at any host; once
 * uploads go through R2 its host joins `images.remotePatterns`.
 */
export function EntityThumb({
  imageUrl,
  type,
  itemType,
  size = "sm",
  className,
}: {
  imageUrl: string | null;
  type: EntityType;
  /** An item's custom type, whose icon and color replace the item icon. */
  itemType?: CustomTypeLook | null;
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
        <Image
          src={imageUrl}
          alt=""
          width={px}
          height={px}
          unoptimized
          className="size-full object-cover"
        />
      ) : (
        <TypeIcon type={type} itemType={itemType} className={icon} />
      )}
    </span>
  );
}

/** The large picture slot at the top of an infobox. */
export function EntityPortrait({
  imageUrl,
  type,
  itemType,
  name,
}: {
  imageUrl: string | null;
  type: EntityType;
  /** An item's custom type, whose icon and color replace the item icon. */
  itemType?: CustomTypeLook | null;
  name: string;
}) {
  return (
    <div className="relative aspect-[4/5] w-full overflow-hidden border-b bg-muted">
      {imageUrl ? (
        <Image
          src={imageUrl}
          alt={name}
          fill
          unoptimized
          sizes="(min-width: 1280px) 18rem, (min-width: 768px) 16rem, 100vw"
          className="object-cover"
        />
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-3 text-muted-foreground">
          <TypeIcon
            type={type}
            itemType={itemType}
            className="size-10 opacity-60"
          />
          <span className="eyebrow">No image yet</span>
        </div>
      )}
    </div>
  );
}
