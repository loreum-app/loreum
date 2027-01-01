"use client";

import type { EntityListItem } from "@loreum/types";
import { EntityThumb } from "@/components/wiki/entity-image";
import { useBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import { useCustomTypes } from "@/lib/custom-types-context";

/** How a record's type looks now: its own icon, if it has one, and color. */
export function useTypeLook(entity: EntityListItem) {
  const { types } = useCustomTypes();
  const { colors } = useBuiltInTypeColors();
  const itemType =
    types?.find((type) => type.id === entity.item?.itemType?.id) ?? null;
  const builtInColor =
    entity.type === "ITEM" ? null : (colors?.[entity.type] ?? null);
  return { itemType, builtInColor, color: itemType?.color ?? builtInColor };
}

/** A record's profile image, or without one its own icon or its type's. */
export function RecordPicture({
  entity,
  size,
}: {
  entity: EntityListItem;
  size: React.ComponentProps<typeof EntityThumb>["size"];
}) {
  const { itemType, builtInColor } = useTypeLook(entity);
  return (
    <EntityThumb
      imageUrl={entity.imageUrl}
      imageCrop={entity.imageCrop}
      type={entity.type}
      itemType={itemType}
      builtInColor={builtInColor}
      ownIcon={entity.icon}
      size={size}
    />
  );
}
