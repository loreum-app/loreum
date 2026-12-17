import { tileGridClass } from "@/lib/tile-grid";
import { TileGridFillers } from "@/components/tile-grid-fillers";
import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { audiences } from "@/components/audiences";
import { AuthCta } from "@/components/landing/auth-cta";
import { secondaryCta } from "@/components/landing/cta-styles";
import {
  ConsoleHud,
  GraphHud,
  StoryHud,
  TimelineHud,
  WikiHud,
} from "@/components/landing/hud";
import { DISCORD_INVITE_URL } from "@/lib/community";
import { DiscordIcon } from "@/components/brand-icons";

const index = [
  { n: "01", label: "Knowledge graph", href: "#graph" },
  { n: "02", label: "Timeline", href: "#timeline" },
  { n: "03", label: "Storyboard", href: "#storyboard" },
  { n: "04", label: "Public wiki", href: "#wiki" },
  { n: "05", label: "AI & MCP", href: "#ai" },
  { n: "06", label: "Everything else", href: "#more" },
];

const features = [
  {
    id: "graph",
    n: "01",
    label: "Knowledge graph",
    title: "Every alliance, rivalry, and blood tie, mapped.",
    body: "Relationships are records of their own, with a label, a direction, and a description. Loreum draws them as a 3D map with a timeline you can scrub, so you see who is connected to whom, and when, before your readers do.",
    points: [
      "Relationships between any entities, with a label for each side",
      "Focus an entity to see its connections, then connect it to another",
      "The same map on your public wiki, read-only for readers",
    ],
    Panel: GraphHud,
  },
  {
    id: "timeline",
    n: "02",
    label: "Timeline",
    title: "Centuries of history on one line you can drag.",
    body: "Events sit on a Gantt-style timeline grouped into eras. Move and resize them directly, link the characters and places involved, and use a numbered calendar when your world doesn't count years the way ours does.",
    points: [
      "Colour-coded eras give every event its context",
      "Drag to move or resize events",
      "Standard dates or a custom numbered calendar",
    ],
    Panel: TimelineHud,
  },
  {
    id: "storyboard",
    n: "03",
    label: "Storyboard",
    title: "From the first plot thread to the last scene.",
    body: "Plotlines hold the beats of each arc. Works, chapters, and scenes hold the telling. Each scene records its point-of-view character, cast, location, and moment on the timeline, so the story always agrees with the world.",
    points: [
      "Plotlines with ordered beats and the entities they involve",
      "Works, chapters, and scenes in release or chronological order",
      "Scene style notes for flashbacks, dreams, and tonal shifts",
    ],
    Panel: StoryHud,
  },
  {
    id: "wiki",
    n: "04",
    label: "Public wiki",
    title: "Publish your world for readers and players.",
    body: "Turn any world into a read-only wiki with one setting. Readers can browse every character, place, relationship, event, lore article, and storyboard, linked to one another the way they are in your world.",
    points: [
      "Public, unlisted, or private, switchable at any time",
      "Clean, readable pages with your world's links intact",
      "Each entity's secrets field never leaves your workspace",
    ],
    Panel: WikiHud,
  },
];

const aiUses = [
  {
    title: "Organise scattered notes",
    body: "Hand it your outlines and brainstorm documents. It files them as entities, relationships, and timeline events.",
  },
  {
    title: "Turn ideas into a world",
    body: "Give it a handful of concepts and let it draft the characters, factions, and places that connect them.",
  },
  {
    title: "Write scenes in your voice",
    body: "It reads your style guide, the scene's cast and location, and what came before.",
  },
  {
    title: "Give each character a voice",
    body: "Characters carry voice notes, so dialogue sounds like them and not like a chatbot.",
  },
  {
    title: "Catch contradictions",
    body: "Ask it to check the timeline, find a character in two places at once, or flag lore that conflicts with canon.",
  },
  {
    title: "Reason about consequences",
    body: "Who wins this war? What happens if she betrays her order? It answers from your canon.",
  },
];

const more = [
  {
    title: "Entities & custom types",
    tag: "Characters · places · factions",
    body: "Characters, locations, and organizations come with the fields you'd expect, plus custom fields you define. Create your own types, such as spells, ships, or species, each with its own fields.",
  },
  {
    title: "Lore wiki",
    tag: "The world bible",
    body: "Articles nested by topic, with categories, tags, and links to the entities they mention, so a page about a war leads to the people who fought it.",
  },
  {
    title: "Style guide",
    tag: "Voice · tone · POV",
    body: "Record your voice, tense, point of view, pacing, and dialogue rules once. Scenes can override them and characters keep their own voice notes.",
  },
  {
    title: "Change history",
    tag: "Every edit, by you or AI",
    body: "Every change is recorded with who made it and when. Preview what an undo will restore before you confirm it.",
  },
  {
    title: "Connections & API keys",
    tag: "OAuth 2.1 · REST",
    body: "AI apps connect through OAuth and appear in your connected apps, where you can revoke them. Scripts use API keys that each work for one world.",
  },
];

function SectionHeading({
  n,
  eyebrow,
  title,
  className,
}: {
  n?: string;
  eyebrow: string;
  title: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className="eyebrow text-muted-foreground">
        {n && <span className="mr-3 text-signal-text">{n}</span>}
        {eyebrow}
      </p>
      <h2 className="mt-4 max-w-[22ch] text-[clamp(1.9rem,3.6vw,3rem)] leading-[1.08] tracking-[-0.03em]">
        {title}
      </h2>
    </div>
  );
}

export default function Home() {
  return (
    <div className="flex flex-col">
      {/* Hero */}
      <section className="relative isolate overflow-hidden">
        <Image
          src="/images/landing/hero.webp"
          alt=""
          fill
          preload
          // object-cover fills the section's height on tall screens, so the
          // image is drawn up to 1.79 (its aspect ratio) times the height wide.
          sizes="max(100vw, 170vh)"
          className="-z-20 object-cover object-[64%_35%]"
        />
        <div
          aria-hidden
          className="absolute inset-0 -z-10 hidden sm:block"
          style={{
            background:
              "linear-gradient(90deg, var(--background) 0%, color-mix(in oklch, var(--background) 84%, transparent) 32%, color-mix(in oklch, var(--background) 22%, transparent) 60%, transparent 78%)",
          }}
        />
        <div
          aria-hidden
          className="absolute inset-0 -z-10 sm:hidden"
          style={{
            background:
              "linear-gradient(180deg, color-mix(in oklch, var(--background) 35%, transparent) 0%, color-mix(in oklch, var(--background) 45%, transparent) 30%, color-mix(in oklch, var(--background) 78%, transparent) 52%, var(--background) 78%)",
          }}
        />
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 -z-10 h-32 bg-gradient-to-b from-transparent to-background"
        />

        <div className="relative mx-auto flex min-h-[calc(100svh-3.5rem)] max-w-7xl flex-col px-4 sm:px-6">
          {/*
           * The copy column must end left of the hologram panels, at about
           * 40% of the viewport. On large screens that means subtracting the
           * centred container's left margin, (100vw - 80rem) / 2.
           */}
          <div className="flex flex-1 flex-col justify-end pb-10 pt-48 sm:max-w-[60vw] sm:justify-center sm:pb-12 sm:pt-20 md:max-w-[46vw] lg:max-w-[calc(40vw-max(0px,(100vw-80rem)/2))]">
            <p className="eyebrow animate-rise flex items-center gap-2.5 text-foreground/75">
              <span
                aria-hidden
                className="size-1.5 rounded-full bg-signal shadow-[0_0_10px_var(--signal)]"
              />
              A database for fictional worlds
            </p>
            <h1 className="animate-rise mt-6 text-[clamp(2.25rem,3.7vw,3.6rem)] leading-[1.04] tracking-[-0.04em] [animation-delay:90ms]">
              Every character, faction, and timeline{" "}
              <span className="text-signal">in one searchable place.</span>
            </h1>
            <p className="animate-rise mt-6 text-lg leading-relaxed text-foreground/80 [animation-delay:180ms]">
              Loreum keeps the canon of your world as connected, searchable
              records, so everyone working on it, and any AI you choose to bring
              in, works from the same facts.
            </p>
            <div className="animate-rise mt-9 flex flex-wrap gap-3 [animation-delay:270ms]">
              <AuthCta />
              <a href="#graph" className={secondaryCta}>
                See how it works
              </a>
            </div>
            <p className="eyebrow animate-rise mt-8 text-muted-foreground [animation-delay:360ms]">
              Free plan · Open source (AGPL-3.0) · Works with any MCP client
            </p>
            <a
              href={DISCORD_INVITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="eyebrow animate-rise mt-6 inline-flex items-center gap-2 self-start text-foreground/80 transition-colors [animation-delay:420ms] hover:text-foreground sm:hidden"
            >
              <DiscordIcon className="size-4" />
              Join our Discord
            </a>
          </div>

          <nav
            aria-label="On this page"
            className="hidden grid-cols-6 border-t border-foreground/15 sm:grid"
          >
            {index.map((item) => (
              <a key={item.href} href={item.href} className="group py-5 pr-4">
                <span className="eyebrow text-signal-text">{item.n}</span>
                <span className="mt-1 block font-display text-[0.95rem] font-medium text-foreground/80 transition-colors group-hover:text-foreground">
                  {item.label}
                </span>
              </a>
            ))}
          </nav>

          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="group absolute right-6 top-1/2 hidden -translate-y-1/2 flex-col items-center gap-3 rounded-full border border-foreground/15 bg-background/75 px-2 py-4 shadow-sm backdrop-blur-md transition-colors hover:bg-background/90 sm:flex"
          >
            <span className="eyebrow rotate-180 text-foreground [writing-mode:vertical-rl]">
              Join our Discord
            </span>
            <span aria-hidden className="h-6 w-px bg-foreground/25" />
            <DiscordIcon className="size-5 text-foreground transition-colors group-hover:text-signal" />
          </a>
        </div>
      </section>

      {/* 01 to 03 */}
      <section className="py-24 sm:py-32">
        <div className="mx-auto max-w-7xl space-y-28 px-4 sm:space-y-36 sm:px-6">
          {features.map(({ Panel, ...feature }, i) => (
            <article
              key={feature.id}
              id={feature.id}
              className="grid scroll-mt-24 items-center gap-10 lg:grid-cols-12 lg:gap-16"
            >
              <div className={cn("lg:col-span-5", i % 2 === 1 && "lg:order-2")}>
                <SectionHeading
                  n={feature.n}
                  eyebrow={feature.label}
                  title={feature.title}
                />
                <p className="mt-5 leading-relaxed text-muted-foreground">
                  {feature.body}
                </p>
                <ul className="mt-8 space-y-3">
                  {feature.points.map((point) => (
                    <li key={point} className="flex gap-3 text-sm">
                      <span
                        aria-hidden
                        className="mt-[0.4rem] size-1.5 shrink-0 rounded-[1px] bg-signal"
                      />
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="lg:col-span-7">
                <Panel />
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 04 AI */}
      <section
        id="ai"
        className="relative scroll-mt-16 overflow-hidden border-y py-24 sm:py-32"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -top-40 right-0 size-[36rem] rounded-full opacity-25 blur-3xl"
          style={{ background: "var(--signal)" }}
        />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:gap-16">
          <div className="lg:col-span-5">
            <SectionHeading
              n="05"
              eyebrow="AI & MCP"
              title="An assistant that has read your whole world."
            />
            <p className="mt-5 leading-relaxed text-muted-foreground">
              Connect Claude, Cursor, or any MCP client with one URL per
              project. It reads your characters, relationships, timeline, lore,
              and style guide before it writes, and every change it makes is
              recorded.
            </p>
            <Link
              href="/docs/mcp"
              className="mt-6 inline-block text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
            >
              Set up MCP
            </Link>
          </div>
          <div className="lg:col-span-7">
            <ConsoleHud />
          </div>
        </div>

        <ol className="relative mx-auto mt-20 grid max-w-7xl gap-x-10 gap-y-10 px-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-3">
          {aiUses.map((use, i) => (
            <li key={use.title} className="border-t pt-5">
              <span className="eyebrow text-signal-text">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h3 className="mt-2 text-lg tracking-[-0.02em]">{use.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {use.body}
              </p>
            </li>
          ))}
        </ol>
      </section>

      {/* 05 Everything else */}
      <section id="more" className="scroll-mt-16 py-24 sm:py-32">
        <div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-6 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <div className="lg:sticky lg:top-28">
              <SectionHeading
                n="06"
                eyebrow="Everything else"
                title="The rest of the canon, in the same record."
              />
              <Link
                href="/features"
                className="mt-6 inline-block text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
              >
                Read the full feature guide
              </Link>
            </div>
          </div>
          <dl className="divide-y border-y lg:col-span-8">
            {more.map((item) => (
              <div
                key={item.title}
                className="grid gap-2 py-7 sm:grid-cols-[14rem_1fr] sm:gap-10"
              >
                <dt>
                  <span className="block font-display text-lg font-semibold tracking-[-0.02em]">
                    {item.title}
                  </span>
                  <span className="eyebrow mt-1.5 block text-muted-foreground">
                    {item.tag}
                  </span>
                </dt>
                <dd className="leading-relaxed text-muted-foreground">
                  {item.body}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Audience */}
      <section className="border-t py-24 sm:py-32">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHeading
            eyebrow="Who it's for"
            title="For anyone whose story outgrew a notebook."
          />
          <ul
            className={cn(
              "mt-14 grid gap-px overflow-hidden rounded-xl border bg-border",
              tileGridClass(audiences.length),
            )}
          >
            {audiences.map((audience, i) => (
              <li key={audience.title} className="bg-card p-6 sm:p-7">
                <span className="eyebrow text-muted-foreground">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="mt-3 text-lg tracking-[-0.02em]">
                  {audience.title}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {audience.body}
                </p>
              </li>
            ))}
            <TileGridFillers count={audiences.length} />
          </ul>
        </div>
      </section>

      {/* Closing */}
      <section className="px-4 pb-24 sm:px-6 sm:pb-32">
        <div className="hud-grid relative mx-auto max-w-7xl overflow-hidden rounded-2xl border bg-card px-6 py-20 text-center sm:py-28">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(60% 70% at 50% 0%, color-mix(in oklch, var(--signal) 22%, transparent), transparent 70%), radial-gradient(80% 60% at 50% 100%, var(--card), transparent)",
            }}
          />
          <div className="relative">
            <span
              aria-hidden
              className="mx-auto block size-10 bg-foreground [mask:url(/loreum-mark.svg)_center/contain_no-repeat]"
            />
            <h2 className="mx-auto mt-8 max-w-[18ch] text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.06] tracking-[-0.035em]">
              Start keeping the record of your world.
            </h2>
            <p className="mx-auto mt-5 max-w-lg leading-relaxed text-muted-foreground">
              Free to start, no card required. Loreum is open source under
              AGPL-3.0, so you can read every line of it or run it yourself.
            </p>
            <div className="mt-10 flex flex-wrap justify-center gap-3">
              <AuthCta />
              <a
                href="https://github.com/loreum-app/loreum"
                target="_blank"
                rel="noopener noreferrer"
                className={secondaryCta}
              >
                View on GitHub
              </a>
              <a
                href={DISCORD_INVITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={secondaryCta}
              >
                Join the Discord
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
