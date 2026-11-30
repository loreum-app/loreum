import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { primaryCta, secondaryCta } from "@/components/landing/cta-styles";

interface Tier {
  name: string;
  price: string;
  period: string;
  description: string;
  cta: string;
  href: string | null;
  highlighted: boolean;
  features: string[];
}

const tiers: Tier[] = [
  {
    name: "Free",
    price: "$0",
    period: "forever",
    description:
      "The full worldbuilding platform with AI integration. Bring your own AI.",
    cta: "Get started free",
    href: "/auth/signup",
    highlighted: false,
    features: [
      "1 project",
      "All entity types (characters, locations, organizations, and custom)",
      "Knowledge graph with a visual editor",
      "Timeline with a Gantt chart",
      "Lore wiki with categories and tags",
      "Storyboard (plotlines, works, chapters, and scenes)",
      "Style guide (voice, tone, POV, pacing, and character voices)",
      "MCP server with read and write tools",
      "Connect Claude, Cursor, and other AI apps with OAuth",
      "API key authentication",
      "Public wiki",
      "Change history of your latest 500 changes",
    ],
  },
  {
    name: "Pro",
    price: "$9",
    period: "/month",
    description: "Hosted AI that writes in your style, with no setup required.",
    cta: "Coming soon",
    href: null,
    highlighted: true,
    features: [
      "Everything in Free, plus:",
      "Unlimited projects",
      "In-app AI chat (query your world, talk to characters)",
      "AI writing assistance in the scene editor",
      "AI image generation (portraits, locations, and scenes)",
      "AI consistency checking",
      "Style-aware generation (base guide, scene, and character voices)",
      "500 AI requests a month",
      "Change history of your latest 5,000 changes",
      "PDF export (world bible)",
      "Priority support",
    ],
  },
  {
    name: "Team",
    price: "$12",
    period: "/seat/month",
    description: "Collaborate on shared worlds with real-time editing.",
    cta: "Coming soon",
    href: null,
    highlighted: false,
    features: [
      "Everything in Pro, plus:",
      "Invite editors, viewers, and commenters",
      "Real-time co-editing",
      "Collaborator suggestion mode",
      "Activity feed",
      "500 AI requests per seat a month",
      "Role-based permissions",
      "Team dashboard",
      "Change history of your latest 50,000 changes",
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
  { feature: "Projects", free: "1", pro: "Unlimited", team: "Unlimited" },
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
    feature: "Change history and undo",
    free: "500 changes",
    pro: "5,000 changes",
    team: "50,000 changes",
  },
  { feature: "In-app AI chat", free: false, pro: true, team: true },
  { feature: "AI writing assistance", free: false, pro: true, team: true },
  { feature: "Style-aware generation", free: false, pro: true, team: true },
  { feature: "AI image generation", free: false, pro: true, team: true },
  {
    feature: "AI requests",
    free: false,
    pro: "500 a month",
    team: "500 per seat a month",
  },
  { feature: "Team collaboration", free: false, pro: false, team: true },
  { feature: "Real-time co-editing", free: false, pro: false, team: true },
  {
    feature: "Collaborator suggestion mode",
    free: false,
    pro: false,
    team: true,
  },
  { feature: "Activity feed", free: false, pro: false, team: true },
  { feature: "PDF export", free: false, pro: true, team: true },
  { feature: "Priority support", free: false, pro: true, team: true },
];

const faqs = [
  {
    q: "What counts as an AI request?",
    a: "Each in-app AI action (a chat message, a writing suggestion, an image generation, or a consistency check) counts as one request. Using the MCP server with your own AI does not count.",
  },
  {
    q: "Can I use my own AI?",
    a: "Yes. The MCP server is free on every plan with full read and write access. Connect Claude, Cursor, or any MCP client with your project's URL, or generate a project-scoped API key from project settings. The paid AI features are the in-app tools where Loreum makes the AI calls for you.",
  },
  {
    q: "What is change history?",
    a: "Every change to your world, whether you or an AI made it, is logged with who made it and when. You can undo any single change after previewing what will be restored. Free keeps your latest 500 entries, Pro keeps 5,000, and Team keeps 50,000.",
  },
  {
    q: "Can I self-host?",
    a: "Yes. Loreum is open source under AGPL-3.0, and you can self-host the full platform including every Free feature. Pro and Team features that depend on hosted infrastructure (AI calls, collaboration servers, and expanded storage) require the hosted platform.",
  },
  {
    q: "How does Team pricing work?",
    a: "$12 per seat per month, so a team of five is $60 a month. Each seat gets the same 500 AI requests as Pro, plus real-time collaboration, role-based permissions, and a shared team dashboard. The $3 over Pro covers the collaboration infrastructure.",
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
        {tier.href === null && (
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
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {tier.description}
      </p>
      <div className="mt-6">
        {tier.href ? (
          <Link
            href={tier.href}
            className={cn(
              tier.highlighted ? primaryCta : secondaryCta,
              "w-full",
            )}
          >
            {tier.cta}
          </Link>
        ) : (
          <span
            aria-disabled
            className={cn(secondaryCta, "w-full cursor-not-allowed opacity-60")}
          >
            {tier.cta}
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
        title="Start free. Add AI when you want it."
        lede="Every worldbuilding feature is free. Pro adds hosted AI, and Team adds collaboration. Both are on the way."
      />

      <div className="mt-14 grid gap-6 lg:grid-cols-3">
        {tiers.map((tier) => (
          <TierCard key={tier.name} tier={tier} />
        ))}
      </div>

      <section className="mt-24 sm:mt-32">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal">01</span>Compare plans
        </p>
        <h2 className="mt-4 text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.1] tracking-[-0.03em]">
          Plan by plan
        </h2>
        <div className="mt-10 overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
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
            <span className="mr-3 text-signal">02</span>Questions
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
