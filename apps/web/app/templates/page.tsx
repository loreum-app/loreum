import type { Metadata } from "next";
import { cn } from "@/lib/utils";
import { Gamepad2, BookOpen, Rocket, Sword, Wand2, Globe } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { secondaryCta } from "@/components/landing/cta-styles";
import { CreateWorldLink } from "@/components/landing/create-world-link";

export const metadata: Metadata = { title: "Templates · Loreum" };

// Must match the 5e campaign template's attribution in the API, which the
// SRD's CC-BY-4.0 licence requires wherever its terms are reproduced.
const SRD_ATTRIBUTION =
  'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';

interface TemplateCard {
  icon: typeof Gamepad2;
  title: string;
  description: string;
  tags: string[];
  /** The API's key for an available template; null while it is coming soon. */
  templateKey: string | null;
}

const templates: TemplateCard[] = [
  {
    icon: Gamepad2,
    title: "5e campaign",
    description:
      "Character sheets with ability scores and modifiers, hit points, armor class, proficiencies, conditions, spell slots, and coins. Spells, equipment, creatures, quests, and sessions as their own types, and the secrets field for GM-only information. Every field can be changed for homebrew and house rules. Compatible with fifth edition and the 5e SRD.",
    tags: ["TTRPG", "5e", "Campaign"],
    templateKey: "5e-campaign",
  },
  {
    icon: Sword,
    title: "Fantasy novel",
    description:
      "Kinds of places and groups, custom types for magic systems and artifacts, and a numbered calendar.",
    tags: ["Novel", "Fantasy"],
    templateKey: "fantasy-novel",
  },
  {
    icon: Rocket,
    title: "Sci-fi universe",
    description:
      "Custom types for star systems, ships, weapons, species, and planets, a timeline with a custom calendar, and technology tiers as entity fields.",
    tags: ["Novel", "Sci-fi"],
    templateKey: null,
  },
  {
    icon: Wand2,
    title: "Magic system designer",
    description:
      "Custom types for spells, schools, components, and costs, with a relationship graph that maps spell interactions, school hierarchies, and component dependencies.",
    tags: ["Worldbuilding", "System design"],
    templateKey: null,
  },
  {
    icon: BookOpen,
    title: "Mystery or thriller",
    description:
      "Custom types for suspects, clues, and evidence, a timeline for alibis and events, and a storyboard built for non-linear reveals, with red herrings tracked as tagged entities.",
    tags: ["Novel", "Mystery"],
    templateKey: null,
  },
  {
    icon: Globe,
    title: "Open world game",
    description:
      "Regions with sub-locations, NPCs with stat blocks, quest chains as plotlines, and item and weapon databases, built for game design documents and level planning.",
    tags: ["Game design", "Open world"],
    templateKey: null,
  },
];

const steps = [
  {
    title: "Pick a genre",
    description: "Choose the template that fits your world.",
  },
  {
    title: "Name your world",
    description: "Give your world a name and a description.",
  },
  {
    title: "Add your first entities",
    description:
      "Guided prompts help you create characters, locations, and factions.",
  },
  {
    title: "Start building",
    description: "Land in a pre-configured world, ready to expand.",
  },
];

export default function TemplatesPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Templates"
        title="Start from a genre, not a blank page."
        lede="A template sets up entity types, fields, tags, and a calendar for its genre when you create a world, with a short guided setup for your first entities. More templates are on the way."
      />

      <section className="mt-16">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal-text">01</span>How it works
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
          <span className="mr-3 text-signal-text">02</span>Templates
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
                  {t.templateKey ? "Available" : "Coming soon"}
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
              {t.templateKey && (
                <CreateWorldLink
                  templateKey={t.templateKey}
                  className={cn(secondaryCta, "mt-5 w-full")}
                >
                  Create world with this template
                </CreateWorldLink>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-6 max-w-[90ch] text-xs leading-relaxed text-muted-foreground">
          {SRD_ATTRIBUTION}
        </p>
      </section>

      <SignalFrame className="mt-20 p-8 text-center sm:p-12">
        <h2 className="text-[clamp(1.5rem,2.6vw,2.25rem)] tracking-[-0.03em]">
          Start your world
        </h2>
        <p className="mx-auto mt-3 max-w-[56ch] leading-relaxed text-muted-foreground">
          Choose a template or a blank world when you create it.
        </p>
        <div className="mt-8">
          <CreateWorldLink>Create a world</CreateWorldLink>
        </div>
      </SignalFrame>
    </div>
  );
}
