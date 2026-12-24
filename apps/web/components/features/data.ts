import {
  Bot,
  Clock,
  GitPullRequest,
  Globe,
  Key,
  Map,
  MapPinned,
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
  | "maps"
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
  related: FeatureSlug[];
  /** The feature's guide, for features that have one in the docs. */
  docs?: { label: string; href: string };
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
        body: "Add custom fields to characters, locations, organizations, and your own types: text, long text, number, yes or no, single or multiple choice, date, link, a reference to another entity, dice, pools such as hit points, tables, and values calculated from a formula. Values are checked against their type when you save.",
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
        body: "The Entities page in each world shows every type with how many entities it holds.",
      },
    ],
    related: ["knowledge-graph", "lore", "public-wiki"],
    docs: { label: "Worlds and entities", href: "/docs/worlds" },
  },
  {
    slug: "knowledge-graph",
    aboutAnchor: "knowledge-graph",
    title: "Knowledge graph",
    icon: Network,
    summary: "Relationships as records, drawn as a 3D map with a timeline",
    headline: "Every alliance, rivalry, and blood tie, mapped.",
    lede: "Relationships in Loreum are records of their own, with a label, a direction, and a description, rather than links buried in text. Loreum draws them as a 3D map so you can see who is connected to whom, and when.",
    capabilities: [
      {
        title: "Labelled, directional relationships",
        body: 'Connect any two entities with a label for each side, such as "Master of" and "Apprentice of", or one label both ways, such as "Sworn enemy of", with a description of the bond.',
      },
      {
        title: "A timeline you can scrub",
        body: "Move through the story's years and see which relationships hold at each one, and which characters have died.",
      },
      {
        title: "Focus and connect",
        body: "Focus an entity to see its connections around it, then pick another entity to connect the two.",
      },
      {
        title: "Map or list",
        body: "Switch between the map and a list of every relationship, and edit any relationship from either one.",
      },
      {
        title: "On your public wiki",
        body: "Loreum shows readers of your public wiki the same map and timeline, without secret names or secret status changes.",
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
        body: 'Use standard dates, or switch the world to a numbered calendar with your own start, end, and labels, such as "Year 1182 AR".',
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
    slug: "maps",
    aboutAnchor: "maps",
    title: "Maps and journeys",
    icon: MapPinned,
    summary: "Places pinned on your own maps, with travel over time",
    headline: "See where everyone was at any point in the story.",
    lede: "You can upload a map of your world and pin your locations on it. As you move through the story's time, the map shows the events and scenes at each place, where each character is, and the journeys under way.",
    capabilities: [
      {
        title: "Your own map images",
        body: "Upload a PNG, JPEG, WebP, or GIF image as a map, pin your locations on it, and drag a pin to move it. When a map shows one place, such as a city, that place's pins on other maps open its map.",
      },
      {
        title: "Who was where, and when",
        body: "Move the time slider or press play, and the map shows the events and scenes near that moment and where each character is. You can follow a character to see the path they took, and choose whether to show the dead where they died.",
      },
      {
        title: "Routes between places",
        body: "Draw a route from one pin to another through as many points as you need. When a character travels between those two places, the app draws their path along the route.",
      },
      {
        title: "Journeys",
        body: "Record a group leaving one place on a date and draw the way they take. They arrive on a date, after a length of time, or when an event starts, and you can create the arrival event as you record the journey. As the time changes, the travelers move along the way.",
      },
      {
        title: "Waypoints",
        body: "When a journey ends somewhere new, you can mark the place as a waypoint. Maps draw waypoints as small dots, and lists of places leave them out.",
      },
      {
        title: "Scale and distances",
        body: "Give a map a scale by clicking two points whose distance you know, in any unit. The app then shows how long routes and journeys are, suggests a journey's length from the travelers' pace, and lets you measure along any line.",
      },
      {
        title: "Layers",
        body: "Group pins, routes, and regions into layers that you and your readers can show or hide. Players and your public wiki never receive a secret layer or anything on it.",
      },
      {
        title: "Regions that change",
        body: "Draw a kingdom's borders and change them from any event or date on, so the map shows them as they were at each point in the story. When regions share a border, you can move it in all of them at once.",
      },
      {
        title: "Choose what the map shows",
        body: "Turn routes, journeys, place names, and people's names on or off, or show only the people you pick.",
      },
      {
        title: "Shared and safe to change",
        body: "Maps appear on your public wiki, where readers can move through time without editing. Read-only worlds show their maps without the editing tools, and every change to a map is recorded in the change history, where you can undo it.",
      },
      {
        title: "Readable by AI",
        body: "MCP clients can read your maps and where characters are at a given time, and with write access they can create maps, pin places, and draw routes and regions.",
      },
    ],
    related: ["timeline", "entities", "public-wiki"],
    docs: { label: "Maps and journeys", href: "/docs/maps" },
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
        title: "Plot structures",
        body: "Start a plotline from the Hero's Journey, Save the Cat, the Snowflake Method, or a structure of your own. Each plot point says what it is for, and you can compare where it usually falls in a story with where yours does.",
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
        title: "A guide per world",
        body: "Set point of view and tense, then describe voice, tone, pacing, dialogue, prose style, vocabulary, and any custom rules.",
      },
      {
        title: "Character voice notes",
        body: "Note how each character speaks, so dialogue stays consistent across chapters and writers.",
      },
      {
        title: "Scene overrides",
        body: "Scene style notes handle flashbacks, dreams, and tonal shifts without changing the world's guide.",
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
    lede: "Turn any world into a read-only wiki with one setting. Readers can browse every character, place, relationship, event, lore article, and storyboard, linked to one another the way they are in your world.",
    capabilities: [
      {
        title: "Public, unlisted, or private",
        body: "Public and unlisted worlds can be read by anyone with the link, and private worlds stay yours. Change the setting at any time.",
      },
      {
        title: "Secrets stay secret",
        body: "Each entity's secrets field stays off the wiki, and you can mark whole records secret, so you can share a world with readers without spoiling its twists.",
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
    lede: "Loreum runs a remote MCP server. Connect Claude, Cursor, or any MCP client with one URL per world, approve read or read-and-write access, and your assistant can search, read, and write your world.",
    capabilities: [
      {
        title: "48 tools",
        body: "Tools for reading and writing cover search, entities and custom types, relationships, the timeline and eras, maps, lore, the storyboard, quests and conversations, who knows what, the style guide, comments and notes, and world settings.",
      },
      {
        title: "One URL per world",
        body: "Each world has its own MCP URL, and every credential is bound to that one world, so an assistant connected to one world can never touch another.",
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
        body: "Free keeps 7 days of history, Pro 30 days, and Team 60 days, and every world always keeps its most recent changes, however old. While Loreum is in early access, every account gets Team history.",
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
    lede: "AI apps connect through OAuth and appear in your world's connected apps, where you can disconnect them. Scripts and header-only clients use API keys that each work for one world.",
    capabilities: [
      {
        title: "OAuth 2.1 connections",
        body: "Apps connect with PKCE and rotating refresh tokens, and every token is bound to a single world.",
      },
      {
        title: "Connected apps",
        body: "See every app connected to a world, with its access level, and disconnect it with one click.",
      },
      {
        title: "API keys",
        body: "Generate keys for one world with read-only or read-and-write permissions and an optional expiry, and revoke them at any time.",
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
