# Writing together: co-editing design for 0.17.0

`api/` = `apps/api/src/`, `web/` = `apps/web/`.

## Findings that shape the design

- **Markdown conversion is our own and web-only.** `web/components/rich-text/markdown.ts:36-46` keeps every untouched block byte for byte by comparing against a snapshot of the source. `serializeMarkdown` needs that snapshot, so the server needs this code too.
- **Members who join while billing is off are never counted.** `api/members/members.service.ts:636` marks them grandfathered, and `entitlements.service.ts:332-341` skips them. A complimentary 3-seat plan would therefore admit unlimited authors. `plan-limits.service.ts:149-154` grandfathers everyone again when billing starts.
- **The old slot keeps running after a switch** (DEPLOYMENT.md, "Blue/green deploys", step 6). Open sockets would stay on it indefinitely.
- **`server.close` runs first at shutdown** (`api/shutdown.ts:27`). Open sockets should hold it until PM2's 60 s kill.
- **Automatic saves would flood history.** Each write stores before/after snapshots (`api/audit/audit-ledger.service.ts:617-634`), and Free keeps 2,000 entries (`entitlements.service.ts:75`).
- **Search indexing is a stub.** Its processor only has TODOs, and nothing emits `entity.updated`.

## 1. Which texts

| Text                                                                     | Saves today                                                               | 0.17                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------ |
| Lore article                                                             | Edit/Save, `article-sections.tsx:342`                                     | Co-edit                        |
| Entity description, backstory, notes                                     | Edit/Save, `entity-sections.tsx:360`                                      | Co-edit                        |
| Scene prose                                                              | Save with `baseContentHash`; 409 if changed, `storyboard.service.ts:1479` | Co-edit                        |
| Plotline texts, work synopsis                                            | Edit/Save, `record-text-section.tsx:42`                                   | Co-edit                        |
| Event description, scene and chapter summaries, plot points, style guide | Inside a form with other fields                                           | Keep Save, with conflict check |
| Notes, comments, quests, create dialogs                                  | Own flows                                                                 | Unchanged                      |

Rejected: every rich-text field. An autosaving text inside a form that has a Save button is confusing.

## 2. Transport

**Decision: Hocuspocus over `ws`, inside the API process, at `/v1/collab`.** It supplies sync, awareness, reconnect and debouncing. Rejected: hand-written `y-protocols` code, which duplicates a mature library.

- **Joining.** `POST /projects/:slug/collab/tickets` runs the existing guards, CSRF check, throttler and view-as refusal. It returns a signed 60-second ticket naming user, session, record, field and mode. Rejected: reading the cookie at upgrade, because session validation rotates tokens (`auth.service.ts:337-346`) and a socket can't reliably store the new one.
- **Origin.** The upgrade must match `config.api.corsOrigin` exactly. CORS and Nest guards don't cover upgrades.
- **Access.** `author` level edits. A read-only author joins read-only.
- **Revocation.** Member removal, role change, plan read-only, logout and world deletion publish `access-changed` on Redis, which closes the sockets. Each connection is also rechecked every 30 s through `WorldAccessService.resolveById` and the session row. `assertProjectWritable` still runs in every save.
- **Limits.** 1 MB per message, a per-connection message budget, and caps on sockets per user and people per room. Refusals feed `AbuseMonitor`. The 100,000-character limit (`common/prose-limits.ts:10`) applies at save.
- **Names.** The server sends a roster keyed by connection. Clients never trust a name sent by another client.

## 3. Stored state and consistency

New table `text_documents`:

- `projectId` (cascade), and `model`, `targetId`, `field` (unique together)
- `state` bytea, `syncedText`, `syncedSections` (JSON), `tables` boolean
- `epoch`, `schemaVersion`, `version`, timestamps
- `unsharedSectionIds`: sections that nobody can read without an author having decided it, until an author has seen the notice (section 5)
- `unsavedState`, `unsavedByIds`, `unsavedReason` and `unsavedMessage`: the merged document when its text can't be saved, who typed in it, and what the authors were told
- `damagedState`: what a document held when a new epoch replaced it, for recovery. It holds up to 6 MB; past that only the newest state is kept

New table `removed_sections`: who could read the secret sections that were removed (section 5).

The document is created by the first ticket, under the record's lock, so two servers can't seed it twice. The ticket carries the epoch, and a socket whose ticket has another epoch than the open document is refused.

**One rule covers every other writer.** `syncedText` is the Markdown the stored state matches. If the column (or a section body) differs, something else wrote it. The server then:

1. loads the stored state;
2. applies the difference as block-level edits;
3. stores the result together with the new synced text;
4. merges it into the live document after the commit.

This runs on load, before every save, and when a committed ledger transaction touches the record. It covers MCP, undo (which bypasses `ledger.record`, `:1071`), rename rewrites, REST, and a rolled-back 0.16. Rejected: hooking each writer, which misses undo and 0.16.

**Save** (2 s after typing stops, at most every 10 s, and on room close). Without a transaction:

1. reconcile;
2. merge the live state into a copy of the stored document;
3. repair the copy, and serialize it against `syncedText`.

Then inside `AuditLedgerService.transact`:

4. capture and lock the record, and stop when the text or the stored document is no longer what steps 1 to 3 started from. All of it is then done again, up to 5 times;
5. write the column through `writeRecordTexts` (`api/audit/record-texts.ts`), which keeps word counts and is shared with Restore, after `saveSections` for a text with secret sections;
6. record history and update `text_documents`.

After commit the ledger publishes the changed record on Redis (`RecordChanges`), and every process with the text open calls `RoomDocuments.refresh`, which merges from Postgres. Every open text is also compared with its record each 30 s, for an announcement that was lost. "Saved" appears only after this commit, not on the socket's acknowledgement. Rejected: saving Yjs state sooner than Markdown, because "Saved" would then not mean readers can see it.

**Shared package.** Move `schema.ts`, `markdown.ts`, the section nodes and marker helpers into `packages/rich-text`, without React.

**Spike before anything else (WP0):**

- every fixture in `markdown.test.ts` and `secret-sections.test.ts` survives Markdown → Yjs → Markdown unchanged;
- **bold or linked `[[references]]`** keep their marks. The binding stores marks for text only, so the shared schema stores them as one attribute per kind of mark and rebuilds the nodes with them;
- code inside bold, which relies on `Code.extend({ excludes: "" })`;
- the API can load the ESM-only `unified` packages;
- conversion time for 100,000 characters, since it blocks the API's event loop.

**Rules from the round-trip work:**

- Parsing dominates the cost: about 0.3 s for 85,000 characters of prose, and 2 to 7 s for 100,000 characters of dense formatting. Writing is slow for some texts too: a paragraph with `<!-- ` typed 20,000 times takes about 12 s. Parse, repair and write large texts in a worker thread, which keeps the texts it parsed last. No conversion runs in a transaction or under the record's lock. The result is stored under the lock only when nothing changed since the conversion started, which `version` and the texts tell.
- Load Yjs and `@loreum/rich-text` with static imports in the API, so there is one copy of Yjs.
- Two authors typing at once in a text of one block both keep their words.

**Sharing the worker threads.** One slow text must not delay everyone's saves, so `MarkdownThread` has two threads and shares them by how long each person's texts took lately, with a half-life of one minute. Whoever used least goes first, nobody has both threads, and one thread takes only the texts of people who used less than 2 s. A person who used more than that also gets no conversions on the main thread. At most 40 conversions wait for one person, and 200 in all. A text that failed is refused at once while its content is the same; one that used more than 25 s of processor time is tried again after 10 minutes. A conversion that waited 60 s without using that much counts as a busy server, and the save is tried again.

**Sharing the database.** Saves and refreshes use at most 4 of the process's 10 connections at once, and opening texts uses 2, so ordinary requests always find one free. None is held during a conversion (`database-turns.ts`).

**Stopping.** A stopping server saves its texts until 5 s before its limit. It then stores what is left in `unsavedState` without converting it, unless a save that was still running has stored all of it, and the first author who opens such a text starts a save.

**A save that keeps failing.** After 3 failures in a row for a reason other than those below, the state is kept in `unsavedState` and the authors are told ("unsaved", `refused`). When storing that fails too, the database is unavailable and the save is only tried again. The character U+0000, which PostgreSQL can't store, is removed when a text is read from its document.

**What the server must do with a shared document (WP4), with `parseMarkdown` and `serializeSections` from `@loreum/rich-text` and the rest from `@loreum/rich-text/shared`:**

1. **Repair, then read.** Before each read, call `repairSharedDocument(fragment, schema, origin)`. In a save, call it on the merged copy that the transaction stores (the stored state, the outside update, and the live state), because two valid states can merge into an invalid one: MCP removes one item of a list while an author deletes the other, and the list is empty. The repair returns its own changes as `update`, or null when it made none. Apply them to the live document only after the commit, together with everything else the copy has and the live document lacks. Then repair the live document again, because what authors typed since the copy was made can need a repair of its own. Repair it before a save as well, so that editors don't wait for one. Merged edits can leave a list, quote, table or section empty, two sections with one id, or a section without a valid id, and `readSharedDocument` refuses such a document. A repair keeps all text, changes nothing in a valid document, and makes the same update in every process that repairs the same state. An item that both authors emptied stays as an empty item. When a table cell ends up with two paragraphs, the repair joins them into one.
2. **Give a separated section its own row.** The repair returns `separated: { id, copyOf }[]`. `copyOf` is the id that another section keeps, with its grants, or null when the section's own id was lost. For each entry, create a section row with the new `id` and the body from `serializeSections`, in the same transaction, with **no grants**. Never copy the grants of `copyOf`. Another process, or an earlier repair that an author undid, may already have created the row: insert it only if it is missing, never change the grants it has, and treat an id that belongs to another record as an error. This happens in the transaction that stores the repaired copy. Tell the authors that nobody was given access to the section yet.
3. **Store an outside change before sending it.**
   1. read the stored `state`, `syncedText` and `syncedSections`, and stop if the column and section bodies match them;
   2. parse the changed text with `parseMarkdown(schema, text, sections, { tables })`;
   3. call `outsideWriteUpdate(state, field, doc, live)` and merge its result into the stored state. `live` is the state of the document that authors have open in this process, and is left out when nobody has. A new link in the middle of a line replaces one side of the line, and with `live` that is the side with fewer unsaved changes;
   4. under the record's lock, check that nothing changed since step 1, or start again. Write the merged `state`, `syncedText` and `syncedSections` in that transaction, together;
   5. after the commit, merge the update into the live document and send it.

   In a save, make steps 1 to 4 first, then merge the live state into that copy, repair the copy, and serialize it. A crash before the commit leaves nothing to undo, and after it the update is part of the stored state. A second process that made its own update finds that the stored document changed, and drops it. `outsideWriteUpdate` gives the same update only for the same state, text and `live`, so two processes with different unsaved words make two updates that would both be added. Use only an update that was committed. Never write an outside change into the live document directly, because that deletes what authors typed since the last save.

4. **Keep grant counts out.** Pass `grantCount: null` for every section given to `parseMarkdown`. A count in the shared document would be out of date, and each change to it would be merged as an edit. Ignore the `grantCount` that `serializeSections` returns.
5. **Keep reading tables the same way.** `parseMarkdown` decides from the size of the text and its sections whether tables are shown as tables, and returns the decision as `tables` in the snapshot. Store it when the document is created, and pass it to every later `parseMarkdown` for that document. Otherwise a text that grows past the limit would turn its tables into lines while authors type in them.
6. **Store only what can be opened again.** `serializeMarkdown` can write a text that `parseMarkdown` refuses, such as one whose tables have more than 15,000 `|` characters, or one nested too deeply. Every later save would then fail. Before storing, call `assertParseable(text, sections, { tables })` with the stored `tables`. It throws `too-complex` with a message that says what is too much. When it throws, keep the state in `unsavedState`, don't save, and send the authors the message; the next save that passes holds everything.
7. **Handle `RichTextError`** by its `reason`:
   - `too-complex`: the text is nested more than 200 levels deep, the document has more than 12,000 elements and texts, about 6,000 short paragraphs, or 2,000,000 characters, or a document with `tables` has more than 15,000 `|` characters. Edit such a text in today's form, which shows it as Markdown when it can't show it with formatting. If an open document grows past the limit, keep its state in `unsavedState`, don't save, and tell the authors ("unsaved"). If an outside write makes the text too complex, keep the state the same way and close the room; the next ticket request answers `too_complex`.
   - `damaged` after a repair: the document has content in a place where no author's editor can put it. The merges covered by the tests never lead to this, but a client that writes invalid content does. The room checks each change when it arrives (`unreadable-content.ts`), deletes what the sender added of this kind, and closes only the sender's socket, so that what others type is not set aside. If such content still reaches a save, close the room, keep the state for recovery, and start a new `epoch` from the saved text.
   - `damaged` while saving: a section has no valid id, or two have the same. Repair the document and save again.
   - `unknown-content`: a later release wrote it. Refuse to open the document, and never repair it. An open one is kept in `unsavedState` under its epoch, and its room closes. From a client, it is removed on arrival like the content above.

**`CHANGE_VERSION`** in `packages/rich-text/src/shared-copy.ts` is part of what identifies the changes of repairs and outside writes. Increase it whenever either does something different for the same document. Otherwise two releases that run during a deploy make different changes under one identity, and their documents no longer agree.

Replacing very many blocks in one write is slow inside Yjs, on the server and in each browser: 0.6 s for 5,900 short paragraphs, 0.9 s for 8,000, and 4.6 s for 24,000. The limit of 12,000 elements keeps that pause at about half a second. The limit applies when a text is opened and when it is saved, so a client can still send more into an open text, up to the size limit of its room. Prose of 85,000 characters with a rename on every line takes 0.2 s.

**What an outside write keeps.** Blocks are matched by content, and sections only by id, so words typed at the same moment stay in the block and section where they were typed. A block that the outside write removes takes the words typed in it at that moment with it; the browser of the person who typed them offers them to be copied, because no history entry has them. A block that is moved, or turned into another kind of block, counts as removed and added. Empty paragraphs are left alone, because Markdown can't hold them. When a write shortens a run of equal blocks, such as empty rows or list items, the last ones are removed, because authors fill them from the top. A block without words is reused for new content in its place, so that words typed in it stay in the text. In the browser, the editor knows which of the equal blocks was deleted.

**Large tables.** The tables of one text can have 20,000 cells, counting those added to short rows. Several authors can write together in about 3,900 of them, because each cell is three elements. A table beyond that is kept as written, in one block. In a text that has more than 10,000 `|` characters together with its sections, tables are shown as plain lines, and an edit leaves the other lines as they were. A document that was opened with tables keeps them up to 15,000. A table that would exceed 100,000 characters with its columns lined up is written without lining them up.

**Editor changes:**

- Turn off StarterKit's undo and use Yjs undo, which reverts only your own edits.
- `secret-sections.ts:784` must let sync transactions through. Its `appendTransaction` must act on local edits only, or every client would re-id a copied section.
- Use `sharedDocumentExtensions`. It replaces how TipTap's Collaboration extension writes local edits, because the original can reuse one section's element for another section.
- Configure Collaboration with `ySyncOptions: { onInvalidContent }`; the editor refuses to start without it. Otherwise the browser deletes damaged elements, with their text, before the server's repair arrives. With it, editing pauses until the repair arrives and then continues by itself. Use the callback to show that the text is being repaired, and `editor.isEditable` to see when it can be edited. Don't set `enableContentCheck`, which stops all further updates after one damaged state. Browsers never run the repair.
- Markdown source mode edits a fork: keep the document's state and `tables` from when the author switches to Markdown. Show `serializeMarkdown` of that state, and take the section bodies from `serializeSections` of the same state, never from the saved record or the document as it is now. A body from another moment counts as the author's change, and removes or repeats what others wrote in between. On leaving, parse the text with those bodies, pass the kept state, the parsed text and the current state (`live`) to `outsideWriteUpdate`, and merge the result. If parsing throws `too-complex`, stay in Markdown and say so.
- Closing and opening an editor on a document that stays loaded is safe. `SharedEditing` must be created together with the Collaboration extension, not registered later.

## 4. History

**Decision: update one entry per sitting in place.** Rejected: many entries grouped for display, which stores full snapshots every few seconds.

- `ledger.record` gains a `sitting` option. It extends the record's newest entry when that entry is an open sitting, isn't undone, changed within 5 minutes, and began within 15 minutes. A save that removes more than half of a text starts a new entry. Any other change to the record starts a new entry.
- Extending refreshes `afterData`, `restoreData`, contributors, `lastChangedAt`, and **`xactId`**. Incremental exports select by `xactId` (`project-export.service.ts:976`), and post-commit work finds entries by it (`audit-ledger.service.ts:296`).
- New columns: `sittingOpenedAt`, `lastChangedAt`, `contributorUserIds text[] default '{}'`.
- Digests (`world-digests.ts:520`) must count `lastChangedAt` and contributors, or they miss late co-authors.
- **Restore** writes the version as a new change, so the replaced text stays in history. Section bodies are only digests in the display data (`record-snapshot.ts:1885`), so Restore reads them from the next later entry's restore data, or from the current record.
- **Side effect:** undoing a rename is refused once a linked text changes (`:1886`). Autosave makes that more common.

**Other effects.** References reindex on each save. Wiki refresh currently waits 500 ms (`wiki-revalidation.service.ts:23`); use 30 s for automatic saves and flush when the room closes. Each save also drops the world's visibility cache, so load-test this. Search needs no work now.

## 5. Secret sections

- **Only the owner and Authors/GMs join rooms.** Players never do, even for a text without sections, because a refusal would reveal that one exists. Players keep today's form and Save on their own characters; their saves reach the room through reconciliation.
- **A removed section can come back.** Deleting its row deletes who it was granted to, so Ctrl+Z two seconds later would lose the grants. The id can also come back much later: from a browser that was offline, a cut and paste between two texts of the record, or a state that was never saved. A save therefore deletes the section at once, as any other writer does, and stores its body and grants in `removed_sections`. A room's save that brings the id back under the same record gives it the grants back when its words are those that were removed. Grants of players who left meanwhile, or that start at a deleted event, stay gone.
- **Nobody reads other words than before.** When the words differ, no grant is left, or the section was deleted in a form, through MCP, by Undo, or by Restore, it comes back shared with nobody, and its id is added to `unsharedSectionIds`. Restore and forms never give grants back. A daily job empties the body and grants after 30 days, unless the record has unsaved words. It deletes the row after a year, or with its record; until then, a return is still announced.
- **The notice waits for an author who can act on it.** `sections-separated` holds every section in `unsharedSectionIds` that nobody can read. The room sends it to everyone who may edit when a section is added, and to each of them on joining, until a client answers `sections-seen` or the section is shared.
- **A pasted section gets a new id** when its own belongs to another record, or to another text that still has it, or was removed from another record, where it can come back.
- Grant counts stay out of the shared document.
- Browser copies hold secret text. Delete them on sign-out and when access is refused.

## 6. Blue/green

- Correctness never depends on one process: saves merge under the record lock.
- `live-slot` changes before `traffic-slot`, by up to 30 s. An old slot that stops being live waits 45 s, saves its rooms, closes sockets with "service restart", and refuses joins. Clients reconnect with random delay. A reverted switch cancels the timer.
- The installed `loreum-deploy` comes from the live release and does not build `packages/rich-text`. Deploy 0.17.0 with its own copy of the script.
- During the overlap, text syncs between slots at each save; cursors don't.
- `shutDown` gains a first step: save rooms, close sockets, then `server.close`. From then on each answer closes its connection, because Node otherwise waits for as long as a client sends requests over one it keeps open.
- `/v1/health` reports open rooms. No Caddy change is expected.

## 7. Offline and stale clients

- `lib/co-editing/kept-copies.ts` keeps a copy of the document in IndexedDB while it has changes that the server hasn't saved, and deletes the copy once they are saved. Each open editor has its own copy, stored with its account, record, field and `epoch`. Opening the text merges the copies that closed editors left. Rejected: `y-indexeddb`, which keeps every text that was ever opened, secret sections included, and stores neither the account nor the `epoch`.
- Signing out asks first when there are unsaved changes, then deletes the account's copies in every tab. An account never sees another account's copies: the ticket says whose it is (`userId`), and the editor stops when that isn't the account it opened for.
- When the server closes the socket with 1012 four times in a row while it lacks changes of this tab, the changes are offered to be copied and the server's document is loaded. Their copy is never merged again, so a change that the server always removes can't keep a browser reconnecting.
- A ticket request that gets 503 is repeated with a growing delay, up to 30 s, and the author can go on writing.
- The editor sends `sections-seen` when an author presses "Got it", and only for sections that are in the text at that moment.
- Done sends `save-now`, so an author who closes a text doesn't wait for the pause that starts a save.
- **Different `epoch`:** merging would duplicate the text. Show the kept copy as a recovered draft instead.
- **Different `schemaVersion`:** refuse and ask for a reload, because an old client can delete content its schema doesn't know.
- Access lost while offline: say so and offer to copy the unsent text before clearing it.
- 0.16 drafts in local storage are offered once through `RestoredDraftNote`.
- A 0.16 tab left open can still overwrite a whole lore or entity text. History keeps the replaced text.

## 8. Records

- **Presence** uses the same socket, with an authors-only room per record. A separate SSE stream was rejected because these pages already need a socket.
- **Refresh** uses a room per person and page, so that a player's page can hear something else than an author's. `afterCommit` publishes the changed records on Redis. An author's page hears "changed" after any change in the world, with the ids of the records when co-editing saved only their texts, so that typing makes no other page load again. For a player's page, the server reads the page as that player and says "changed" only when a digest of it differs from the last one, so neither a notice nor its timing tells of a hidden record. The page then loads its usual requests again, but an open form keeps its values.
- **Same-value conflict.** Forms send `expected`: the opening value of each changed field. The server compares under the lock. If a stored value differs, it returns 409 `changed_meanwhile` with the names of the fields and saves nothing. The form reads the record again, merges what only one person changed, and shows both values for what both changed. Choosing one saves it over the value that was shown.
- Custom fields already merge by key (`entities.service.ts:665-706`), so forms must send only the keys they changed. MCP tools that replace a whole text take the text it was written from (`shownTexts`), or for a scene its hash (`baseContentHash`). Clients that send neither replace what is stored, as before; History has the earlier version.
- Apply it in `useSectionEdit`, the event sheet, relationships and the style guide.

## 9. Seats

- Replace `TEAM_PLAN_AVAILABLE`. `includesAuthors` comes from the account's **actual** plan (`accountPlan`), never the "everyone is Team" fallback. Seat total is always `seats - 1`. With billing off, only complimentary Team accounts qualify.
- Authors who join are never grandfathered, and `recordBillingStart` skips authors. Existing grandfathered authors stay uncounted.
- **Billing on:** add monthly and yearly Team seat prices as an optional pair, so the current all-or-nothing Stripe settings still start. Extend `stripe-subscription.ts:71` (always Pro today), Team checkout and Pro→Team. Add `setSeats`, modeled on `setStorageAddon`: more seats apply once paid; fewer are refused below seats in use.
- **Billing off:** show "2 of 3 seats used, complimentary" with no price or seat buttons.
- Members page: extend `members-panel.tsx`. Invite and remove already exist.

## 10. Migrations, flag, dependencies

**Migrations (expand only):**

1. `text_documents`.
2. Ledger columns, nullable or with a default, with the usual 5-second lock timeout.

A daily maintenance job deletes documents whose record is gone. After a rollback, 0.16 ignores the table and reconciliation catches up later.

**Flag: `CO_EDITING_ENABLED`, off by default.** Turn it on after 0.16 drains; it is also the off switch. While off, texts use today's form. Seats don't depend on it.

**Dependencies (pin exactly):**

| Package                                                                       | Reason                                                                                             |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `yjs`, `y-protocols`                                                          | Merging and presence                                                                               |
| `@tiptap/extension-collaboration`, `-collaboration-caret`, `@tiptap/y-tiptap` | Editor binding; the extensions must match TipTap 3.34.0, while `y-tiptap` has its own version line |
| `@hocuspocus/server`, `/provider`, `ws`                                       | Transport                                                                                          |

## 11. Tests

- **Round trip:** all fixtures, plus random concurrent edits.
- **Integration, two API instances on one database:** simultaneous edits; an MCP edit, undo and rename during typing; a crash before saving; a switch and a revert.
- **Access:** wrong origin, expired or reused ticket, player refused, removal mid-session closes the socket, no section text in any player response (extend `canary-leak.spec.ts`).
- **History:** one entry for two people; a new entry after an outside change; export after an extended sitting; Restore with sections; grants survive delete then undo.
- **Conflicts:** same field, different fields, same new value.
- **Seats:** billing off with no plan, Pro, and complimentary Team; two people accepting the last seat; billing start.
- **Browser:** two sessions, going offline, keyboard and screen-reader status.

**Load test.** `ops/test/co-editing-load.sh`, measured on 2026-12-24 with the production build on 6 cores shared by the API, Postgres, and Redis, and simulated authors who typed without a break. The targets are 2 s from the last key to saved, no word unsaved for more than 10 s, and 20 s to stop. Times are the median and the 95th percentile. "Requests" are ordinary ones that people made meanwhile.

| Case                                          | Last key to saved | Oldest unsaved word | Longest pause | Memory | Requests      |
| --------------------------------------------- | ----------------- | ------------------- | ------------- | ------ | ------------- |
| 50 texts, one author each                     | 2.1 / 2.5 s       | 5.9 / 8.3 s         | 28 ms         | 0.8 GB | 29 / 83 ms    |
| 100 texts                                     | 2.2 / 3.1 s       | 6.2 / 8.5 s         | 78 ms         | 0.8 GB | 51 / 149 ms   |
| 200 texts                                     | 8.1 / 9.4 s       | 11.6 / 15.2 s       | 96 ms         | 1.1 GB | 100 / 307 ms  |
| 200 texts, before connections were limited    | 10.0 / 12.5 s     | up to 19.3 s        | 199 ms        | 1.1 GB | 12.2 / 18.5 s |
| 10 people in one text                         | 5.6 / 8.5 s       | 9.1 / 11.4 s        | 112 ms        | 1.1 GB | 20 / 44 ms    |
| 97,000 characters of prose, 2 authors         | 3.0 / 7.7 s       | 7.7 / 9.4 s         | 23 ms         | 0.7 GB | 20 / 43 ms    |
| 97,000 characters of dense formatting         | 4.0 / 7.9 s       | 9.1 / 10.8 s        | 79 ms         | 0.7 GB | 20 / 44 ms    |
| A form replaces 5,900 paragraphs              | 3.5 s             | 5.7 s               | 0.4 s         | 0.6 GB | 24 / 185 ms   |
| A form replaces 97,500 characters of dialogue | 3.4 s             | 7.9 s               | 0.3 s         | 0.7 GB | 21 / 130 ms   |
| A form replaces a table of 3,300 cells        | 3.8 s             | 6.0 s               | 0.3 s         | 0.8 GB | 20 / 143 ms   |
| 8,000 paragraphs, over the limit              | 3.9 s             | 7.1 s               | 0.9 s         | 0.8 GB | 22 ms / 1.2 s |
| 24,000 paragraphs, over the limit             | 9.4 s             | 26.6 s              | 4.6 s         | 1.1 GB | 37 ms / 8.0 s |

| Case                                                     | Result                                                                                    |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Restart with 200 texts being written                     | stopped in 20.3 s, ready 4.7 s later, everyone back 13.9 s after that                     |
| 200 connections lost at once                             | back after 7.3 s, the last after 19.3 s; requests 490 ms / 3.2 s                          |
| Switch between two processes, 100 texts, 30 open in both | everyone back after 12.4 s, the last after 16.1 s                                         |
| 12 rounds of 100 texts opened, written in, and closed    | heap 142 MB after the 2nd round and 149 MB after the last, resident memory 826 and 839 MB |
| 6,500 paragraphs                                         | not opened for writing together, because they exceed 12,000 elements                      |

No word was lost or stored twice in any case. In a text with several authors, the others go on typing after someone's last key, so it is saved at the 10 s limit. One process keeps to the targets with about 100 texts written in without a break. Beyond that the queries of the saves use all of its main thread. The pause of a replacement is Yjs' cleanup of the many deleted blocks, whose time grows with the square of their number. The two cases over the limit were measured before it was lowered, and are the reason for it.

## 12. Work packages

| WP  | Work                                      | Owns                                                                                            | After                |
| --- | ----------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------- |
| 0   | Round-trip spike, then shared package     | `packages/rich-text`, `web/components/rich-text/{schema,markdown,secret-sections}.ts`           | none                 |
| 1   | Seats and Team billing                    | `api/billing`, `api/members`, `web/components/members`, `web/components/billing`                | none                 |
| 2   | Sittings, Restore, digests, change events | `api/audit`, `api/notifications`, history UI, ledger migration                                  | none                 |
| 3   | Socket, tickets, revocation, draining     | new `api/collab`, `shutdown.ts`, `main.ts`, `queue-worker-gate.ts`                              | none                 |
| 4   | Document storage, reconcile               | `api/collab/documents`, `api/sections`, `api/audit/record-texts.ts`, `text_documents` migration | 0, 2, 3              |
| 5   | Co-editor, offline, status, "Here now"    | `rich-text-editor.tsx`, new `web/components/co-editing`, text pages                             | 0, 3; finish after 4 |
| 6   | Record presence, refresh, conflicts       | `section-edit.tsx`, update DTOs and field checks                                                | 2, 3, 4              |
| 7   | Load test, docs, release                  | docs, changelog, roadmap, What's New                                                            | all                  |

WP0–3 can run in parallel. WP4 and WP6 both edit the entity service, so run them in order. WP1 adds one call to WP3's `access-changed` publisher; agree on its signature first. Only one package at a time should edit `schema.prisma`.

## Scope decisions

- Players keep the form with a Save button for their own characters.
- When a complimentary Team plan ends while billing is off, authors who already joined keep editing, and the owner can't invite more.
- Short texts inside a form with other fields, such as an event's description, keep the form's Save button.
- Readers see each saved version of a co-edited text at once.

## Verified and assumed

**Verified by reading:** everything cited to a file, plus: no Yjs or Hocuspocus in the lockfile, and one API process per slot.

**Assumed, to check:**

- Hocuspocus's hooks fit this design and it works with this Node and Nest version.
- TipTap collaboration packages exist at 3.34.0.
- Cloudflare WebSockets are on for the zone, and the tunnel and Caddy pass upgrades and keep them open across a file switch.
- Production cookies and origins match the documented setup.
- The 2 s, 10 s, 30 min, 4 h and 45 s values are starting points to tune.
