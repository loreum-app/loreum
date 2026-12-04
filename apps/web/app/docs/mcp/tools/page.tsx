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
          "Overview of the world: name, description, timeline settings, a date guide, and how much content exists of each kind. Clients call it first.",
      },
      {
        name: "search_project",
        access: "read",
        summary:
          "Full-text search across entities, lore articles, timeline events, and scenes. Returns slugs and ids for the other tools.",
      },
      {
        name: "list_tags",
        access: "read",
        summary: "Every tag in the world.",
      },
      {
        name: "create_tag",
        access: "write",
        summary: "Create a tag with an optional colour.",
      },
      {
        name: "update_tag",
        access: "write",
        summary: "Rename a tag or change its colour.",
      },
      {
        name: "delete_tag",
        access: "write",
        summary:
          "Delete a tag. It is removed from every entity and article that has it. Marked destructive.",
      },
      {
        name: "update_project",
        access: "write",
        summary:
          "Change the world's name, description, or visibility. Clients are told to confirm before making a world public.",
      },
      {
        name: "update_world_credit",
        access: "write",
        summary:
          "Set who the world's public pages credit: nobody, the owner's profile, or a custom name and link. Clients are told to confirm first.",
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
          "One entity in full, including secrets and notes, relationships in both directions, timeline events, linked lore, tags, memberships, its field values with units, sections, and linked entities, and its gallery with each image's id, label, caption, profile flag, and crop.",
      },
      {
        name: "create_entity",
        access: "write",
        summary: "Create a character, location, organization, or item.",
      },
      {
        name: "update_entity",
        access: "write",
        summary:
          "Change the fields you pass. Renaming can change the slug; the response includes the current one.",
      },
      {
        name: "delete_entity",
        access: "write",
        summary:
          "Delete an entity with its relationships, tag links, and timeline and lore links. Marked destructive.",
      },
      {
        name: "add_org_member",
        access: "write",
        summary: "Add a character to an organization, with an optional role.",
      },
      {
        name: "remove_org_member",
        access: "write",
        summary: "Take a character out of an organization. Marked destructive.",
      },
      {
        name: "get_entity_field_schema",
        access: "read",
        summary:
          "The custom fields defined for characters, locations, or organizations in this world.",
      },
      {
        name: "update_entity_field_schema",
        access: "write",
        summary:
          "Create or replace the custom fields for characters, locations, or organizations.",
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
        name: "add_gallery_image",
        access: "write",
        summary:
          "Add an uploaded image to an entity's gallery with an optional label, caption, profile flag, and crop.",
      },
      {
        name: "update_gallery_image",
        access: "write",
        summary:
          "Change a gallery image's label, caption, or crop, or make it the profile image.",
      },
      {
        name: "reorder_gallery",
        access: "write",
        summary: "Put an entity's gallery in a new order.",
      },
      {
        name: "remove_gallery_image",
        access: "write",
        summary:
          "Take an image out of a gallery. The first remaining image becomes the profile image if needed. Marked destructive.",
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
        summary: "Custom item types and their field schemas.",
      },
      {
        name: "get_built_in_types",
        access: "read",
        summary:
          "The built-in character, location, and organization types with the icon colour chosen for each.",
      },
      {
        name: "create_entity_type",
        access: "write",
        summary:
          "Define a new custom type, such as weapons or starships, optionally with typed fields grouped into sections.",
      },
      {
        name: "update_entity_type",
        access: "write",
        summary:
          "Rename a custom type or change its description, icon, colour, or fields.",
      },
      {
        name: "update_built_in_type_color",
        access: "write",
        summary:
          "Choose the icon colour of a built-in type, or restore its default look.",
      },
      {
        name: "get_entity_type_deletion_impact",
        access: "read",
        summary:
          "How much would be removed if a type were deleted along with its entities.",
      },
      {
        name: "delete_entity_type",
        access: "write",
        summary:
          "Delete a custom type, moving its entities to another type or deleting them. Refused unless the client says which.",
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
          "Relationships in the world, optionally only those touching one entity.",
      },
      {
        name: "create_relationship",
        access: "write",
        summary:
          "Connect two entities with a labelled relationship, one-way or two-way.",
      },
      {
        name: "update_relationship",
        access: "write",
        summary: "Change a relationship's label, description, or direction.",
      },
      {
        name: "delete_relationship",
        access: "write",
        summary:
          "Remove a relationship; the entities are untouched. Marked destructive.",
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
        name: "list_eras",
        access: "read",
        summary: "The world's named periods with their start and end.",
      },
      {
        name: "create_timeline_event",
        access: "write",
        summary: "Add an event to the timeline.",
      },
      {
        name: "update_timeline_event",
        access: "write",
        summary: "Change the fields you pass on an event.",
      },
      {
        name: "delete_timeline_event",
        access: "write",
        summary:
          "Delete an event. Linked scenes and plot points are kept but unlinked. Marked destructive.",
      },
      {
        name: "create_era",
        access: "write",
        summary: "Add a named period.",
      },
      {
        name: "update_era",
        access: "write",
        summary:
          "Change an era's name, description, colour, bounds, or order. Its events stay where they are.",
      },
      {
        name: "shift_era",
        access: "write",
        summary:
          "Move an era and every event in it by the same amount, as one undoable change.",
      },
      {
        name: "delete_era",
        access: "write",
        summary:
          "Delete an era. Its events are kept and no longer belong to an era. Marked destructive.",
      },
      {
        name: "update_timeline_config",
        access: "write",
        summary:
          "Set the calendar: standard or custom mode, the start and end, and the label prefix and suffix of custom dates.",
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
        name: "create_lore_category",
        access: "write",
        summary: "Create an empty category at the end of the lore index.",
      },
      {
        name: "create_lore_article",
        access: "write",
        summary:
          "Write a new article, file it in a category or under a parent article, and link the entities it discusses. An unknown category name creates the category.",
      },
      {
        name: "update_lore_article",
        access: "write",
        summary:
          "Change an article, including its category, parent, and infobox. Sending a body replaces the whole text, so clients read it first.",
      },
      {
        name: "update_lore_category",
        access: "write",
        summary: "Rename a category. Its articles move with it.",
      },
      {
        name: "reorder_lore_categories",
        access: "write",
        summary: "Set the order of categories in the lore index.",
      },
      {
        name: "delete_lore_category",
        access: "write",
        summary:
          "Delete a category. Its articles are kept and become uncategorized. Marked destructive.",
      },
      {
        name: "delete_lore_article",
        access: "write",
        summary: "Delete an article. Marked destructive.",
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
        summary: "One plotline with its ordered plot points and their links.",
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
        name: "create_plotline",
        access: "write",
        summary: "Create a plotline, optionally nested under another.",
      },
      {
        name: "update_plotline",
        access: "write",
        summary:
          "Change a plotline's name, description, or thematic statement.",
      },
      {
        name: "delete_plotline",
        access: "write",
        summary:
          "Delete a plotline with its plot points. Subplots become top-level plotlines. Marked destructive.",
      },
      {
        name: "create_plot_point",
        access: "write",
        summary:
          "Add a beat to a plotline, optionally linked to a scene, event, or entity.",
      },
      {
        name: "update_plot_point",
        access: "write",
        summary: "Change the fields you pass on a plot point.",
      },
      {
        name: "delete_plot_point",
        access: "write",
        summary: "Delete a plot point. Marked destructive.",
      },
      {
        name: "create_work",
        access: "write",
        summary: "Create a book, screenplay, campaign, or other work.",
      },
      {
        name: "update_work",
        access: "write",
        summary:
          "Change a work's title, synopsis, or status, or publish its manuscript.",
      },
      {
        name: "delete_work",
        access: "write",
        summary:
          "Delete a work with its chapters and scenes. Marked destructive.",
      },
      {
        name: "create_chapter",
        access: "write",
        summary: "Add a chapter to a work.",
      },
      {
        name: "update_chapter",
        access: "write",
        summary: "Change a chapter's title, number, or notes.",
      },
      {
        name: "delete_chapter",
        access: "write",
        summary: "Delete a chapter with its scenes. Marked destructive.",
      },
      {
        name: "create_scene",
        access: "write",
        summary:
          "Add a scene to a chapter, with optional prose, POV, location, plotline, and event.",
      },
      {
        name: "update_scene",
        access: "write",
        summary:
          "Change a scene's outline or draft status. Sending prose replaces the whole text, so clients read it first.",
      },
      {
        name: "delete_scene",
        access: "write",
        summary: "Delete a scene with its prose. Marked destructive.",
      },
      {
        name: "write_scene_manuscript",
        access: "write",
        summary:
          "Replace a scene's prose or append to it. Each call is one undoable entry in the change history.",
      },
      {
        name: "reorder_chapters",
        access: "write",
        summary:
          "Put a work's chapters in a new order, as one undoable change.",
      },
      {
        name: "reorder_scenes",
        access: "write",
        summary:
          "Set a chapter's scene order, moving in scenes from other chapters of the same work.",
      },
      {
        name: "reorder_plot_points",
        access: "write",
        summary:
          "Put a plotline's plot points in a new order, as one undoable change.",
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
      {
        name: "update_style_guide",
        access: "write",
        summary: "Change only the style guide fields you pass.",
      },
    ],
  },
  {
    id: "history",
    title: "History and batches",
    tools: [
      {
        name: "list_history",
        access: "read",
        summary:
          "Recent changes to the world, newest first: who made each one, when, and what changed. Filters to one record and pages. Only read-write connections see it, because history holds secrets and notes.",
      },
      {
        name: "undo_change",
        access: "write",
        summary:
          "Undo one history entry, as the history page does, with the same rules: a change made to the record afterwards has to be undone first. Undoing a batch undoes all of it.",
      },
      {
        name: "batch",
        access: "write",
        summary:
          "Run up to 100 write tool calls in order as one change. Either all of them are saved or none are, and one undo reverses the whole batch. A later call can use a slug or id that an earlier call returned.",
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
          "The same search as search_project, in the result shape ChatGPT connectors require.",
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
        lede={`The MCP server offers ${total} tools: ${total - writes} that read and ${writes} that write. Read-only connections never see the write tools or the change history.`}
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
        <Ui>Marked destructive</Ui> means the tool carries the MCP destructive
        hint, so clients that honour it ask you before running it.
      </P>
    </>
  );
}
