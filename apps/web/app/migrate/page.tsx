import type { Metadata } from "next";
import { cn } from "@/lib/utils";
import { tileGridClass } from "@/lib/tile-grid";
import { TileGridFillers } from "@/components/tile-grid-fillers";
import Link from "next/link";
import { ArrowRight, FileText, Bot, Globe, FolderOpen } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { secondaryCta } from "@/components/landing/cta-styles";
import { DISCORD_INVITE_URL } from "@/lib/community";

export const metadata: Metadata = { title: "Migrate · Loreum" };

const guides = [
  {
    icon: Globe,
    title: "From World Anvil",
    description:
      "Export your World Anvil articles and import them into Loreum, covering characters, locations, organizations, and lore articles.",
  },
  {
    icon: FolderOpen,
    title: "From Campfire",
    description:
      "Move your Campfire projects over, including characters, locations, species, and story structure.",
  },
  {
    icon: FileText,
    title: "From Notion",
    description:
      "Export your Notion databases as CSV or JSON and import them as Loreum entities with their relationships preserved.",
  },
  {
    icon: Bot,
    title: "From ChatGPT and other AI chats",
    description:
      "Worldbuilding scattered across AI conversations? Connect an AI to Loreum over MCP and have it file what it finds as structured entities.",
  },
  {
    icon: FileText,
    title: "From Google Docs and text files",
    description:
      "Bring in your existing documents, PDFs, and Markdown files and break them into structured entities.",
  },
];

export default function MigratePage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Migrate"
        title="Bring your world with you."
        lede="Already have worldbuilding content somewhere else? Step-by-step import guides are on the way for the tools below."
      />

      <ul
        className={cn(
          "mt-14 grid gap-px overflow-hidden rounded-xl border bg-border",
          tileGridClass(guides.length),
        )}
      >
        {guides.map((guide) => (
          <li key={guide.title} className="flex flex-col bg-card p-6">
            <div className="flex items-start justify-between gap-4">
              <guide.icon aria-hidden className="size-5 text-signal" />
              <span className="eyebrow rounded-full border px-2 py-0.5 text-muted-foreground">
                Coming soon
              </span>
            </div>
            <h2 className="mt-5 text-lg tracking-[-0.02em]">{guide.title}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {guide.description}
            </p>
          </li>
        ))}
        <TileGridFillers count={guides.length} />
      </ul>

      <SignalFrame className="mt-16 p-8 sm:p-12">
        <h2 className="text-[clamp(1.5rem,2.6vw,2.25rem)] tracking-[-0.03em]">
          Can&apos;t find your tool?
        </h2>
        <p className="mt-3 max-w-[64ch] leading-relaxed text-muted-foreground">
          The MCP server makes it possible to import from any source. If you
          have data in JSON, CSV, or Markdown, an AI connected over MCP can read
          it and create the entities, relationships, and events for you.
          We&apos;re also happy to help on Discord.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/docs/mcp" className={secondaryCta}>
            MCP docs <ArrowRight aria-hidden className="size-4" />
          </Link>
          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={secondaryCta}
          >
            Ask on Discord
          </a>
        </div>
      </SignalFrame>
    </div>
  );
}
