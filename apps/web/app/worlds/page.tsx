import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SignalPanel } from "@/components/signal-panel";
import { WorldDirectory } from "@/components/worlds/world-directory";

export const metadata: Metadata = { title: "Public worlds · Loreum" };

export default function WorldsPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Explore"
        title="Worlds built in Loreum."
        lede="Browse public worlds from the community. Get inspired, or dive into the lore."
      />

      <section className="mt-14">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal-text">01</span>Featured
        </p>
        <Link href="/worlds/star-wars" className="group mt-5 block">
          <SignalPanel label="Demo world" meta="loreum.app/worlds/star-wars">
            <div className="flex items-start justify-between gap-6 p-6 sm:p-8">
              <div>
                <h2 className="text-2xl tracking-[-0.03em]">Star Wars</h2>
                <p className="mt-2 max-w-[60ch] leading-relaxed text-muted-foreground">
                  The original trilogy as a Loreum world: characters, factions,
                  timeline, relationships, and storyboard.
                </p>
              </div>
              <ArrowUpRight
                aria-hidden
                className="size-5 shrink-0 text-muted-foreground transition-colors group-hover:text-signal"
              />
            </div>
          </SignalPanel>
        </Link>
      </section>

      <section className="mt-16">
        {/* The directory reads its search and sort from the URL. */}
        <Suspense
          fallback={<p className="text-muted-foreground">Loading worlds…</p>}
        >
          <WorldDirectory />
        </Suspense>
      </section>
    </div>
  );
}
