import Link from "next/link";
import { Button } from "@loreum/ui/button";
import { Skeleton } from "@loreum/ui/skeleton";
import { cn } from "@/lib/utils";

/** One titled part of the Dashboard, with a link to the page it sums up. */
export function DashboardCard({
  title,
  link,
  className,
  children,
}: {
  title: string;
  link?: { label: string; href: string };
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("min-w-0 rounded-lg border bg-card p-5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base">{title}</h2>
        {link && (
          <Link
            href={link.href}
            className="shrink-0 text-sm text-link underline-offset-4 hover:underline"
          >
            {link.label}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

/** A row of a card's list that is one link, with a short note at its end. */
export function DashboardRow({
  href,
  title,
  detail,
  note,
}: {
  href: string;
  title: string;
  detail?: string;
  note: string;
}) {
  return (
    <li>
      <Link
        href={href}
        className="-mx-2 flex items-baseline justify-between gap-4 rounded-md px-2 py-2.5 text-sm transition-colors hover:bg-muted/50"
      >
        <span className="min-w-0">
          <span className="block truncate font-medium">{title}</span>
          {detail && (
            <span className="block truncate text-muted-foreground">
              {detail}
            </span>
          )}
        </span>
        <span className="shrink-0 text-muted-foreground">{note}</span>
      </Link>
    </li>
  );
}

/** Why a part of a card has nothing to show, with a way to load it again. */
export function CardFailure({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 py-2.5 text-sm"
    >
      <span className="text-destructive">{message}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

/** The place of a card's rows while they load. */
export function RowSkeletons({ count }: { count: number }) {
  return (
    <div aria-hidden className="space-y-3 pt-3">
      {Array.from({ length: count }, (_, row) => (
        <Skeleton key={row} className="h-9" />
      ))}
    </div>
  );
}
