import {
  Bot,
  Clock,
  GitPullRequest,
  Globe,
  Key,
  Map,
  Network,
  PenTool,
  ScrollText,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * The shipped features, one page each under /features/[slug]. Claims here are
 * checked against apps/api and apps/web; keep them to what is shipped.
 */

export type FeatureSlug =
  | "entities"
  | "knowledge-graph"
  | "timeline"
  | "lore"
  | "storyboard"
  | "style-guide"
  | "public-wiki"
  | "mcp"
  | "change-history"
  | "connections";

export interface Feature {
  slug: FeatureSlug;
  /** Anchor the feature used on the old single About page. */
  aboutAnchor: string;
  title: string;
  icon: LucideIcon;
  /** One line for the index and the menus. */
  summary: string;
  headline: string;
  lede: string;
  capabilities: { title: string; body: string }[];
  howItWorks?: string[];
  related: FeatureSlug[];
  docs: { label: string; href: string };
}

export const features: Feature[] = [
  {
    slug: "entities",
    aboutAnchor: "entities",
    title: "Entities and custom types",
    icon: Users,
    summary: "Characters, locations, organizations, and types you define",
    headline: "Every person, place, and faction, as a record of its own.",
    lede: "Entities are the building blocks of a Loreum world. Characters, locations, and organizations come with the fields you would expect, and you can add your own fields to each of them or create entirely new types such as spells, ships, or species.",
    capabilities: [
      {
        title: "Built-in types with real fields",
        body: "Characters carry status, species, age, role, and voice notes. Locations carry region and condition. Organizations carry ideology, territory, status, a parent organization, and members with roles.",
      },
      {
        title: "Your own fields",
        body: "Add custom fields to characters, locations, and organizations: text, long text, number, yes or no, single or multiple choice, date, link, or a reference to another entity. Values are checked against their type when you save.",
      },
      {
        title: "Your own types",
        body: "Create a type for anything your world needs, with its own name, description, icon, colour, and fields. Rename, recolour, or delete it later, and choose what happens to its entities first.",
      },
      {
        title: "Story-ready text fields",
        body: "Every entity has a summary, description, backstory, notes, and tags, plus a secrets field that never appears on your public wiki.",
      },
      {
        title: "Names that stay unique",
        body: "Entity names are unique within a type, so search and links always point at one record.",
      },
      {
        title: "One overview",
        body: "The Entities page in each project shows every type with how many entities it holds.",
      },
    ],
    howItWorks: [
      "Create a project and add characters, locations, and organizations from the sidebar.",
      "Open Custom Fields on any built-in type to define the extra fields your world needs.",
      "Add a custom type from the sidebar when something doesn't fit the built-in kinds.",
    ],
    related: ["knowledge-graph", "lore", "public-wiki"],
    docs: { label: "Worlds and entities", href: "/docs/worlds" },
  },
  {
    slug: "knowledge-graph",
    aboutAnchor: "knowledge-graph",
    title: "Knowledge graph",
    icon: Network,
    summary: "Relationships as records, drawn as a graph you can arrange",
    headline: "Every alliance, rivalry, and blood tie, mapped.",
    lede: "Relationships in Loreum are records of their own, with a label, a direction, and a description, rather than links buried in text. The graph view lays them out so you can see who is connected to whom.",
    capabilities: [
      {
        title: "Labelled, directional relationships",
        body: 'Connect any two entities with a label such as "apprentice of" or "sworn enemies", one way or both ways, with a description of the bond.',
      },
      {
        title: "Drag to connect",
        body: "Drag from one entity to another on the graph to create a relationship between them.",
      },
      {
        title: "Layouts that stay put",
        body: "Arrange the graph the way you think about your world, and the layout is saved with the project.",
      },
      {
        title: "Graph or list",
        body: "Switch between the graph and a list view of every relationship, and click any relationship to edit it.",
      },
      {
        title: "Light and dark",
        body: "The graph follows your theme, so edges and labels stay readable either way.",
      },
    ],
    related: ["entities", "timeline", "public-wiki"],
    docs: { label: "Relationships", href: "/docs/relationships" },
  },
  {
    slug: "timeline",
    aboutAnchor: "timeline",
    title: "Timeline",
    icon: Clock,
    summary: "Events and eras on a Gantt chart you can drag",
    headline: "Centuries of history on one line you can drag.",
    lede: "Events sit on a Gantt-style timeline grouped into eras. You can move and resize them directly, link the characters and places involved, and use a numbered calendar when your world doesn't count years the way ours does.",
    capabilities: [
      {
        title: "Eras with colour",
        body: "Group events into eras, each with its own colour, so every event has its historical context.",
      },
      {
        title: "Drag to move or resize",
        body: "Change when an event happens, or how long it lasts, by dragging it on the chart.",
      },
      {
        title: "Custom calendars",
        body: 'Use standard dates, or switch the project to a numbered calendar with your own start, end, and labels, such as "Year 1182 AR".',
      },
      {
        title: "Who and where",
        body: "Link the entities involved in each event, and give each event a significance from minor to critical.",
      },
      {
        title: "Linked from the story",
        body: "Scenes and plot points can point at the timeline event they happen during.",
      },
    ],
    related: ["storyboard", "entities", "knowledge-graph"],
    docs: { label: "Timeline", href: "/docs/timeline" },
  },
  {
    slug: "lore",
    aboutAnchor: "lore",
    title: "Lore wiki",
    icon: ScrollText,
    summary: "Your world bible, nested by topic and linked to entities",
    headline: "The history, religions, and rules of your world, written down.",
    lede: "Lore articles hold everything that isn't a single character or place: histories, belief systems, institutions, and laws of nature. They nest by topic and link to the entities they mention.",
    capabilities: [
      {
        title: "Articles in Markdown",
        body: "Write articles with headings, lists, and emphasis, organised by category and tags.",
      },
      {
        title: "Nested topics",
        body: "Give an article a parent to build a hierarchy, such as a history with a sub-article for each age. Loreum stops you from creating a loop.",
      },
      {
        title: "Connected to entities",
        body: "Link the entities an article is about, so a page about a war leads to the people who fought it, and their pages lead back.",
      },
      {
        title: "Shared with readers",
        body: "Lore appears on your public wiki, grouped by category, when you publish your world.",
      },
    ],
    related: ["entities", "public-wiki", "style-guide"],
    docs: { label: "Lore", href: "/docs/lore" },
  },
  {
    slug: "storyboard",
    aboutAnchor: "storyboard",
    title: "Storyboard",
    icon: Map,
    summary: "Plotlines, works, chapters, and scenes tied to your world",
    headline: "From the first plot thread to the last scene.",
    lede: "The storyboard holds your narrative structure next to your world data. Plotlines hold the beats of each arc; works, chapters, and scenes hold the telling.",
    capabilities: [
      {
        title: "Plotlines and plot points",
        body: "Give each plotline a thematic statement and ordered plot points, each with the entities involved, a location, and an optional scene or timeline event.",
      },
      {
        title: "Works, chapters, and scenes",
        body: "Organise books, seasons, or campaigns as works with chapters and scenes, in release or chronological order, each with a status from concept to complete.",
      },
      {
        title: "Scenes that know their world",
        body: "Each scene records its point-of-view character, its cast, its location, its plotline, and its moment on the timeline.",
      },
      {
        title: "Style notes per scene",
        body: "Mark a scene as a flashback, a dream, or a tonal shift, so anyone writing it, including an AI, follows the right rules.",
      },
    ],
    related: ["timeline", "style-guide", "mcp"],
    docs: { label: "Storyboard", href: "/docs/storyboard" },
  },
  {
    slug: "style-guide",
    aboutAnchor: "style-guide",
    title: "Style guide",
    icon: PenTool,
    summary: "Voice, tone, POV, and dialogue rules in one place",
    headline: "Write it once, and every scene sounds like you.",
    lede: "The style guide records how your world is written: point of view, tense, voice, tone, pacing, and dialogue rules. Scenes can override it and characters keep their own voice notes.",
    capabilities: [
      {
        title: "A guide per project",
        body: "Set point of view and tense, then describe voice, tone, pacing, dialogue, prose style, vocabulary, and any custom rules.",
      },
      {
        title: "Character voice notes",
        body: "Note how each character speaks, so dialogue stays consistent across chapters and writers.",
      },
      {
        title: "Scene overrides",
        body: "Scene style notes handle flashbacks, dreams, and tonal shifts without changing the project's guide.",
      },
      {
        title: "Readable by AI",
        body: "MCP clients can read the guide, and update it with write access, so an assistant writes in your voice.",
      },
    ],
    related: ["storyboard", "mcp", "entities"],
    docs: { label: "Style guide", href: "/docs/style-guide" },
  },
  {
    slug: "public-wiki",
    aboutAnchor: "public-wiki",
    title: "Public wiki",
    icon: Globe,
    summary: "Publish your world as a read-only wiki",
    headline: "Publish your world for readers and players.",
    lede: "Turn any project into a read-only wiki with one setting. Readers can browse every character, place, relationship, event, lore article, and storyboard, linked to one another the way they are in your project.",
    capabilities: [
      {
        title: "Public, unlisted, or private",
        body: "Public and unlisted worlds can be read by anyone with the link, and private worlds stay yours. Change the setting at any time.",
      },
      {
        title: "Secrets stay secret",
        body: "Each entity's secrets field never leaves your workspace, so you can share a world with players without spoiling its twists.",
      },
      {
        title: "Everything linked",
        body: "Entities, relationships, the timeline, lore, and the storyboard are all browsable, with links between them intact.",
      },
      {
        title: "Free on every plan",
        body: "Publishing a world costs nothing.",
      },
    ],
    related: ["lore", "entities", "knowledge-graph"],
    docs: { label: "Public wiki", href: "/docs/public-wiki" },
  },
  {
    slug: "mcp",
    aboutAnchor: "mcp",
    title: "AI and MCP",
    icon: Bot,
    summary: "Connect Claude, Cursor, or any MCP client to your world",
    headline: "An assistant that has read your whole world.",
    lede: "Loreum runs a remote MCP server. Connect Claude, Cursor, or any MCP client with one URL per project, approve read or read-and-write access, and your assistant can search, read, and write your world.",
    capabilities: [
      {
        title: "47 tools",
        body: "21 tools for reading and 26 for writing cover search, entities and custom types, relationships, the timeline and eras, lore, the storyboard, the style guide, and project settings.",
      },
      {
        title: "One URL per world",
        body: "Each project has its own MCP URL, and every credential is bound to that one world, so an assistant connected to one world can never touch another.",
      },
      {
        title: "Read only or read and write",
        body: "Choose the access level when you connect. Destructive tools are marked so your client can ask before deleting.",
      },
      {
        title: "Every change recorded",
        body: "Everything an assistant writes appears in your change history with the app that made it, and you can undo it.",
      },
      {
        title: "Bring your own AI",
        body: "MCP access is free on every plan. You use your own AI account and its tokens.",
      },
    ],
    howItWorks: [
      "Copy your project's MCP URL from its settings.",
      "Add it as a connector in Claude, Cursor, or another MCP client.",
      "Sign in with your Loreum account and approve read or read-and-write access.",
    ],
    related: ["change-history", "connections", "style-guide"],
    docs: { label: "Connect AI with MCP", href: "/docs/mcp" },
  },
  {
    slug: "change-history",
    aboutAnchor: "change-history",
    title: "Change history and undo",
    icon: GitPullRequest,
    summary: "Every edit recorded, and any change undoable",
    headline: "Every change recorded, and any one of them undoable.",
    lede: "Every change to your world, whether you made it or an AI did, is recorded with who made it and when. Undo restores what the change replaced, after showing you what will come back.",
    capabilities: [
      {
        title: "A complete record",
        body: "Changes from the app, MCP, and the REST API are recorded with the person or app that made them, and the history can be filtered by operation and record type.",
      },
      {
        title: "Undo that restores",
        body: "Undoing a change restores the data in one step: an edit is reverted, a deletion brings the record back with its links, and a creation is removed.",
      },
      {
        title: "Safe when things moved on",
        body: "If something changed after the entry you're undoing, Loreum refuses with a clear message instead of overwriting newer work, and two clicks never undo twice.",
      },
      {
        title: "Undos are recorded too",
        body: "An undo is a new entry in the history, so nothing is ever erased from the record.",
      },
      {
        title: "History on every record",
        body: "Entity, lore, and scene pages show their own history, so you can undo from where you are.",
      },
      {
        title: "Retention by plan",
        body: "Projects keep their latest 500, 5,000, or 50,000 entries depending on plan. While Loreum is in early access, every account keeps the largest.",
      },
    ],
    related: ["mcp", "entities", "connections"],
    docs: { label: "Change history", href: "/docs/change-history" },
  },
  {
    slug: "connections",
    aboutAnchor: "api-keys",
    title: "Connections and API keys",
    icon: Key,
    summary: "OAuth connections for apps, keys for scripts",
    headline: "Let apps in on your terms, and take access back any time.",
    lede: "AI apps connect through OAuth and appear in your project's connected apps, where you can disconnect them. Scripts and header-only clients use project-scoped API keys.",
    capabilities: [
      {
        title: "OAuth 2.1 connections",
        body: "Apps connect with PKCE and rotating refresh tokens, and every token is bound to a single world.",
      },
      {
        title: "Connected apps",
        body: "See every app connected to a project, with its access level, and disconnect it with one click.",
      },
      {
        title: "API keys",
        body: "Generate project-scoped keys with read-only or read-and-write permissions and an optional expiry, and revoke them at any time.",
      },
      {
        title: "Rate limited",
        body: "Requests are rate limited per credential, so one runaway script can't affect the rest of your world.",
      },
    ],
    related: ["mcp", "change-history", "public-wiki"],
    docs: { label: "API keys", href: "/docs/api-keys" },
  },
];

export function featureBySlug(slug: string): Feature | undefined {
  return features.find((feature) => feature.slug === slug);
}
