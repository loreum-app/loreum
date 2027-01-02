import { createElement } from "react";
import { hexColor } from "@/lib/hex-color";
import { cn } from "@/lib/utils";
import { entityTypeIcon } from "@/lib/entity-type-icons";

/**
 * A custom type's icon in its color. Unknown or missing icon names show the
 * default box; without a color the icon inherits the text color.
 */
export function EntityTypeIcon({
  icon,
  color,
  className,
}: {
  icon: string | null | undefined;
  color?: string | null;
  className?: string;
}) {
  const shown = hexColor(color);
  return createElement(entityTypeIcon(icon), {
    "aria-hidden": true,
    className: cn("size-4 shrink-0", className),
    style: shown ? { color: shown } : undefined,
  });
}
