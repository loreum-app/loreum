# Unlinked names

An author sees where a record's name, or another of its names, is written in the
world's texts without a link, and links those places or marks them as not meant.
Records are the ones a `[[link]]` can point at: entities, lore articles,
timeline events, and quests. Texts are the ones the reference index reads
(`readSourceTexts`), secret sections included.

## Where it is shown

| Place               | Shows                                                                       |
| ------------------- | --------------------------------------------------------------------------- |
| Unlinked names page | Every record with places, the most first, and the names two records share   |
| The same page       | "Names left unlinked": every name that authors said no to                   |
| A record's page     | "Mentioned but not linked": the places in other texts that name this record |
| That record's page  | "Names without a link": the names in this record's own texts                |

A scene's page and every place in the first two lists link to the names in that
one text. A record's page has neither list for players or in a read-only world.

Each place shows its sentence with the name marked. Authors only: the routes
need `read-all` to look and `author` to change something.

## What counts as a place

`packages/references/src/unlinked-names.ts` finds names in one text. It is pure
and reads the text once.

- **Whole words, longest first.** A name starts and ends at the edge of a word.
  Where two names overlap, the one that starts first wins, then the longer one,
  and a longer name that is already linked leaves nothing inside.
- **Possessive.** In "Ilsa Vane's", the name alone is linked.
- **Plural.** "Ember Hounds" is a place of "Ember Hound", unless a record has
  the plural as its name.
- **Scripts without spaces.** Han, kana, Thai, Lao, Khmer, and Burmese names
  match inside a run of text. A katakana name must be the whole katakana word. A
  Korean name may be followed by a particle.
- **Skipped:** code, indented code too, links with all of their text, images,
  addresses, HTML and section markers, headings, footnote labels, existing
  `[[links]]`, escaped text, a name that a line break splits,
  and a record's own texts for its own names.

A place is **sure** or **less sure**. Less sure are:

- a single word that is also a common English word ("Will", "Hope"), and a name
  of one or two letters
- a name written in lower case where the record's has capitals; a common word in
  lower case is no place at all
- the plural of a single word, or of a person's or a place's name
- a name with other accents than the record's
- a name joined to another word with a hyphen
- a Han, Thai, Lao, Khmer, or Burmese name of two characters or fewer

The list of common words is written by hand and is English. A world in another
language gets the other rules.

## Linking

A link names the record by the name that matched, so nothing is written into the
text that its words don't already say: `[[Ilsa Vane]]`, or
`[[Ember Hound|Ember Hounds]]` when the words differ from the name. When several
records have the name, the author chooses one, and the link gets a type prefix
(`[[Location:Saltmere|Saltmere]]`). When a prefix doesn't tell them apart,
another name that only this record has is used. When there is none, the place
says so and can't be linked. Every link is read back with `parseReferences`
before it is offered, because a name such as "[REDACTED]" breaks it.

A place is known by its text, its sentence, and the words. The server finds the
places again in the locked text and links the ones that are still there; it
reports how many were not. Nothing is written by a position the browser sent.

`AuditLedgerService.batch` records everything as one operation, one entry for
each record changed, and undoing the first entry undoes all. The texts are
written with `writeSourceTexts`, like a rename's rewrites. One action changes at
most 20 records, so it and its undo hold the world's locks for a few seconds. An
answer names the records that are left, and the page links in those without
another search of the world. It shows how far it is, and takes all the steps
back with one undo.

"Link all" takes the sure places alone. "First in each text" links one place in
each text that has no link to the record yet.

## Secrets

A link can say more than the words: that they name a record, and which one. For
the public and for the world's players, a place carries a warning when they can
read the text and the record, or the name the link would use, is hidden from
them. `Visibility` decides both. A text that only some players can read (a
shared section, a revealed record, the secrets of a player's character) counts
as readable. "Link all" leaves these places out, and the server refuses to link
one unless the request says that the author saw the warning.

A secret name that is found is never part of "link all". Where others can read
the text, it also gets no link by another name: `[[Corin|Wraith]]` would say
whose secret name "Wraith" is, even when another record is openly called that.

## "Not this one"

`unlinked_name_dismissals` keeps, for a record, a hash of the text's address,
the sentence, and the words, never the words themselves. A place comes back when
its sentence changes. Places that read the same, such as the lines of a list,
have the same hash, because linking one would renumber the others; the button
says how many a no covers. The answer to a no or a link says what the open list
has left in the changed records, so going through a list needs no other search
of the world. "Ignore this name" keeps a row without a text and hides
every place of that name for that record. Both can be taken back.

The Unlinked names page lists every name with a no that still applies, for each
record: never suggested, or with how many places were refused. It opens to those
places. The search of the world counts them as it goes. For the names that are
never suggested, the names of the records with a row are hashed and compared, so
such a name is listed when no text has it.

A row that matches no name or no place hides nothing, so it isn't listed. That
happens when a record is renamed or deleted, or a sentence changes. The row is
kept, because an undo can bring the name or the sentence back, and the no then
applies and is listed again.

After a no, the page adds the name to the list itself. When one is taken back,
it searches the world again, because the places belong among the open ones.

They are not in the world's history: they change no record, and an entry for
each would hide the edits that do. They are not in the project export either.

## Texts that are open for editing

Where authors write together, an open document takes in every committed ledger
change of its record. This feature writes through the ledger and nowhere else,
so linking needs no code of its own. Words that are typed but not saved yet are
not in the text that is searched. A place whose sentence is being edited is
reported as changed.

## Linking many records in fewer queries

The ledger can lock, read, and record many records in a few queries
(`captureAll` and `recordAll`), so `linkIn` can become one step for all records of
a request: `captureAll`, one `readTextsOfSources` for each model, the texts
written with `update-rows.ts`, and `recordAll`. Then `MAX_LINKED_RECORDS` and
the page's `RECORDS_AT_ONCE` can go up together. The undo needs no change.

## Speed

The search reads the texts when it is asked, with no index of its own. Measured
on the test server while it ran other tests, in worlds of invented names whose
texts have 300 to 3,700 characters:

| Request                                             | 3,000 records | 20,000 records |
| --------------------------------------------------- | ------------- | -------------- |
| The whole world, or one record's names in all of it | 4 s           | 27 s           |
| One record's texts                                  | 0.3 s         | 1.1 s          |
| Linking 20 records                                  | 1.6 s         | 3.5 s          |
| Undoing that                                        | 1.1 s         | 1.0 s          |
| Longest time without answering others               | 0.2 s         | 0.2 s          |

- **One text can't hold up the process.** The names are in a tree by their
  words, so a text is read once however many names start alike, and the places
  of a name that many records have share one list. The search and the building of
  the tree pause every 15 ms.
- **One person can't hold up the others.** Two searches of whole worlds run at
  once in a process, one for each person and each world. Searches of a few
  records have two turns of their own. A search ends when its client leaves.
- **The page searches the world once.** After a change it reads only the changed
  records again and puts their counts in. A record's page searches when the
  author asks.

## Rejected

- **A table of places kept up to date.** A new or changed name would make every
  text of the world stale, for a list that is opened now and then.
- **A queue job for the whole world.** It would need a stored result and a
  progress view, for a wait of a few seconds.
- **An index for searching the workspace.** Such an index stores folded words
  without the positions, links, and code around them.
