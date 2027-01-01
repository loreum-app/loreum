export interface DocPage {
  title: string;
  href: string;
  /** One line, used by the sidebar filter and the overview cards. */
  summary: string;
}

export interface DocSection {
  title: string;
  pages: DocPage[];
}

/** Single source of truth for the sidebar, the filter, and prev/next links. */
export const docSections: DocSection[] = [
  {
    title: "Getting started",
    pages: [
      {
        title: "Overview",
        href: "/docs",
        summary: "What Loreum is and how to start a world.",
      },
    ],
  },
  {
    title: "Building your world",
    pages: [
      {
        title: "Worlds & entities",
        href: "/docs/worlds",
        summary:
          "Worlds, templates, characters, locations, organizations, custom types, and custom fields.",
      },
      {
        title: "Sheets and formulas",
        href: "/docs/sheets",
        summary:
          "Design a type's fields and sheet, with dice, pools, tables, and calculated values.",
      },
      {
        title: "Relationships",
        href: "/docs/relationships",
        summary: "Labelled links between entities and the 3D relationship map.",
      },
      {
        title: "Timeline",
        href: "/docs/timeline",
        summary: "Events, eras, significance, and custom calendars.",
      },
      {
        title: "Maps and journeys",
        href: "/docs/maps",
        summary:
          "Your own maps with pinned places, routes, journeys, and who was where over time.",
      },
      {
        title: "Lore",
        href: "/docs/lore",
        summary: "Articles, categories, tags, nesting, and linked entities.",
      },
      {
        title: "Storyboard",
        href: "/docs/storyboard",
        summary: "Plotlines, plot points, works, chapters, and scenes.",
      },
      {
        title: "Style guide",
        href: "/docs/style-guide",
        summary: "Voice, tone, POV, tense, and per-character voice notes.",
      },
      {
        title: "Import",
        href: "/docs/import",
        summary:
          "Bring in spreadsheets, Markdown notes, and World Anvil exports.",
      },
    ],
  },
  {
    title: "Sharing & safety",
    pages: [
      {
        title: "Members and players",
        href: "/docs/members",
        summary:
          "Invite players and readers, keep secrets, and leave comments and notes.",
      },
      {
        title: "Writing together",
        href: "/docs/writing-together",
        summary:
          "One text for you and your co-authors at the same time, saved while you write.",
      },
      {
        title: "Public wiki",
        href: "/docs/public-wiki",
        summary: "Private, public, and unlisted worlds and what readers see.",
      },
      {
        title: "Change history",
        href: "/docs/change-history",
        summary: "Every change recorded, with a preview before each undo.",
      },
      {
        title: "Exporting your world",
        href: "/docs/export",
        summary:
          "Download a backup, readable files, or data for Unreal Engine, Unity, and Godot.",
      },
      {
        title: "Voice scripts and translations",
        href: "/docs/voice-and-translation",
        summary:
          "Spreadsheets for recording voices and for translation, and translations back in.",
      },
    ],
  },
  {
    title: "AI & integrations",
    pages: [
      {
        title: "Connect AI with MCP",
        href: "/docs/mcp",
        summary: "One URL per world for Claude, ChatGPT, Cursor, and more.",
      },
      {
        title: "MCP tool reference",
        href: "/docs/mcp/tools",
        summary: "Every read and write tool the MCP server offers.",
      },
      {
        title: "API keys",
        href: "/docs/api-keys",
        summary: "Keys for one world, for scripts and header-only clients.",
      },
    ],
  },
];

export const docPages: DocPage[] = docSections.flatMap((s) => s.pages);

export function neighbours(href: string): {
  prev: DocPage | null;
  next: DocPage | null;
} {
  const i = docPages.findIndex((p) => p.href === href);
  if (i === -1) return { prev: null, next: null };
  return { prev: docPages[i - 1] ?? null, next: docPages[i + 1] ?? null };
}
