import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { SignalPanel } from "@/components/signal-panel";
import { secondaryCta } from "@/components/landing/cta-styles";
import { CreateWorldLink } from "@/components/landing/create-world-link";

export const metadata: Metadata = {
  title: "Worldbuilding Tips for Novel Writers · Loreum",
};

const prose =
  "prose prose-neutral max-w-[70ch] dark:prose-invert prose-headings:font-display prose-headings:tracking-[-0.02em] prose-headings:text-foreground prose-p:text-muted-foreground prose-p:leading-relaxed prose-strong:text-foreground prose-a:decoration-signal";

export default function WorldbuildingTipsPost() {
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
        eyebrow="Guide · April 2, 2026"
        title="Worldbuilding Tips for Novel Writers: From Chaos to Structure"
        lede="You have a world in your head. Maybe a folder full of documents, a spreadsheet of characters, and sticky notes on your wall. Here's how to turn that chaos into a structured, searchable world bible."
      />

      <div className="mt-14 grid gap-12 lg:grid-cols-12">
        <article className={`${prose} lg:col-span-8`}>
          <h2>The problem with documents</h2>
          <p>
            Most writers start worldbuilding in Google Docs, Notion, or plain
            text files. This works until it doesn&apos;t. Somewhere around 20
            characters and 10 locations, you start losing track. &quot;Wait, did
            I say this character was in this city during Chapter 3?&quot; You
            can&apos;t search for relationships, you can&apos;t see the
            timeline, and you definitely can&apos;t share a clean version with
            beta readers.
          </p>

          <h2>Think in entities, not pages</h2>
          <p>
            The mental shift is that every character, location, faction, and
            concept in your world is an <strong>entity</strong> with structured
            data, not a page of freeform text. An entity has a name, a type, a
            summary, a description, a backstory, secrets, and notes. It has tags
            and relationships to other entities.
          </p>
          <p>
            That structure means you can filter, search, and cross-reference.
            &quot;Show me all characters in the resistance faction.&quot;
            &quot;What events happened in the Northern Kingdom?&quot;
          </p>

          <h2>Relationships are the hidden structure</h2>
          <p>
            The most valuable thing you can do for your world is make
            relationships explicit. Not &quot;mentioned in Chapter 7,&quot; but
            &quot;mentor to,&quot; &quot;rival of,&quot; &quot;member of,&quot;
            and &quot;located in.&quot; These connections show up in the
            knowledge graph and help you spot gaps.
          </p>
          <p>
            If a major character has no relationships, that&apos;s a red flag:
            they aren&apos;t connected to your world. If a location has no
            events, it might be set dressing rather than a real place.
          </p>

          <h2>The timeline catches contradictions</h2>
          <p>
            &quot;This character was 15 during the war, and the war ended 20
            years ago, so she&apos;s 35 now. Wait, I said she was 28 in Chapter
            1.&quot; A timeline makes these contradictions visible before your
            editor catches them.
          </p>

          <h2>Secrets are for you, not the reader</h2>
          <p>
            Every entity has a secrets field. It&apos;s where you put the
            twists, the unrevealed backstory, and the things only the author
            knows. When you share your world as a public wiki for beta readers,
            fans, or collaborators, the secrets stay hidden.
          </p>

          <h2>The storyboard bridges world and narrative</h2>
          <p>
            Worldbuilding and story planning usually live in separate tools. In
            Loreum, the storyboard links directly to your world: scenes
            reference characters, locations, and timeline events. You can see
            which entities appear in which chapters, which plotline each scene
            serves, and where your narrative threads cross.
          </p>

          <h2>Start small and grow</h2>
          <p>
            You don&apos;t need to enter everything at once. Start with the
            characters and locations that appear in your first chapter, and add
            relationships as you write. The world bible grows alongside the
            manuscript.
          </p>
        </article>

        <aside className="lg:col-span-4">
          <div className="lg:sticky lg:top-24">
            <SignalPanel label="Start your world bible">
              <div className="space-y-5 p-6">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Create a free world and add the characters from your first
                  chapter, or browse a finished example.
                </p>
                <div className="flex flex-wrap gap-3">
                  <CreateWorldLink>Start building</CreateWorldLink>
                  <Link href="/worlds/star-wars" className={secondaryCta}>
                    See an example world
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
