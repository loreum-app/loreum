import Image from "next/image";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// Each bracket overlays the frame's 1px border and shares its corner radius,
// so it traces the rounded corner in amber. The brackets sit outside the
// clipping layer; inside it the rounded edge would cut them to fragments.
const corners = [
  "-left-px -top-px rounded-tl-xl border-l border-t",
  "-right-px -top-px rounded-tr-xl border-r border-t",
  "-bottom-px -left-px rounded-bl-xl border-b border-l",
  "-bottom-px -right-px rounded-br-xl border-b border-r",
] as const;

/**
 * An entity's image slot: the image when one is set, otherwise the entity
 * type's icon on a measurement grid. Fixed aspect ratio, so the layout never
 * shifts when an image arrives. `imageUrl` may point at any host until
 * uploads land on R2, so it is not run through the image optimiser.
 */
export function EntityPortrait({
  imageUrl,
  name,
  icon: Icon,
  iconColor,
  size = "lg",
  className,
}: {
  imageUrl: string | null | undefined;
  name: string;
  icon: LucideIcon;
  /** A custom type's color for the fallback icon. */
  iconColor?: string | null;
  size?: "sm" | "lg";
  className?: string;
}) {
  const small = size === "sm";
  return (
    <div
      className={cn(
        "relative aspect-square shrink-0 border bg-muted/40",
        small ? "size-10 rounded-lg" : "w-28 rounded-xl sm:w-36",
        className,
      )}
    >
      {!small &&
        corners.map((corner) => (
          <span
            key={corner}
            aria-hidden
            className={cn(
              "pointer-events-none absolute z-10 size-6 border-signal",
              corner,
            )}
          />
        ))}
      <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
        {imageUrl ? (
          <Image
            src={imageUrl}
            alt={name}
            fill
            unoptimized
            sizes={small ? "40px" : "144px"}
            className="object-cover"
          />
        ) : (
          <div
            aria-hidden
            className={cn(
              "flex h-full w-full items-center justify-center",
              !small && "hud-grid",
            )}
          >
            <Icon
              className={cn(
                "text-muted-foreground/70",
                small ? "size-4" : "size-10",
              )}
              style={iconColor ? { color: iconColor } : undefined}
            />
          </div>
        )}
      </div>
    </div>
  );
}
