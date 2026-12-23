# Quests, conversations, and work formats (0.14.0)

Status: approved by the owner on 2026-12-23. The approved screens are at https://claude.ai/artifact/NutMV3ZKKnC7isTi5tRVW3.

## Scope

- **Work formats.** A work is a novel, film, TV season, game, or campaign, and its parts are named to match.
- **Quests.** A quest has a summary, a quest giver, a place, a reward, and a flowchart of steps, choices, conversations, and endings.
- **Conversations.** A conversation is a tree of lines and replies. It can be used by any number of quests.
- **Try it.** A GM or designer plays a quest or a conversation and picks replies.
- **Moving quests.** A world made from the D&D template can move its "Quests" records into the Quests section.

Quests and conversations appear in Tabletop and Video game worlds. Changing a world to a Story hides the section and deletes nothing.

Out of scope: recording which path a party took, players voting on choices, quick play controls (0.15), and running a game's scripts.

## Work formats

`works.format` is an enum, `NOVEL` by default, so existing works keep chapters. `WORK_FORMAT_RULES` in `packages/types` is the one table of names; the API's messages, the history, the workspace, and the wiki read it.

| Format    | Part      | Parts      |
| --------- | --------- | ---------- |
| NOVEL     | Chapter   | Chapters   |
| FILM      | Act       | Acts       |
| TV_SEASON | Episode   | Episodes   |
| GAME      | Mission   | Missions   |
| CAMPAIGN  | Adventure | Adventures |

Every part is a `Chapter` row and holds scenes. Changing the format changes names only. API routes and MCP field names keep `chapter`.

## Tables

| Table                   | Holds                                                          |
| ----------------------- | -------------------------------------------------------------- |
| `quests`                | One row per quest                                              |
| `quest_nodes`           | The flowchart's cards: STEP, CHOICE, CONVERSATION, ENDING      |
| `quest_node_characters` | Characters linked to a card                                    |
| `quest_paths`           | What leaves a card, and the card it leads to                   |
| `conversations`         | One row per conversation                                       |
| `conversation_lines`    | Lines, replies, endings, and jumps, as a tree through parentId |

Child rows carry `projectId` in composite foreign keys, so every link stays in one world.

### Rules

- A step has at most one path. A choice has one path per option, each with a label. An ending has none.
- A conversation card has one path per ENDING line of its conversation. The path's `endingLineId` names the line; its label and conditions are read from the line and never copied. A new ending has no path row until the author connects it, and the API still returns it with `toNodeId: null`.
- `toNodeId` may be null: the path leads nowhere yet.
- Paths may loop back to an earlier card. Try it has no step limit because the person drives it.
- A LINE is spoken by a character (`speakerId`). A REPLY belongs to the party or player and has no speaker. An ENDING names a way the conversation ends. A JUMP continues at `goesToId`, a LINE of the same conversation.
- A LINE's children are its replies, or one LINE, ENDING, or JUMP that follows it. A REPLY's child is one LINE, ENDING, or JUMP. ENDING and JUMP have no children. The API rejects anything else.
- The first line has no parent. Several lines with no parent are alternatives, tried in order: the first whose conditions hold is spoken.

### Conditions

`onlyIf` and `makesTrue` are lists of short phrases on choice options and lines; steps have `makesTrue`. Phrases match when they are equal after trimming and lower-casing. A condition that nothing in the world makes true, such as "Persuasion 14 or higher", is a note: Try it shows it and lets the person continue. A condition that something makes true is tracked: Try it closes the option until it holds.

## Who sees what

- Quests start hidden (`shownToPlayers: false`).
- A player, a reader, and View as get a shown quest's title, summary, status, quest giver, and reward. A giver who is hidden from them is left out. They never receive the place, recommended level, notes, flowchart, paths, conditions, or conversations, from any endpoint, search result, backlink, export, or MCP tool.
- The quest's `notes` are for GMs and designers.
- Quests are not on the public wiki in 0.14.
- `[[links]]` to a quest resolve for a player only when it is shown.

## History and undo

`Quest` and `Conversation` are ledger models. A quest owns its nodes, their characters, and its paths, as a map owns its pins; a conversation owns its lines. A flowchart edit is one UPDATE of the quest, and moving several cards at once is one entry. Deleting a conversation that quests use is refused and names them.

## API

All routes are under `/projects/:projectSlug`. Shapes are in `packages/types/src/quests`.

| Route                              | Purpose                                                       |
| ---------------------------------- | ------------------------------------------------------------- |
| `GET /quests`                      | List. Members who aren't authors get `PlayerQuest[]`          |
| `POST /quests`                     | Create                                                        |
| `GET /quests/:slug`                | One quest with its flowchart; `PlayerQuest` for a player      |
| `PATCH /quests/:slug`              | Change its details                                            |
| `DELETE /quests/:slug`             | Delete                                                        |
| `PATCH /quests/:slug/flow`         | Apply `QuestFlowChange` in one transaction; returns the quest |
| `GET /quests/phrases`              | Every phrase the world's quests and conversations use         |
| `POST /quests/import`              | Move the template's Quests records into the section           |
| `GET /conversations`               | List, with the quests that use each                           |
| `POST /conversations`              | Create                                                        |
| `GET /conversations/:slug`         | One conversation with its lines                               |
| `PATCH /conversations/:slug`       | Change its name or notes                                      |
| `PATCH /conversations/:slug/lines` | Apply `ConversationLineChange` in one transaction             |
| `DELETE /conversations/:slug`      | Delete, unless a quest uses it                                |

New nodes, paths, and lines take their id from the client, so an editor can connect a card before the save returns. The API accepts only ids of the form it documents and rejects an id already in use elsewhere.

Limits: 300 cards, 1,000 paths, and 1,000 lines per record; 20 phrases of 200 characters each per row.

## Quest references

`refersTo` on a custom field gains `"QUEST"`. The D&D template drops its "Quests" type for new worlds, and its Sessions "Quest" field refers to a quest. Existing worlds keep their type until someone moves it.

Moving creates a quest per record (name, description as summary, secrets as notes, giver, location, reward, level, status), points fields that referred to the type at quests, rewrites `[[links]]`, and puts the old records and type in history as deletes. Records with images, tags, relationships, or values in fields the section doesn't have are listed first, and the author confirms. The move is one history entry group and undo restores it.

| Template status   | Quest status      |
| ----------------- | ----------------- |
| Rumored           | PLANNED           |
| Active            | ACTIVE            |
| Completed         | COMPLETED         |
| Failed, Abandoned | FAILED, ABANDONED |

A moved quest is shown to players unless its record was secret, which keeps what players see today.

## Web

- `app/projects/[slug]/quests` lists quests by status, with a Conversations tab.
- `quests/[questSlug]` is the flowchart. Below 768px it is a list of cards.
- `quests/conversations/[conversationSlug]` is the conversation editor.
- The flowchart uses `@xyflow/react`. Panning, zooming, touch, keyboard focus, and drawing connections are what it provides; the timeline chart's code handles one axis and has no connections.
- Try it is one pure module in `packages/references`, tested without a browser.

## Upgrade

Every migration only adds. No backfill runs. `format` has a default, so a 0.13 server can still create works. A 0.13 server ignores the new tables. Its undo and history don't know the Quest and Conversation models, so quest writes are accepted only after the old color has drained, behind `QUESTS_ENABLED`, as `COLLABORATION_ENABLED` did for 0.13.
