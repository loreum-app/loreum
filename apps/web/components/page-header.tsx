import { cn } from "@/lib/utils";
import { SignalDot } from "./signal-panel";

/**
 * Header for marketing and documentation pages: eyebrow with the amber dot,
 * a Sora display title, an optional lede, and optional actions. Renders a soft
 * amber glow behind itself; the page's <main> clips horizontal overflow.
 */
export function PageHeader({
  eyebrow,
  title,
  lede,
  children,
  className,
}: {
  eyebrow: string;
  title: React.ReactNode;
  lede?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("relative isolate", className)}>
      <div
        aria-hidden
        className="pointer-events-none absolute -top-48 right-[-8rem] -z-10 size-[30rem] rounded-full bg-signal opacity-[0.14] blur-3xl"
      />
      <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
        <SignalDot />
        {eyebrow}
      </p>
      <h1 className="mt-5 max-w-[22ch] text-[clamp(2.25rem,4.4vw,3.6rem)] leading-[1.05] tracking-[-0.04em]">
        {title}
      </h1>
      {lede && (
        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground">
          {lede}
        </p>
      )}
      {children && <div className="mt-8 flex flex-wrap gap-3">{children}</div>}
    </header>
  );
}
