import { Input } from "@loreum/ui/input";
import { hexColor } from "@/lib/hex-color";
import { cn } from "@/lib/utils";

/** The color the picker starts from for a type that has none yet. */
export const DEFAULT_TYPE_COLOR = "#3b82f6";

/**
 * The color the picker opens on: the stored color, or the default when there
 * is none or it is not a six-digit hex color (which older data or MCP writes
 * could hold, and which the API now refuses).
 */
export function pickerColor(stored: string | null | undefined): string {
  return hexColor(stored) ?? DEFAULT_TYPE_COLOR;
}

/**
 * The color swatch for an entity type's icon, used for custom and built-in
 * types alike. The browser's color input reads and writes six-digit hex
 * colors, the format the API accepts.
 */
export function EntityTypeColorPicker({
  id,
  value,
  onChange,
  className,
}: {
  id: string;
  value: string;
  onChange: (color: string) => void;
  className?: string;
}) {
  return (
    <Input
      id={id}
      type="color"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn("h-9 w-16 cursor-pointer p-1", className)}
    />
  );
}
