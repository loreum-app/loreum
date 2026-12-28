import type { ImportWarning } from "@loreum/types";
import { placeLabel } from "@/lib/imports";

export function WarningList({
  title,
  warnings,
  more,
}: {
  title: string;
  warnings: readonly ImportWarning[];
  /** How many there are past the ones listed. */
  more: number;
}) {
  if (!warnings.length) return null;
  return (
    <details className="mt-6 rounded-lg border p-4" open={warnings.length <= 5}>
      <summary className="cursor-pointer text-sm font-medium">
        {title} ({(warnings.length + more).toLocaleString("en")})
      </summary>
      <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto text-sm">
        {warnings.map(({ place, message }, index) => (
          <li key={index}>
            <span className="font-medium break-all">{placeLabel(place)}:</span>{" "}
            <span className="text-muted-foreground">{message}</span>
          </li>
        ))}
        {more > 0 && (
          <li className="text-muted-foreground">
            And {more.toLocaleString("en")} more like these.
          </li>
        )}
      </ul>
    </details>
  );
}
