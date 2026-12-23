import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Blog · Loreum" };

const posts = [
  {
    slug: "organize-dnd-campaign",
    title: "How to Organize a D&D Campaign with Loreum",
    description:
      "A practical guide to tracking NPCs, locations, factions, and session plans in a structured worldbuilding tool.",
    date: "April 2, 2026",
    category: "Tutorial",
  },
  {
    slug: "worldbuilding-tips-for-writers",
    title: "Worldbuilding Tips for Novel Writers: From Chaos to Structure",
    description:
      "How to go from scattered notes and half-finished documents to a structured, searchable world bible.",
    date: "April 2, 2026",
    category: "Guide",
  },
  {
    slug: "ai-worldbuilding-mcp",
    title: "Using AI to Read and Write Your World: MCP for Worldbuilders",
    description:
      "How Loreum's MCP server lets AI assistants read your world and write to it, with you in control of access.",
    date: "April 2, 2026",
    category: "Feature",
  },
];

export default function BlogPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Blog"
        title="Guides for worldbuilders."
        lede="Tutorials, guides, and updates for writers, game masters, and designers."
      />

      <ul className="mt-14 divide-y border-y">
        {posts.map((post, i) => (
          <li key={post.slug}>
            <Link
              href={`/blog/${post.slug}`}
              className="group grid gap-3 py-8 sm:grid-cols-[4rem_minmax(0,1fr)_auto] sm:items-start sm:gap-8"
            >
              <span className="eyebrow text-signal-text">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span>
                <span className="eyebrow block text-muted-foreground">
                  {post.category} · {post.date}
                </span>
                <span className="mt-2 block font-display text-2xl font-semibold tracking-[-0.03em] transition-colors group-hover:text-signal">
                  {post.title}
                </span>
                <span className="mt-2 block max-w-[70ch] leading-relaxed text-muted-foreground">
                  {post.description}
                </span>
              </span>
              <ArrowUpRight
                aria-hidden
                className="hidden size-5 text-muted-foreground transition-colors group-hover:text-signal sm:block"
              />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
