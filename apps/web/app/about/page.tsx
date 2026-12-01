import { cn } from "@/lib/utils";
import { tileClass, tileGridClass } from "@/lib/tile-grid";
import Link from "next/link";
import { audiences } from "@/components/audiences";
import {
  ArrowUpRight,
  Layers,
  Database,
  GitBranch,
  Shield,
  TestTube,
  Workflow,
} from "lucide-react";
import { features } from "@/components/features/data";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { primaryCta, secondaryCta } from "@/components/landing/cta-styles";

const engineeringPoints = [
  {
    icon: Layers,
    title: "Full stack, not a wrapper",
    description:
      "A NestJS API with Prisma, PostgreSQL, Redis, and BullMQ, and a Next.js frontend, with shared TypeScript types across the whole monorepo.",
  },
  {
    icon: Database,
    title: "Real data architecture",
    description:
      "A 41-model relational schema with typed entity extensions, join tables, and proper foreign key constraints, not a JSON blob in a document store.",
  },
  {
    icon: GitBranch,
    title: "Open source in practice",
    description:
      "AGPL-3.0, full commit history, CI on every pull request, and a contributing guide. If the hosted service disappeared tomorrow, you could fork it and keep going.",
  },
  {
    icon: TestTube,
    title: "Tested and gated",
    description:
      "Vitest and Supertest integration tests run against a real database. GitHub Actions runs lint, type checks, tests, and a build on every pull request, and pre-commit hooks enforce formatting.",
  },
  {
    icon: Shield,
    title: "Auth done properly",
    description:
      "OAuth2 with token family rotation, replay detection, CSRF protection, and rolling sessions.",
  },
  {
    icon: Workflow,
    title: "Built for AI from the start",
    description:
      "Every MCP tool is scoped to one world by the credential that calls it, and carries read-only or destructive annotations so clients can ask before deleting. The same service layer powers the web app and MCP.",
  },
];

const stack = [
  ["Frontend", "Next.js 16, React 19, shadcn/ui, Tailwind, and React Flow"],
  ["API", "NestJS, Prisma 7, PostgreSQL 18, Redis 7, and BullMQ"],
  ["Auth", "OAuth2 and JWT with token rotation, CSRF, and httpOnly cookies"],
  ["AI", "An MCP server that works with Claude and any MCP client"],
  ["Infra", "Cloudflare (CDN and Tunnel), Turborepo, and a pnpm monorepo"],
  ["Testing", "Vitest, Supertest, GitHub Actions CI, and Husky hooks"],
];

function SectionTitle({
  n,
  eyebrow,
  title,
}: {
  n: string;
  eyebrow: string;
  title: string;
}) {
  return (
    <div>
      <p className="eyebrow text-muted-foreground">
        <span className="mr-3 text-signal">{n}</span>
        {eyebrow}
      </p>
      <h2 className="mt-4 text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.1] tracking-[-0.03em]">
        {title}
      </h2>
    </div>
  );
}

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="About"
        title="The structured creative backend for worldbuilding."
        lede="Loreum stores the canon of your world as structured data you can search, share, and, if you choose, hand to an AI. Build your world in the app, publish it as a wiki, and connect any MCP client to write with an assistant that knows your characters, relationships, timeline, and style."
      />

      {/*
       * Each card keeps the anchor the feature had when this page held the
       * full descriptions, so old /about#feature links still land on it.
       */}
      <section className="mt-20">
        <SectionTitle
          n="01"
          eyebrow="What it does"
          title="Everything in a Loreum world"
        />
        <ul
          className={cn(
            "mt-10 grid gap-px overflow-hidden rounded-xl border bg-border",
            tileGridClass(features.length),
          )}
        >
          {features.map((feature, tileIndex) => (
            <li
              key={feature.slug}
              id={feature.aboutAnchor}
              className={cn(
                "scroll-mt-24 bg-card",
                tileClass(tileIndex, features.length),
              )}
            >
              {feature.slug === "entities" && (
                <span id="custom-types" className="block scroll-mt-24" />
              )}
              <Link
                href={`/features/${feature.slug}`}
                className="group flex h-full flex-col gap-3 p-6 transition-colors hover:bg-muted/50"
              >
                <feature.icon className="size-5 text-muted-foreground" />
                <span className="flex items-center gap-1.5 font-display text-lg font-semibold tracking-[-0.02em]">
                  {feature.title}
                  <ArrowUpRight className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </span>
                <span className="text-sm leading-relaxed text-muted-foreground">
                  {feature.summary}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <Link
          href="/features"
          className="mt-6 inline-block text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
        >
          Explore every feature
        </Link>
      </section>

      <section className="mt-24 sm:mt-32">
        <SectionTitle n="02" eyebrow="Engineering" title="Built to last" />
        <ul
          className={cn(
            "mt-10 grid gap-px overflow-hidden rounded-xl border bg-border",
            tileGridClass(engineeringPoints.length),
          )}
        >
          {engineeringPoints.map((point, tileIndex) => (
            <li
              key={point.title}
              className={cn(
                "bg-card p-6",
                tileClass(tileIndex, engineeringPoints.length),
              )}
            >
              <point.icon className="size-5 text-signal" />
              <h3 className="mt-4 text-lg tracking-[-0.02em]">{point.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {point.description}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section id="stack" className="mt-24 scroll-mt-24 sm:mt-32">
        <SectionTitle n="03" eyebrow="Stack" title="What it runs on" />
        <dl className="mt-10 divide-y border-y">
          {stack.map(([layer, detail]) => (
            <div
              key={layer}
              className="grid gap-1 py-4 sm:grid-cols-[12rem_1fr] sm:gap-8"
            >
              <dt className="font-display font-semibold">{layer}</dt>
              <dd className="text-muted-foreground">{detail}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="audience" className="mt-24 scroll-mt-24 sm:mt-32">
        <SectionTitle n="04" eyebrow="Audience" title="Who it's for" />
        <ul
          className={cn(
            "mt-10 grid gap-px overflow-hidden rounded-xl border bg-border",
            tileGridClass(audiences.length),
          )}
        >
          {audiences.map((audience, tileIndex) => (
            <li
              key={audience.title}
              className={cn(
                "bg-card p-6",
                tileClass(tileIndex, audiences.length),
              )}
            >
              <audience.icon className="size-4 text-muted-foreground" />
              <p className="mt-4 font-display font-semibold tracking-[-0.02em]">
                {audience.title}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {audience.body}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section id="open-source" className="mt-24 scroll-mt-24 sm:mt-32">
        <SignalFrame className="p-8 sm:p-12">
          <SectionTitle n="05" eyebrow="License" title="Open source" />
          <div className="mt-6 max-w-[70ch] space-y-4 leading-relaxed text-muted-foreground">
            <p>
              Loreum is licensed under AGPL-3.0 and the entire codebase is
              public. Contributions are welcome, and there is a contributing
              guide, issue templates, and CI that runs on every pull request.
              Your data is yours, and if you want to self-host, you can.
            </p>
            <p>
              We chose the AGPL deliberately: anyone can use, modify, and deploy
              Loreum, but if you offer it as a hosted service, you contribute
              back. That is how open source stays open.
            </p>
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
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
        </SignalFrame>
      </section>
    </div>
  );
}
