import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { SignalDot } from "@/components/signal-panel";

export const metadata: Metadata = { title: "What's new · Loreum" };

// Summaries of CHANGELOG.md at the repository root; keep the two in step.
const releases = [
  {
    version: "0.22.1",
    date: "January 2027",
    title: "Pay for a plan inside Loreum",
    highlights: [
      "Pay for a plan without leaving Loreum, and see your new plan at once",
      "See your plan on a badge by your picture",
      "Continue a checkout you left before paying",
      "Open the timeline again in worlds with an era hundreds of thousands of years long ago",
    ],
  },
  {
    version: "0.22.0",
    date: "January 2027",
    title: "Write together with the Team plan",
    highlights: [
      "Get Pro for unlimited worlds, or Team to write with co-authors, by the month or by the year",
      "See what a change to your plan costs, with tax, before you confirm it",
      "See what your co-authors save in quests, conversations, and maps while you have them open",
      "Leave a world you no longer take part in",
      "Share pictures without the hidden details of where they were taken",
    ],
  },
  {
    version: "0.21.0",
    date: "January 2027",
    title: "Go back in time, and a clearer map",
    highlights: [
      "Restore a whole world to an earlier time, after a preview of everything that changes",
      "Open the relationship map with the whole world in view, and point at a record to see what it is connected to and how",
      "Zoom the relationship map with buttons or keys, and go back to the start with Reset view",
      "Use the relationship map on a phone or tablet, also with the phone on its side",
    ],
  },
  {
    version: "0.20.0",
    date: "January 2027",
    title: "Your own calendar and family trees",
    highlights: [
      "Give your world its own months, festivals, leap years, weekdays, seasons, and moons",
      "Date anything to a day, a month, a season, or a year, by typing it or choosing it from a month",
      "Read the timeline month by month, in your workspace and on the public wiki",
      "See a character's parents, children, and partners as a family tree",
      "Find events that readers can see but that name something hidden from them",
    ],
  },
  {
    version: "0.19.0",
    date: "December 2026",
    title: "Bring your notes with you",
    highlights: [
      "Import spreadsheets, Markdown notes such as an Obsidian vault, and World Anvil exports, and check everything before it is saved",
      "Find names in your texts that aren't linked to their records yet, and link them all at once",
      "See which scenes each character, plotline, or place appears in on the story grid",
      "Add ready-made types for species, cultures, languages, magic systems, spells, and technologies",
      "Say what needs what and what is strong against what, and draw it as a skill tree or tech tree with levels or eras, arranged the way you like",
      "Give a conversation several outcomes that lead to different parts of a quest, and bend the lines between cards",
      "Download voice scripts and translation sheets, and upload the finished translations",
      "Open a world on its new Dashboard, with counts, the progress of your scenes, the last changes, and what needs attention",
    ],
  },
  {
    version: "0.18.0",
    date: "December 2026",
    title: "Search, exports, and game stories",
    highlights: [
      "Search your whole world with Ctrl+K",
      "Keep track of what a story remembers with story facts, and find lines nobody can reach with the story checker",
      "Download quests, conversations, and sheets as game data for a game engine, or the whole world as Markdown files",
      "Download a work as a Word document or an EPUB, and print a world bible or save it as a PDF",
      "Let players or readers see the storyboard, without secrets, notes, or drafts",
      "Find dates, ages, and links that don't fit together on the Consistency page",
      "Free generators for names, characters, places, organizations, items, creatures, and quests",
    ],
  },
  {
    version: "0.17.0",
    date: "December 2026",
    title: "Writing together",
    highlights: [
      "Write in the same text at the same time as your co-authors, and see each other's names and cursors",
      "Texts save by themselves while you write, and say when they are saved",
      "Go on writing when the connection drops, and your changes are saved when you reconnect",
      "Restore an earlier version of a scene from the history on its page",
      "Open pages show what others save without a reload, for players too",
      "When two authors change the same field, Loreum asks which version to keep",
    ],
  },
  {
    version: "0.16.5",
    date: "December 2026",
    title: "Notes are for authors only",
    highlights: [
      "Notes on characters, places, organizations, and items no longer show to players or on the public wiki",
      "Categories, custom types, tags, and map layers that hold only hidden records are left out for players and wiki readers",
      "A player's saves and world settings no longer hint at what the story cutoff hides",
    ],
  },
  {
    version: "0.16.4",
    date: "December 2026",
    title: "Secrets stay hidden after an undo",
    highlights: [
      "When an undo brings back something secret or its older words, only you and your co-authors can read it until you share it again",
      "Undo names the secrets it stops sharing",
      "What comes after a world's story cutoff stays hidden from readers and players in more places",
    ],
  },
  {
    version: "0.16.3",
    date: "December 2026",
    title: "Names and secrets stay hidden",
    highlights: [
      "In a world with a story cutoff, a name that starts at a secret event stays hidden from readers and players",
      "Undoing a character's deletion no longer shares again what you stopped sharing since",
      "A line break at the end of a paragraph no longer leaves a backslash in the saved text",
    ],
  },
  {
    version: "0.16.2",
    date: "December 2026",
    title: "A corrected Compare page",
    highlights: [
      "The Compare page has current facts about World Anvil, Campfire, Notion, and Loreum",
      "The Roadmap page lists new planned features",
    ],
  },
  {
    version: "0.16.1",
    date: "December 2026",
    title: "Reliable long wiki pages",
    highlights: [
      "Wiki pages with many linked texts, such as a long timeline, load reliably",
      "Links to other sites in public wiki text no longer pass on search ranking",
    ],
  },
  {
    version: "0.16.0",
    date: "December 2026",
    title: "Map layers, regions, and plot structures",
    highlights: [
      "Put pins, roads, and regions on map layers that anyone can show or hide, and keep a layer secret",
      "Draw regions such as kingdoms, and change their borders as the story goes on",
      "Move a border that regions share, and it moves in all of them",
      "Start a plotline from the Hero's Journey, Save the Cat, the Snowflake Method, or a structure of your own",
      "See where each plot point usually falls next to where yours does",
      "Before you delete an event that hides something, Loreum tells you what your players or readers would start to see",
    ],
  },
  {
    version: "0.15.0",
    date: "December 2026",
    title: "Who knows what, secret sections, and email notifications",
    highlights: [
      "Say which characters know a secret and from which event, and their players see it from then on",
      "Prepare reveals that start when your players reach an event",
      "Mark part of a text as a secret section that only the people you choose can read",
      "View your world as a player at any point in the story",
      "See everything a character knows on their page",
      "Get emails about comments, replies, shared records, and changes, and choose what each world sends you",
    ],
  },
  {
    version: "0.14.0",
    date: "December 2026",
    title: "Quests, conversations, and works of every format",
    highlights: [
      "Draw a quest as a flowchart of steps, choices, conversations, and endings in tabletop and video game worlds",
      "Write conversations as an outline or a flowchart, with branching replies, skill checks that pass or fail, and named sections",
      "Try a quest or a conversation and pick replies to test each path",
      "Mark a type of your own, such as droids or creatures, as characters who speak and give quests",
      "Show a quest when your players hear of it; they see its summary, giver, status, and reward, never the flowchart",
      "Make a work a novel, film, TV season, game, or campaign, with chapters, acts, episodes, missions, or adventures",
      "5e campaign worlds use the new Quests section, and existing ones can move their quests into it",
    ],
  },
  {
    version: "0.13.0",
    date: "December 2026",
    title: "Players, readers, secrets, and a sheet designer",
    highlights: [
      "Make a world a story, a tabletop game, or a video game, each with its own names for the people in it",
      "Invite players or readers to a world by email, and manage their characters and rights on the Members page",
      "Choose what your players see and can do on one setup page, including NPC sheets and each other's sheets",
      "Mark characters, places, events, lore, and relationships secret, and view the world as one of your players to check what they see",
      "Players read everything that isn't secret and edit their own characters' text, fields, and pictures",
      "Comment on records and wiki pages, and keep private notes, notes for the GM or the party, and shared session notes",
      "Design a type's sheet on its own page, with dice, pools, tables, and values calculated from formulas",
      "The 5e campaign template's sheets have hit point bars, spell slot boxes, an attacks table, and calculated bonuses",
      "The change history names the person behind every change",
    ],
  },
  {
    version: "0.12.1",
    date: "December 2026",
    title: "Safer sign-in",
    highlights: [
      "After signing in or signing up, Loreum only returns you to pages on Loreum itself",
    ],
  },
  {
    version: "0.12.0",
    date: "December 2026",
    title: "Maps, journeys, character sheets, and new ways to sign in",
    highlights: [
      "Pin places on a map image and watch where characters were as you move through the story",
      "Draw routes, record a party's journey, and see the travelers move along the road",
      "Give a map a scale to measure distances, and choose what it shows, or only the people you pick",
      "Start a world from a 5e campaign or fantasy novel template, with stats laid out on a character sheet",
      "Sign in with Discord or LinkedIn, and type dates instead of picking them from a calendar",
      "Pro plans with more worlds and storage, ready for when billing opens",
    ],
  },
  {
    version: "0.11.2",
    date: "December 2026",
    title: "Security fixes",
    highlights: [
      "Fixes from a full security audit, including slowdowns that crafted text could cause",
      "API keys can no longer delete a world",
      "Lore articles and scene manuscripts are limited to 100,000 characters",
      "Updated libraries with security fixes",
    ],
  },
  {
    version: "0.11.1",
    date: "December 2026",
    title: "Reliable wiki pages and relationship maps, and new prices",
    highlights: [
      "Public wiki pages no longer fail when many people read at once",
      "The relationship map of a large world shows every portrait",
      "The pricing page shows the new plan prices, before tax, with yearly options for Pro and Team",
    ],
  },
  {
    version: "0.11.0",
    date: "December 2026",
    title: "Links that stay in their world, and an admin dashboard",
    highlights: [
      "Every link between records, such as tags, scene casts, and gallery images, is checked by the database to stay inside its world",
      "Site admins have a dashboard of sign-ups and usage",
    ],
  },
  {
    version: "0.10.0",
    date: "December 2026",
    title: "Dates, names, and ages that follow the story, and backups",
    highlights: [
      "Date events on both sides of year 0 and before the timeline's start, and see each character's name and age at every event and scene",
      "Give characters, locations, and organizations kinds such as Droid, each with its own fields",
      "Set several locations, plotlines, and POV characters on a scene, and add characters the scene's text mentions to its cast",
      "Tie lore articles to timeline events and eras",
      "Show the public wiki's story only up to a date you choose, and zoom the relationship map to a range of years",
      "Upload SVG images, and upload several images at once from AI clients",
      "Back up a whole world through the API, then fetch only what changed",
    ],
  },
  {
    version: "0.9.1",
    date: "December 2026",
    title: "New hero art",
    highlights: [
      "The landing and sign-in pages have new hero art, which loads sharp on phones and tall screens",
    ],
  },
  {
    version: "0.9.0",
    date: "December 2026",
    title: "A 3D relationship map, relationship periods, and world themes",
    highlights: [
      "Explore a world's relationships on a 3D map in the workspace and on the public wiki, and scrub its timeline to see who was connected when",
      "Connect two entities from the map in connect mode, which replaces drag-to-connect",
      "Give each relationship a label for each side and a start and end at timeline events or dates, and see each entity's age when it began",
      "Organization membership is a kind of relationship, with periods, history, and undo",
      "Choose one of four themes for a world: Loreum, Flat, Fantasy, or Console",
      "Give characters a gender that suggests matching relationship labels, and turn on pronouns for a world",
      "Reconnect your Loreum connector in each AI client after this update, because the relationship and entity tools changed",
    ],
  },
  {
    version: "0.8.1",
    date: "December 2026",
    title: "Year 0 setting and editing fixes",
    highlights: [
      "Custom calendars can count year 0 before zero, so it reads as 0 BBY",
      "The other names editor notes when an old address still leads to the page of an entity with a secret name",
      "Signing out asks first when unsaved changes would be discarded",
    ],
  },
  {
    version: "0.8.0",
    date: "December 2026",
    title: "Simpler tools for AI clients",
    highlights: [
      "AI clients make changes with one tool per kind of record, saving each list of changes all or nothing, and delete any record with one delete tool",
      "Changes that collide with other work in progress are retried automatically before you are asked to try again",
      "Reconnect or refresh your Loreum connector in each AI client after this update, because the old tool names no longer work",
    ],
  },
  {
    version: "0.7.1",
    date: "December 2026",
    title: "Undo, old addresses, and timeline fixes",
    highlights: [
      "Undo relinks statuses and other names to their events, and no longer overwrites a later change",
      "Old addresses of renamed records still redirect, and undoing a rename gives the old address back",
      "Timeline events are listed in date order everywhere",
    ],
  },
  {
    version: "0.7.0",
    date: "December 2026",
    title: "AI clients can edit, undo, and batch changes",
    highlights: [
      "AI clients can edit and delete everything they can create, including eras, plotlines, works, chapters, scenes, lore categories, and tags",
      "AI clients can list recent changes and undo them, with the same rules as the history page",
      "AI clients can make many changes in one all-or-nothing step that one undo reverses",
    ],
  },
  {
    version: "0.6.0",
    date: "December 2026",
    title: "Status changes on the timeline",
    highlights: [
      "Give characters and other records statuses that change at timeline events, such as a character who dies partway through the story",
      "The wiki and the timeline show each status change in place of the old single status, and secret changes stay off the public wiki",
      "AI clients can read and set a record's status changes",
    ],
  },
  {
    version: "0.5.2",
    date: "December 2026",
    title: "Other names in lists",
    highlights: [
      "Lists show a record's other names, and each other name gets its own entry in the A to Z list",
      "A renamed record's old address still opens it",
    ],
  },
  {
    version: "0.5.1",
    date: "December 2026",
    title: "Safer dialogs and drafts",
    highlights: [
      "Closing a new-item dialog with text in it asks before discarding what you typed",
      "Unsaved edits in more forms survive a reload or a rename of the record",
    ],
  },
  {
    version: "0.5.0",
    date: "December 2026",
    title: "Era dragging, a full window timeline, and other names",
    highlights: [
      "Drag an era on the timeline to move it and all its events together, and undo the move in one step",
      "The timeline opens in Gantt view, and a full window mode gives the chart the whole screen",
      "Give characters and other records other names, such as aliases, titles, and former names, each for a period of the timeline",
      "The timeline, the wiki, search, and links use a record's other names, and secret names stay off the public wiki",
      "The timeline's event card saves with Save and Cancel, so one edit is one history entry",
      "Leaving unsaved edits anywhere in the app asks before discarding them",
      "AI clients can move eras and set a record's other names",
    ],
  },
  {
    version: "0.4.0",
    date: "December 2026",
    title: "A rebuilt timeline chart",
    highlights: [
      "The Gantt chart is rebuilt with zooming, an overview strip, collapsible eras, and search",
      "Create and edit events in place, and drag events to move them or change their dates",
      "Undo and redo cover timeline moves, edits, and deletes",
      "Custom calendars can label years before zero differently, such as 19 BBY",
      "Reposition a gallery image to choose which part stays in view in thumbnails and avatars",
      "Sort the worlds directory and load more worlds as you browse",
      "Names in any script get readable web addresses",
      "AI clients can upload images, manage galleries, and set the timeline calendar",
    ],
  },
  {
    version: "0.3.0",
    date: "December 2026",
    title: "The redesign: images, manuscripts, and linked worlds",
    highlights: [
      "A redesigned site and workspace, in light and dark",
      "Edit records one section at a time, with drafts that survive a reload",
      "Image galleries on every entity, with a profile image you choose, a full-screen viewer with zoom, and images inside your text",
      "A rich text editor with Wikipedia-style links: type [[ or press Ctrl+K to link any record",
      'Links between records that follow renames, with "Linked from" on every entry',
      "Write your manuscript scene by scene, with word counts, draft status, and a continuous read-through",
      "Drag and drop chapters, scenes, and plot points",
      "Create and edit eras on the timeline; eras stretch to fit their events",
      "Lore as Wikipedia-style articles with categories, sub-articles, contents, and infoboxes",
      "Typed fields for custom types, with units, ranges, and stat sections, and an icon picker",
      "Public profiles and opt-in credits for public worlds",
      "Change history says what each change did, undo restores what it removed, and history is kept by time",
    ],
  },
  {
    version: "0.2.4",
    date: "November 2026",
    title: "Change history and style guide",
    highlights: [
      "Change history: every change from the app, MCP, and the REST API is logged with who made it, when, and what it changed",
      "A history page per world with operation and model filters",
      "Style guide with POV, tense, voice, tone, pacing, and dialogue rules, plus character voice notes and scene style notes",
      "MCP tools to read and update the style guide",
      "Fixed custom entity type edits failing with an invalid request error",
    ],
  },
  {
    version: "0.2.3",
    date: "September 2026",
    title: "Items can be filed, moved, and untyped",
    highlights: [
      "Move an item between custom types, or clear its type, from the item page",
      "Name uniqueness is checked whenever an item's name or type changes",
    ],
  },
  {
    version: "0.2.2",
    date: "September 2026",
    title: "Editable types and worlds",
    highlights: [
      "Rename, describe, recolour, and delete custom entity types, with a clear choice of what happens to their entities",
      "Rename, describe, and delete worlds, and choose visibility when you create one",
      "Entity names are unique within a type",
      "MCP tools for entity types and world settings",
    ],
  },
  {
    version: "0.2.1",
    date: "September 2026",
    title: "ChatGPT and safer tests",
    highlights: [
      "ChatGPT connector support through the search and fetch tools",
      "Client ID Metadata Documents for MCP OAuth, as claude.ai prefers",
      "The test suite runs against its own database and can no longer touch development data",
    ],
  },
  {
    version: "0.2.0",
    date: "September 2026",
    title: "AI integration",
    highlights: [
      "Connect Claude (web, desktop, and mobile), Claude Code, and Cursor with one URL per world via OAuth 2.1",
      "A connected apps list with one-click disconnect, and tokens bound to a single world",
      "API key authentication for scripts and header-only MCP clients",
      "36 MCP tools at release: full read coverage plus writes for entities, relationships, lore, the timeline, eras, plotlines, works, chapters, and scenes",
      "Cross-content search across entities, lore, the timeline, and scenes via MCP and REST",
    ],
  },
  {
    version: "0.1.0",
    date: "April 2026",
    title: "Initial release",
    highlights: [
      "Entity system with characters, locations, organizations, and custom types",
      "Knowledge graph with a visual relationship editor",
      "Interactive timeline with a Gantt chart and eras",
      "Lore wiki with categories, tags, and entity mentions",
      "Storyboard with plotlines, works, chapters, and scenes",
      "Public wiki with visibility controls",
      "MCP server for AI integration (6 read tools and 4 write tools)",
      "Google sign-in",
      "CI/CD with GitHub Actions",
    ],
  },
];

export default function WhatsNewPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="What's new"
        title="Release notes."
        lede="What has shipped, release by release."
      />

      <ol className="mt-16 border-l">
        {releases.map((release, i) => (
          <li
            key={release.version}
            className="relative grid gap-4 pb-14 pl-8 last:pb-0 lg:grid-cols-12 lg:gap-12"
          >
            <SignalDot
              className={
                i === 0
                  ? "absolute -left-[3.5px] top-2 size-2"
                  : "absolute -left-[3.5px] top-2 size-2 bg-muted-foreground shadow-none"
              }
            />
            <div className="lg:col-span-3">
              <p className="font-mono text-sm text-signal-text">
                v{release.version}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {release.date}
              </p>
            </div>
            <div className="lg:col-span-9">
              <h2 className="text-2xl tracking-[-0.03em]">{release.title}</h2>
              <ul className="mt-4 space-y-2.5">
                {release.highlights.map((item) => (
                  <li key={item} className="flex gap-3 leading-relaxed">
                    <span
                      aria-hidden
                      className="mt-[0.55rem] size-1.5 shrink-0 rounded-[1px] bg-signal"
                    />
                    <span className="max-w-[70ch] text-muted-foreground">
                      {item}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
