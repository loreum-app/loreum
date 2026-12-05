# Relationship model: two-sided labels, periods, and memberships (0.9.0)

## Why

The relationship map is unreadable, and the data under it is too thin to fix that. A relationship has one label, so "Anakin Father Luke" reads correctly only from Anakin's side. Relationships are timeless, so the map can't show how a story's connections change. Organization membership is stored twice: once in the organization's member list, and again as free-text relationships ("Leia Leader Rebel Alliance"). Nothing keeps the two in sync.

0.9.0 fixes the model. 0.10.0 builds the relationship galaxy on it: a 3D map with a focus view and a timeline slider, which the user prototyped and approved, plus a simpler 2D version.

## Goals

- Each relationship reads correctly from both sides: "Father of" from Anakin's side, "Son of" from Luke's.
- A relationship can start and end at timeline events or dates, so readers and the map can see what was true at any point in the story.
- Organization membership is a kind of relationship, so it gets both labels, periods, history, undo, MCP, and the map for free.
- Wiki entries show a simple chart of when each relationship held.

## Non-goals

- The galaxy map and the 2D map. Both come in 0.10.0. The current graph stays as it is until then, apart from showing the label for each side.
- Organization hierarchy (`parentOrgId`). It stays as it is.
- Ages at a relationship's start ("Anakin was 22 when Luke was born"). That's a later, small addition built on birth statuses.
- Automatic gendered labels. The app suggests label pairs, but the author always picks the words.

## Anti-goals

- Two records for one relationship. One record per relationship, always, so edits, deletes, undo, and history can't drift apart.
- Any existing relationship changing meaning, or disappearing, during the migration.

## Approaches considered

- **A. One release with the model, the map, and the chart.** Too large to review in one go, and the map would be built on an unproven model.
- **B. The model in 0.9.0, the map in 0.10.0. (Chosen.)** Each release is useful on its own. Real Star Wars periods can be entered between the two, so the map launches on true data.
- **C. The map first, on today's data.** It would have no periods to drive the timeline, its labels would read backwards from one side, and parts would be rebuilt later.

## Design

### Two-sided labels

- `label` stays as the source side's label. A new `targetLabel` holds the target side's label.
- `targetLabel` is optional. Existing one-way relationships migrate with it empty, so no relationship changes meaning. While it's empty, the target side shows the relationship as it does today ("Anakin Skywalker: Father", with the direction shown). The workspace marks these relationships and prompts the author to add the other side. Create and update don't require it.
- A symmetric relationship ("Married to") has the same text on both sides. This replaces `bidirectional`. API responses keep `bidirectional` for one release as a derived, read-only field (true when both labels match, ignoring case) and mark it deprecated. Writes that send `bidirectional: true` without a `targetLabel` set `targetLabel` to the label.
- Every surface shows the label from the viewer's side: the entity page relationship section, the wiki entry, the relationships list, the current graph's hover label, MCP `get_entity`, and search snippets that show relationships.
- When an author types a source label, the editor offers common pairs as suggestions: Father of / Son of, Daughter of, or Child of; Mother of / the same three; Master of / Apprentice of; Mentor of / Mentored by; Leader of / Led by; Member of / Has member; Ruler of / Ruled by; Married to / Married to; Sibling of / Sibling of. The author can always type anything.

### Periods

- A relationship gets an optional start and end. Each is an event (`eventId`), or a date (`date`, or `dateValue` in custom calendars), or open. This is the same shape and the same rules as other-name periods. Reuse that code (`entity-names.ts` bounds, the date guide, and the 0.7.1 detached-event markers) and don't write a second implementation.
- When a start or end event is deleted, the relationship keeps the event's date, is marked `needsEvent`, and records which event it lost. Undoing the delete relinks it. These are the 0.7.1 rules.
- A relationship with no start and no end holds for the whole story. All existing relationships migrate that way.
- "Holds at time T" means: start is open or at or before T, and end is open or at or after T. The API exposes the resolved positions (numeric) so the wiki chart and the 0.10.0 map don't each re-derive them.

### Membership as a relationship

- Relationships get a `kind`: `general` (default) or `membership`. A membership runs from a character to an organization.
- A character can have more than one membership in the same organization, for example leaving and rejoining. Two memberships between the same pair may not overlap in time.
- An organization's member list shows all its memberships with their periods. 0.9.0 adds no time selector to pages. A membership with a closed end is listed as former. "Current" isn't used, because a story has no present moment; the 0.10.0 map's slider is where "at this point in the story" lives.
- The migration turns each `OrgMember` row into a membership relationship: source label "Member of", target label "Has member". If the row had a role, it becomes the source label as typed. If that doesn't read as a phrase ("Leader" instead of "Leader of"), the workspace flags it for the author to edit, and the migration doesn't try to fix the grammar. The `OrgMember` table is dropped once its rows are copied, in the same migration.
- Duplicates (a general relationship and a membership between the same character and organization) are not merged automatically. Merging is a content decision. For Star Wars, Claude merges them through MCP after the deploy.
- MCP: `entities.add_members` creates a membership relationship, and refuses only when it would overlap an existing membership of the same pair. `delete` kind `org_member` keeps its inputs (organization and character). When the pair has more than one membership, it refuses with an error listing their relationship ids, and the client deletes by `relationship` id instead. `relationships.create` and `relationships.update` accept `kind`, `targetLabel`, `start`, and `end`.

### Wiki chart

- On a wiki entry, below the relationships list, a chart has one row per relationship that has a period. Each bar spans the start to the end on the world's timeline, and open ends run to the chart's edge. Each row is labeled from this entry's side ("Son of Anakin Skywalker").
- Axis labels use the world's calendar, including the 0.8.1 year-0 setting.
- Relationships without a period aren't in the chart; they're listed as "Throughout the story".
- Plain SVG rendered on the server, with no chart library and no interactivity beyond links.

### Editing (workspace)

- The create and edit relationship dialogs get the second label (with suggestions), a membership toggle when one side is an organization and the other a character, and start and end pickers. Reuse the other-names period picker.
- The relationships list page shows both labels and the period.
- Unsaved-changes guards and drafts work as they do in the other editors.

### History, undo, API, MCP, docs

- Relationship snapshots include the new fields. Undo restores them.
- A membership change is recorded under the relationship (target model Relationship), like any other relationship change, not as an edit of the organization.
- The migration writes no new history entries. It rewrites the existing stored snapshots that contain organization member rows into the equivalent membership relationships, so undoing an entry recorded before the upgrade still works.
- Relationships have no secret flag, and 0.9.0 doesn't add one. Secret relationships are out of scope.
- The REST DTOs, `@loreum/types`, MCP schemas and descriptions, API_REFERENCE, the web docs pages for relationships and MCP, and the CHANGELOG are all updated. DEPLOYMENT gets an upgrade note covering the migration and the dropped table.

## Left to the builder

- Column names, indexes, and how the resolved period positions are computed and cached.
- The exact component structure of the dialogs and the chart.
- How the "flag a role that isn't a phrase" check works. A simple heuristic is fine, for example a label that is one word with no preposition.
- Test layout, following the repo's standards: full-output assertions, `*_test` databases only.
