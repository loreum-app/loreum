import { cn } from "@/lib/utils";

/*
 * The site's signature surfaces: amber corner brackets, an amber status dot,
 * and a soft amber glow beneath. Use SignalPanel for a framed block with a
 * labelled header bar, SignalFrame for the same frame around anything, and
 * SignalDot wherever an eyebrow needs a marker.
 */

export function SignalDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full bg-signal shadow-[0_0_8px_var(--signal)]",
        className,
      )}
    />
  );
}

const corners = [
  "left-0 top-0 border-l border-t",
  "right-0 top-0 border-r border-t",
  "bottom-0 left-0 border-b border-l",
  "bottom-0 right-0 border-b border-r",
] as const;

export function SignalFrame({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative rounded-xl border bg-card shadow-[0_24px_60px_-30px_color-mix(in_oklch,var(--signal)_45%,transparent)]",
        className,
      )}
    >
      {corners.map((corner) => (
        <span
          key={corner}
          aria-hidden
          className={cn(
            "pointer-events-none absolute size-3 border-signal",
            corner,
          )}
        />
      ))}
      {children}
    </div>
  );
}

export function SignalPanel({
  label,
  meta,
  action,
  grid = false,
  children,
  className,
}: {
  label: string;
  meta?: string;
  /** A control at the end of the header bar, such as an Edit button. */
  action?: React.ReactNode;
  /** Measurement grid behind the content; only for diagrams, never text. */
  grid?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <SignalFrame className={className}>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-2.5">
        <span className="eyebrow flex items-center gap-2 text-muted-foreground">
          <SignalDot />
          {label}
        </span>
        {meta && (
          <span className="eyebrow truncate text-muted-foreground/70">
            {meta}
          </span>
        )}
        {action && <div className="-my-1.5 -mr-2 shrink-0">{action}</div>}
      </div>
      <div
        className={cn(
          "relative overflow-hidden rounded-b-xl",
          grid && "hud-grid",
        )}
      >
        {children}
      </div>
    </SignalFrame>
  );
}
