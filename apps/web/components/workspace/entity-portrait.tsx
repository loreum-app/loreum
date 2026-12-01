import Image from "next/image";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const corners = [
  "left-0 top-0 border-l border-t",
  "right-0 top-0 border-r border-t",
  "bottom-0 left-0 border-b border-l",
  "bottom-0 right-0 border-b border-r",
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
  size = "lg",
  className,
}: {
  imageUrl: string | null | undefined;
  name: string;
  icon: LucideIcon;
  size?: "sm" | "lg";
  className?: string;
}) {
  const small = size === "sm";
  return (
    <div
      className={cn(
        "relative aspect-square shrink-0 overflow-hidden border bg-muted/40",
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
              "pointer-events-none absolute z-10 size-2.5 border-signal",
              corner,
            )}
          />
        ))}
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
          />
        </div>
      )}
    </div>
  );
}
