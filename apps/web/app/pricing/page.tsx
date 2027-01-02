import type { Metadata } from "next";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { secondaryCta } from "@/components/landing/cta-styles";
import {
  CheckoutAvailability,
  UntilTeamIsSold,
} from "@/components/billing/checkout-availability";
import {
  ProCheckoutButtons,
  TeamCheckoutButtons,
} from "@/components/billing/plan-checkout-buttons";
import { UnfinishedCheckout } from "@/components/checkout/unfinished-checkout";
import { CreateWorldLink } from "@/components/landing/create-world-link";
import { readBillingAvailability } from "@/lib/server-billing";
import { PLANS, PRICES_TAX_NOTE, type PlanFacts } from "@/lib/plans";

export const metadata: Metadata = { title: "Pricing · Loreum" };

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
    feature: "Players per world",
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
  {
    q: "Can I get a refund?",
    a: "Yes, a full refund within 14 days of your first payment or of a yearly renewal, and within 3 days of a monthly renewal. Write to support@loreum.app. You can cancel at any time and keep your plan until the end of the period you paid for.",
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

function TierCard({ tier }: { tier: PlanFacts }) {
  const highlighted = tier.key === "PRO";
  const body = (
    <div className="flex h-full flex-col p-6 sm:p-7">
      <div className="flex items-center justify-between">
        <h2 className="text-xl tracking-[-0.02em]">{tier.name}</h2>
        {tier.key === "TEAM" && (
          <UntilTeamIsSold>
            <span className="eyebrow rounded-full border px-2 py-0.5 text-muted-foreground">
              Coming soon
            </span>
          </UntilTeamIsSold>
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
        {tier.key === "PRO" ? (
          <ProCheckoutButtons />
        ) : tier.key === "TEAM" ? (
          <TeamCheckoutButtons />
        ) : (
          <CreateWorldLink className={cn(secondaryCta, "w-full")}>
            Get started free
          </CreateWorldLink>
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

  return highlighted ? (
    <SignalFrame className="h-full">{body}</SignalFrame>
  ) : (
    <div className="h-full rounded-xl border bg-card">{body}</div>
  );
}

export default async function PricingPage() {
  const availability = await readBillingAvailability();
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Pricing"
        title="Start free. Upgrade when your world outgrows it."
        lede="Every worldbuilding feature is free for one world. Pro adds unlimited worlds and more storage, and players can join your worlds on every plan."
      />

      <CheckoutAvailability initial={availability}>
        <UnfinishedCheckout className="mt-10" />
        <div className="mt-14 grid gap-6 lg:grid-cols-3">
          {PLANS.map((tier) => (
            <TierCard key={tier.key} tier={tier} />
          ))}
        </div>
      </CheckoutAvailability>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {PRICES_TAX_NOTE}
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
