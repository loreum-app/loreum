import { Fragment } from "react";
import { Lock } from "lucide-react";
import type { ListedName } from "@/lib/entity-names";
import { cn } from "@/lib/utils";

/** The lock that marks a secret name in a workspace list. */
export function SecretNameMark() {
  return (
    <span title="Secret name" className="ml-1 inline-flex align-[-0.1em]">
      <Lock aria-hidden className="size-3" />
      <span className="sr-only">(secret)</span>
    </span>
  );
}

/**
 * An entity's main name followed by its other names, as list rows show it:
 * "Anakin Skywalker aka Darth Vader, Lord Vader". The other names are muted
 * and are cut off first when the line runs out of room; the main name is cut
 * off only when it alone is too long.
 */
export function EntityNameLine({
  name,
  names,
  className,
  nameClassName,
}: {
  name: string;
  /** Other names in the author's order. */
  names: readonly ListedName[] | undefined;
  className?: string;
  nameClassName?: string;
}) {
  const others = names ?? [];
  return (
    <p className={cn("flex min-w-0 items-baseline gap-2", className)}>
      <span className={cn("max-w-full shrink-0 truncate", nameClassName)}>
        {name}
      </span>
      {others.length > 0 && (
        <span
          className="min-w-0 truncate text-sm text-muted-foreground"
          title={`aka ${others.map((n) => n.name).join(", ")}`}
        >
          aka{" "}
          {others.map((other, index) => (
            <Fragment key={index}>
              {index > 0 && ", "}
              {other.name}
              {other.secret && <SecretNameMark />}
            </Fragment>
          ))}
        </span>
      )}
    </p>
  );
}
