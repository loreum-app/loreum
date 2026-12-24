"use client";

import { useState } from "react";
import { Check, X, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { SignalPanel } from "@/components/signal-panel";
import { secondaryCta } from "@/components/landing/cta-styles";
import { CreateWorldLink } from "@/components/landing/create-world-link";

/**
 * A competitor is left out of a row when no source settles the answer, and
 * its table then skips the row.
 */
interface ComparisonRow {
  feature: string;
  loreum: string;
  worldAnvil?: string;
  campfire?: string;
  notion?: string;
}

const competitors = [
  { key: "worldAnvil", name: "World Anvil" },
  { key: "campfire", name: "Campfire" },
  { key: "notion", name: "Notion" },
] as const;

type CompetitorKey = (typeof competitors)[number]["key"];

const comparison: ComparisonRow[] = [
  {
    feature: "Free plan",
    loreum: "All core features",
    worldAnvil: "Yes, with limits",
    campfire: "Yes, with a limit on each module",
    notion: "Yes, with limits",
  },
  {
    feature: "Price",
    loreum: "$0 Free, $8 a month Pro (coming)",
    campfire: "$12 a month, or yearly and lifetime plans",
    notion: "$10 a month, or $20 with AI credits",
  },
  {
    feature: "Open source",
    loreum: "yes",
    worldAnvil: "no",
    campfire: "no",
    notion: "no",
  },
  {
    feature: "Self-hostable",
    loreum: "yes",
    worldAnvil: "no",
    campfire: "no",
    notion: "no",
  },
  {
    feature: "Characters and places",
    loreum: "yes",
    worldAnvil: "yes",
    campfire: "yes",
    notion: "Databases you build",
  },
  {
    feature: "Custom types and fields",
    loreum: "yes",
    worldAnvil: "yes",
    campfire: "Custom templates",
    notion: "Databases you build",
  },
  {
    feature: "Relationship map",
    loreum: "3D map of the whole world",
    campfire: "Relationship webs",
  },
  {
    feature: "Timeline",
    loreum: "Interactive Gantt chart",
    worldAnvil: "yes",
    campfire: "yes",
    notion: "yes",
  },
  {
    feature: "Custom calendars",
    loreum: "Numbered years with your own labels",
    worldAnvil: "yes",
    campfire: "Months, weeks, moons, and seasons",
  },
  {
    feature: "Maps",
    loreum: "Pins, routes, regions, and layers",
    worldAnvil: "yes",
    campfire: "yes",
  },
  {
    feature: "Lore wiki",
    loreum: "yes",
    worldAnvil: "yes",
    campfire: "yes",
    notion: "Pages",
  },
  {
    feature: "Story planning",
    loreum: "Plotlines, works, chapters, and scenes",
    worldAnvil: "Manuscripts",
    campfire: "Manuscripts and arcs",
    notion: "Databases you build",
  },
  {
    feature: "Share a world publicly",
    loreum: "Free public wiki",
    worldAnvil: "Free",
    campfire: "Public or shared by link",
    notion: "Published pages",
  },
  {
    feature: "Secrets hidden from players",
    loreum: "On every entry",
    notion: "Page permissions",
  },
  {
    feature: "Invite players and readers",
    loreum: "Free",
    worldAnvil: "yes",
    campfire: "Free",
    notion: "yes",
  },
  {
    feature: "Real-time co-editing",
    loreum: "planned",
    campfire: "yes",
    notion: "yes",
  },
  {
    feature: "Connect your own AI",
    loreum: "Reads and writes through MCP",
    notion: "Reads and writes through MCP",
  },
  {
    feature: "API",
    loreum: "REST and MCP",
    worldAnvil: "On the top plan",
    notion: "yes",
  },
  {
    feature: "Export",
    loreum: "JSON through the API",
    worldAnvil: "JSON on paid plans",
    campfire: "PDF, EPUB, and DOCX",
    notion: "PDF, HTML, Markdown, and CSV",
  },
  {
    feature: "Works offline",
    loreum: "no",
    campfire: "Desktop app",
    notion: "Desktop and mobile apps",
  },
];

const takeaways: Record<CompetitorKey, { differences: string; wins: string }> =
  {
    worldAnvil: {
      differences:
        "World Anvil is the most established worldbuilding platform. Its free worlds are public, and private ones need a paid plan. Loreum's worlds can be private for free, its code is open source, and its MCP server lets your own AI assistant read and write your world. Loreum also has quests and branching conversations for people designing games.",
      wins: "A large community, years of guides and shared worlds, detailed calendars, and tools for running a tabletop session.",
    },
    campfire: {
      differences:
        "Campfire divides a project into modules, such as characters, timelines, and languages, and its free plan limits each one. Loreum's core features are free, its code is open source, and its MCP server lets your own AI assistant read and write your world. Loreum also has quests and branching conversations for people designing games.",
      wins: "Real-time collaboration, a desktop app that works offline, calendars with months, moons, and seasons, manuscripts you can export as PDF or EPUB, and a lifetime plan.",
    },
    notion: {
      differences:
        "Notion is a general-purpose tool, and you can build a worldbuilding system in it with databases and templates. Loreum comes with that structure: characters that link to each other, story timelines, maps, plotlines, quests, and secrets that players can't see.",
      wins: "Flexibility for any kind of project, real-time collaboration, apps that work offline, and a large ecosystem of templates and integrations.",
    },
  };

function CellValue({ value }: { value: string }) {
  if (value === "yes")
    return <Check aria-label="Yes" className="mx-auto size-4 text-chart-3" />;
  if (value === "no")
    return (
      <X aria-label="No" className="mx-auto size-4 text-muted-foreground/50" />
    );
  if (value === "partial" || value === "planned")
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Minus aria-hidden className="size-3.5 text-signal" />
        {value === "planned" ? "Planned" : "Partial"}
      </span>
    );
  return <span className="text-xs">{value}</span>;
}

export default function ComparePage() {
  const [selected, setSelected] = useState<CompetitorKey>("worldAnvil");
  const competitor = competitors.find((c) => c.key === selected)!;
  const takeaway = takeaways[selected];
  const rows = comparison.flatMap((row) => {
    const theirs = row[selected];
    return theirs ? [{ ...row, theirs }] : [];
  });

  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Compare"
        title="How Loreum compares."
        lede="See how Loreum stacks up against other worldbuilding and writing tools, including where they are the better choice."
      />

      <div
        role="tablist"
        aria-label="Compare with"
        className="mt-12 flex flex-wrap gap-2"
      >
        {competitors.map((c) => (
          <button
            key={c.key}
            type="button"
            role="tab"
            aria-selected={selected === c.key}
            onClick={() => setSelected(c.key)}
            className={cn(
              "rounded-lg border px-4 py-2 text-sm transition-colors",
              selected === c.key
                ? "border-signal/70 bg-card text-foreground shadow-[0_0_20px_-8px_var(--signal)]"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            vs {c.name}
          </button>
        ))}
      </div>

      <div className="mt-8 grid gap-10 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <SignalPanel label={`Loreum vs ${competitor.name}`}>
            <div className="space-y-6 p-6">
              <div>
                <h2 className="text-lg tracking-[-0.02em]">Key differences</h2>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {takeaway.differences}
                </p>
              </div>
              <div className="border-t pt-6">
                <h3 className="text-lg tracking-[-0.02em]">
                  Where {competitor.name} wins
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {takeaway.wins}
                </p>
              </div>
            </div>
          </SignalPanel>
        </div>

        <div className="lg:col-span-7">
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="eyebrow px-4 py-3 text-left font-normal text-muted-foreground">
                    Feature
                  </th>
                  <th className="px-4 py-3 text-center font-display font-semibold">
                    Loreum
                  </th>
                  <th className="px-4 py-3 text-center font-display font-semibold">
                    {competitor.name}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.feature} className="border-b last:border-0">
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {row.feature}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <CellValue value={row.loreum} />
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <CellValue value={row.theirs} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Checked in December 2026. Plans and prices change, so check{" "}
            {competitor.name}&apos;s own site before you decide.
          </p>
        </div>
      </div>

      <div className="mt-16 flex flex-wrap gap-3">
        <CreateWorldLink>Try Loreum free</CreateWorldLink>
        <a
          href="https://github.com/loreum-app/loreum"
          target="_blank"
          rel="noopener noreferrer"
          className={secondaryCta}
        >
          View on GitHub
        </a>
      </div>
    </div>
  );
}
