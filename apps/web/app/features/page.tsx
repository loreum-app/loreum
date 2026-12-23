import { cn } from "@/lib/utils";
import { tileGridClass } from "@/lib/tile-grid";
import { TileGridFillers } from "@/components/tile-grid-fillers";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { features } from "@/components/features/data";

export const metadata: Metadata = {
  title: "Features · Loreum",
  description:
    "Entities, a knowledge graph, timeline, maps and journeys, lore wiki, storyboard, style guide, public wiki, MCP for AI, and change history with undo.",
  openGraph: {
    title: "Loreum features",
    description: "Everything Loreum does for your world, one page per feature.",
  },
};

export default function FeaturesPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Features"
        title="Everything your world needs, in one record."
        lede="Each feature works on the same connected records, so what you add in one place shows up everywhere it belongs: on the graph, on the timeline, in the story, on your public wiki, and in what your AI can read."
      />

      <ul
        className={cn(
          "mt-16 grid gap-px overflow-hidden rounded-xl border bg-border",
          tileGridClass(features.length),
        )}
      >
        {features.map((feature, i) => (
          <li key={feature.slug} className="bg-card">
            <Link
              href={`/features/${feature.slug}`}
              className="group flex h-full flex-col p-6 transition-colors hover:bg-muted/50 sm:p-7"
            >
              <div className="flex items-start justify-between">
                <span className="flex size-10 items-center justify-center rounded-lg border bg-background text-muted-foreground transition-[color,box-shadow] group-hover:text-foreground group-hover:shadow-[0_0_18px_-6px_var(--signal)]">
                  <feature.icon className="size-4" />
                </span>
                <span className="eyebrow text-signal-text">
                  {String(i + 1).padStart(2, "0")}
                </span>
              </div>
              <h2 className="mt-6 flex items-center gap-1.5 text-lg tracking-[-0.02em]">
                {feature.title}
                <ArrowUpRight className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {feature.summary}
              </p>
            </Link>
          </li>
        ))}
        <TileGridFillers count={features.length} />
      </ul>
    </div>
  );
}
