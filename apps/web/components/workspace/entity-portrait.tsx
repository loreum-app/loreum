import Image from "next/image";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * An entity's small avatar: its profile image cropped square, or the entity
 * type's icon when it has none. Fixed size, so rows never shift when an
 * image arrives. Images load directly rather than through the image
 * optimiser: a private world's images need the session cookie, which the
 * optimiser would not send, and `imageUrl` may still be an external URL.
 */
export function EntityPortrait({
  imageUrl,
  name,
  icon: Icon,
  iconColor,
  className,
}: {
  imageUrl: string | null | undefined;
  name: string;
  icon: LucideIcon;
  /** A custom type's color for the fallback icon. */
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
        <Image
          src={imageUrl}
          alt={name}
          fill
          unoptimized
          sizes="40px"
          className="object-cover"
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
