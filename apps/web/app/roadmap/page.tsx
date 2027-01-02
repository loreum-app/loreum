import type { Metadata } from "next";
import { tileGridClass } from "@/lib/tile-grid";
import { TileGridFillers } from "@/components/tile-grid-fillers";
import { Check, Circle, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { SignalFrame } from "@/components/signal-panel";
import { secondaryCta } from "@/components/landing/cta-styles";
import { DISCORD_INVITE_URL } from "@/lib/community";

export const metadata: Metadata = { title: "Roadmap · Loreum" };

type Status = "done" | "in-progress" | "planned";

interface RoadmapItem {
  title: string;
  description: string;
  status: Status;
}

interface RoadmapPhase {
  version: string;
  name: string;
  description: string;
  items: RoadmapItem[];
}

const phases: RoadmapPhase[] = [
  {
    version: "v0.1",
    name: "Foundation",
    description: "The core platform, shipped.",
    items: [
      {
        title: "Entity system",
        description:
          "Characters, locations, organizations, and custom types with their own fields",
        status: "done",
      },
      {
        title: "Knowledge graph",
        description: "Relationships between entities, shown on a map",
        status: "done",
      },
      {
        title: "Timeline and Gantt",
        description: "Events, eras, drag-to-edit, and custom calendars",
        status: "done",
      },
      {
        title: "Lore wiki",
        description: "Articles with categories, tags, and entity mentions",
        status: "done",
      },
      {
        title: "Storyboard",
        description:
          "Plotlines, works, chapters, and scenes with cross-references",
        status: "done",
      },
      {
        title: "Public wiki",
        description: "Shareable read-only world pages with secrets hidden",
        status: "done",
      },
      {
        title: "MCP server",
        description: "Read and write world data from Claude and other AI apps",
        status: "done",
      },
      {
        title: "CI/CD and testing",
        description: "GitHub Actions, Vitest, and pre-commit hooks",
        status: "done",
      },
    ],
  },
  {
    version: "v0.2",
    name: "AI integration",
    description: "Style guide, MCP authentication, and change history.",
    items: [
      {
        title: "Style guide",
        description:
          "World-level voice, tone, POV, pacing, and dialogue rules, with scene overrides and character voice notes.",
        status: "done",
      },
      {
        title: "OAuth connectors",
        description:
          "Connect claude.ai, Claude Code, and Cursor with one URL per world, with PKCE, rotating refresh tokens, and connected-app management.",
        status: "done",
      },
      {
        title: "API key authentication",
        description:
          "API keys for one world, for MCP, with read-only or read-write permissions, expiry, and revocation.",
        status: "done",
      },
      {
        title: "Change history and undo",
        description:
          "Every change, by you or your AI, is logged. Undo any single change after previewing what will be restored.",
        status: "done",
      },
      {
        title: "Expanded MCP tools",
        description:
          "Read and write tools for the timeline, eras, lore articles, scenes, chapters, works, and plot points, plus cross-content search.",
        status: "done",
      },
    ],
  },
  {
    version: "v0.3",
    name: "Connected worlds",
    description:
      "Links between everything, a public wiki worth sharing, and undo you can trust.",
    items: [
      {
        title: "Reliable undo",
        description:
          "Undo restores the data itself, in one step, and refuses safely when something changed after it.",
        status: "done",
      },
      {
        title: "Custom fields",
        description:
          "Define your own fields for characters, locations, and organizations, with typed values.",
        status: "done",
      },
      {
        title: "Richer story structure",
        description:
          "Plot points with several characters and a location, nested lore articles, and organization members with roles.",
        status: "done",
      },
      {
        title: "Wiki-style linking",
        description:
          "[[Name]] links in any text, with autocomplete, backlinks, automatic updates when something is renamed, and full MCP support. Links work in every description, summary, and synopsis on the public wiki. A broken link suggests records with a similar name, and a name in parentheses works on its own.",
        status: "done",
      },
      {
        title: "Public wiki rebuild",
        description:
          "Server-rendered pages, a sidebar and section navigation, instant search, list views, and link previews. Pages show a change on the next visit.",
        status: "done",
      },
      {
        title: "Site redesign",
        description:
          "A new look for the site and docs, with light and dark themes.",
        status: "done",
      },
      {
        title: "Manuscripts",
        description:
          "Write each scene in a focused view with word counts and draft status, and read a work or chapter as one manuscript.",
        status: "done",
      },
      {
        title: "Scene cast from the text",
        description:
          "Scenes list the characters and items their text mentions, with a button to add each to the cast.",
        status: "done",
      },
    ],
  },
  {
    version: "v0.4",
    name: "Media, timeline, and portability",
    description:
      "Images, a redesigned workspace, a rebuilt timeline, richer records, and export.",
    items: [
      {
        title: "Image uploads",
        description:
          "Galleries for every entity with a chosen profile image and focus position, images inside any text, SVG uploads stored as PNG pictures, and uploads from AI clients several at a time, stored on Cloudflare R2.",
        status: "done",
      },
      {
        title: "Workspace redesign",
        description:
          "The signed-in app in the new design, with room for images on every entity.",
        status: "done",
      },
      {
        title: "Rich text editor",
        description: "Formatting and inline links in every long text field",
        status: "done",
      },
      {
        title: "Timeline rebuild",
        description:
          "A Gantt chart with zooming, search, and a full window mode, where you edit events in place, drag events and eras, and undo moves, edits, and deletes.",
        status: "done",
      },
      {
        title: "Other names",
        description:
          "Aliases, titles, and former names for any record, each for a period of the timeline, shown in lists and kept off the public wiki when secret. A renamed record keeps its old address.",
        status: "done",
      },
      {
        title: "Status changes on the timeline",
        description:
          "Statuses such as alive or deceased that change at timeline events, shown on the wiki and the timeline.",
        status: "done",
      },
      {
        title: "Full MCP write access",
        description:
          "AI clients can edit and delete everything they can create, list recent changes and undo them, and make many changes in one all-or-nothing step. Entities, parent organizations, and custom types can be named by slug wherever a write takes their id.",
        status: "done",
      },
      {
        title: "Simpler MCP tools",
        description:
          "One write tool per kind of record and one delete tool, with automatic retries when changes collide with other work.",
        status: "done",
      },
      {
        title: "Unsaved changes protection",
        description:
          "Editors save with Save and Cancel, leaving unsaved edits, closing a new-item dialog, or signing out asks before discarding them, and unsaved edits survive a reload.",
        status: "done",
      },
      {
        title: "Export",
        description:
          "Full and incremental JSON export through the API for backups, with download links and content fingerprints for every image file and a check of when the next full export is allowed.",
        status: "done",
      },
      {
        title: "Worlds directory",
        description:
          "A sortable directory of public worlds that loads more as you browse.",
        status: "done",
      },
    ],
  },
  {
    version: "v0.9",
    name: "Relationships and themes",
    description:
      "Relationships that change over time, a 3D relationship map, and a theme for each world.",
    items: [
      {
        title: "Relationship periods and ages",
        description:
          "Give each relationship a label for each side and a start and end on the timeline, and see each entity's age when it began.",
        status: "done",
      },
      {
        title: "Memberships as relationships",
        description:
          "Organization membership is a relationship with its own period, history, and undo.",
        status: "done",
      },
      {
        title: "3D relationship map",
        description:
          "Explore relationships as a 3D galaxy with a timeline you can scrub, in the workspace and on the public wiki, and connect entities from the map.",
        status: "done",
      },
      {
        title: "World themes",
        description:
          "Choose Loreum, Flat, Fantasy, or Console for a world's workspace and public wiki.",
        status: "done",
      },
      {
        title: "Gender and pronouns",
        description:
          "Characters have a gender that suggests relationship labels, and each world can turn on pronouns.",
        status: "done",
      },
    ],
  },
  {
    version: "v0.10",
    name: "Deeper worlds and backups",
    description:
      "Dates, names, and ages that follow the story, richer scenes, a spoiler-free public wiki, and backups through the API.",
    items: [
      {
        title: "Dates and names that change over time",
        description:
          "Both sides of year 0, events before the timeline's start, characters who die and return, and edits to single names and statuses.",
        status: "done",
      },
      {
        title: "Relationship map time range",
        description:
          "Zoom the relationship map's timeline to a range of years, with a default range each world's owner can set, and a map that fills the wiki page.",
        status: "done",
      },
      {
        title: "Lore on the timeline",
        description:
          "A lore article can be about an event or era, and the timeline lists it there, in the workspace and on the public wiki.",
        status: "done",
      },
      {
        title: "Names and ages at a moment",
        description:
          "Events and scenes show each character by the name they go by then, with their age then from their birth and death.",
        status: "done",
      },
      {
        title: "Scenes in several places",
        description:
          "A scene can take place in several locations, advance several plotlines, and be told from several points of view.",
        status: "done",
      },
      {
        title: "Kinds of characters and places",
        description:
          "Group characters, locations, and organizations into kinds such as Droid or Superweapon, each with its own fields, and filter lists by kind.",
        status: "done",
      },
      {
        title: "Spoiler-free public wiki",
        description:
          "Show the story on the public wiki only up to a date you choose, with each character shown as of then.",
        status: "done",
      },
    ],
  },
  {
    version: "v0.11",
    name: "Reliability and admin",
    description:
      "Links that always stay inside their world, and a dashboard for running the site.",
    items: [
      {
        title: "Links kept inside each world",
        description:
          "Every link between records, from tags to scene casts and gallery images, is checked by the database to stay inside its world.",
        status: "done",
      },
      {
        title: "Admin dashboard",
        description:
          "Site admins see sign-ups, active users, and the busiest public worlds at a glance.",
        status: "done",
      },
      {
        title: "Security audit",
        description:
          "A full review of sign-in, access, input handling, and libraries, with every finding fixed.",
        status: "done",
      },
      {
        title: "Usage limits and monitoring",
        description:
          "Rate limits shared across servers, request metrics, alerts when one client floods the API, and an admin dashboard of sign-ups and usage",
        status: "done",
      },
    ],
  },
  {
    version: "v0.12",
    name: "Maps, Pro, sign-in, and templates",
    description:
      "Maps that follow your story over time, paid plans for more worlds and storage, more ways to sign in, and worlds that start from a template.",
    items: [
      {
        title: "Maps",
        description:
          "Upload a map, pin your locations, and scrub a time slider to see where events happen and where characters are, showing only the people you choose.",
        status: "done",
      },
      {
        title: "Routes and journeys",
        description:
          "Draw roads between places, and record a party's journey with an event for its arrival: travelers move along the way as the time changes.",
        status: "done",
      },
      {
        title: "Map scale and waypoints",
        description:
          "Give a map a scale to measure distances and suggest how long a journey takes, and keep minor stops as waypoints.",
        status: "done",
      },
      {
        title: "Stripe integration",
        description:
          "Checkout with tax, billing management, and storage add-ons, monthly or yearly",
        status: "done",
      },
      {
        title: "Free and Pro plans",
        description:
          "Pro at $8 a month or $80 a year: unlimited worlds, 10 GB of image storage, and 30 days of history. More storage at $2 a month or $20 a year per 10 GB. Worlds made before billing opens stay editable on every plan.",
        status: "done",
      },
      {
        title: "More sign-in options",
        description:
          "Discord and LinkedIn sign-in, with email addresses confirmed by a code",
        status: "done",
      },
      {
        title: "World templates",
        description:
          "Start a world from a 5e campaign or fantasy novel template, with a guided setup",
        status: "done",
      },
      {
        title: "Character sheets",
        description:
          "Show a character's stats as a sheet in the main column, with the 5e template's stats laid out there",
        status: "done",
      },
      {
        title: "Monitoring, backups, and deploys",
        description:
          "Health and error monitoring, nightly off-site backups, and releases without downtime",
        status: "done",
      },
    ],
  },
  {
    version: "v0.13",
    name: "Players, readers, and sheets",
    description:
      "Share a world with your players or readers, each with the access they need, and design stat sheets for any game.",
    items: [
      {
        title: "World members",
        description:
          "Invite players and readers to a world, and choose who stays active when your plan changes",
        status: "done",
      },
      {
        title: "World types",
        description:
          "Make a story, a tabletop game, or a video game, each with its own names for the people in it and the settings it needs",
        status: "done",
      },
      {
        title: "Players and their characters",
        description:
          "Players read the world without its secrets and edit their own characters and nothing else",
        status: "done",
      },
      {
        title: "Sheet designer",
        description:
          "Lay out stat sheets for characters, units, ships, or items in any game, with dice, pools, tables, and calculated values",
        status: "done",
      },
      {
        title: "Comments and session notes",
        description:
          "Discuss any page to the table or to the GM only, keep private and party notes, and write notes for each game session linked to the timeline",
        status: "done",
      },
      {
        title: "GM secrets",
        description:
          "Mark whole records secret to hide them from players and the public wiki, and view the world as a player sees it",
        status: "done",
      },
      {
        title: "Email invitations",
        description:
          "Invite people by email address; only someone who receives mail there can accept",
        status: "done",
      },
    ],
  },
  {
    version: "v0.14",
    name: "Quests and dialogue",
    description:
      "Tools for game designers and screenwriters, for branching stories and works of every kind.",
    items: [
      {
        title: "Work formats",
        description:
          "Mark a work as a novel, film, TV season, game, or campaign, and its parts are named to match, such as episodes or missions",
        status: "done",
      },
      {
        title: "Quest flowchart",
        description:
          "Draw a quest as steps, choices, conversations, and endings, and try every path",
        status: "done",
      },
      {
        title: "Dialogue editor",
        description:
          "Conversations with speakers, conditions, skill checks, and sections, as an outline or a flowchart",
        status: "done",
      },
    ],
  },
  {
    version: "v0.15",
    name: "At the table",
    description: "Knowledge and play tools for game masters and their players.",
    items: [
      {
        title: "Who knows what",
        description:
          "Track which characters know each secret, and since when, and show players only what their characters know",
        status: "done",
      },
      {
        title: "Secret sections",
        description:
          "Mark part of a page secret, and choose which players can read it",
        status: "done",
      },
      {
        title: "Email notifications",
        description: "Comments and changes to shared worlds",
        status: "done",
      },
    ],
  },
  {
    version: "v0.16",
    name: "Maps and plot structure",
    description: "More detail on maps, and structures to plan a story with.",
    items: [
      {
        title: "Map layers and regions",
        description:
          "Layers to show, hide, or keep secret, and drawn regions whose borders change over the story",
        status: "done",
      },
      {
        title: "Plot structures",
        description:
          "Start a plotline from a well-known story outline, such as the Hero's Journey or Save the Cat, or one of your own. It fills in the plot points, each with a note on what it is for.",
        status: "done",
      },
    ],
  },
  {
    version: "v0.17",
    name: "Writing together",
    description: "Co-authors who build one world side by side.",
    items: [
      {
        title: "Real-time co-editing",
        description:
          "Co-authors write in one text at the same time and see each other's cursors. Texts save by themselves, also after the connection was lost. Pages show what others save without a reload.",
        status: "done",
      },
    ],
  },
  {
    version: "v0.18",
    name: "Search, exports, and game stories",
    description: "Better ways to find, check, and export your work.",
    items: [
      {
        title: "Storyboard for readers",
        description:
          "Let a world's players or readers follow its plotlines, chapters, and scene summaries, without secrets, notes, or drafts",
        status: "done",
      },
      {
        title: "PDF world bible",
        description:
          "Records, lore, timeline, maps, story, and quests in chapters to print or save as a PDF, with or without secrets",
        status: "done",
      },
      {
        title: "Free generators",
        description:
          "Names, characters, places, organizations, items, creatures, and quests, with no account required",
        status: "done",
      },
      {
        title: "Workspace search",
        description:
          "Press Ctrl+K to search your whole world, with the best matches first, filters, and room for typos",
        status: "done",
      },
      {
        title: "Game data export",
        description:
          "Quests, conversations, and the stat sheets of characters, creatures, and items as simple JSON tables with ids that never change, ready to import into Unreal, Unity, Godot, or an engine of your own",
        status: "done",
      },
      {
        title: "Export from the app",
        description: "Download your whole world as JSON or as Markdown files",
        status: "done",
      },
      {
        title: "Manuscript download",
        description: "Save a book or script as a Word document or an EPUB",
        status: "done",
      },
      {
        title: "Story checker",
        description:
          "Find lines nobody can reach, conditions nothing makes true, and quests that can get stuck",
        status: "done",
      },
      {
        title: "Story facts with numbers and text",
        description:
          "Track values such as a companion's approval, use them in conditions, and see every fact on one page",
        status: "done",
      },
      {
        title: "Consistency page",
        description:
          "Find dates, ages, names, relationships, and links that don't fit together, and dismiss what you intend",
        status: "done",
      },
    ],
  },
  {
    version: "v0.19",
    name: "Platform",
    description: "Dialogue production, imports, and new ways to see a story.",
    items: [
      {
        title: "Voice scripts and translation sheets",
        description:
          "One spreadsheet row for each line of dialogue, with lines that changed since the last recording or translation marked",
        status: "done",
      },
      {
        title: "Import from other tools",
        description:
          "Bring in spreadsheets, Markdown files such as an Obsidian vault, and worlds from World Anvil, or use your own AI app for notes in other formats",
        status: "done",
      },
      {
        title: "Unlinked names",
        description:
          "Find names in your text that match an entry but aren't linked to it yet",
        status: "done",
      },
      {
        title: "Story grid",
        description:
          "See scenes against characters, plotlines, or places in one grid",
        status: "done",
      },
      {
        title: "Quick play controls",
        description:
          "Adjust hit points, spell slots, and coins on a character sheet during a session, shaped by what game masters and players ask for",
        status: "planned",
      },
      {
        title: "Cultures and species",
        description:
          "Ready-made types for species, cultures, and languages, with traits, rituals, and values, that characters link to",
        status: "done",
      },
      {
        title: "Magic systems and tech trees",
        description:
          "Ready-made types for magic, spells, and technologies, and skill trees and tech trees that show what needs what and what is strong against what",
        status: "done",
      },
      {
        title: "World dashboard",
        description:
          "Counts, writing progress, the last changes, and what needs attention, on the first page of a world",
        status: "done",
      },
    ],
  },
  {
    version: "v0.20",
    name: "Calendars and families",
    description: "Invented calendars and family trees.",
    items: [
      {
        title: "Invented calendars",
        description:
          "Your own months, festivals, leap years, weekdays, seasons, and moons. Dates can be a day, a month, a season, or a year, and the timeline has a month view.",
        status: "done",
      },
      {
        title: "Family tree",
        description:
          "Parents, children, and partners drawn as a tree, from the relationships you already have, and in the game data export",
        status: "done",
      },
      {
        title: "Hidden names in events",
        description:
          "The Consistency page lists events that readers can see but that name something hidden from them",
        status: "done",
      },
    ],
  },
  {
    version: "v0.21",
    name: "Going back in time",
    description: "Undo for a whole world, and a clearer relationship map.",
    items: [
      {
        title: "Point-in-time restore",
        description:
          "Roll the whole world back to a moment in its history, with a preview first.",
        status: "done",
      },
      {
        title: "Relationship map refinements",
        description:
          "A design pass on the 3D relationship map to make it easier to read and navigate.",
        status: "done",
      },
    ],
  },
  {
    version: "v0.22",
    name: "Teams and plans",
    description: "Plans for people who write together.",
    items: [
      {
        title: "Team plan",
        description:
          "For co-authors: $12 per seat a month or $120 per seat a year, with 25 GB of image storage per seat and 60 days of history",
        status: "done",
      },
      {
        title: "Changing your plan",
        description:
          "Move between Pro and Team, add seats and storage, or pay by the year, and see the price with tax first",
        status: "done",
      },
      {
        title: "Paying inside Loreum",
        description:
          "Pay for a plan on Loreum's own checkout page, and see the new plan at once",
        status: "done",
      },
    ],
  },
  {
    version: "Later",
    name: "No release chosen yet",
    description: "Planned, without a place in the order above.",
    items: [
      {
        title: "Scripts for voice actors",
        description:
          "A Word document of one character's lines, easy to read aloud, with how to say each line and what it answers",
        status: "planned",
      },
      {
        title: "Optional in-app AI",
        description:
          "AI built into the app, paid for with token packages. Bringing your own AI through MCP stays free.",
        status: "planned",
      },
      {
        title: "In-app AI chat",
        description:
          "Query your world, talk to characters, and roleplay, all grounded in your lore",
        status: "planned",
      },
      {
        title: "AI writing assistance",
        description: "In the scene editor, grounded in your world data",
        status: "planned",
      },
      {
        title: "AI image generation",
        description:
          "Character portraits, location art, and scene illustrations from lore context",
        status: "planned",
      },
      {
        title: "Consistency checking with AI",
        description: "Find texts in your world that contradict each other",
        status: "planned",
      },
      {
        title: "PDF and image import",
        description:
          "Upload existing notes, campaign PDFs, and handwritten scans to start a world",
        status: "planned",
      },
    ],
  },
];

const statusLabel: Record<Status, string> = {
  done: "Shipped",
  "in-progress": "In progress",
  planned: "Planned",
};

function StatusIcon({ status }: { status: Status }) {
  if (status === "done")
    return <Check aria-hidden className="size-4 text-signal" />;
  if (status === "in-progress")
    return <Clock aria-hidden className="size-4 text-signal" />;
  return <Circle aria-hidden className="size-4 text-muted-foreground/40" />;
}

export default function RoadmapPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Roadmap"
        title="Where Loreum is going."
        lede="Built in public, with priorities shaped by the community."
      />

      <div className="mt-10 flex flex-wrap gap-5 text-sm text-muted-foreground">
        {(Object.keys(statusLabel) as Status[]).map((status) => (
          <span key={status} className="flex items-center gap-2">
            <StatusIcon status={status} />
            {statusLabel[status]}
          </span>
        ))}
      </div>

      <div className="mt-14 divide-y border-y">
        {phases.map((phase) => {
          const done = phase.items.filter((item) => item.status === "done");
          return (
            <section
              key={phase.version}
              className="grid gap-6 py-12 lg:grid-cols-12 lg:gap-12"
            >
              <div className="lg:col-span-4">
                <div className="lg:sticky lg:top-24">
                  <p className="eyebrow text-muted-foreground">
                    <span className="mr-3 text-signal-text">
                      {phase.version}
                    </span>
                    {done.length === phase.items.length
                      ? "Shipped"
                      : done.length > 0
                        ? "In progress"
                        : "Planned"}
                  </p>
                  <h2 className="mt-3 text-2xl tracking-[-0.03em]">
                    {phase.name}
                  </h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {phase.description}
                  </p>
                </div>
              </div>
              <ul
                className={cn(
                  "grid gap-px overflow-hidden rounded-xl border bg-border lg:col-span-8",
                  tileGridClass(phase.items.length, 2),
                )}
              >
                {phase.items.map((item) => (
                  <li
                    key={item.title}
                    className={cn(
                      "flex gap-3 bg-card p-5",
                      item.status === "planned" && "bg-card/70",
                    )}
                  >
                    <span className="mt-0.5">
                      <StatusIcon status={item.status} />
                      <span className="sr-only">
                        {statusLabel[item.status]}
                      </span>
                    </span>
                    <div>
                      <p className="font-medium">{item.title}</p>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                        {item.description}
                      </p>
                    </div>
                  </li>
                ))}
                <TileGridFillers
                  count={phase.items.length}
                  maxColumns={2}
                  className={
                    phase.items.at(-1)?.status === "planned"
                      ? "bg-card/70"
                      : undefined
                  }
                />
              </ul>
            </section>
          );
        })}
      </div>

      <SignalFrame className="mt-20 p-8 sm:p-12">
        <h2 className="text-[clamp(1.5rem,2.6vw,2.25rem)] tracking-[-0.03em]">
          Want to influence the roadmap?
        </h2>
        <p className="mt-3 max-w-[60ch] leading-relaxed text-muted-foreground">
          Loreum is open source. Feature requests, bug reports, and pull
          requests are welcome.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a
            href="https://github.com/loreum-app/loreum/issues"
            target="_blank"
            rel="noopener noreferrer"
            className={secondaryCta}
          >
            Open an issue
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
      </SignalFrame>
    </div>
  );
}
