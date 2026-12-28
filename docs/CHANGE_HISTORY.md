# Change History & Revert

Design for recording every change to a world and reverting any of them. Replaces the MCP review queue (the `PendingChange` staging area), which is dropped.

**Status:** Planned (v0.2)
**Created:** 2026-09-24

---

## Decision

Writes apply immediately, from people and AI alike. Every write is recorded in an append-only log, and any change can be reverted: a single event, or the whole world back to a point in time ("yesterday at 3pm").

**Why not a review queue.** Staging every AI write for approval makes each agent session wait on a person. A request like "build this faction with twelve characters" produces a dozen pending diffs before anything appears in the world. Mistakes are rare and cheap to undo, so we optimise for undo rather than approval. There is no optional review mode either, because it would be the same slow path behind a setting.

`PendingChange` was modelled but never used: no service, controller, or UI reads it. The implementation removes the model, its `ChangeStatus` enum, and its relations on `Project` and `ApiKey`, and keeps `ChangeOperation` for change records.

This work also covers two items previously planned for v0.5: **entity versioning** (history on each record) and the **activity feed** (who changed what, when). Both are views over the same log.

## Requirements

- **Every write is logged**, through REST or MCP. If only AI writes were logged, reverting to 3pm would undo the AI's changes and keep the person's later edits, leaving a state that never existed.
- **One event per write transaction.** An MCP call that creates an entity and tags it is one event. A delete that cascades is one event.
- **Each event records** its actor (a person, or an MCP connection or API key acting for one), its source (`REST` or `MCP`), and a timestamp.
- **Revert one event**, or **revert to a point in time**: undo every event after time T, newest first.
- **Reverts are events too.** They are appended to the log and never remove entries, so a revert can itself be reverted.
- **Point-in-time reverts show a preview** grouped by entity ("restores 3 deleted characters, undoes 41 edits, removes 12 created items") and need confirmation. Nothing is lost, since the revert can be undone, but a large revert is disruptive, so the preview comes first.
- **Retention: keep an event if it is inside the plan's time window OR among the project's newest N events, whichever keeps more, but never more than the plan's cap.** Free: 7 days, newest 100, cap 2,000. Pro: 30 days, newest 1,000, cap 25,000. Team: 60 days, newest 5,000, cap 100,000 (per project; `PLAN_LIMITS` in `apps/api/src/billing/entitlements.service.ts`). An idle world keeps its recent history however long it sits untouched; the cap bounds storage when a script or agent writes in bulk. Reads and undo apply the same rule, so an event past it is hidden and cannot be undone even before it is deleted.
- **The UI shows how far back a revert can go**: "History available back to Aug 12, 3:04pm".

## Data model

One event per transaction, and one record per row the transaction touched.

```prisma
enum ChangeSource { REST MCP }
enum ChangeKind   { WRITE REVERT_EVENT REVERT_TO_TIME }
enum ChangeOperation { CREATE UPDATE DELETE } // existing enum, kept

model ChangeEvent {
  id              String       @id @default(cuid())
  projectId       String
  kind            ChangeKind   @default(WRITE)
  source          ChangeSource
  userId          String?      // the person, directly or via their MCP connection
  mcpConnectionId String?      // set when an OAuth-connected app made the change
  apiKeyId        String?      // set when an API key made the change
  summary         String       // "Created character Mace Windu", computed at write time
  revertsEventId  String?      // REVERT_EVENT: the event undone
  revertsToTime   DateTime?    // REVERT_TO_TIME: the target time
  createdAt       DateTime     @default(now())

  project Project        @relation(fields: [projectId], references: [id], onDelete: Cascade)
  records ChangeRecord[]

  @@index([projectId, createdAt])
  @@map("change_events")
}

model ChangeRecord {
  id          String       @id @default(cuid())
  eventId     String
  seq         Int          // order within the event; undo applies in reverse
  targetModel String       // "Entity", "EntityTag", "Relationship", ...
  targetId    String       // primary key of the row, or a composite key rendered as a string
  operation   ChangeOperation
  before      Json?        // full row before; null for CREATE
  after       Json?        // full row after; null for DELETE

  event ChangeEvent @relation(fields: [eventId], references: [id], onDelete: Cascade)

  @@index([targetModel, targetId])
  @@map("change_records")
}
```

Actor columns are plain ids, not foreign keys. A revoked key or a removed connection must not erase or rewrite history. The UI resolves each id to a name while it still exists, and shows "Revoked key" otherwise.

**Full snapshots, not diffs.** `before` and `after` hold the complete row. Each event can be undone on its own, so pruning old events never breaks the ones kept. The cost is storage, which retention bounds.

**One entry for an import.** An import writes an entry for each record, and they are undone in parts of up to 100. `importId` marks those entries and the ones of the import's undo, so the history can list each as one. It is stored on the entry because the import itself is deleted after 7 days.

### Logged models

Everything a user can create or edit inside a world: `Entity` and its extensions (`Character`, `Location`, `Organization`, `Item`), `ItemType`, `Relationship`, `Era`, `TimelineEvent`, `TimelineEventEntity`, `LoreArticle`, `LoreArticleEntity`, `Tag`, `EntityTag`, `LoreArticleTag`, `Plotline`, `PlotPoint`, `PlotStructure`, `Work`, `Chapter`, `Scene`, `SceneCharacter`, `Map`, and the editable `Project` fields (name, description, visibility).

**Not logged:** credentials (`ApiKey`, OAuth tables), billing, and account data. Deleting a project is not revertable, and its history goes with it.

### What an entry holds for a restore

An entry written since `rowsVersion` was added holds every row its change replaced: in `restoreData` what an undo writes back, and in `replacedRows` the keys of the rows it added, the rows of other records it changed, and, for an undo, the record as the undo found it. `reversedRows` in `apps/api/src/audit/history-rows.ts` reads them. No route returns these columns.

- An entry is complete when it has a known `rowsVersion` and its `rowsXactId` equals its `xactId`. An earlier release writes neither, and its extension of a sitting makes the two transaction ids differ.
- `replacedRows.left` is a digest of all the record's rows as the change left them, without who knows it. A restore compares it with the rows that are stored, and so notices a row that something wrote without an entry. `apps/api/src/audit/left-rows.ts` works it out. Raise its `VERSION` when a migration changes what recorded columns hold; entries with another version, and those without a digest, are compared by the record's main row.
- `xactId` and `xactStartedAt` together name the transaction. The id alone isn't enough after a dump was loaded into a new server, where ids start again.
- A write to recorded rows that adds no entry calls `markHistoryIncomplete` in its transaction. It raises `projects.historyCompleteFrom`, the last `sequence` that a restore can't go behind. Retention raises it too.
- Every test checks this. Triggers in the test database note each changed row, and `apps/api/src/test/history-coverage.ts` fails the test when an entry doesn't hold a row that its transaction changed, or when a request changed a recorded row without an entry. A new table must be recorded, or listed in `unrecorded-tables.ts` with the reason.

## Write path

A `ChangeLogService` records changes inside the same Prisma transaction as the write. Every domain service uses it, so REST controllers and MCP tools share one path:

1. Open a transaction.
2. Read the affected rows (`before`).
3. Apply the write.
4. Read the rows back (`after`).
5. Insert the event and its records.
6. Commit.

If logging fails the write fails. A write that cannot be undone must not succeed silently.

Logging happens in application code rather than database triggers. A trigger cannot see the actor, the source, or which rows belong to one logical change.

The actor comes from the request context: the session user for REST, and the credential (`McpConnection` or `ApiKey`) and its owner for MCP, which `McpAuthGuard` already resolves into `McpAuthContext` (`credentialId`, `ownerId`).

### Cascading deletes

Deleting an entity also removes its relationships (organization memberships included), timeline links, lore mentions, scene appearances, and tags through `onDelete: Cascade`. Postgres removes those rows without the application seeing them, so the service must read the whole subtree **before** the delete and record each row as a `DELETE` record in the same event. A test per cascading model should prove that delete-then-revert restores the subtree exactly.

## Revert

### One event

Apply the event's records in reverse `seq`:

- A `CREATE` is undone by deleting the row.
- An `UPDATE` is undone by writing `before` back.
- A `DELETE` is undone by re-inserting `before` **with the original id**, so ids held elsewhere keep working.

All of this runs in one transaction and is logged as a `REVERT_EVENT` whose records are the inverse operations.

**Conflicts.** A later event may have touched the same row. For each record, compare the row's current state with the record's `after`:

- **Unchanged since:** revert it.
- **Changed since:** revert only the fields that still equal `after`, and report the rest as skipped. The preview lists skipped fields before anything runs.
- **Row since deleted:** skip it and report it.
- **Undoing a delete where the name is now taken** (entity names are unique per type): refuse that record and say which entity holds the name. Don't auto-rename, because that invents data.

### Point in time

Restoring a whole world is described in [the design for it](superpowers/specs/2026-12-24-world-restore.md) and built in `apps/api/src/world-restore`, on top of `restoreWorld` in `AuditLedgerService`. It writes one `UPDATE`, `CREATE`, or `DELETE` entry for each record, all with the restore's `restoreId`. The first one, about the world, has `batch` set. The world's list shows only that one. None of them can be undone alone: undoing the restore means restoring to just before it.

## Retention

Events past the retention rule are deleted after each write to the project, and a nightly job on the maintenance queue (`apps/api/src/queue`) prunes projects that have not been written to. Records go with their events by cascade.

Retention never splits an operation, the entries that one action wrote together (one MCP write call, a rename and the references it rewrote, an era move). When the cutoff falls inside one, its first entry is past the cutoff, so the whole operation is pruned. Keeping it instead could exceed the plan's cap, while pruning it only keeps fewer entries than the newest N. An operation is never left in part, so undoing it always reverses all of it.

The entries of a restore count as one, and leave the history together. While a restore of a world is open, for a day at most, nothing of its history is pruned.

An operation with more entries than the cap would be pruned as soon as it is written. An MCP write call that would record more entries than the cap is therefore refused before it commits, with an error asking the client to split it. A rename whose reference rewrites exceed the cap on its own is still saved, because a rename can't be split; its history is pruned at once and it can't be undone.

## API and MCP

- `GET /projects/:slug/history?before=&limit=&entity=&source=`: paginated events, filterable to one record or to AI-only changes.
- `POST /projects/:slug/history/:eventId/revert/preview` and `.../revert`
- `/projects/:slug/restore/reach` and `/projects/:slug/restores`: see [Restoring a world](API_REFERENCE.md#restoring-a-world)

Only the project owner and the credentials the owner made for the project can read its history. Snapshots include `secrets` and author notes, so history never appears on the public wiki. Read-only credentials can read history, through `GET .../history` and the MCP `list_history` tool, but cannot undo: `POST .../history/:id/undo` refuses read-only API keys, and `undo_change` is offered to read-write MCP connections only.

MCP write tools apply directly and are recorded like any other change. `list_history` lists the history, and `undo_change` undoes one entry with the same rules and conflict messages as the web app's undo. Its description asks the client to confirm with the user before undoing changes it didn't make in the conversation.

## UI

- **History page** in the project sidebar: events newest first, each showing its summary, actor, and time, with "Revert" on each. A banner shows the earliest revertable time and "Revert world to…" with a date-time picker.
- **History tab** on entity, lore, and scene pages: the same list filtered to that record, with before/after for updates.
- **Preview dialog** for both kinds of revert, listing restored, removed, and changed items, plus any skipped fields.

## Tier

Free, taking over the review queue's place as the safety net for AI writes, which are free. Open question: pricing still lists "Entity versioning" as Pro and "Activity feed & audit log" as Team. Those are now views over this log, so either they become free with it, or the paid tiers get something more, such as longer retention.

## Out of scope

- Collaborator suggestion mode for Team plans. It previously reused `PendingChange` and now needs its own design under Collaboration (v0.5).
- Real-time co-editing history. Yjs keeps its own document history, and saved results still pass through this log.

## Verification

- Delete, then revert, for each cascading model restores every row with the same ids.
- A point-in-time revert across creates, updates, and deletes reproduces the world as it was at T, checked by comparing the logged models against a snapshot taken at T.
- Reverting a revert restores the post-change state.
- A single-event revert skips a field edited later and reports it.
- Retention keeps the plan's newest N events in an idle project, prunes events outside the time window only beyond that floor, and never keeps more than the cap (`apps/api/src/audit/retention.spec.ts`).
- A failure while logging rolls back the write.
