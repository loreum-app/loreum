import type { LucideIcon } from "lucide-react";
import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A titled block on a workspace page. Sections sit on the page background and
 * are separated by a top rule, never boxed, so a long record reads as one
 * document. `privateNote` marks content the public wiki never shows.
 */
export function WorkspaceSection({
  title,
  icon: Icon,
  count,
  action,
  privateNote,
  children,
  className,
}: {
  title: string;
  icon?: LucideIcon;
  count?: number;
  action?: React.ReactNode;
  privateNote?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("border-t pt-6", className)}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold tracking-[-0.01em]">
          {Icon && (
            <Icon aria-hidden className="size-4 text-muted-foreground" />
          )}
          {title}
          {count !== undefined && (
            <span className="font-mono text-xs font-normal text-muted-foreground">
              {count}
            </span>
          )}
        </h2>
        {action}
      </div>
      {privateNote && (
        <p className="-mt-2 mb-4 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock aria-hidden className="size-3" />
          {privateNote}
        </p>
      )}
      {children}
    </section>
  );
}
