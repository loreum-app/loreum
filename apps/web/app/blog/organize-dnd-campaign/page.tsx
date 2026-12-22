import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { SignalPanel } from "@/components/signal-panel";
import { secondaryCta } from "@/components/landing/cta-styles";
import { CreateWorldLink } from "@/components/landing/create-world-link";

export const metadata: Metadata = {
  title: "How to Organize a D&D Campaign · Loreum",
};

const prose =
  "prose prose-neutral max-w-[70ch] dark:prose-invert prose-headings:font-display prose-headings:tracking-[-0.02em] prose-headings:text-foreground prose-p:text-muted-foreground prose-p:leading-relaxed prose-strong:text-foreground prose-a:decoration-signal";

export default function OrganizeDndCampaignPost() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <Link
        href="/blog"
        className="eyebrow text-muted-foreground transition-colors hover:text-foreground"
      >
        &larr; Back to the blog
      </Link>
      <PageHeader
        className="mt-8"
        eyebrow="Tutorial · April 2, 2026"
        title="How to Organize a D&D Campaign with Loreum"
        lede="Running a tabletop campaign means juggling NPCs, locations, factions, plot threads, and session plans. Here's how to use Loreum to keep it all organized without drowning in spreadsheets."
      />

      <div className="mt-14 grid gap-12 lg:grid-cols-12">
        <article className={`${prose} lg:col-span-8`}>
          <h2>1. Set up your world</h2>
          <p>
            Create a new world in Loreum and name it after your campaign. It
            becomes the container for everything: your NPCs, locations,
            factions, lore, and session plans.
          </p>

          <h2>2. Create your factions as organizations</h2>
          <p>
            The first thing to establish is who the power players are. Create
            each faction as an organization entity, such as the Thieves&apos;
            Guild, the Kingdom of Eldoria, or the Cult of the Void. Give each
            one an ideology, territory, and status. They become the backbone of
            your political landscape.
          </p>

          <h2>3. Build your NPC roster as characters</h2>
          <p>
            Every NPC gets a character entity. Fill in the basics like name,
            role, and species, but the real value is in the backstory and
            secrets fields. The secrets field is hidden from the public wiki, so
            if your players ever look at the public version of your world, they
            won&apos;t see spoilers.
          </p>

          <h2>4. Map relationships</h2>
          <p>
            This is where Loreum shines for campaign management. Create
            relationships between NPCs and factions: &quot;Captain Vex is a
            double agent for the Thieves&apos; Guild,&quot; or &quot;The
            blacksmith secretly reports to the Cult.&quot; The knowledge graph
            shows you the web of connections at a glance, which is perfect for
            session prep.
          </p>

          <h2>5. Use the timeline for world history</h2>
          <p>
            Create eras (the Age of Dragons, the Great War, and the present day)
            and drop events into them. When a player asks &quot;what happened
            200 years ago?&quot; you have the answer. The Gantt chart makes it
            easy to see overlapping events and chains of cause and effect.
          </p>

          <h2>6. Plan sessions with the storyboard</h2>
          <p>
            Create a plotline for each major quest arc. Add plot points for key
            beats: the hook, the investigation, the betrayal, and the boss
            fight. Each plot point can link to entities and timeline events, so
            you always know who&apos;s involved and when things happen.
          </p>

          <h2>7. Write lore as wiki articles</h2>
          <p>
            For deep lore that doesn&apos;t fit in an entity, like the history
            of magic, how resurrection works in your world, or the political
            system, create lore articles. Tag them by category and link them to
            the relevant entities.
          </p>

          <h2>8. Share with your players</h2>
          <p>
            Set your world to public and share the wiki URL with your players.
            They can browse NPCs, read lore, and check the timeline, but they
            won&apos;t see any entity&apos;s secrets field. It&apos;s perfect
            for player handouts without spoilers.
          </p>
        </article>

        <aside className="lg:col-span-4">
          <div className="lg:sticky lg:top-24">
            <SignalPanel label="Run your campaign">
              <div className="space-y-5 p-6">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Start a free world for your campaign, or browse the demo world
                  to see a finished one.
                </p>
                <div className="flex flex-wrap gap-3">
                  <CreateWorldLink templateKey="5e-campaign">
                    Start your campaign
                  </CreateWorldLink>
                  <Link href="/worlds/star-wars" className={secondaryCta}>
                    See the demo world
                  </Link>
                </div>
              </div>
            </SignalPanel>
          </div>
        </aside>
      </div>
    </div>
  );
}
