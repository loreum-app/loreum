import type { LucideIcon } from "lucide-react";
import type { ImageCrop } from "@loreum/types";
import { cropStyle } from "@/lib/image-crop";
import { responsiveImage } from "@/lib/images";
import { cn } from "@/lib/utils";

/**
 * An entity's small avatar: its profile image cropped square at the position
 * the user chose, or the entity type's icon when it has none. Fixed size, so
 * rows never shift when an image arrives. Uploaded images load the API's
 * 160-pixel copy directly, so the browser sends the session cookie a private
 * world's images need; `imageUrl` may also be an external URL, shown as is.
 */
export function EntityPortrait({
  imageUrl,
  imageCrop,
  name,
  icon: Icon,
  iconColor,
  className,
}: {
  imageUrl: string | null | undefined;
  imageCrop: ImageCrop | null | undefined;
  name: string;
  icon: LucideIcon;
  /** The entity type's chosen color for the fallback icon. */
  iconColor?: string | null;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative size-10 shrink-0 overflow-hidden rounded-lg border bg-muted/40",
        className,
      )}
    >
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage
        <img
          {...responsiveImage(imageUrl, 160, "40px")}
          alt={name}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          style={cropStyle(imageCrop)}
        />
      ) : (
        <div
          aria-hidden
          className="flex h-full w-full items-center justify-center"
        >
          <Icon
            className="size-4 text-muted-foreground/70"
            style={iconColor ? { color: iconColor } : undefined}
          />
        </div>
      )}
    </div>
  );
}
