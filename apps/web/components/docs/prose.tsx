import Link from "next/link";
import { cn } from "@/lib/utils";
import { SignalDot, SignalFrame } from "@/components/signal-panel";

/*
 * Typography for documentation pages. h2/h3 need an id: the "On this page"
 * list is built from them.
 */

export function H2({
  id,
  children,
}: {
  id: string;
  children: React.ReactNode;
}) {
  return (
    <h2
      id={id}
      className="mt-14 scroll-mt-24 border-t pt-10 text-2xl tracking-[-0.03em] first:mt-10"
    >
      {children}
    </h2>
  );
}

export function H3({
  id,
  children,
}: {
  id: string;
  children: React.ReactNode;
}) {
  return (
    <h3 id={id} className="mt-8 scroll-mt-24 text-lg tracking-[-0.02em]">
      {children}
    </h3>
  );
}

export function P({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 leading-relaxed text-foreground/80">{children}</p>;
}

export function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
      {children}
    </code>
  );
}

/** Names a UI control or menu path, e.g. Settings, then Connect AI. */
export function Ui({ children }: { children: React.ReactNode }) {
  return <strong className="font-semibold text-foreground">{children}</strong>;
}

export function DocLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  const external = href.startsWith("http");
  const className =
    "font-medium text-foreground underline decoration-signal decoration-2 underline-offset-4 hover:decoration-foreground";
  return external ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {children}
    </a>
  ) : (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

export function List({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="mt-4 space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3 leading-relaxed text-foreground/80">
          <span
            aria-hidden
            className="mt-[0.6rem] size-1.5 shrink-0 rounded-[1px] bg-signal"
          />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function Steps({ items }: { items: React.ReactNode[] }) {
  return (
    <ol className="mt-5 space-y-4">
      {items.map((item, i) => (
        <li key={i} className="flex gap-4">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-signal/60 font-mono text-xs text-signal-text shadow-[0_0_16px_-6px_var(--signal)]">
            {String(i + 1).padStart(2, "0")}
          </span>
          <span className="pt-0.5 leading-relaxed text-foreground/80">
            {item}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Callout({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <SignalFrame className="my-6 p-5">
      <p className="eyebrow flex items-center gap-2 text-muted-foreground">
        <SignalDot />
        {title}
      </p>
      <div className="mt-2 leading-relaxed text-foreground/85">{children}</div>
    </SignalFrame>
  );
}

/** Two-column reference table: a term (often mono) and what it means. */
export function DefinitionTable({
  head,
  rows,
  mono = false,
}: {
  head: [string, string];
  rows: [React.ReactNode, React.ReactNode][];
  mono?: boolean;
}) {
  return (
    <div className="mt-5 overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/60 text-left">
            <th className="eyebrow px-4 py-2.5 font-normal text-muted-foreground">
              {head[0]}
            </th>
            <th className="eyebrow px-4 py-2.5 font-normal text-muted-foreground">
              {head[1]}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([term, meaning], i) => (
            <tr key={i} className="border-b align-top last:border-0">
              <td
                className={cn(
                  "whitespace-nowrap px-4 py-3",
                  mono ? "font-mono text-[12.5px]" : "font-medium",
                )}
              >
                {term}
              </td>
              <td className="px-4 py-3 leading-relaxed text-foreground/80">
                {meaning}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
