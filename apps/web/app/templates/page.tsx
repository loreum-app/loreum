import Link from "next/link";
import { Gamepad2, BookOpen, Rocket, Sword, Wand2, Globe } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { primaryCta } from "@/components/landing/cta-styles";

const templates = [
  {
    icon: Sword,
    title: "Fantasy novel",
    description:
      "Characters with species and role, locations with region, and organizations with ideology. Custom types for magic systems and artifacts, with the Hero's Journey plot structure pre-loaded.",
    tags: ["Novel", "Fantasy"],
  },
  {
    icon: Gamepad2,
    title: "RPG campaign (5e)",
    description:
      "Characters with D&D stat blocks (STR, DEX, CON, INT, WIS, CHA, HP, AC, level, and class), factions, and quest plotlines, plus the secrets field for GM-only information.",
    tags: ["TTRPG", "D&D", "Campaign"],
  },
  {
    icon: Rocket,
    title: "Sci-fi universe",
    description:
      "Custom types for star systems, ships, weapons, species, and planets, a timeline with a custom calendar, and technology tiers as entity fields.",
    tags: ["Novel", "Sci-fi"],
  },
  {
    icon: Wand2,
    title: "Magic system designer",
    description:
      "Custom types for spells, schools, components, and costs, with a relationship graph that maps spell interactions, school hierarchies, and component dependencies.",
    tags: ["Worldbuilding", "System design"],
  },
  {
    icon: BookOpen,
    title: "Mystery or thriller",
    description:
      "Custom types for suspects, clues, and evidence, a timeline for alibis and events, and a storyboard built for non-linear reveals, with red herrings tracked as tagged entities.",
    tags: ["Novel", "Mystery"],
  },
  {
    icon: Globe,
    title: "Open world game",
    description:
      "Regions with sub-locations, NPCs with stat blocks, quest chains as plotlines, and item and weapon databases, built for game design documents and level planning.",
    tags: ["Game design", "Open world"],
  },
];

const steps = [
  {
    title: "Pick a genre",
    description: "Choose the template that fits your world.",
  },
  {
    title: "Name your world",
    description: "Give your project a name and a description.",
  },
  {
    title: "Add your first entities",
    description:
      "Guided prompts help you create characters, locations, and factions.",
  },
  {
    title: "Start building",
    description: "Land in a pre-configured project, ready to expand.",
  },
];

export default function TemplatesPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Templates"
        title="Start from a genre, not a blank page."
        lede="Genre templates are on the way. Each one will set up entity types, fields, tags, and plot structures for its genre, with a short guided setup to create your first entities."
      />

      <section className="mt-16">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal-text">01</span>How it will work
        </p>
        <ol className="mt-6 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((step, i) => (
            <li key={step.title} className="bg-card p-6">
              <span className="font-mono text-sm text-signal-text">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h2 className="mt-3 text-lg tracking-[-0.02em]">{step.title}</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {step.description}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-20">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal-text">02</span>Planned templates
        </p>
        <ul className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((t) => (
            <li
              key={t.title}
              className="flex flex-col rounded-xl border bg-card p-6"
            >
              <div className="flex items-start justify-between gap-4">
                <t.icon aria-hidden className="size-5 text-signal" />
                <span className="eyebrow rounded-full border px-2 py-0.5 text-muted-foreground">
                  Coming soon
                </span>
              </div>
              <h3 className="mt-5 text-lg tracking-[-0.02em]">{t.title}</h3>
              <p className="mt-1.5 flex-1 text-sm leading-relaxed text-muted-foreground">
                {t.description}
              </p>
              <div className="mt-4 flex flex-wrap gap-1.5">
                {t.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <SignalFrame className="mt-20 p-8 text-center sm:p-12">
        <h2 className="text-[clamp(1.5rem,2.6vw,2.25rem)] tracking-[-0.03em]">
          Don&apos;t want to wait?
        </h2>
        <p className="mx-auto mt-3 max-w-[56ch] leading-relaxed text-muted-foreground">
          Every feature is available in a blank project today.
        </p>
        <div className="mt-8">
          <Link href="/auth/signup" className={primaryCta}>
            Create a blank project
          </Link>
        </div>
      </SignalFrame>
    </div>
  );
}
