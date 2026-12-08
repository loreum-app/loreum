import { cn } from "@/lib/utils";

/*
 * The site's signature surfaces: corner brackets, a status dot, and a glow
 * beneath, all in the theme's signal color. Themes restyle them through the
 * data-slot names in themes.css. Use SignalPanel for a framed block with a
 * labelled header bar, SignalFrame for the same frame around anything, and
 * SignalDot wherever an eyebrow needs a marker.
 */

export function SignalDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      data-slot="signal-dot"
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full bg-signal shadow-[var(--dot-glow)]",
        className,
      )}
    />
  );
}

// A theme can thicken the brackets by setting --signal-corner-width.
const corners = [
  "left-0 top-0 border-l-[length:var(--signal-corner-width,1px)] border-t-[length:var(--signal-corner-width,1px)]",
  "right-0 top-0 border-r-[length:var(--signal-corner-width,1px)] border-t-[length:var(--signal-corner-width,1px)]",
  "bottom-0 left-0 border-b-[length:var(--signal-corner-width,1px)] border-l-[length:var(--signal-corner-width,1px)]",
  "bottom-0 right-0 border-b-[length:var(--signal-corner-width,1px)] border-r-[length:var(--signal-corner-width,1px)]",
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
      data-slot="signal-frame"
      className={cn(
        "relative rounded-xl border bg-card shadow-[var(--panel-shadow)]",
        className,
      )}
    >
      {corners.map((corner) => (
        <span
          key={corner}
          aria-hidden
          data-slot="signal-corner"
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
      <div
        data-slot="signal-panel-header"
        className="flex items-center justify-between gap-4 border-b px-4 py-2.5"
      >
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
