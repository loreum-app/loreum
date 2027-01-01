# Restore a world to an earlier moment

Status: design. Roadmap item: "Point-in-time restore". Read against the 0.17.0 branch (`ca2b7052`) and 0.16.4 (`94aaa2f4`). This replaces the point-in-time parts of [CHANGE_HISTORY.md](../../CHANGE_HISTORY.md).

## Decisions

- The world is restored **in place**. Records keep their ids, so links, members, comments, player characters and open pages stay valid.
- The state at a moment is worked out from the ledger. No daily copies of the world are kept.
- A world can only be restored to a moment from which its history is complete. The app doesn't offer an approximate restore.
- The owner and authors with admin rights can restore, signed in to the website. API keys and MCP connections can't.
- Nothing becomes readable to players or the public only because of a restore, except what the preview lists and the author confirms.
- A restore is recorded in history and is undone by the same feature: restoring to the moment just before it.
- Every plan has the feature, within the history the plan keeps.

### In place or into a new world

|                                      | In place                                     | New world                                                                                               |
| ------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Working out the state at the moment  | Needed                                       | Needed, the same work                                                                                   |
| Record ids                           | Kept                                         | New ones for every record, also inside grants, quest conditions, sheets, dates and `image:<id>` in text |
| Members, comments, notes, characters | Kept                                         | Lost, or a second copying feature                                                                       |
| Images                               | Kept, no extra quota                         | Files copied, or shared between worlds, which the image access checks and the sweep don't support       |
| Plans                                | No effect                                    | Free allows one world, so its authors couldn't use it once billing is on                                |
| Risk                                 | The current world changes; undo has to work  | The current world is untouched                                                                          |
| What the restore must pause          | Writes, for the time the changes are written | Nothing                                                                                                 |

A new world looks safer, but the larger part of its work is id rewriting that a restore in place doesn't need. The preview, a single transaction and the undo cover the risk of changing the world in place. Restoring into a new world can be added later on the same plan, together with a "duplicate world" feature.

## 1. The world at a moment

### Working backwards

Start with the current rows and reverse every ledger entry made after the moment, newest first. For each row this comes down to one rule: the row had the state stored by the **oldest entry after the moment** that holds it. A row that no later entry holds hasn't changed. Only entries after the moment are read, so the work depends on how much changed and not on the size of the world.

Undone entries and the undos themselves are both walked, so they need no special case.

A moment is always a boundary between operations. A rename and its link rewrites, a batch, or an era move share one transaction and are never split. An operation's place in the order is its last `sequence`: two operations that touch the same row are serialized by the record locks, so the later one always has the higher last `sequence`. The author picks one of:

- "Restore to just before this change", on any entry of the History page;
- a date and time, which the app resolves to the last operation finished by then. The preview names that operation and its exact time.

### What the ledger is missing today

| Gap                                                                                                                          | Effect                                                      |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| An UNDO entry stores the display views and not the rows it replaced (`undoEntry` in `audit-ledger.service.ts`)               | A moment between a change and its undo can't be rebuilt     |
| Deleting a record changes rows of others: cascades, cleared pointers, dates copied from a deleted event                      | Stored in the DELETE entry in a form made for its undo only |
| Entries from before migration `20261130120000` only display. Later releases added tables and columns that older entries lack | Older moments are partly unknown                            |
| Backfills (slugs, sheet options, word counts, event locations) and removing a member write recorded tables without an entry  | Rows change between two entries                             |
| Automatic saves extend one entry, a sitting, for up to 4 hours (`sittings.ts`)                                               | Only the text before and after the sitting is known         |

New entries close the first two gaps:

- `ledger_entries.replacedRows` (nullable JSON): for an UNDO, the rows it replaced; for every operation, the previous rows of other records that it changed and `restoreData` doesn't hold. A separate column is used because 0.16.4 already reads `restoreData` on UNDO entries.
- `ledger_entries.rowsVersion` (nullable integer): which set of recorded tables and columns the entry covers. Null means it was written before this work or by an older release.
- `ledger_entries.rowsXactId` (nullable bigint): the transaction that last wrote `replacedRows`. An older release that extends a sitting changes the entry's `xactId` and leaves this one, so the entry counts as complete only while the two are equal.

`replacedRows` has three parts, each stored only when it isn't empty: `added` (the keys of rows the change added), `rows` (keys and previous values of the columns it changed in other records), and `record` (for an UNDO, the record as the undo found it, in the compact form of `restoreData`). `reversedRows` in `audit/history-rows.ts` turns any complete entry into rows to write back and keys to remove. It leaves out the world's id, which is the entry's own.

A release that adds a recorded column raises `rowsVersion` and declares how an entry without the column is read: with a fixed default, or not at all. "Not at all" makes that release the earliest moment for existing worlds.

### What history doesn't record

| Not recorded                                                      | What a restore does                                                                                                                    |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Members, roles, invites, API keys, connections, notifications     | Leaves them as they are                                                                                                                |
| Theme, world type, pronouns, what players see of sheets and story | Leaves them as they are                                                                                                                |
| Comments                                                          | Keeps them. Those on a record that goes away can't be read until the record returns, because comments refer to records by id only      |
| Member and party notes                                            | Keeps them                                                                                                                             |
| Which player has which character                                  | Keeps it for characters that stay. The database deletes it with a character that goes away; the preview names the player and character |
| What a member knew themselves, which removing the member deletes  | Leaves it deleted, like every grant that was removed since                                                                             |
| Who could read a secret                                           | See section 5                                                                                                                          |
| A text that couldn't be saved (`unsavedState`)                    | The preview lists it, with a link to copy it first                                                                                     |
| The world itself, once deleted                                    | Not recoverable by this feature                                                                                                        |

The Project row is recorded, but some of its fields are left at their current values: the address (slug), visibility, story cutoff, the players' present, and the credit. The name, description, calendar and map range are restored.

## 2. How far back

The earliest moment is the latest of:

1. just before the oldest entry the plan keeps (`retainedFilter`);
2. just after the newest entry whose `rowsVersion` is null or can't be read any more;
3. `projects.historyCompleteFrom`, a new nullable `sequence` that is raised by pruning, and by any script that writes recorded tables without entries (`markHistoryIncomplete`).

Point 3 is needed because pruning keeps an old sitting whose last save is recent while it deletes entries around it, so the oldest kept entry alone doesn't prove that nothing is missing.

This removes the need to support old entry formats. Plans keep 7, 30 or 60 days, or a minimum number of entries for quiet worlds. An active world's older entries expire within that time; a quiet world gets a restorable history from its first change after the release. If an older release runs again after a rollback, its entries have no `rowsVersion`, and the earliest moment moves forward by itself.

The History page shows: "You can restore this world to any moment since 12 Aug, 15:04." When point 2 or 3 sets the limit, it adds "Changes before that were saved without everything a restore needs. You can still undo them one at a time." Entries before the limit have no restore action, and the API answers an earlier moment with 400 and the earliest one. The plan's limit is checked again when the restore is applied, and pruning skips a world while a restore of it is open, for at most 24 hours.

Two checks guard against a wrong world that the limit didn't catch:

- Every rebuilt row must satisfy the database's foreign keys, unique constraints and checks. A failure cancels the restore, changes nothing, and alerts the operator.
- The current rows must match what the newest entry for them says it left, where the entry's stored view allows the comparison. A mismatch means that something wrote without an entry. The preview then names the records, and the restore can't be confirmed for that moment.

### Texts that were being written

When the moment falls within a sitting, the preview lists the text under "Being written at that moment". The author chooses for each text, or for all of them, between the text from the end of that sitting and the text from before it. The end is preselected because it loses no words. The list shows both times.

## 3. Preview

The author picks a moment, and a background job works out the plan. The author can leave the page meanwhile. The preview is a page with a stable address, not a dialog.

**Summary**, one line per heading that isn't empty:

> Restore to 14 March, 15:04, just before "Deleted 212 records"
>
> - **Comes back:** 180 characters, 24 places, 8 quests
> - **Goes away:** 3 characters and 1 quest made since then
> - **Changes back:** 41 records, 6 of them texts
> - **Loses its player:** 1 character that goes away
> - **Stops being shared:** 5 secrets
> - **Becomes readable:** 1 passage that is secret now
> - **On your public wiki again:** 12 characters and 3 places

**Lists.** Each heading opens a list grouped by the kinds of record the workspace uses, with search and 50 records per page. A record's own parts (names, statuses, pins, dialogue lines, grants) are counted with the record: "Mira: 2 names, 1 status". Opening a record shows its current and restored version with the comparison that History already uses. Reordering is one line: "The order of chapters in _Book One_".

**Whose work.** The page lists the people whose changes would be reversed, with counts, and who is writing in the world at the moment.

The words are those of the workspace: no "entry", "operation" or "row". The page never sends 20,000 records at once; the counts are stored with the plan and lists are read by page.

The preview expires after 24 hours, and its stored rows are deleted.

## 4. Applying it

### Storage and steps

Two new tables:

- `world_restores`: world, person, moment, status (`PLANNING`, `READY`, `APPLYING`, `DONE`, `FAILED`, `CANCELED`), the last `sequence` the plan has seen, counts, choices, and the reason for a failure. A partial unique index allows one open restore per world.
- `world_restore_rows`: the planned changes, one per row, with table, id, action and the new row as JSON. They also hold the prepared history entries. They can contain secrets, so they are readable only through the preview's admin routes and are deleted when the restore ends.

A new `world-restore` queue runs the jobs, one at a time per server. Planning reads one consistent snapshot (`RepeatableRead`, as the export does).

1. The author confirms. `projects.restoringUntil` is set a few minutes ahead, and every write to the world is refused with "This world is being restored. Try again in a minute."
2. The job starts one transaction and takes the world's exclusive lock, which waits for writes already under way.
3. If anything changed since the plan, the job stops and leaves the world as it is. It works out the additional changes, and the author confirms again. Writes stay refused for up to 5 minutes, so that a busy world can be restored at all.
4. The job writes the rows and the history entries, marks the restore `DONE`, and commits. All of it is saved, or none.
5. `restoringUntil` is cleared. Search, the wiki and open pages are told (section 6).

`assertProjectWritable` checks `restoringUntil`, so the ledger, undo, plain settings and image uploads are all refused with a 409. Automatic saves keep what was typed and try again.

The lock is the one that `lockRecords` takes on the world with every record lock: shared for up to 200 records, exclusive above that, and exclusive for a restore (`lockWorldForRestore`). A change that locks no record, such as a creation, takes it shared when it records its entry. A change that finds its world held doesn't wait in the database: the ledger rolls it back and runs it again after a pause, for up to 10 seconds, and then refuses it with a 409 (`whenWorldIsFree`). So a long restore of one world doesn't use up the connections that other worlds need. The lock covers undo, batches, automatic saves and grants too. Reading is never blocked. Comments and notes don't use the ledger and continue to work. Neither does removing a member, which deletes what the member knew themselves; the restore has to expect that such a grant is gone.

`restoringUntil` passes by itself, so a crash can't leave a world closed. The job moves it ahead while it works.

### Writing the rows

- The changes are written per table with set-based SQL from `world_restore_rows`, in the order of `INSERT_ORDER`.
- A record that stays is updated and never deleted and inserted again. Deleting it would delete its player and other rows that refer to it.
- Unique values (slugs, names, positions) can be exchanged between records. Changed ones first get a temporary value based on the row's id, then their final value.
- Pointers between records are written after all records exist.
- Links between records are indexed again in the same transaction, for the changed texts only.
- Conditions and outcomes are restored from `story_fact_uses`. The words of them that cards, paths and lines also hold (`onlyIf`, `makesTrue`) are written again with `refreshWords`, because a renamed fact changes them in records that get no entry.

### Size and time

These are estimates from row counts, to be measured in package 6 before the limits are set. They count **changed** records.

| Changed records | Rows, about | Working out the preview | Writes refused | History added |
| --------------: | ----------: | ----------------------: | -------------: | ------------: |
|           3,000 |      12,000 |                  5–15 s |          2–6 s |         15 MB |
|          20,000 |      80,000 |                 30–90 s |        15–60 s |        100 MB |

First limits: 20,000 changed records and 500 MB of rows for one restore, and 120 s for the transaction. Above them the preview says that the moment is too far back and offers the earliest one that fits. The transaction's own timeouts replace the ledger's 30 s and 120 s, and the exclusive lock waits at most 30 s before the job gives up.

### Co-authors with open pages

- The editor shows that the world is being restored and stops saving. Typing continues, and `lib/co-editing/kept-copies.ts` keeps the words on the device.
- Afterwards each open text takes in the restored version through the existing rule for outside writes: the difference is applied as block edits, and words typed meanwhile are kept or offered back.
- The restore writes only the record's text and its secret sections, and never `text_documents`. `TextDocuments.upToDate` compares the two under the record's lock and applies the difference, so an open text and one opened later both get the restored version.
- The message after the commit must reach rooms: `CollabRooms.refreshRecords` looks for record ids, so `everything: true` has to call its counterpart for all rooms of the world. Without that, a text changes only at the next periodic comparison.
- The restore clears the `removed_sections` rows of the records it changes. Otherwise a section that somebody brings back in an open text, with undo or paste, would get its earlier readers back.
- The document of a deleted record stays in `text_documents` until the daily cleanup. When the record returns, words in it that were never saved would return too, so the restore clears its `unsavedState`.
- When the open record is gone, the editor says who restored the world and offers the text to copy.
- Forms with a Save button already refuse to overwrite a record that changed; they show the restored values.
- Everyone in the world sees a notice with the person, the moment, and a link to the restore in History.

### Stopping, failing and undoing

- The author can cancel until the commit. A cancel, an error, a timeout or a server restart rolls the transaction back, and the world is unchanged. Changing servers during a deploy waits for a running restore to finish, up to the shutdown limit, and otherwise rolls it back.
- The queue retries a job once. The status is saved in the same transaction as the rows, so a repeated job sees `DONE` and doesn't restore twice.
- History shows a restore as one item: "Restored the world to 14 March, 15:04", with its records inside. Each changed record has its own CREATE, UPDATE or DELETE entry, so its page, its text versions, incremental exports and later restores work without special cases. The entries share an `operationId` and a new nullable `restoreId`, and are `reversible: false`, because undoing one record out of a restore could break links to the others.
- "Undo this restore" opens a preview for the moment just before it. If people have worked since, the preview lists that work as going away. Secrets that the restore stopped sharing stay unshared.
- A plan's limit on entries (2,000 on Free) would prune a large restore at once. The entries of a restore therefore count as one, the first, which has `batch` set like a batch's, and expire together with it. The plan's days apply as usual.

## 5. Secrets, players and the public wiki

The 0.16.4 rule (`undo-unsharing.ts`) is applied to the whole plan: a secret record, other name, status or section that gets earlier words back, or returns after being deleted, is shared with nobody.

Further rules, because a restore reverses many changes whose authors aren't there to judge them:

1. **Sharing isn't rolled back.** Grants on things that the restore doesn't change stay as they are now. A grant that was removed since then doesn't return, and a grant given since then isn't removed. One exception: when a deleted character returns, what the character knew returns with them, for things whose words don't change. The character has no player at that point.
2. **What is secret now stays secret.** If a record, name, status, section or map layer is secret now and wasn't then, its words are restored and it remains secret.
3. **A secret passage that was in the open then.** The earlier text can hold words that are in a secret section now. `exposedPassages` already finds these for a single text. The preview lists them under "Becomes readable", and the author has to tick each text or keep its current version.
4. **The story cutoff and the players' present** keep their current values. When the restore changes the calendar, those values have no meaning in it. A world with a cutoff then becomes private, and grants that start at a moment become inactive until the author sets both again. The preview says so.
5. **The wiki.** The world's visibility doesn't change. In a public world, open records that return are public again; the preview counts them as "On your public wiki again". Deleting a record can have been the way to hide it, so this line can't be collapsed.
6. **Announcements.** Players get no "new for you" messages for what a restore changes, and digests mention it once.

If a deleted event was the players' present or the start of a grant, the existing rule for deleting an event applies: its date is copied.

The preview is for admins only, and authors can already read all secrets of the world. After a restore, the visibility version is raised in the usual way, so cached permissions don't survive it.

## 6. Images, links and search

- **Images.** The sweep keeps an image while a ledger entry or text mentions it, so pictures that history can restore still have their files. The sweep is the only code that deletes images. An image that is gone anyway, for example after an operator removed it, is left out of the gallery and listed under "Won't come back". The restore's own entries keep pictures added since then available for its undo.
- **Quota.** Such images already count, so a restore needs no additional space and can't fail because of the quota. Pictures that go out of use are freed when the restore's history expires.
- **Addresses.** A renamed record gets its earlier slug back, and its current slug becomes a former slug, so addresses shared since then still work. If another returning record needs that slug, the record wins.
- **Name rules.** Records come back with names that were unique together then, and records made since then go away. A conflict can only come from the current slugs kept as former ones, which give way.
- **Plan limits.** Limits that were lowered since then don't block a restore, as with undo.
- **Search** has an index in `search_entries`, which triggers keep in step with the rows a restore writes. A restore of many records measures what they cost (package 6).
- **Wiki.** One revalidation for the world, and image cache purges for pictures that are no longer public.
- **Open pages.** `RecordChanges` sends one message with `everything: true` and an empty record list, instead of 20,000 ids. A release that doesn't know the flag does nothing; its texts still take in the change before their next save.
- **Export.** The entries have the transaction's `xactId`, so an incremental export contains the restored records and the deletions.

## 7. API

All routes require a session and admin rights in the world.

| Route                                                     | Result                                              |
| --------------------------------------------------------- | --------------------------------------------------- |
| `GET /projects/:slug/restore/reach`                       | Earliest moment and what sets it                    |
| `POST /projects/:slug/restores` `{ at \| beforeEntryId }` | Starts a preview                                    |
| `GET /projects/:slug/restores/:id`                        | Status, counts, warnings                            |
| `GET /projects/:slug/restores/:id/records`                | One list, by heading and kind, paged and searchable |
| `PATCH /projects/:slug/restores/:id`                      | Choices for texts                                   |
| `POST /projects/:slug/restores/:id/apply` `{ seen }`      | Confirms the plan with that last `sequence`         |
| `DELETE /projects/:slug/restores/:id`                     | Cancels                                             |

A world can start 10 previews and 5 restores a day. A read-only world can't be restored.

## 8. Work packages

Packages 1 and 2 ship at least one release before the rest. History starts to be complete when they do, so the sooner they ship, the further back the first restores can go.

| WP  | Work                                                                                                                                | After   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | Complete history: `replacedRows`, `rowsVersion`, `historyCompleteFrom`; backfill scripts raise it; the coverage test below          | 0.17.0  |
| 2   | Shared world lock in every ledger transaction, `restoringUntil` in `assertWritable`, `restoreId` and its counting rule in retention | 1       |
| 3   | Planner: reach, state at a moment, sittings, stored plan, the checks of section 2. No user interface                                | 1       |
| 4   | Sharing and exposure rules over a whole plan, extracted from `planUnsharing` and `exposedPassages`                                  | 3       |
| 5   | Preview routes and page, earliest moment on the History page. Can ship alone, without the confirm button                            | 3, 4    |
| 6   | Apply job, history entries, undo of a restore, co-editing notices; load measurements and final limits                               | 2, 4, 5 |
| 7   | Digest line, export check, guide, changelog and roadmap                                                                             | 6       |

Every schema change is a new table or a nullable column. No enum of an existing table gets a new value, because the running release couldn't read it.

### Tests

- **Coverage (WP1).** In the test database only, triggers on every recorded table note each changed row and its transaction. After every test of the suite, taking back the entries of each transaction must give the rows as they were before it, and a request that changed a row must have written an entry. A new table fails a test until it is recorded, or listed as not recorded with the reason.
- **Round trip (WP3).** A seeded random series of creates, edits, renames, deletes, event deletions, batches and undos, with a dump of the recorded tables after each operation. The state worked out for each moment must equal its dump. This includes moments between a change and its undo, and before an earlier restore.
- **Reach.** A pruned world, a kept old sitting, an entry without `rowsVersion`, and a backfill each move the earliest moment to the documented place.
- **Secrets.** For each rule of section 5, what a player, a member with a grant and a signed-out reader can read before and after. No secret word may become readable that the preview didn't list.
- **Applying.** A write during the restore is refused and one already under way is waited for. A change after the preview stops it. A failure in the last table leaves the world identical. Exchanged names and positions work. Undoing the restore gives the dump from before it, apart from sharing and character assignments.
- **Co-editing.** Two people typing in a text that changes back, and in one that goes away, lose no words.
- **Load.** Worlds with 3,000 and 20,000 changed records: time, memory, time during which writes are refused, and the response time of another world meanwhile.

### Risks

| Risk                                                            | Handling                                                                                                              |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| An entry misses a row, and the world is restored partly wrong   | Coverage and round-trip tests; the runtime checks of section 2; the preview ships before the confirm button           |
| A restore shows a secret                                        | Current secrecy wins; the author confirms each exposed passage; tests per reader                                      |
| The transaction takes too long and blocks authors               | Everything is prepared before the lock; 120 s limit; rollback; limits set from measurements                           |
| A large restore fills the disk with history and dead rows       | 500 MB limit, one restore at a time, plan rows deleted at the end                                                     |
| The world lock slows ordinary writes                            | Shared advisory locks don't wait for each other; measured in WP2                                                      |
| An older release writes during a deploy without taking the lock | The lock ships a release earlier; after a rollback below that release, restores must be off (`WORLD_RESTORE_ENABLED`) |

## Rejected

- **Daily copies of each world.** They restore only to a daily moment, need storage for every world, and still need the ledger for the hours between.
- **Row triggers in production.** They would record everything, but would store a second history, and a copy of a long text for every automatic save.
- **Running the existing undo for each entry.** It is slow for thousands of entries, and its checks refuse states that are valid at the end but not in between.
- **Restoring with old, incomplete entries and a warning.** An author can't check thousands of records for what might be wrong.

## Not in this version

Restoring only some records or one part of a world, restoring into a new world, comparing two moments without restoring, and restoring a deleted world.

## To check during implementation

- That every table in `INSERT_ORDER` can be written with set-based SQL, including rows that refer to others in the same table.
- That all sittings and undo paths go through the transaction that takes the shared lock.
- The estimates of section 4.
