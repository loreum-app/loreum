import Link from "next/link";
import {
  Users,
  Network,
  Clock,
  ScrollText,
  Map,
  Layers,
  Globe,
  Bot,
  Database,
  GitBranch,
  Shield,
  TestTube,
  Workflow,
  PenTool,
  GitPullRequest,
  Key,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { primaryCta, secondaryCta } from "@/components/landing/cta-styles";

// Ids are linked from the app bar's Product menu (/about#mcp and so on).
const features = [
  {
    id: "entities",
    icon: Users,
    title: "Entity system",
    description:
      "Characters, locations, organizations, and fully custom types. Each entity has structured fields, a backstory, secrets (hidden from public view), notes, tags, and relationships to other entities. Characters have species and role, locations have region and condition, and organizations have hierarchy and ideology. You can add your own custom fields to each of them.",
  },
  {
    id: "knowledge-graph",
    icon: Network,
    title: "Knowledge graph",
    description:
      "Relationships are records of their own, not links buried in text. Create labelled, directional connections between any entities, including alliances, rivalries, family ties, and faction membership. The graph lets you drag nodes, zoom in, and save a layout, so you can see your world's whole web of connections at a glance.",
  },
  {
    id: "timeline",
    icon: Clock,
    title: "Timeline and Gantt",
    description:
      "Events and eras on an interactive Gantt chart. Drag to move or resize events. Colour-coded eras give historical context. Use standard dates or a custom numbered calendar for fantasy worlds, and link entities to events to track who was involved and when.",
  },
  {
    id: "lore",
    icon: ScrollText,
    title: "Lore wiki",
    description:
      "Markdown articles organized by category and nested by topic, with tags and entity mentions. It is your world bible, searchable, structured, and cross-referenced, so you can move from an article about a war to the characters who fought in it.",
  },
  {
    id: "storyboard",
    icon: Map,
    title: "Storyboard",
    description:
      "Plotlines with thematic statements and plot points. Works with chronological and release ordering. Chapters and scenes link to plotlines, point-of-view characters, casts, locations, and timeline events, so the narrative structure sits alongside the world data.",
  },
  {
    id: "custom-types",
    icon: Layers,
    title: "Custom entity types",
    description:
      "Define weapons, spells, vehicles, species, or any concept your world needs. Each custom type gets its own name, icon, colour, and set of fields (text, select, number, and more) that appear on every entity of that type. No code required.",
  },
  {
    id: "public-wiki",
    icon: Globe,
    title: "Public wiki",
    description:
      "Set any project to public or unlisted. Readers get a clean, read-only view of your world, including entities, relationships, timeline, lore, and storyboard. The secrets field is never exposed, so you can share your world with players, readers, or fans while keeping GM notes and plot twists private.",
  },
  {
    id: "style-guide",
    icon: PenTool,
    title: "Style guide",
    description:
      "A structured writing guide covering voice, tone, point of view, tense, pacing, and dialogue rules. Scenes can carry style overrides for dream sequences, flashbacks, and tonal shifts, and each character has voice notes for consistent dialogue. When an AI helps you write, it reads the base guide, the scene overrides, and the character voices together.",
  },
  {
    id: "mcp",
    icon: Bot,
    title: "AI integration (MCP)",
    description:
      "A remote MCP server lets Claude, Cursor, and other AI assistants read and write your world data. Connect with one URL per world: the app signs in with your Loreum account and you approve read or read-and-write access. It offers 47 tools, 21 for reading and 26 for writing, covering search, entities, relationships, the timeline, lore, the storyboard, and the style guide. It is free on every plan, and you bring your own AI and tokens.",
  },
  {
    id: "change-history",
    icon: GitPullRequest,
    title: "Change history",
    description:
      "Every change to your world, whether you made it or an AI did, is logged with who made it and when. Undo any single change with a preview of what will be restored first. Undos are logged too. Free keeps your latest 500 entries per project, Pro keeps 5,000, and Team keeps 50,000.",
  },
  {
    id: "api-keys",
    icon: Key,
    title: "OAuth connections and API keys",
    description:
      "Apps connect through OAuth 2.1 (PKCE, rotating refresh tokens, and tokens bound to a single world) and appear as connected apps you can disconnect at any time. For scripts and header-only clients, generate project-scoped API keys with read-only or read-write permissions and an optional expiry.",
  },
];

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

const audiences = [
  [
    "Fiction authors",
    "building novel series, screenplays, or shared universes who need their world bible to be more than a document.",
  ],
  [
    "Game designers",
    "documenting RPG worlds, quest structures, faction dynamics, and branching narratives.",
  ],
  [
    "Tabletop game masters",
    "running campaigns who want to track NPCs, plot threads, and session history, and share a player-facing wiki without spoilers.",
  ],
  [
    "Collaborative teams",
    "working on shared fictional universes who need structure, not chaos.",
  ],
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
        eyebrow="Features"
        title="The structured creative backend for worldbuilding."
        lede="Loreum stores the canon of your world as structured data you can search, share, and, if you choose, hand to an AI. Build your world in the app, publish it as a wiki, and connect any MCP client to write with an assistant that knows your characters, relationships, timeline, and style."
      />

      <div className="mt-20 grid gap-12 lg:grid-cols-12">
        <nav aria-label="Features" className="hidden lg:col-span-3 lg:block">
          <div className="sticky top-24">
            <p className="eyebrow text-muted-foreground">On this page</p>
            <ul className="mt-4 space-y-1 border-l">
              {features.map((feature) => (
                <li key={feature.id}>
                  <a
                    href={`#${feature.id}`}
                    className="-ml-px block border-l border-transparent py-1 pl-4 text-sm text-muted-foreground transition-colors hover:border-signal hover:text-foreground"
                  >
                    {feature.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>

        <section className="lg:col-span-9">
          <SectionTitle
            n="01"
            eyebrow="What it does"
            title="Everything in a Loreum world"
          />
          <div className="mt-10 divide-y border-y">
            {features.map((feature, i) => (
              <article
                key={feature.id}
                id={feature.id}
                className="grid scroll-mt-24 gap-4 py-8 sm:grid-cols-[4rem_minmax(0,1fr)]"
              >
                <div className="flex items-center gap-3 sm:block">
                  <span className="eyebrow text-signal">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <feature.icon className="size-5 text-muted-foreground sm:mt-3" />
                </div>
                <div>
                  <h3 className="text-xl tracking-[-0.02em]">
                    {feature.title}
                  </h3>
                  <p className="mt-2 max-w-[70ch] leading-relaxed text-muted-foreground">
                    {feature.description}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>

      <section className="mt-24 sm:mt-32">
        <SectionTitle n="02" eyebrow="Engineering" title="Built to last" />
        <ul className="mt-10 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {engineeringPoints.map((point) => (
            <li key={point.title} className="bg-card p-6">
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
        <ul className="mt-10 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2">
          {audiences.map(([who, what]) => (
            <li
              key={who}
              className="bg-card p-6 leading-relaxed text-muted-foreground"
            >
              <span className="font-medium text-foreground">{who}</span> {what}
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
