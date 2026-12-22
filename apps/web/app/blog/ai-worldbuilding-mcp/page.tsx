import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { SignalPanel } from "@/components/signal-panel";
import { secondaryCta } from "@/components/landing/cta-styles";
import { CreateWorldLink } from "@/components/landing/create-world-link";

export const metadata: Metadata = {
  title: "Using AI to Read and Write Your World · Loreum",
};

const prose =
  "prose prose-neutral max-w-[70ch] dark:prose-invert prose-headings:font-display prose-headings:tracking-[-0.02em] prose-headings:text-foreground prose-p:text-muted-foreground prose-p:leading-relaxed prose-strong:text-foreground prose-pre:bg-muted prose-pre:text-foreground prose-a:decoration-signal";

export default function AiWorldbuildingMcpPost() {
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
        eyebrow="Feature · April 2, 2026"
        title="Using AI to Read and Write Your World: MCP for Worldbuilders"
        lede="Loreum includes an MCP server that lets AI assistants like Claude read your world data and write to it, with the access you approve. Here is what that means and why it matters."
      />

      <div className="mt-14 grid gap-12 lg:grid-cols-12">
        <article className={`${prose} lg:col-span-8`}>
          <h2>What is MCP?</h2>
          <p>
            MCP is an open standard that lets AI assistants connect to external
            tools and data sources. When you connect Loreum&apos;s MCP server to
            Claude, the AI can search your entities, read relationships, browse
            the timeline, pull your style guide, and create new content, all
            through structured tools backed by your world&apos;s API.
          </p>

          <h2>What can you do with it?</h2>

          <h3>Ask questions about your world</h3>
          <p>
            &quot;Who are Ilsa Vane&apos;s allies?&quot; Claude queries the
            knowledge graph and answers in plain language. No more scrolling
            through pages to find a connection.
          </p>

          <h3>Check for consistency</h3>
          <p>
            &quot;Is there anything contradictory about the timeline of the
            Flood of Glass?&quot; Claude reads your timeline events,
            cross-references entity appearances, and flags potential issues.
          </p>

          <h3>Generate content in your style</h3>
          <p>
            &quot;Write a backstory for this new character that fits the
            existing faction dynamics.&quot; Claude reads the relevant factions,
            relationships, lore, and your style guide, then writes a backstory
            that is consistent with both your world and your prose style.
          </p>

          <h3>Create and modify world data</h3>
          <p>
            &quot;Create a new location called the Iron Citadel in the Northern
            Wastes.&quot; Claude calls the create tool and the location appears
            in your world, tagged and linked the way you asked. Grant read-only
            access instead if you want the AI to consult your canon without
            editing it.
          </p>

          <h2>You stay in control</h2>
          <p>
            You approve every app you connect, for one world, with the access
            level you choose. Connected apps are listed in the world&apos;s
            settings and can be disconnected in one click, which immediately
            revokes their access. Change history records every change an app
            makes, and you can undo any single change after previewing what will
            be restored.
          </p>

          <h2>How to set it up</h2>
          <p>
            Open your world&apos;s settings, copy its MCP URL, and add it as a
            custom connector in Claude (Settings, then Connectors, then Add
            custom connector). Claude sends you to Loreum to sign in and
            approve, and you&apos;re done. There&apos;s nothing to install and
            no key to paste. Claude Code works the same way:
          </p>
          <pre>
            <code>{`claude mcp add --transport http loreum https://api.loreum.app/v1/mcp/your-world`}</code>
          </pre>

          <h2>Read tools (21)</h2>
          <p>
            Query your world data: search across all content, read entities with
            their relationships and lore, browse the storyboard down to scene
            prose, read the timeline and eras, and list lore articles, tags,
            entity types, field schemas, and the style guide. Every connection
            can use them.
          </p>

          <h2>Write tools (26)</h2>
          <p>
            Create, update, and delete entities, entity types, relationships,
            lore articles, and timeline events, add eras, build out plotlines,
            plot points, works, chapters, and scenes, and update field schemas,
            the style guide, and world settings. They are only offered to
            connections you approved with read and write access.
          </p>

          <h2>Why this matters</h2>
          <p>
            Most AI writing tools work in isolation and generate text without
            context. With MCP, the AI can read your whole world: characters,
            backstories, faction dynamics, the timeline, and your writing style.
            What it writes is grounded in your world instead of being generic.
          </p>
          <p>
            You decide what each app can touch. Read-only access keeps an AI out
            of your canon entirely, and change history lets you undo any single
            change it makes.
          </p>
          <p>
            The MCP server is free and open source. You bring your own AI and
            tokens, with no vendor lock-in and no per-query charges from Loreum.
          </p>
        </article>

        <aside className="lg:col-span-4">
          <div className="lg:sticky lg:top-24">
            <SignalPanel label="Try it">
              <div className="space-y-5 p-6">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Create a world, then connect Claude, Cursor, or any MCP client
                  from its settings.
                </p>
                <div className="flex flex-wrap gap-3">
                  <CreateWorldLink>Get started</CreateWorldLink>
                  <Link href="/docs/mcp" className={secondaryCta}>
                    MCP setup guide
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
