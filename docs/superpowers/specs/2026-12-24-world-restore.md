# Restore a world to an earlier moment

Status: built, behind `WORLD_RESTORE_ENABLED`. Roadmap item: "Point-in-time restore". This replaces the point-in-time parts of [CHANGE_HISTORY.md](../../CHANGE_HISTORY.md).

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
| Automatic saves extend one entry, a sitting, for up to 15 minutes (`sittings.ts`)                                            | Only the text before and after the sitting is known         |

New entries close the first two gaps:

- `ledger_entries.replacedRows` (nullable JSON): for an UNDO, the rows it replaced; for every operation, the previous rows of other records that it changed and `restoreData` doesn't hold. A separate column is used because 0.16.4 already reads `restoreData` on UNDO entries.
- `ledger_entries.rowsVersion` (nullable integer): which set of recorded tables and columns the entry covers. Null means it was written before this work or by an older release.
- `ledger_entries.rowsXactId` (nullable bigint): the transaction that last wrote `replacedRows`. An older release that extends a sitting changes the entry's `xactId` and leaves this one, so the entry counts as complete only while the two are equal.

`replacedRows` has three parts, each stored only when it isn't empty: `added` (the keys of rows the change added), `rows` (keys and previous values of the columns it changed in other records), and `record` (for an UNDO, the record as the undo found it, in the compact form of `restoreData`). `reversedRows` in `audit/history-rows.ts` turns any complete entry into rows to write back and keys to remove. It leaves out the world's id, which is the entry's own.

A release that adds a recorded column raises `rowsVersion` and declares how an entry without the column is read: with a fixed default, or not at all. "Not at all" makes that release the earliest moment for existing worlds.

Version 1 is read without a relationship's family, the world's own calendar and the written form of dates. A row that such an entry removed returns with none of the three, and a row that still exists keeps what it has now, less a written form that doesn't belong to the number that returns. The version before the digest of a record's rows (`left-rows.ts`) is read too, and the check for changes without an entry then compares the record's main row alone.

### What history doesn't record

| Not recorded                                                           | What a restore does                                                                                                                                                                                                                |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Members, roles, invites, API keys, connections, notifications          | Leaves them as they are                                                                                                                                                                                                            |
| Theme, world type, pronouns, what players see of sheets and story      | Leaves them as they are                                                                                                                                                                                                            |
| Comments                                                               | Keeps them. Those on a record that goes away can't be read until the record returns, because comments refer to records by id only                                                                                                  |
| Member and party notes                                                 | Keeps them                                                                                                                                                                                                                         |
| Which player has which character                                       | Keeps it for characters that stay. The database deletes it with a character that goes away; the preview names the player and character                                                                                             |
| What a member knew themselves, which removing the member deletes       | Leaves it deleted, like every grant that was removed since                                                                                                                                                                         |
| Who could read a secret                                                | See section 5                                                                                                                                                                                                                      |
| A text that couldn't be saved (`unsavedState`)                         | The preview names it                                                                                                                                                                                                               |
| Uploaded imports (`imports`)                                           | Leaves them as they are: they are a person's files and choices. The records that an import saved are in history and go away or return like any other. An import that is still being saved stops, and its author can start it again |
| Names without a link, dismissed in a text (`unlinked_name_dismissals`) | Keeps them: an author said no to a suggestion, which holds for the same words in any version. One for a record that goes away stays unused until the record returns                                                                |
| Problems hidden from the Consistency page (`dismissed_problems`)       | Keeps them, for the same reason                                                                                                                                                                                                    |
| Names of fields in the game data export (`field_export_names`)         | Keeps them: a game may already use a name, so it never changes once given                                                                                                                                                          |
| The world itself, once deleted                                         | Not recoverable by this feature                                                                                                                                                                                                    |

These newer kinds are in history, and are restored with everything else:

- **Story facts** and where they are used (`story_facts`, `story_fact_uses`). A fact keeps the names it had since the moment as former names, so text that somebody types with a later name still finds it.
- **Voice scripts and translations** (`script_tracks`, `script_texts`): the marks of what was recorded or translated, and the uploaded translations. They have to match the lines, or a sheet would call a restored line unchanged.
- **Ready-made types** and the link from a character's species to its record, which is a custom field.
- **What a relationship means** (`relationships.meaning`), which the skill tree and the game data export read.
- **Skill trees** (`tree_layouts`, `tree_places`, `tree_levels`): the direction of a tree, where its cards are, and its level lines.
- **The bends of the lines between quest cards** (`quest_paths.points`) and **the icons of records** (`entities.icon`).

The Project row is recorded, but some of its fields are left at their current values: the address (slug), visibility, story cutoff, the players' present, and the credit. The name, description, calendar and map range are restored.

### Dates and the calendar

A change of the calendar places every date of the world again and has one entry, the world's. A restore across such a change does the same: rows that only get another place or label for the same written date are written with the world's entry. They aren't listed in the preview or counted as records. The restore takes the calendar's lock before the world's, like every change of a calendar. An editor that was opened before it holds an older `calendarVersion`, so saving from it is refused.

Dates that a restore leaves as they are now, which are the story cutoff, the players' present and the start of a grant, keep what was written and get their place in the restored calendar.

## 2. How far back

The earliest moment is the latest of these. A world can't be restored to before it was made.

1. just before the oldest entry the plan keeps (`retainedFilter`);
2. just after the newest entry whose `rowsVersion` is null, can't be read any more, or is lower than that of an earlier entry of the world;
3. `projects.historyCompleteFrom`, a new nullable `sequence` that is raised by pruning, and by any script that writes recorded tables without entries (`markHistoryIncomplete`).

Point 3 is needed because pruning keeps an old sitting whose last save is recent while it deletes entries around it, so the oldest kept entry alone doesn't prove that nothing is missing.

This removes the need to support old entry formats. Plans keep 7, 30 or 60 days, or a minimum number of entries for quiet worlds. An active world's older entries expire within that time; a quiet world gets a restorable history from its first change after the release. If an older release runs again after a rollback, its entries have no `rowsVersion` or a lower one, and the earliest moment moves forward by itself. Such an entry lacks columns that the newer release had already filled, so a restore that read it with their defaults would lose what they held and couldn't say so. Pruning writes its place to `historyCompleteFrom`, because the newer entries before it, which show that it lacks something, are deleted first. 0.19 prunes without that, and nothing it leaves shows it. If it ran again after a later release, an operator therefore marks the history of every world as incomplete before restores are turned on (`docs/DEPLOYMENT.md`).

The History page shows the earliest time and doesn't say which point sets it. Entries before the limit have no restore action, and the API answers an earlier moment with 400 and the earliest one. The plan's limit is checked again when the restore is applied, and pruning skips a world while a restore of it is open, for at most 24 hours.

### Which entries belong together

The entries of one transaction are one operation. A transaction id alone doesn't say so: after a dump is loaded into a new server, ids start again, and a later change can get the id that an earlier one had. Each entry therefore also keeps when its transaction started (`xactStartedAt`), which Postgres fills in, and the two are compared together. Nothing has to be done after a dump is loaded. Entries written before the column was added have the time of its migration, so among those the id alone decides, as before.

### Rows of other worlds

The app chooses the ids of quest cards, paths, conversation lines and secret sections, and an id is unique among all worlds. After a deletion another world can take it. A restore reads and writes rows only with the world's id. When another world has an id that a returning row needs, the preview lists the record under "can't come back" and the restore can't be confirmed for that moment. It names the record of this world and says nothing about the other one.

Two checks guard against a wrong world that the limit didn't catch:

- Every rebuilt row must satisfy the database's foreign keys, unique constraints and checks. A failure cancels the restore, changes nothing, and alerts the operator.
- The current rows of each changed record must match what its newest entry says it left. The entry holds a digest of all the record's rows for this (`replacedRows.left`), except who knows it. A row that another record's change took away since, such as the tag link of a deleted tag, is put back before the comparison. Outlines and the world's own settings have no digest, and older entries without one are compared by the record's main row. A mismatch means that something wrote without an entry. The preview then names the records, and the restore can't be confirmed for that moment.

### Texts that were being written

When the moment falls within a sitting, the preview lists the text under "Being written at that moment". The author chooses for each text between the text from the end of that sitting and the text from before it. The end is preselected because it loses no words. The list shows both times.

## 3. Preview

The author picks a moment, and a background job works out the plan. The author can leave the page meanwhile. The preview is a page with a stable address, not a dialog.

**Summary.** A table counts the records by kind that come back, go away, change, or only change their place in an order. A list under it holds everything else the author should know, each line only when it applies:

- how many records are on the public wiki again, or can be found by players again;
- how many records have secrets that will be shared with nobody;
- characters that go away, with their players;
- texts with words that couldn't be saved, and pictures whose files are gone;
- whose changes since then are taken back, and who has changed something in the last 5 minutes;
- that the world becomes private (section 5, rule 4).

**Decisions.** Each record whose earlier text shows words that are secret now is listed with those words. The confirm button works only after the author has chosen for each of them between the earlier text and the current one.

**Every record.** One list, 50 at a time, with a filter for what happens to the record and a search by name. A record's own parts (names, statuses, pins, dialogue lines) are counted with the record: "Mira, with 2 names, 1 status". Changed records show the same comparison as History. The counts are stored with the preview, so the page never loads all records.

The preview expires after 24 hours, and its stored rows are deleted.

## 4. Applying it

### Storage and steps

Two tables:

- `world_restores`: world, person, moment, status (`PLANNING`, `READY`, `APPLYING`, `DONE`, `FAILED`, `CANCELED`), which history the preview has seen, the preview's summary, the author's choices, and why it failed or has to be confirmed again. A partial unique index allows one open restore per world.
- `world_restore_records`: the preview's list, as text for the author. It can contain secrets, so only the preview's admin routes read it, and it is deleted when the restore ends.

The planned rows aren't stored. The same history and choices always give the same plan, so the job that restores the world works it out again, before writes are refused. This avoids a second copy of a world's texts and a stored plan that a later release might read differently.

The `world-restore` queue runs the jobs, one at a time per server, in a process of its own (see "Size and time"). Planning reads one consistent snapshot (`RepeatableRead`, as the export does).

1. The author confirms. The job works out the plan again and checks that the person still has admin rights. It then sets `projects.restoringUntil` 5 minutes ahead, and every write to the world is refused with a 409.
2. The job starts one transaction and takes the world's exclusive lock, which waits for writes already under way.
3. If anything changed since the plan, the job stops and leaves the world as it is. It works out a new preview, and the author confirms again. Writes stay refused for up to 5 minutes, so that a busy world can be restored at all, unless the new preview can't be confirmed.
4. The job writes the rows and the history entries. It then compares what readers can open before and after. If they gained something that the preview didn't say, for example because the event that kept an article behind the story cutoff goes away, it rolls back and asks the author about those records. Otherwise it marks the restore `DONE` and commits. All of it is saved, or none.
5. The same transaction clears `restoringUntil`, so nothing is refused after the commit. Search, the wiki and open pages are told (section 6). What has to be told is stored with the restore, so a job that stopped after the commit does it when it runs again, and otherwise the hourly sweep does.

`assertProjectWritable` checks `restoringUntil`, so the ledger, undo, plain settings and image uploads are all refused with a 409. Automatic saves keep what was typed and try again.

The lock is the one that `lockRecords` takes on the world with every record lock: shared for up to 200 records, exclusive above that, and exclusive for a restore (`lockWorldForRestore`). A change that locks no record, such as a creation, takes it shared when it records its entry. A change to a skill tree takes it before it locks the layout of the tree, which a restore may have written. A change that finds its world held doesn't wait in the database: the ledger rolls it back and runs it again after a pause, for up to 10 seconds, and then refuses it with a 409 (`whenWorldIsFree`). It does the same when a restore or a change of the calendar holds the calendar's lock, which every write takes first. While the world is restored it refuses the change at once. So a long restore of one world doesn't use up the connections that other worlds need. The lock covers undo, batches, automatic saves and grants too. Reading is never blocked. Comments and notes don't use the ledger and continue to work. Neither does removing a member, which deletes what the member knew themselves; the restore has to expect that such a grant is gone.

`restoringUntil` passes by itself, so a crash can't leave a world closed. A restore keeps the time it set in its own row (`pausedUntil`) and ends only that pause, so a canceled restore can't open a world that another one has closed. A job without progress for 30 minutes is ended as failed. So is a restore that no job of the queue works on for a minute: when a worker is killed twice during one job, BullMQ fails the job, and only a worker that runs at that moment is told.

### Writing the rows

- The changes are written per table with set-based SQL, in the order of `INSERT_ORDER`.
- A record that stays is updated and never deleted and inserted again. Deleting it would delete its player and other rows that refer to it.
- Unique values (slugs, names, positions) can be exchanged between records. Changed ones first get a temporary value based on the row's id, then their final value.
- Layouts of trees that go away are deleted first. A tree has one layout at a time, and the one that returns can have another id.
- Pointers between records are written after all records exist.
- Links between records are indexed again in the same transaction, for the changed texts only.
- Conditions and outcomes are restored from `story_fact_uses`. The words of them that cards, paths and lines also hold (`onlyIf`, `makesTrue`) are written again with `refreshWords`, because a renamed fact changes them in records that get no entry.

### Size and time

Measured on a shared server with the test process at the lowest priority. History is the text of the changes since the moment. In the first three rows a tenth of the records was deleted, and each other one got 1.5 KB of text. In the last two every record has 200 KB, written anew.

| Records in the plan | History since the moment | Working out the preview | Writes refused | Memory added |
| ------------------: | -----------------------: | ----------------------: | -------------: | -----------: |
|               1,800 |                     7 MB |                     4 s |            8 s |       0.3 GB |
|               6,000 |                    24 MB |                    14 s |           24 s |       0.3 GB |
|              12,000 |                    48 MB |                    27 s |           48 s |       0.2 GB |
|                 121 |                    40 MB |                     9 s |           24 s |       0.6 GB |
|                  61 |                    20 MB |                     5 s |           12 s |       0.5 GB |

A restore takes on at most 4,000 records and 40 MB of history. Undoing one takes on twice as much. A restore whose own history would be more than an undo takes on is rolled back, so every restore can be undone, also after some more work. The limits apply to the records with history since the moment and to the records in the plan, because one deletion can remove many records. Size is counted as text, since Postgres can store a long text in a fiftieth of its length. Above the limits the preview fails and asks for a later moment. The size of the restore's own history is estimated with the preview too, and checked again before writes are refused.

Undos at both limits, with Postgres 18 held to two cores:

| Records in the undo | History taken back | Working out the preview | Writes refused | Heap of the process |
| ------------------: | -----------------: | ----------------------: | -------------: | ------------------: |
|               7,922 |              81 MB |                    19 s |           42 s |              1.3 GB |
|                 242 |              72 MB |                     8 s |           31 s |              1.1 GB |
|               8,042 |             113 MB |                    22 s |           52 s |              1.3 GB |

The last one is above the limit. The transaction may take 120 s, so an undo at the limits has more than half of that left.

The same with a change of the calendar among what is taken back, so that every date of the world is placed again:

| Records | Dates placed again | History taken back | Working out the preview | Writes refused | Heap of the process |
| ------: | -----------------: | -----------------: | ----------------------: | -------------: | ------------------: |
|   7,922 |             16,600 |              64 MB |                    20 s |           37 s |              1.2 GB |
|   7,922 |             46,600 |              87 MB |                    23 s |           43 s |              1.4 GB |
|   3,962 |             43,300 |              36 MB |                    12 s |           20 s |              1.1 GB |

The job waits at most 30 s for the world's lock. Postgres stops a statement when the transaction's time is over. A restore that took too long, or that never got the lock, fails with a message that says so, and isn't tried again by itself: it would do the same work for the same result. Only a job whose process stopped, or that met an error nobody expected, runs a second time.

The API's build has a second entry point, `restore-worker.ts`, that runs only this queue. Production starts it as a process of its own in each slot, with a memory limit of 2 GB, so a restore can neither slow down the API nor end it. `WORLD_RESTORE_WORKER` says which of the two takes the jobs; the default is the API, for an installation that runs one process. With a separate worker the API looks at a key in Redis that the worker renews every 10 seconds, and refuses previews and restores with 503 while it is missing. In the API's own process a restore gives other requests a turn between records. Near the limits, two requests in another world that take 0.2 s together then took up to 1.2 s.

### Co-authors with open pages

- A save that is refused during the restore is tried again, and what was typed stays in the editor.
- Afterwards each open text takes in the restored version through the existing rule for outside writes: the difference is applied as block edits, and words typed meanwhile are kept or offered back.
- The restore writes only the record's text and its secret sections, and never `text_documents`. `TextDocuments.upToDate` compares the two under the record's lock and applies the difference, so an open text and one opened later both get the restored version.
- The message after the commit must reach rooms: `CollabRooms.refreshRecords` looks for record ids, so `everything: true` has to call its counterpart for all rooms of the world. Without that, a text changes only at the next periodic comparison.
- The restore clears the `removed_sections` rows of the records it changes. Otherwise a section that somebody brings back in an open text, with undo or paste, would get its earlier readers back.
- The document of a deleted record stays in `text_documents` until the daily cleanup. When the record returns, words in it that were never saved would return too, so the restore clears its `unsavedState`.
- When the open record is gone, its room closes as after any deletion.
- Forms with a Save button already refuse to overwrite a record that changed; they show the restored values.

### Stopping, failing and undoing

- The author can cancel until they confirm. An error, a timeout or a server restart rolls the transaction back, and the world is unchanged. Changing servers during a deploy waits for a running restore to finish, up to the shutdown limit, and otherwise rolls it back.
- The queue runs a job again once when its process stopped or it met an unexpected error. The status is saved in the same transaction as the rows, so a repeated job sees `DONE` and doesn't restore twice.
- History shows a restore as one item: "Restored the world to 14 March, 15:04", with its records inside. Each changed record has its own CREATE, UPDATE or DELETE entry, so its page, its text versions, incremental exports and later restores work without special cases. The entries share an `operationId` and a new nullable `restoreId`, and are `reversible: false`, because undoing one record out of a restore could break links to the others.
- A change from before a restore can't be undone while the restore stands, and the message says to undo the restore first. After that the record is as it was, and the older change can be undone again, unless somebody changed the record since.
- "Undo this restore" opens a preview for the moment just before it. If people have worked since, the preview lists that work as going away. Secrets that the restore stopped sharing stay unshared.
- A plan's limit on entries (2,000 on Free) would prune a large restore at once. The entries of a restore therefore count as one, the first, which has `batch` set like a batch's, and expire together with it. The plan's days apply as usual.
- The first undo of a restore is always possible, so that a mistake can be taken back. Undos are restores too and can be undone, so they have daily limits of their own (section 7).

## 5. Secrets, players and the public wiki

The 0.16.4 rule (`undo-unsharing.ts`) is applied to the whole plan: a secret record, other name, status or section that gets earlier words back, or returns after being deleted, is shared with nobody.

Further rules, because a restore reverses many changes whose authors aren't there to judge them:

1. **Sharing isn't rolled back.** Grants on things that the restore doesn't change stay as they are now. A grant that was removed since then doesn't return, and a grant given since then isn't removed. One exception: when a deleted character returns, what the character knew returns with them, for things whose words don't change. The character has no player at that point.
2. **What is secret now stays secret.** If a record, name, status, section or map layer is secret now and wasn't then, its words are restored and it remains secret.
3. **Words that are secret now and were in the open then.** The restored open texts are compared with every text of the world that only authors read or that is secret now: secret sections, secret records and parts of them, and the secrets and notes of any record. Secrets that were deleted since the moment count too (`wordsNowSecret`). Members' private notes don't, because the preview would tell admins what is in them. The preview lists each record with the words, and the author has to choose between the earlier text and the current one. A deleted record has no current text, so the other choice brings it back secret, or without the section.
   - Texts are compared by sentence. A sentence counts when a run of up to six of its words is in a secret, so a sentence that was edited on its way into the secret is still found.
   - A sentence of one or two words counts only when a secret of the same record has it as a sentence. Compared with the whole world, "She dives." would bring up every record.
   - A name counts when it is the name of something secret.
   - Every text and name that a route answers to players or readers counts, so also the titles of works, chapters, scenes, plotlines and plot points, the names of maps and what is drawn on them, of tags, lore categories and entity types, and the labels and kinds of custom fields. These names count like names and like texts. What only authors read is left out: conversations, quest cards, plot structures, story facts and scripts. The unit of a map's scale is left out too, because it has to fit the restored distance.
   - A name that stays gets a number when another tag, lore category, entity type or map layer has the same one after the restore. So does an address. An entity keeps no kind that its type doesn't have afterwards.
   - A status always goes back with its event. With secret words, a status change comes back secret and the older status field of a character or organization is left empty.
   - A region, route or map at a secret place counts as hidden now. If the restore takes it away from there, keeping the current texts gives it a plain name. What is on a secret layer stays on it.
   - When a deleted record or a part of one comes back without the words and can't be secret, its name becomes a plain one, such as "Chapter", with an address to match. A scene or a route has no name then, a custom field or kind with the words is left out, and a map layer comes back secret.
   - Players can read the level lines of every skill tree. An author who keeps the current texts there keeps the whole tree as it is now, since its lines have to rise together. A tree that was deleted comes back without the lines that have such words. Where a card is doesn't count: it is a pair of numbers, and nobody gets the place of a record that is hidden from them.
   - The names and labels of a calendar count as words of the world. An author who keeps the current texts there keeps today's calendar, and it places the dates that return.
   - Words that readers can still read in the same record now don't count.
4. **The story cutoff and the players' present** keep their current values. The restored calendar places them when it has their month, and otherwise they keep their number. When the restore goes from the standard calendar to one of the world's own or back, a cutoff may mean another day, so a world with a cutoff becomes private until the author sets it again. The preview says so.
5. **The wiki.** The world's visibility doesn't change. In a public world, open records that return are public again, and the preview counts them in its first line. Deleting a record can have been the way to hide it.
6. **Announcements.** Players get no "new for you" messages for what a restore changes, and digests mention it once.

If a deleted event was the players' present or the start of a grant, the existing rule for deleting an event applies: its date is copied.

The preview is for admins only, and authors can already read all secrets of the world. After a restore, the visibility version is raised in the usual way, so cached permissions don't survive it.

## 6. Images, links and search

- **Images.** The sweep keeps an image while a ledger entry or text mentions it, so pictures that history can restore still have their files. The sweep is the only code that deletes images. An image that is gone anyway, for example after an operator removed it, is left out of the gallery and the preview counts and lists the record, also when nothing else of it would change. If the operator also took it out of a gallery or map that still showed it, the record no longer matches its newest entry, and is named as changed without one until somebody saves it again. The restore's own entries keep pictures added since then available for its undo.
- **Quota.** Such images already count, so a restore needs no additional space and can't fail because of the quota. Pictures that go out of use are freed when the restore's history expires.
- **Addresses.** A renamed record gets its earlier slug back, and its current slug becomes a former slug, so addresses shared since then still work. If another returning record needs that slug, the record wins.
- **Name rules.** Records come back with names that were unique together then, and records made since then go away. A conflict can only come from the current slugs kept as former ones, which give way.
- **Plan limits.** Limits that were lowered since then don't block a restore, as with undo.
- **Search** has an index in `search_entries`, which triggers keep in step with the rows a restore writes. Their cost is part of the times in section 4.
- **Wiki.** One revalidation for the world, and image cache purges for pictures that are no longer public.
- **Open pages.** `RecordChanges` sends one message with `everything: true` and an empty record list, instead of thousands of ids. A release that doesn't know the flag does nothing; its texts still take in the change before their next save.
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
| `POST /projects/:slug/restores/:id/apply` `{ seen }`      | Confirms the preview that `seen` names              |
| `DELETE /projects/:slug/restores/:id`                     | Cancels                                             |

A world can start 10 previews and 5 restores a day, and separately 10 previews of undos and 5 undos, where undoing an undo counts too. The first undo of a restore isn't refused: past 10 previews, another can be started every 10 minutes. A read-only world can't be restored.

## 8. Work packages

History is complete from the release with packages 1 and 2, so a world can be restored to moments from that release on. Restoring can ship with them, because `WORLD_RESTORE_ENABLED` stays off until the release before them has stopped.

| WP  | Work                                                                                                                                | After   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | Complete history: `replacedRows`, `rowsVersion`, `historyCompleteFrom`; backfill scripts raise it; the coverage test below          | 0.17.0  |
| 2   | Shared world lock in every ledger transaction, `restoringUntil` in `assertWritable`, `restoreId` and its counting rule in retention | 1       |
| 3   | Planner: reach, state at a moment, sittings, stored plan, the checks of section 2. No user interface                                | 1       |
| 4   | Sharing and exposure rules over a whole plan, extracted from `planUnsharing` and `exposedPassages`                                  | 3       |
| 5   | Preview routes and page, earliest moment on the History page. Can ship alone, without the confirm button                            | 3, 4    |
| 6   | Apply job, history entries, undo of a restore, open texts; load measurements and final limits                                       | 2, 4, 5 |
| 7   | Digest line, export check, guide, changelog and roadmap                                                                             | 6       |

Every schema change is a new table or a nullable column. No enum of an existing table gets a new value, because the running release couldn't read it.

### Tests

- **Coverage (WP1).** In the test database only, triggers on every recorded table note each changed row and its transaction. After every test of the suite, taking back the entries of each transaction must give the rows as they were before it, and a request that changed a row must have written an entry. A new table fails a test until it is recorded, or listed as not recorded with the reason.
- **Round trip (WP3).** A seeded random series of creates, edits, renames, deletes, event deletions, calendar changes, batches and undos, with a dump of the recorded tables after each operation. The state worked out for each moment must equal its dump. This includes moments between a change and its undo, and before an earlier restore.
- **Reach.** A pruned world, a kept old sitting, an entry without `rowsVersion`, and a backfill each move the earliest moment to the documented place.
- **Secrets.** For each rule of section 5, what a player, a member with a grant and a signed-out reader can read before and after. No secret word may become readable that the preview didn't list.
- **Applying.** A write during the restore is refused and one already under way is waited for. A change after the preview stops it. A failure in the last table leaves the world identical. Exchanged names and positions work. Undoing the restore gives the dump from before it, apart from sharing and character assignments.
- **Co-editing.** Two people typing in a text that changes back, and in one that goes away, lose no words.
- **Load.** Worlds with 1,800 to 12,000 changed records, and with few records of very long texts: time, memory, time during which writes are refused, and the response time of another world meanwhile.

### Risks

| Risk                                                            | Handling                                                                                                              |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| An entry misses a row, and the world is restored partly wrong   | Coverage and round-trip tests; the runtime checks of section 2; the preview ships before the confirm button           |
| A restore shows a secret                                        | Current secrecy wins; the author confirms each exposed passage; tests per reader                                      |
| The transaction takes too long and blocks authors               | Everything is prepared before the lock; 120 s limit; rollback; limits set from measurements                           |
| A large restore fills the disk with history and dead rows       | A limit on the history that a restore adds, one restore at a time, plan rows deleted at the end                       |
| The world lock slows ordinary writes                            | Shared advisory locks don't wait for each other; measured in WP2                                                      |
| An older release writes during a deploy without taking the lock | The lock ships a release earlier; after a rollback below that release, restores must be off (`WORLD_RESTORE_ENABLED`) |

## Rejected

- **Daily copies of each world.** They restore only to a daily moment, need storage for every world, and still need the ledger for the hours between.
- **Row triggers in production.** They would record everything, but would store a second history, and a copy of a long text for every automatic save.
- **Running the existing undo for each entry.** It is slow for thousands of entries, and its checks refuse states that are valid at the end but not in between.
- **Restoring with old, incomplete entries and a warning.** An author can't check thousands of records for what might be wrong.

## Not in this version

Restoring only some records or one part of a world, restoring into a new world, comparing two moments without restoring, and restoring a deleted world.
