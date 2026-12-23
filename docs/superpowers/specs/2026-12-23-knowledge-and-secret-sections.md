# Who knows what, secret sections, and email notifications (0.15.0)

This spec builds the sections of `2026-12-15-collaboration-and-knowledge.md` named below.

## Scope

- **Who knows what:** knowledge grants, the "Who knows this?" control, reveals that hold from an event, the players' present, and View as at a point in the story.
- **Secret sections:** part of a text marked secret, with its own grants.
- **Email notifications** for comments and for changes to shared worlds.

Quick play controls are left out. They need research into how groups track hit points and spell slots during play.

## Who knows what

As designed on 2026-12-15 under "In-story knowledge", "Data model" (`KnowledgeGrant`), and "Who knows this?". Differences from that text:

- Grants cover whole records, other names, status changes, and secret sections in 0.15. Single custom fields and infobox rows wait: a secret section covers prose, and a field kept from players can already go in the record's secrets.
- Quests take grants too. A quest shown to players is seen by all of them; a hidden quest with grants is seen by the players named or whose character is named. The flowchart stays with the authors.
- Story worlds use the same control for in-story knowledge. Readers are never derived from characters there, because readers have none.
- A grant widens what a player sees and never affects the public wiki.
- Grants are part of the world: they go through the ledger and can be undone.

### The players' present

`Project` gains `playersNowEventId`, `playersNowDate`, and `playersNowValue`. A grant that holds from an event after the players' present is prepared and not yet active. With none set, every grant is active. It is a setting on the Game setup page, shown for tabletop worlds.

The players' present decides when grants start and nothing else. Hiding every event after it from players would change what existing worlds show, so it is out of scope.

## Secret sections

As designed under "Restricted sections of text": the text is in `text_sections`, the field holds a marker, and every read composes the field for its reader. Fields: an entity's description, backstory, and notes for players; lore article content; timeline event descriptions.

- The public wiki, exports to players, and search leave sections out unless the reader may see them.
- A player's save keeps the markers they can't see, by the block merge described there.
- `SECRET_SECTIONS_ENABLED` turns on creating sections once the previous color is drained. Reading and stripping markers works whether it is on or off.

## Email notifications

- A person is emailed about a comment on a record in a world they own or write in, a reply in a comment thread they wrote in, from their first comment there on, and a record of theirs being shared or revealed.
- Emails are sent as a digest at most once an hour per person and world, and only when they have not opened the world since. Changes to a shared world are one line in the same digest, such as "12 changes by 2 people".
- An email carries the world's name, counts, and a link. It never quotes text or names a record, because the reader's access may have changed by the time they open it.
- Each person chooses per world between "Everything", "Replies to me", and "Nothing" on their notification settings. The default is "Everything" for owners and authors and "Replies to me" for players and readers. Every email has a link that turns them off without signing in.
- Mail uses the `send-email` job.

## Checks

The canary-leak test covers every new place text can be hidden, for a player without a grant, a player with one, a grant not yet active, View as, an API key, MCP, and the public.

## Contract

The parts below are built separately, so this section fixes what they share.

### Data

| Table or column                                                   | Notes                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `knowledge_grants`                                                | As designed on 2026-12-15, with one nullable foreign key per kind of target (entity, lore article, event, era, relationship, other name, status change, quest, text section) and a CHECK that exactly one is set, as `content_references` does for its source. No `field` column. |
| `KnowledgeAudience`                                               | `CHARACTER`, `MEMBER`, `ALL_PLAYERS`. A CHECK ties `characterId` and `memberId` to it. One grant per target and recipient.                                                                                                                                                        |
| `projects.playersNowEventId`, `playersNowDate`, `playersNowValue` | The players' present. Deleting the event keeps its date, as for other names.                                                                                                                                                                                                      |
| `text_sections`                                                   | As designed on 2026-12-15, with a foreign key per source kind (entity, lore article, event).                                                                                                                                                                                      |
| `content_references.sectionId`                                    | The section a link was written in. Null for the rest of the text.                                                                                                                                                                                                                 |
| `notification_settings`                                           | `userId`, `projectId`, `level` (`ALL`, `REPLIES`, `NONE`), `lastEmailedAt`. A row exists only once a person has chosen a level or been emailed.                                                                                                                                   |
| `world_visits`                                                    | `userId`, `projectId`, `openedAt`: when a person last had the world open in the app, signed in. Activity before it is not emailed. Written in batches, so a request never waits for it.                                                                                           |

`knowledge_grants.fromSet` and `projects.playersNowSet` record that a start or a players' present was set. Release 0.14 clears the event column when it deletes an event, and without the flag a prepared reveal would then count as known from the start.

Deleting a record deletes its grants and sections, and undoing the deletion restores them. A grant whose member has since left is not restored, even when they were invited again: `world_members.rejoinedAt` records when that happened, and an undo restores a member's grant only from a change made after it. Release 0.14 doesn't write that column, so someone invited again there, during the deploy or after a rollback, counts as never having left.

### Rules

1. A grant applies when its recipient is all players, the reader's member row, or a character the reader has, and it is active.
2. A grant is active when it has no "from", when the world has no players' present, or when its "from" is not after the players' present. Where the two can't be compared, the grant is not active. A grant whose starting event was lost is never active, and a lost players' present holds back every grant with a start.
3. A grant lifts the secret marker (and "not shown", for a quest). It does not lift the story cutoff, and it does not show the `secrets` field.
4. What a secret event hides with it (names, status changes, and relationships it bounds) is shown once the event is granted, unless marked secret itself.
5. A relationship stays hidden while either end is hidden from that reader.
6. A section needs its own grant. Seeing the record is not enough, and a grant for a section shows nothing of a hidden record.
7. Making a record public again keeps its grants, so marking it secret a second time restores who knew it.

### Routes

All are under `/v1/projects/:slug`, for authors.

- `GET knowledge/:kind/:id` returns `{ secret, grants: KnowledgeGrant[] }`. `kind` is `entity`, `lore`, `event`, `era`, `relationship`, `name`, `status`, `quest`, or `section`.
- `PATCH knowledge/:kind/:id` takes `KnowledgeChange` and saves it as one history entry. For a quest, `secret` is the opposite of "shown to players".
- `POST` and `PATCH` of an entity, lore article, event, era, or relationship take the same change without `secret` in an optional `knowledge` field, and so does each other name and status change in an entity's. It is saved in the record's own transaction and history entry, so the text and who may read it are never saved apart. "Reads during a save" says what a read that runs at the same time can show.
- `GET knowledge/characters/:id` returns what the character knows, in story order.
- `PATCH players-now` takes `{ eventId }`, `{ date }`, or `{ eventId: null }`.

```ts
interface KnowledgeGrant {
  id: string;
  audience: "CHARACTER" | "MEMBER" | "ALL_PLAYERS";
  character: { id: string; name: string; slug: string } | null;
  member: { id: string; name: string } | null;
  from: { eventId: string | null; label: string; date: string | null } | null;
  active: boolean;
  note: string | null;
}
```

```ts
/** Only what the author changed, so two authors' changes don't undo each other. */
interface KnowledgeChange {
  secret?: boolean;
  /** Adds a recipient, or replaces the grant they have. */
  set?: KnowledgeGrantInput[];
  /** Takes the knowledge away. Someone who has no grant is ignored. */
  remove?: KnowledgeRecipient[];
}
```

View as sends the event in the header `x-loreum-view-as-at` beside the header that names the player. It replaces the players' present for that request and changes nothing.

### Events

`world.record-revealed` is emitted in the API process, after the transaction commits, when a grant or a change of `secret` shows records to people who could not see them. The payload is `{ projectId, recipientUserIds, actorUserId, recordIds, revealedIds }`. `revealedIds` are what was shared: records, other names, status changes, and sections. `recordIds` are the records those are or belong to. When the email is written, it counts each record once, and only while something of it that was shared still exists and is still shown to that person. A notification stored without `revealedIds` is counted by its `recordIds`.

### Text with sections

- The marker is a line of its own: `<!-- loreum:section <id> -->`, with ids from the client in the format quest cards use.
- An author reads a field with its markers, and the record carries `sections: { id, field, body, grantCount }[]`. An author's save sends the text and `sections` together. A section is deleted when the save lists it and the text lacks its marker. A section that is neither listed nor marked is unknown to that client, so the API keeps it with its grants and puts its marker back.
- A player's save can carry `shownTexts`, the text they were shown for each field. Under the record's lock the API works out what they would read now, and refuses the save with 409 when it differs, whatever the cause. This keeps the words of a section that was taken back since from being saved as open text.
- Anyone else reads plain Markdown: `Visibility.redact` replaces each marker in every string with the section's text or with nothing, so REST, MCP, and the public wiki share one rule.

### Reads during a save

- **Sections:** the words of a section, its grants, their starts, and the players' present are read in one SQL statement (`readableSections`). No response shows a section's words by a grant from before a change that took it back or rewrote them.
- **Whole records, other names, and status changes:** what is hidden from a reader is worked out once per request, from a copy cached for each version of the world, and the records are read in other statements. The two can therefore come from before and after the same save. When an author hides a record, or takes back a grant for it, and rewrites it in that save, a player who could read the record before can get its new words. This is possible in requests that overlap the save, and in requests that start before the API has moved the world's version in Redis, which it does right after the commit. If Redis fails at that moment, other API processes can use their copy for up to 60 seconds (`MAX_CACHE_AGE_MS`). Closing this for whole records would mean checking the grants in every query that reads one.
- **Whether a section's record is hidden** and **which characters a player has** follow the second rule: they are worked out once per request.
