# Workspace search

A writer presses Ctrl+K (Cmd+K on a Mac) on any workspace page, types a few
words, and opens the right record. A search page shows more results, with
filters by kind. Search runs in Postgres with full text matching and pg_trgm.

## What is searched

| Kind                                        | Fields                                                                                                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Characters, locations, organizations, items | name, other names, status changes, summary, description, backstory, notes, secrets, role and species, region and condition, ideology and territory, voice notes, custom field values |
| Lore                                        | title, text, infobox                                                                                                                                                                 |
| Timeline events, eras                       | name, description                                                                                                                                                                    |
| Works, chapters, scenes                     | title, synopsis, notes, description, manuscript, style notes                                                                                                                         |
| Plotlines, plot points, plot structures     | name, description, thematic statement, label, guidance, beats                                                                                                                        |
| Quests                                      | name, summary, reward, notes, recommended level, the flowchart's cards and options                                                                                                   |
| Conversations                               | name, notes, lines and directions                                                                                                                                                    |
| Maps                                        | name, layers, regions, routes                                                                                                                                                        |
| Relationships                               | both labels, description                                                                                                                                                             |
| Tags, style guide, members' notes           | name; every field; title and body                                                                                                                                                    |
| Secret sections                             | the section's words, as part of the record that holds it                                                                                                                             |

Left out: comments (a discussion, listed on the record and in the
notifications), picture captions, lore categories and custom type names (they
are filters), the world's own description, members, change history, dates,
gender, pronouns, and age.

## Index

`search_entries` has one row for each piece of text that one rule decides who
may read. A record's open summary, its `secrets` field, each other name, and
each secret section are separate rows, so no row mixes open and secret text.

| Column                               | Meaning                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `source`, `partId`, `field`, `chunk` | The table, row, and field the text comes from (primary key). Text over 8,000 characters is split into overlapping chunks. |
| `projectId`, `kind`, `recordId`      | The world, and the record a result opens                                                                                  |
| `gates`                              | Other records that hide this text when they are hidden, such as both ends of a relationship                               |
| `secret`                             | The source row's own marker                                                                                               |
| `authorsOnly`                        | Text only authors may read anywhere                                                                                       |
| `isName`, `nameKey`                  | Names, folded for comparison                                                                                              |
| `text`, `words`                      | The text, and its words as a tsvector. A name has no `words`: it is found through a trigram index on `nameKey`.           |

Folding lowercases, decomposes, and removes accents. `search_fold` in SQL and
`foldText` in TypeScript apply the same rules, and a spec compares them. Words
are split at anything that isn't a letter, a mark, or a digit, without a
language's stemming or stop words. Scripts written without spaces are indexed
as overlapping pairs of characters.

### Why triggers and not the queue job

Triggers on the source tables write the rows, in the transaction that changes
the source.

- A name rewritten in a hundred texts, an undo, a restore, an import, a
  delete, and a raw SQL fix all update the index, with no code in the writers.
- The index can't be behind its source, so text that has become secret is
  never found through an old row.
- During a blue/green switch the previous release writes without knowing the
  index exists, and the triggers still run.

Each row is computed from its own source row alone, so one save never has to
update another record's rows. The `search-index` queue keeps one job, which
fills and rebuilds the index. Its listener waited for events that nothing
emits, and is removed.

## Secrecy

The `Visibility` a request already has decides everything; search adds no
rules of its own. For each query:

1. SQL finds every row that matches, without a limit. A restricted reader's
   query leaves out `authorsOnly` rows (except `secrets` of their own
   characters) and sections not granted to them.
2. Each row passes the reader's checks: `hides` for the record, the row, and
   its gates; `shows` for its own `secret` marker; the name at the story
   cutoff; `sectionsNow` for sections; `sheetSeenBy` for custom fields;
   `contentsShownTo` for what is on a map; `shownTagWhere` for tags; the
   notes service's own filter for notes.
3. Only rows that pass are combined into records, ranked, counted, and
   limited. A query of two words finds a record only when the reader may read
   both words.
4. The page's records are read again and pass `Visibility.redact`. Excerpts
   are cut from rows that passed step 2.

Typing mistakes are looked for only when no visible name matches, so whether
that second query runs depends on visible records alone. A query that takes
too long answers with an error that says so and nothing else.

"View as" uses the previewed player's `Visibility`, so it finds what that
player finds. The public wiki keeps its own list of names, unchanged.

## Ranking

1. The whole name equals the query
2. The name begins with it
3. Every word begins a word of the name
4. The name contains every word
5. The name has every word with a small typing mistake
6. The name has some of the words and the text the others
7. Only the text has the words

A main name comes before an other name, then shorter names, then the order of
kinds, then the alphabet. Text matches are ordered by field, a summary before
a manuscript, and texts that hold every word come first.

The last word of a query matches words that begin with it, and so do the
others. A word of one or two letters is looked for at the start of names and
as a whole word in text. Mistakes allowed: one for words of 4 to 7 letters,
two for longer ones.

## Limits

A query has at most 200 characters and its first 8 words are used. The search
route has its own throttle tier, high enough for typing, and a statement
timeout of 3 seconds.

## Migration and fill

1. Create pg_trgm and btree_gin, the table, the functions, and the triggers.
   The previous release keeps working: it doesn't read the table, and its
   writes run the triggers.
2. Each index is created with `CREATE INDEX CONCURRENTLY`, alone in its
   migration.
3. After the switch, the `search-index` job fills existing records. It works
   in batches of 100 rows, one transaction each, and saves its place in
   `search_fills`. It skips a row that someone is saving and returns to it.
   A scheduler starts the job every five minutes; it does nothing once the
   fill is finished. Until then results carry `preparing: true`, and the page
   says that older records may be missing.
4. `pnpm --filter api search:rebuild` starts the fill again. Rows are
   replaced in place, so search keeps working, and it is safe to run twice.

The unused `searchVector` columns on entities and lore articles stay until a
later contract release.

## Rejected

- **One row per record.** Open and secret text would share a row.
- **OpenSearch.** It would need its own copy of the secrecy rules, and it
  updates after the transaction.
- **Filtering hidden ids in SQL.** The rules for sections, sheets, and maps
  are TypeScript. Doing part of them in SQL would make a second set of rules.
