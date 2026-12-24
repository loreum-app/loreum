import { createElement } from "react";
import Link from "next/link";
import { GENERATORS } from "@/lib/generators";
import { tileGridClass } from "@/lib/tile-grid";
import { cn } from "@/lib/utils";
import { TileGridFillers } from "@/components/tile-grid-fillers";
import { GENERATOR_ICONS } from "./generator-icons";

/** A link to each generator, except the one whose page this is. */
export function GeneratorCards({ except }: { except?: string }) {
  const shown = GENERATORS.filter(({ slug }) => slug !== except);
  return (
    <ul
      className={cn(
        "grid gap-px overflow-hidden rounded-xl border bg-border",
        tileGridClass(shown.length),
      )}
    >
      {shown.map((generator) => (
        <li key={generator.slug} className="bg-card">
          <Link
            href={`/generators/${generator.slug}`}
            className="group block h-full p-6 transition-colors hover:bg-muted/40"
          >
            {createElement(GENERATOR_ICONS[generator.slug]!, {
              "aria-hidden": true,
              className: "size-5 text-signal",
            })}
            <h3 className="mt-4 text-lg tracking-[-0.02em] group-hover:underline">
              {generator.title}
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {generator.lede}
            </p>
          </Link>
        </li>
      ))}
      <TileGridFillers count={shown.length} />
    </ul>
  );
}
