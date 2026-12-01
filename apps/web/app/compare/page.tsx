"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, X, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { SignalPanel } from "@/components/signal-panel";
import { primaryCta, secondaryCta } from "@/components/landing/cta-styles";

interface ComparisonRow {
  feature: string;
  loreum: string;
  worldAnvil: string;
  campfire: string;
  notion: string;
}

const competitors = [
  { key: "worldAnvil", name: "World Anvil" },
  { key: "campfire", name: "Campfire" },
  { key: "notion", name: "Notion" },
] as const;

type CompetitorKey = (typeof competitors)[number]["key"];

const comparison: ComparisonRow[] = [
  {
    feature: "Free tier",
    loreum: "All core features",
    worldAnvil: "Limited (ads, watermarks)",
    campfire: "No (one-time $45+)",
    notion: "Limited",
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
    feature: "Characters and entities",
    loreum: "yes",
    worldAnvil: "yes",
    campfire: "yes",
    notion: "Manual databases",
  },
  {
    feature: "Custom entity types",
    loreum: "yes",
    worldAnvil: "yes",
    campfire: "partial",
    notion: "Manual databases",
  },
  {
    feature: "Knowledge graph",
    loreum: "Interactive",
    worldAnvil: "Basic connections",
    campfire: "Basic",
    notion: "no",
  },
  {
    feature: "Timeline",
    loreum: "Interactive Gantt chart",
    worldAnvil: "yes",
    campfire: "Timeline view",
    notion: "Date field only",
  },
  {
    feature: "Custom calendars",
    loreum: "yes",
    worldAnvil: "yes",
    campfire: "no",
    notion: "no",
  },
  {
    feature: "Lore wiki",
    loreum: "yes",
    worldAnvil: "yes",
    campfire: "yes",
    notion: "Pages",
  },
  {
    feature: "Storyboard and plot planning",
    loreum: "Plotlines, works, chapters, and scenes",
    worldAnvil: "Manuscripts (paid)",
    campfire: "Stories and chapters",
    notion: "no",
  },
  {
    feature: "Public wiki",
    loreum: "Free",
    worldAnvil: "Paid",
    campfire: "no",
    notion: "Notion pages (branded)",
  },
  {
    feature: "AI integration",
    loreum: "MCP server (read and write, any AI)",
    worldAnvil: "no",
    campfire: "no",
    notion: "Built-in (limited)",
  },
  {
    feature: "Style guide for AI",
    loreum: "Voice, tone, POV, and character voices",
    worldAnvil: "no",
    campfire: "no",
    notion: "no",
  },
  {
    feature: "Maps",
    loreum: "planned",
    worldAnvil: "yes",
    campfire: "yes",
    notion: "no",
  },
  {
    feature: "Secrets (GM-only)",
    loreum: "Built into every entity",
    worldAnvil: "Paid feature",
    campfire: "no",
    notion: "Manual permissions",
  },
  {
    feature: "Collaboration",
    loreum: "planned",
    worldAnvil: "no",
    campfire: "Paid add-on",
    notion: "yes",
  },
  {
    feature: "Real-time co-editing",
    loreum: "planned",
    worldAnvil: "no",
    campfire: "no",
    notion: "yes",
  },
  {
    feature: "API access",
    loreum: "REST and MCP",
    worldAnvil: "no",
    campfire: "no",
    notion: "yes",
  },
  {
    feature: "Offline desktop app",
    loreum: "planned",
    worldAnvil: "no",
    campfire: "yes",
    notion: "yes",
  },
  {
    feature: "Export",
    loreum: "planned",
    worldAnvil: "Limited",
    campfire: "Limited",
    notion: "CSV and Markdown",
  },
  {
    feature: "Price (full features)",
    loreum: "$0 Free, $3 Pro (coming)",
    worldAnvil: "$50/year+",
    campfire: "$45 one-time",
    notion: "$10/month",
  },
];

const takeaways: Record<CompetitorKey, { differences: string; wins: string }> =
  {
    worldAnvil: {
      differences:
        "World Anvil is the most established worldbuilding platform, with a large community. Core features like manuscripts, secrets, and public wiki customization require a paid plan ($50/year and up). Loreum gives you every core feature free, is open source, and includes an MCP server with 47 tools so your AI assistant can read and write your world data. World Anvil has no AI integration or API access.",
      wins: "A larger community, more mature map tools, and an established ecosystem with years of user content.",
    },
    campfire: {
      differences:
        "Campfire is a polished desktop and web app sold as a one-time purchase, with offline support and mature features. It is closed source and has no public wiki, AI integration, or API access. Loreum is free, open source, web-first, and built for AI-assisted worldbuilding, with a full MCP server and a style guide.",
      wins: "An offline desktop app, one-time pricing with no subscription, a UI with years of refinement, and a built-in map editor.",
    },
    notion: {
      differences:
        "Notion is flexible and powerful, but it is a general-purpose tool. It has no visual relationship graph, interactive timeline, structured storyboard, or style guide for AI writing. You can build a worldbuilding system in Notion with databases and templates, but Loreum gives you that structure out of the box, plus an MCP server with 47 tools that lets AI understand your whole world in context.",
      wins: "General-purpose flexibility, an offline desktop app, real-time collaboration that already ships, and a large ecosystem of templates and integrations.",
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
                {comparison.map((row) => (
                  <tr key={row.feature} className="border-b last:border-0">
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {row.feature}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <CellValue value={row.loreum} />
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <CellValue value={row[selected]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="mt-16 flex flex-wrap gap-3">
        <Link href="/auth/signup" className={primaryCta}>
          Try Loreum free
        </Link>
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
