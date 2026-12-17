import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { primaryCta, secondaryCta } from "@/components/landing/cta-styles";
import { ProCheckoutButtons } from "@/components/billing/pro-checkout-buttons";

interface Tier {
  name: string;
  price: string;
  period: string;
  /** The yearly price, shown under the monthly one. */
  yearly: string | null;
  description: string;
  /**
   * "checkout" for the plan sold through Stripe; a link for Free; a
   * disabled label for a plan that is not sold yet.
   */
  action: { href: string; label: string } | "checkout" | { soon: string };
  highlighted: boolean;
  features: string[];
}

const tiers: Tier[] = [
  {
    name: "Free",
    price: "$0",
    period: "forever",
    yearly: null,
    description:
      "Every worldbuilding feature for one world. Bring your own AI through MCP.",
    action: { href: "/auth/signup", label: "Get started free" },
    highlighted: false,
    features: [
      "1 world",
      "All entity types (characters, locations, organizations, and custom)",
      "Image galleries and images in your text, with 250 MB of storage",
      "Knowledge graph with a visual editor",
      "Timeline with a Gantt chart and eras",
      "Lore wiki with categories and sub-articles",
      "Storyboard with your manuscript (plotlines, works, chapters, and scenes)",
      "Style guide (voice, tone, POV, pacing, and character voices)",
      "MCP server with read and write tools",
      "Connect Claude, Cursor, and other AI apps with OAuth",
      "Public wiki",
      "7 days of change history, and always your last 100 changes",
      "3 players per world, arriving with collaboration",
    ],
  },
  {
    name: "Pro",
    price: "$8",
    period: "/month",
    yearly: "or $80 a year, two months free",
    description: "Unlimited worlds and room for all your art.",
    action: "checkout",
    highlighted: true,
    features: [
      "Everything in Free, plus:",
      "Unlimited worlds",
      "10 GB of image storage",
      "More storage at $2 a month or $20 a year per 10 GB",
      "30 days of change history, and always your last 1,000 changes",
      "Up to 10 players per world for game masters and their tabletop groups, arriving with collaboration",
    ],
  },
  {
    name: "Team",
    price: "$12",
    period: "/seat/month",
    yearly: "or $120 per seat a year, two months free",
    description: "For co-authors who build worlds together.",
    // Team is sold once collaboration exists.
    action: { soon: "Arrives with collaboration" },
    highlighted: false,
    features: [
      "Everything in Pro, plus:",
      "Invite co-authors to edit your worlds with you",
      "Role-based permissions",
      "25 GB of image storage per seat, shared by the team",
      "More storage at $2 a month or $20 a year per 10 GB",
      "60 days of change history, and always your last 5,000 changes",
      "10 players per seat, arriving with collaboration",
    ],
  },
];

interface ComparisonRow {
  feature: string;
  free: string | boolean;
  pro: string | boolean;
  team: string | boolean;
}

const comparison: ComparisonRow[] = [
  { feature: "Worlds", free: "1", pro: "Unlimited", team: "Unlimited" },
  {
    feature: "Entities, graph, timeline, lore, and storyboard",
    free: true,
    pro: true,
    team: true,
  },
  {
    feature: "Style guide and character voices",
    free: true,
    pro: true,
    team: true,
  },
  { feature: "Public wiki", free: true, pro: true, team: true },
  {
    feature: "MCP server (read and write tools)",
    free: true,
    pro: true,
    team: true,
  },
  { feature: "API key authentication", free: true, pro: true, team: true },
  {
    feature: "Image storage",
    free: "250 MB",
    pro: "10 GB",
    team: "25 GB per seat",
  },
  {
    feature: "Storage add-ons",
    free: false,
    pro: "$2/month or $20/year per 10 GB",
    team: "$2/month or $20/year per 10 GB",
  },
  {
    feature: "Change history and undo",
    free: "7 days",
    pro: "30 days",
    team: "60 days",
  },
  {
    feature: "Changes always kept",
    free: "Last 100",
    pro: "Last 1,000",
    team: "Last 5,000",
  },
  {
    feature: "Players per world (arriving with collaboration)",
    free: "3",
    pro: "Up to 10",
    team: "10 per seat",
  },
  { feature: "Co-authors", free: false, pro: false, team: true },
  { feature: "Role-based permissions", free: false, pro: false, team: true },
];

const faqs = [
  {
    q: "Does Loreum include AI?",
    a: "Loreum works with the AI you already use. The MCP server is free on every plan with full read and write access: connect Claude, Cursor, or any MCP client with your world's URL, or use an API key for one world. If we add AI built into the app later, it will be paid for with token packages, separate from your plan.",
  },
  {
    q: "What happens when I run out of image storage?",
    a: "Uploads stop until you free up space or add storage. Pro and Team accounts can add storage at $2 a month or $20 a year per 10 GB block; on Free, upgrading to Pro gives you 10 GB. Images you remove stop counting once they are no longer used anywhere, including your change history.",
  },
  {
    q: "What is change history?",
    a: "Every change to your world, whether you or an AI made it, is logged with who made it and when, and you can undo it after previewing what will be restored. Free keeps 7 days, Pro 30 days, and Team 60 days. Quiet worlds lose nothing: each world always keeps its most recent changes (100 on Free, 1,000 on Pro, and 5,000 on Team), however old. A safety limit of 2,000, 25,000, and 100,000 changes per world applies to very busy worlds.",
  },
  {
    q: "Can I self-host?",
    a: "Yes. Loreum is open source under AGPL-3.0, and you can self-host the full platform including every Free feature. Hosted storage and collaboration servers require the hosted platform.",
  },
  {
    q: "How does Team pricing work?",
    a: "$12 per seat a month, or $120 per seat a year, which gives two months free. A team of five is $60 a month, or $600 a year. Each seat adds 25 GB of image storage to the team's shared pool.",
  },
];

function CellValue({ value }: { value: string | boolean }) {
  if (value === true)
    return (
      <Check aria-label="Included" className="mx-auto size-4 text-signal" />
    );
  if (value === false)
    return (
      <Minus
        aria-label="Not included"
        className="mx-auto size-4 text-muted-foreground/40"
      />
    );
  return <span className="text-xs">{value}</span>;
}

function TierCard({ tier }: { tier: Tier }) {
  const body = (
    <div className="flex h-full flex-col p-6 sm:p-7">
      <div className="flex items-center justify-between">
        <h2 className="text-xl tracking-[-0.02em]">{tier.name}</h2>
        {typeof tier.action === "object" && "soon" in tier.action && (
          <span className="eyebrow rounded-full border px-2 py-0.5 text-muted-foreground">
            Coming soon
          </span>
        )}
      </div>
      <div className="mt-4 flex items-baseline gap-1">
        <span className="font-display text-4xl font-semibold tracking-[-0.04em]">
          {tier.price}
        </span>
        <span className="text-sm text-muted-foreground">{tier.period}</span>
      </div>
      {tier.yearly && (
        <p className="mt-1 text-sm text-muted-foreground">{tier.yearly}</p>
      )}
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {tier.description}
      </p>
      <div className="mt-6">
        {tier.action === "checkout" ? (
          <ProCheckoutButtons />
        ) : "href" in tier.action ? (
          <Link
            href={tier.action.href}
            className={cn(
              tier.highlighted ? primaryCta : secondaryCta,
              "w-full",
            )}
          >
            {tier.action.label}
          </Link>
        ) : (
          <span
            aria-disabled
            className={cn(secondaryCta, "w-full cursor-not-allowed opacity-60")}
          >
            {tier.action.soon}
          </span>
        )}
      </div>
      <ul className="mt-7 space-y-2.5 border-t pt-6">
        {tier.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2.5 text-sm">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-signal" />
            <span className="text-muted-foreground">{feature}</span>
          </li>
        ))}
      </ul>
    </div>
  );

  return tier.highlighted ? (
    <SignalFrame className="h-full">{body}</SignalFrame>
  ) : (
    <div className="h-full rounded-xl border bg-card">{body}</div>
  );
}

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Pricing"
        title="Start free. Upgrade when your world outgrows it."
        lede="Every worldbuilding feature is free for one world. Pro adds unlimited worlds and more storage, and Team adds collaborators once collaboration arrives."
      />

      <div className="mt-14 grid gap-6 lg:grid-cols-3">
        {tiers.map((tier) => (
          <TierCard key={tier.name} tier={tier} />
        ))}
      </div>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Prices in USD. Sales tax or VAT is added at checkout where applicable.
      </p>

      <section className="mt-24 sm:mt-32">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal-text">01</span>Compare plans
        </p>
        <h2 className="mt-4 text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.1] tracking-[-0.03em]">
          Plan by plan
        </h2>
        <div className="mt-10 overflow-x-auto rounded-xl border bg-card">
          {/* Fixed layout with equal plan columns, so a long value such as
              the storage add-on price doesn't widen one plan's column. */}
          <table className="w-full min-w-[40rem] table-fixed text-sm">
            <colgroup>
              <col className="w-[34%]" />
              <col />
              <col />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="eyebrow px-4 py-3 text-left font-normal text-muted-foreground">
                  Feature
                </th>
                {["Free", "Pro", "Team"].map((name) => (
                  <th
                    key={name}
                    className="px-4 py-3 text-center font-display font-semibold"
                  >
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {comparison.map((row) => (
                <tr key={row.feature} className="border-b last:border-0">
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {row.feature}
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    <CellValue value={row.free} />
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    <CellValue value={row.pro} />
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    <CellValue value={row.team} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-24 grid gap-12 sm:mt-32 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className="eyebrow text-muted-foreground">
            <span className="mr-3 text-signal-text">02</span>Questions
          </p>
          <h2 className="mt-4 text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.1] tracking-[-0.03em]">
            Frequently asked
          </h2>
        </div>
        <dl className="divide-y border-y lg:col-span-8">
          {faqs.map((faq) => (
            <div key={faq.q} className="py-6">
              <dt className="font-display text-lg font-semibold tracking-[-0.02em]">
                {faq.q}
              </dt>
              <dd className="mt-2 max-w-[70ch] leading-relaxed text-muted-foreground">
                {faq.a}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
