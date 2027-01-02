import { PageHeader } from "@/components/page-header";
import { Code, DocLink, H2, P, Ui } from "@/components/docs/prose";

export const metadata = { title: "MCP tool reference" };

type Access = "read" | "write";

interface Tool {
  name: string;
  access: Access;
  summary: string;
}

// Mirrors the registrations in apps/api/src/mcp/tools; keep the two in step.
const groups: { id: string; title: string; tools: Tool[] }[] = [
  {
    id: "project",
    title: "World and search",
    tools: [
      {
        name: "get_project",
        access: "read",
        summary:
          "Overview of the world: name, description, theme, timeline settings, a date guide, and how much content exists of each kind. Clients call it first.",
      },
      {
        name: "search_project",
        access: "read",
        summary:
          "Finds every kind of record by its names and texts, best match first, and allows for typos in names. Returns slugs and ids for the other tools.",
      },
      {
        name: "list_tags",
        access: "read",
        summary: "Every tag in the world.",
      },
      {
        name: "tags",
        access: "write",
        summary: "Create tags and rename or recolor them.",
      },
      {
        name: "world",
        access: "write",
        summary:
          "Change the world's name, description, visibility, theme, or Use pronouns setting, the style guide, the timeline calendar (including which side of zero year 0 is on), and the credit on its public pages. Clients are told to confirm before making a world public or changing its credit.",
      },
    ],
  },
  {
    id: "entities",
    title: "Entities",
    tools: [
      {
        name: "list_entities",
        access: "read",
        summary:
          "Characters, locations, organizations, and items with their summaries and type-specific fields, filtered by type or name.",
      },
      {
        name: "get_entity",
        access: "read",
        summary:
          "One entity in full, including secrets and the authors' notes, which players never get, relationships in both directions read from its side with their periods and its age at each start, timeline events, linked lore, tags, its field values with units, sections, linked entities, pools, table rows with their ids, and calculated values, and its gallery with each image's id, label, caption, profile flag, and crop.",
      },
      {
        name: "get_entity_field_schema",
        access: "read",
        summary:
          "The custom fields and kinds defined for characters, locations, or organizations in this world, and whether the public wiki shows the type's sheet.",
      },
      {
        name: "get_world_templates",
        access: "read",
        summary:
          "The templates offered when a world is created, with their types, fields, and the relationship labels they use, so an AI client fills a templated world's fields as intended.",
      },
      {
        name: "entities",
        access: "write",
        summary:
          "Create and update entities, including other names, statuses, a character's gender and pronouns, tags, custom fields and sheet values, and whether the entity is secret, and add organization members as membership relationships. A table's rows can be added, changed, or removed one at a time without sending the whole table. A gender change returns the relationship labels that could change, for the client to ask you about.",
      },
    ],
  },
  {
    id: "images",
    title: "Images and galleries",
    tools: [
      {
        name: "upload_image",
        access: "write",
        summary:
          "Store a PNG, JPEG, WebP, or GIF image of up to 8 MB, sent as base64 or fetched from a public https URL, and return its id. Loreum refuses URLs that lead to private or local network addresses.",
      },
      {
        name: "gallery",
        access: "write",
        summary:
          "Add uploaded images to entity galleries, change their label, caption, crop, or profile image, and reorder a gallery.",
      },
    ],
  },
  {
    id: "types",
    title: "Custom types",
    tools: [
      {
        name: "get_entity_types",
        access: "read",
        summary:
          "Custom item types and their field schemas, and whether the public wiki shows each type's sheet.",
      },
      {
        name: "get_ready_made_types",
        access: "read",
        summary:
          "The types Loreum can add to the world, such as species, cultures, spells, and technologies, and which of them it has.",
      },
      {
        name: "get_built_in_types",
        access: "read",
        summary:
          "The built-in character, location, and organization types with the icon colour chosen for each.",
      },
      {
        name: "get_entity_type_deletion_impact",
        access: "read",
        summary:
          "How much would be removed if a type were deleted along with its entities.",
      },
      {
        name: "entity_types",
        access: "write",
        summary:
          "Create and update custom entity types, add ready-made ones, and set the color and custom fields of the built-in types: dice, pools, tables with link columns, calculated fields with formulas, number formats, and the switch that hides a type's sheet from the public wiki. A formula that names a missing field or loops is refused.",
      },
    ],
  },
  {
    id: "relationships",
    title: "Relationships",
    tools: [
      {
        name: "list_relationships",
        access: "read",
        summary:
          "Relationships in the world with both labels, kind, meaning, and period, optionally only those touching one entity.",
      },
      {
        name: "relationships",
        access: "write",
        summary:
          "Create and update relationships between entities: the label for each side, whether it is a membership, whether one needs the other or is strong against it, the start and end, the description, and whether it is secret.",
      },
    ],
  },
  {
    id: "timeline",
    title: "Timeline",
    tools: [
      {
        name: "get_timeline",
        access: "read",
        summary:
          "Events in chronological order, filterable by entity or significance.",
      },
      {
        name: "get_timeline_event",
        access: "read",
        summary: "One event in full with its involved entities.",
      },
      {
        name: "get_timeline_event_deletion_impact",
        access: "read",
        summary:
          "What players or the public would start to see if an event were deleted.",
      },
      {
        name: "list_eras",
        access: "read",
        summary: "The world's named periods with their start and end.",
      },
      {
        name: "timeline",
        access: "write",
        summary:
          "Create and update timeline events and eras, mark them secret, and move an era with its events. An event can name the entities that take part, its location, and, for a journey, the place the travelers leave from.",
      },
    ],
  },
  {
    id: "maps",
    title: "Maps",
    tools: [
      {
        name: "list_maps",
        access: "read",
        summary:
          "The world's maps: each map's name, image size, the location it shows, and how many locations are pinned on it.",
      },
      {
        name: "get_map",
        access: "read",
        summary:
          "One map with its layers, pins, routes, regions, journeys, and scale. Given a timeline position, it also returns where each entity is then and the events and scenes near it; given an entity, the places that entity went, in order.",
      },
      {
        name: "maps",
        access: "write",
        summary:
          "Create maps from images uploaded with upload_image, rename them, replace their image, set the place a map shows and its scale, pin locations or move their pins, and draw routes: roads between two pins, and journeys' own ways. It also adds, renames, and orders layers, puts things on them, and draws regions whose borders can change at events or dates. A journey itself is a timeline event with travelledFromSlug, made with the timeline tool. The delete tool removes maps, layers, pins, routes, and regions.",
      },
    ],
  },
  {
    id: "lore",
    title: "Lore",
    tools: [
      {
        name: "list_lore_articles",
        access: "read",
        summary:
          "Article titles, slugs, categories, and parent articles, filtered by category, title, or linked entity.",
      },
      {
        name: "get_lore_article",
        access: "read",
        summary:
          "One article's full Markdown with its category, infobox, parent chain, sub-articles, linked entities, and tags.",
      },
      {
        name: "list_lore_categories",
        access: "read",
        summary:
          "The lore categories in index order, with how many articles each holds.",
      },
      {
        name: "lore",
        access: "write",
        summary:
          "Create and update lore articles and categories, mark articles secret, and reorder the categories.",
      },
    ],
  },
  {
    id: "storyboard",
    title: "Storyboard",
    tools: [
      {
        name: "get_storyboard",
        access: "read",
        summary:
          "Plotlines with their plot points, and works with their chapters and scene counts.",
      },
      {
        name: "get_plotline",
        access: "read",
        summary:
          "One plotline with its ordered plot points, their links, their guidance, and where each one usually falls and falls in your story.",
      },
      {
        name: "list_plot_structures",
        access: "read",
        summary:
          "The plot structures a new plotline can start from: the built-in ones and the ones saved in this world.",
      },
      {
        name: "get_work",
        access: "read",
        summary:
          "One work with its synopsis, status, and chapters, with word counts per chapter and for the work.",
      },
      {
        name: "list_scenes",
        access: "read",
        summary:
          "The scenes of a chapter with their outline, draft status, and word count. The prose is read with get_scene_manuscript.",
      },
      {
        name: "get_scene_manuscript",
        access: "read",
        summary:
          "One scene's prose, a page at a time, with the previous and next scene in the work.",
      },
      {
        name: "story",
        access: "write",
        summary:
          "Create and update plotlines, plot points, works, chapters, and scenes, reorder them, write scene prose, and save plotlines as structures.",
      },
    ],
  },
  {
    id: "quests",
    title: "Quests and conversations",
    tools: [
      {
        name: "list_quests",
        access: "read",
        summary: "The world's quests with their givers, statuses, and rewards.",
      },
      {
        name: "get_quest",
        access: "read",
        summary:
          "One quest with its flowchart of steps, choices, conversations, and endings, and the records that link to it.",
      },
      {
        name: "list_conversations",
        access: "read",
        summary:
          "The world's conversations. Players' connections don't get this tool.",
      },
      {
        name: "get_conversation",
        access: "read",
        summary:
          "One conversation with its lines, replies, checks, and sections. Players' connections don't get this tool.",
      },
      {
        name: "list_story_facts",
        access: "read",
        summary:
          "What the story remembers, such as whether the player has a key, with every place that checks or changes it. Players' connections don't get this tool.",
      },
      {
        name: "check_story",
        access: "read",
        summary:
          "Looks for problems in the quests and conversations, such as lines nobody can reach. Players' connections don't get this tool.",
      },
      {
        name: "story_facts",
        access: "write",
        summary: "Create, rename, and merge story facts.",
      },
      {
        name: "quests",
        access: "write",
        summary: "Create and update quests and edit their flowcharts.",
      },
      {
        name: "conversations",
        access: "write",
        summary: "Create and update conversations and edit their lines.",
      },
    ],
  },
  {
    id: "knowledge",
    title: "Who knows what",
    tools: [
      {
        name: "get_knowledge",
        access: "read",
        summary:
          "Who knows a secret record and from which event, with the world's players and their characters. Players' connections don't get this tool.",
      },
      {
        name: "get_character_knowledge",
        access: "read",
        summary:
          "Everything one character knows. Players' connections don't get this tool.",
      },
      {
        name: "knowledge",
        access: "write",
        summary:
          "Reveal secrets to characters or players, hide them again, and set how far into the story the players are.",
      },
    ],
  },
  {
    id: "style-guide",
    title: "Style guide",
    tools: [
      {
        name: "get_style_guide",
        access: "read",
        summary: "The world's writing style guide.",
      },
    ],
  },
  {
    id: "history",
    title: "Deleting and undoing",
    tools: [
      {
        name: "list_history",
        access: "read",
        summary:
          "Recent changes to the world, newest first: the person who made each one, whether in the app or through an AI connection, when, and what changed. Filters to one record and pages. Read-only connections can use it too.",
      },
      {
        name: "undo_change",
        access: "write",
        summary:
          "Undo one history entry, as the history page does, with the same rules: a change made to the record afterwards has to be undone first. Undoing a write tool call undoes all of it. The result names anything secret that got its earlier words back and is shared with nobody until you share it again.",
      },
      {
        name: "delete",
        access: "write",
        summary:
          "Delete records of any kind, up to 100 in one call. Marked destructive, and clients are told to confirm with you first. One undo restores everything one call deleted.",
      },
    ],
  },
  {
    id: "comments-notes",
    title: "Comments and notes",
    tools: [
      {
        name: "list_comments",
        access: "read",
        summary:
          "The comment threads on one entity, lore article, or timeline event, or the newest comments across the world, with who wrote each, who can read it, and whether it is resolved.",
      },
      {
        name: "add_comment",
        access: "write",
        summary:
          "Comment on a record, to everyone who can read it or to the GM only, or reply to a comment.",
      },
      {
        name: "update_comment",
        access: "write",
        summary:
          "Change the text of your own comment, or mark a comment resolved.",
      },
      {
        name: "delete_comment",
        access: "write",
        summary:
          "Delete your own comment. The owner and GMs with admin rights can delete any comment. Marked destructive.",
      },
      {
        name: "list_notes",
        access: "read",
        summary:
          "The notes you can read: your private notes, notes to the GM, party notes, and session notes about timeline events. Ask for one note to read its text.",
      },
      {
        name: "write_note",
        access: "write",
        summary:
          "Write a note or change one, choose who reads it, and link it to the timeline event a session covered. A change made by someone else since you read the note is never overwritten.",
      },
      {
        name: "delete_note",
        access: "write",
        summary:
          "Delete one of your notes. The owner and GMs with admin rights can delete shared notes. Marked destructive.",
      },
    ],
  },
  {
    id: "chatgpt",
    title: "ChatGPT connector",
    tools: [
      {
        name: "search",
        access: "read",
        summary:
          "The same search as search_project over the records that fetch can open, in the result shape ChatGPT connectors require.",
      },
      {
        name: "fetch",
        access: "read",
        summary:
          "The full text of one search result, with a citation URL back to the world.",
      },
    ],
  },
];

function AccessBadge({ access }: { access: Access }) {
  return (
    <span
      className={
        access === "write"
          ? "rounded-full border border-signal/50 bg-signal/10 px-2 py-px font-mono text-[10px] uppercase tracking-wider text-foreground"
          : "rounded-full border px-2 py-px font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
      }
    >
      {access}
    </span>
  );
}

export default function McpToolsDocsPage() {
  const total = groups.reduce((n, g) => n + g.tools.length, 0);
  const writes = groups.reduce(
    (n, g) => n + g.tools.filter((t) => t.access === "write").length,
    0,
  );

  return (
    <>
      <PageHeader
        eyebrow="AI & integrations"
        title="MCP tool reference"
        lede={`The MCP server offers ${total} tools: ${total - writes} that read and ${writes} that write. Read-only connections never see the write tools, but they can list the change history.`}
      />

      <P>
        Entities are addressed by slug. Timeline events, scenes, chapters, plot
        points, and relationships are addressed by id. Clients usually start
        with <Code>get_project</Code> and <Code>search_project</Code>. To
        connect a client, see{" "}
        <DocLink href="/docs/mcp">Connect AI with MCP</DocLink>. Every write is
        recorded in{" "}
        <DocLink href="/docs/change-history">change history</DocLink>.
      </P>

      <P>
        A connection acts as the person who made it, with their role in the
        world. Comments and notes are kept out of the change history, and the
        server offers their tools only where world members are turned on. A
        player&apos;s connection sees what the player sees and has no style
        guide tools. It has <Code>get_storyboard</Code>,{" "}
        <Code>get_plotline</Code>, <Code>get_work</Code>, and{" "}
        <Code>get_scene_manuscript</Code> only while the world lets its players
        see the storyboard, and they read what the public wiki shows. It can
        change only the characters assigned to the player and their pictures,
        and undo the player&apos;s own changes. See{" "}
        <DocLink href="/docs/members">Members and players</DocLink>.
      </P>

      {groups.map((group) => (
        <section key={group.id}>
          <H2 id={group.id}>{group.title}</H2>
          <div className="mt-5 overflow-hidden rounded-xl border">
            {group.tools.map((tool) => (
              <div
                key={tool.name}
                className="grid gap-1.5 border-b px-4 py-3.5 last:border-0 sm:grid-cols-[minmax(0,15rem)_1fr] sm:gap-6"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-[12.5px] font-medium">
                    {tool.name}
                  </code>
                  <AccessBadge access={tool.access} />
                </div>
                <p className="text-sm leading-relaxed text-foreground/80">
                  {tool.summary}
                </p>
              </div>
            ))}
          </div>
        </section>
      ))}

      <P>
        Each write tool covers one kind of record and takes lists of changes,
        such as <Code>{"{ create: [...], update: [...] }"}</Code>. Everything in
        one call is saved together or not at all, is one entry in the change
        history, and one undo reverses it. Only <Code>delete</Code> removes
        records.
      </P>

      <P>
        <Ui>Marked destructive</Ui> means the tool carries the MCP destructive
        hint, so clients that honour it ask you before running it.
      </P>
    </>
  );
}
