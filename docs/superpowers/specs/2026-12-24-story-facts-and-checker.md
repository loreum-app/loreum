# Story facts and the story checker

## Scope

- **Story facts.** A fact that a quest or conversation checks or changes is a record with an id that never changes, a name, a description, a type, and a starting value.
- **Story checker.** A list of problems in a world's quests and conversations, made on request.

Out of scope: what a character or player knows (see `2026-12-23-knowledge-and-secret-sections.md`), facts that change on the timeline, conditions joined with "or", and reading a game's saved state.

## Data

| Table             | Holds                                                     |
| ----------------- | --------------------------------------------------------- |
| `story_facts`     | One row per fact of a world                               |
| `story_fact_uses` | One row per condition or outcome of a card, path, or line |

- `story_facts.type` is `BOOLEAN`, `NUMBER`, or `TEXT`. A fact keeps its type, so an undo can never put a number condition back on a text fact.
- Names are unique in a world, ignoring case (`nameKey`). A new name can't end with `: no`, which says in words that a yes/no fact doesn't hold.
- `formerNameKeys` holds the names a fact had before, and those of the facts merged into it. Words written before a rename or a merge are read with them.
- `saidNo` tells whether a condition or outcome ever said that a yes/no fact is no. Only the reading of the previous release's words uses it.
- `exportKey` holds the words that the fact's id in the game data export is made from. It is the fact's first name, so ids exported before facts were records stay the same, and a rename doesn't change them. When another fact of the world already has that key, a short code follows it.
- `mergedExportKeys` holds the export keys of the facts merged into this one, so a game can find what replaced an id it saved.
- A use belongs to exactly one card, path, or line, and to a fact of the same world. The database refuses to delete a fact that is in use.
- Values are stored as text: `true` and `false`, a number with at most 3 decimals, or the text itself.

### Operators

| Type   | Conditions                                                      | Outcomes           |
| ------ | --------------------------------------------------------------- | ------------------ |
| Yes/no | is yes, is no                                                   | becomes yes, or no |
| Number | is, is not, is at least, is at most, is more than, is less than | set, add, subtract |
| Text   | is, is not                                                      | set                |

All conditions of an option or line must hold. Outcomes apply in order.

A fact that nothing in the world changes is decided by the game, as "Persuasion 14 or higher" is, whatever its starting value. An option with such a condition stays open in Try it, with the condition as a note. When the condition settles which line comes next, Try it asks the person whether it holds.

A list has at most one new value and one addition or subtraction for each fact. A new value replaces what the list did to the fact before it, and additions are put together.

### Conditions in words

`onlyIf` and `makesTrue` stay in the API and the database as the conditions in words, such as `Approval is at least 5`. A client that sends words instead of `conditions` and `outcomes` gets the fact those words name, and a yes/no fact is made when there is none. `packages/references/src/story-facts.ts` writes and reads the words, and the database function `story_facts_read_phrase` reads them the same way, except as "Migration" says.

Words always mean one thing in a world. A name is refused when the conditions or outcomes of one fact could have the words of another's: a yes/no fact can't be called "Approval is at least 5" beside a number called "Approval", nor the other way around. Creating, renaming, making facts from words, and undoing all check this (`readsAs`), one transaction per world at a time. For the previous release's sake a phrase is also at most 200 characters, with the fact's name and value, and a list can't have two that are equal ignoring case.

MCP clients can name a fact by its id, in `conditions` and `outcomes`, or use words.

## Changes to facts

- **Rename.** The fact's id stays. The words stored on cards, paths, and lines are written again.
- **Merge.** Both facts must have the same type. Every use of the merged fact moves to the kept one, conditions that become identical are left once, and the merged fact is deleted. It is one operation in the history: the kept fact, each quest and conversation, then the deleted fact. Undoing any one of its entries undoes all of it.
- **Delete.** Refused while the fact is in use, with the places that use it.
- `StoryFact` is a ledger model. Uses are part of the quest or conversation that holds them. A fact made by typing a new name into a condition is an entry of its own, so undoing the quest's change is never blocked by another quest that uses the fact since.

## Who sees what

Facts follow conversations: authors and read-only members with full access read them, and nobody else learns that one exists. Routes answer a player with 403, as the conversation routes do. Facts aren't in search, backlinks, or the public wiki.

## Migration

1. **Expand.** `story_facts`, `story_fact_uses`, a function that reads words into uses, and a trigger on `quest_nodes`, `quest_paths`, and `conversation_lines`. The trigger runs only for connections that don't set `loreum.story_facts`, which this release sets on every connection. When the previous release saves a condition, the trigger makes the uses, and a fact if needed, in the same transaction.
2. **Migrate.** A procedure goes through the three tables in batches of 500 rows, each committed on its own, and skips rows that already have uses. It can be run again at any time. This release writes uses and words, and reads only uses.
3. **Contract, in a later release.** Drop the triggers, functions, `onlyIf`, and `makesTrue`.

A world's backup sends `storyFacts` and `storyFactUses` whole, and an incremental one also sends the quests and conversations that use a renamed fact, because their words changed.

The previous release shows a number condition as a phrase. When it saves, deletes, or restores one, the trigger reads the phrase back into the same condition.

Two rules for that release's words differ from this release's:

- To the previous release `Met: no` is a phrase like any other. The database reads it as "Met is no" only once a condition or outcome has said that about "Met" in this release, which `saidNo` keeps. Otherwise it is a yes/no fact of its own, with its own exported id, in whatever order the phrases are read. While a fact called "Met: no" exists, this release refuses to say that "Met" is no, and asks for that fact to be renamed.
- Words of an outcome on a number, used as a condition, or the reverse, would make a fact that reads like another. Its name gets " (yes or no)" at the end.

A phrase that a card, path, or line already had keeps its meaning when the list changes.

The previous release would mark a change to a fact as undone and leave the fact as it is, so the database refuses its undo entries for facts. It refuses them for every part of a merge too, because the previous release would undo the merge in one quest and leave the others.

An entry that the previous release recorded holds words and no uses. Undoing it finds the facts by the names they had at the time of the entry, which their own history tells, or by the first name of a fact that the upgrade made. A merged fact stands for the one that was kept. When the fact was deleted, the undo is refused and asks for the deletion to be undone first. Words that never had a fact make one, unless its name would give existing conditions a second meaning.

**Locks.** Saves, renames, merges, deletions, and undos take their locks in one order: quests and conversations, facts, the world's fact names, and then rows. A rename locks everything that uses the fact, because it writes the new name there.

## Checker

`packages/references/src/story-check.ts` is a pure module. Which line or card can come next is decided by functions of `quest-play.ts` that Try it uses too, and a test plays random stories and compares.

It works out what could ever happen, and leans towards "possible" so that a reported problem is real:

1. Every quest can be started, and every conversation can be opened.
2. A fact could have its starting value and any value that a reachable outcome sets. Once a reachable outcome adds to a number, it could be anything from its lowest value up, and the same downwards for subtracting. The order in which quests are played is not assumed.
3. A condition could hold when one of those values meets it, together with the other conditions on the same fact in its list. A condition on a fact that nothing changes may or may not hold, unless its list contradicts itself.
4. Of lines where the first whose conditions hold is said, one can be said only when some values meet its conditions and those of no line before it.
5. Steps 2 to 4 repeat until nothing new is reachable.
6. A second pass counts only on what happens whatever the game decides. A problem at a place that only the first pass reaches is a possible one.

| Finding                                  | Certainty                                                                                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A card or line that can't be reached     | Certain, also for a line that others always come before. What the game may allow counts as reachable. Lines and cards that follow it aren't listed again |
| A condition that can never hold          | Certain                                                                                                                                                  |
| A way on that leads nowhere              | Certain on a quest where play gets there whatever the game decides. Otherwise possible                                                                   |
| Play can stop because no condition holds | Possible, also when the game decides every condition. Left out when some choice, reply, or line has none                                                 |
| A loop with no way out                   | Certain on a quest where play gets there whatever the game decides. Otherwise possible. A way out that the game may open counts as one                   |
| A fact that is checked and never changed | Possible: the game may decide it                                                                                                                         |
| A fact that is changed and never checked | Possible: the game may read it                                                                                                                           |

**Limits.** A check loads at most 60,000 cards, paths, and lines with 200,000 conditions and outcomes. Each of its three parts takes at most 10,000,000 steps, where every comparison counts as one, and gives way to other requests every few milliseconds. The first two parts keep at most 500,000 points of play and ways between them in memory each. Of a line's text, only the start is read. An API process runs one check of a world at a time, and the MCP tool has the same limit per minute as the route. At most 500 findings are listed. When a limit is reached, the page says so, and problems that need the whole story to be sure of are left out.

## API

All routes are under `/projects/:projectSlug`.

| Route                             | Purpose                                          |
| --------------------------------- | ------------------------------------------------ |
| `GET /story-facts`                | Every fact with the places that set and check it |
| `POST /story-facts`               | Create                                           |
| `PATCH /story-facts/:factId`      | Change its name, description, or starting value  |
| `DELETE /story-facts/:factId`     | Delete one that nothing uses                     |
| `POST /story-facts/:factId/merge` | Merge it into another fact                       |
| `GET /story-check`                | Check the story. Authors only                    |

## Screens

- **In an editor.** "Only if" and "Changes" list the conditions and outcomes of the selected card, option, or line. The picker offers the world's facts, reads typed words such as `Approval is at least 5`, and offers to make a fact when the words name none. Each one links to where its fact is changed or checked.
- **Story facts.** A tab of the Quests section that lists each fact with every place that changes and checks it, and creates, edits, merges, and deletes facts.
- **Story checker.** A tab that checks when asked and links each problem to its card, option, line, or fact.
