import type { GalaxyEntity } from "@loreum/types";
import { initialOf } from "@/lib/galaxy/scene-style";
import { cropStyle } from "@/lib/image-crop";
import { responsiveImage } from "@/lib/images";
import { cn } from "@/lib/utils";

/**
 * An entity's portrait, or its initial in the type's scene color, for the
 * galaxy's panels. It is decorative: the entity's name is always beside it.
 */
export function EntityPortrait({
  entity,
  color,
  size = "small",
}: {
  entity: GalaxyEntity;
  color: string;
  size?: "small" | "large";
}) {
  const large = size === "large";
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-full border-2 font-display font-semibold",
        large ? "size-16 text-2xl" : "size-9 text-sm",
      )}
      style={{ borderColor: color, color }}
    >
      {entity.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage
        <img
          {...responsiveImage(entity.imageUrl, 160, large ? "64px" : "36px")}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          style={cropStyle(entity.imageCrop)}
        />
      ) : (
        initialOf(entity.name)
      )}
    </span>
  );
}
