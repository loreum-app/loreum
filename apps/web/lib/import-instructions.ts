import type { ImportWorld } from "@/components/imports/upload-form";
import { playedAtTable } from "@/lib/members";

/*
 * Instructions that a person gives to an AI app of their own. Loreum sends
 * nothing to one. The tools they name are in apps/api/src/mcp/tools, and the
 * spreadsheet is made by apps/api/src/imports/import-template.ts.
 */

/** A name that can't end the quotation it stands in, or start a new line. */
const quotable = (name: string) =>
  name
    .replace(/[\s\p{Cc}]+/gu, " ")
    .replace(
      /["\u201c-\u201f\u00ab\u00bb\u2033\u2036\u300c-\u300f\u301d-\u301f\uff02]/g,
      "'",
    )
    .trim();

/**
 * Where to put what a character's own player must not know. Empty for a world
 * that isn't played at a table. `world` is null for a new one.
 */
function ownPlayerRule(
  world: ImportWorld | null,
  secrets: string,
  notes: string,
): string {
  if (world && !playedAtTable(world.kind)) return "";
  return ` ${world ? "A" : "In a tabletop game, a"} player can read ${secrets} of their own character, so put what that player must not know in ${notes}.`;
}

/** For an AI app that is connected to this world. */
export function connectedAppInstructions(world: ImportWorld): string {
  const { name, slug } = world;
  return `Bring my notes into my Loreum world with the slug "${slug}". Its name is "${quotable(name)}". Use the Loreum connector for this world.

BEFORE YOU ADD ANYTHING

1. Read all of my notes first, from start to end. If I haven't given you the notes yet, or you can't open some of them, ask me for them.
2. Call get_project. Check that the world's slug is "${slug}". If it is another world, stop and tell me. If you have no tools that write, such as entities, stop and tell me to connect again with read and write access.
3. Call get_entity_types for the world's own types and their fields. Call get_entity_field_schema for the fields of characters, locations, and organizations.
4. Look up the names in my notes with search_project. Find out which records are in the world already, so that you don't add them again.
5. Show me a plan. List the records by type, the relationships, the timeline events, the quests, and the lore articles. Say which records are in the world already and what you would add to them. List what should be hidden, and everything that is unclear.
6. Wait for my OK. Don't change anything in the world before I give it.

ADD THINGS IN THIS ORDER

1. Records, with the entities tool: characters, locations, organizations, and the world's own types.
2. Relationships between them, with the relationships tool.
3. Timeline events, with the timeline tool. Follow the date guide that get_project returns in timeline.dateGuide. Every event needs a date. Leave out the events that my notes give no date for. Don't make one up.
4. Quests, with the quests tool, if you have it.
5. Lore articles, with the lore tool.

Work in batches. Put changes of the same type in one call, with at most 100 changes in a call. Loreum saves each call as one entry in the world's history, so I can undo one batch at a time. Check the result of each call before you go on.

RULES

- Use only what my notes say. Never invent anything. If the notes don't say something, leave it out.
- Keep my own words where you can.
- When a text mentions another record, link to it by its exact name in double square brackets, such as [[Mara Voss]].
- Don't replace or delete what is in the world already unless I agreed to it in the plan.
- Hide what my notes call secret. Set secret to true on a record, a relationship, or an event that is secret as a whole. Put a secret about an open record in its secrets field. Notes that are only for me go in its notes field.${ownPlayerRule(world, "the secrets field", "its notes field")} Lore articles and events have neither field, so put those texts in a secret section there, with sections.
- Quests start hidden from players. Leave them hidden.
- If you aren't sure whether something is secret, ask me. Don't add it as open.

WHEN YOU ARE DONE

Give me a list of what you added, by type. Then list the events you left out because they have no date. Then list what else you left out, and why.`;
}

/**
 * For any AI chat that can read files and make a spreadsheet. `world` is null
 * for a new one.
 */
export function spreadsheetInstructions(world: ImportWorld | null): string {
  return `Put my notes into the blank Loreum spreadsheet. I will give you the spreadsheet and my notes. If one of them is missing, or you can't open it, ask me for it.

Start with the sheet called Instructions. It explains every heading. Then read all of my notes before you fill anything in.

HOW TO FILL IT IN

- Give each record its own row, on the sheet for its type. For example, a person goes on Characters and a city goes on Locations.
- Give each record one row only, even if my notes mention it many times.
- Keep the names of the sheets and all headings exactly as they are. Don't add, move, or rename columns.
- Put commas between tags, and between other names.
- Write yes in the Secret column to hide a whole record from readers and players.
- Put text that is only for me as the author in the Notes column. Put secrets about a record in the Secret notes column.${ownPlayerRule(world, "the Secret notes", "the Notes column")}
- If you aren't sure whether something is secret, treat it as secret and tell me.
- When a text mentions another record, write its exact name in double square brackets, such as [[Mara Voss]].

RULES

- Use only what my notes say. Never invent anything.
- Leave a cell empty when you aren't sure what belongs in it.
- Keep my own words where you can.
- The spreadsheet has no place for relationships, timeline events, or maps. Don't add sheets for them.

WHEN YOU ARE DONE

Give me the filled spreadsheet back as an .xlsx file. Then list what you left out, what you weren't sure about, and what you marked as secret.`;
}
