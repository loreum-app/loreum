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
| A record's page     | "Mentioned but not linked": the places in other texts that name this record |
| The same page       | "Names without a link": the names in this record's own texts                |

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
- **Skipped:** code, links and images, addresses, HTML and section markers,
  headings, existing `[[links]]`, escaped text, a name that a line break splits,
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
says so and can't be linked.

A place is known by its text, its sentence, and the words. The server finds the
places again in the locked text and links the ones that are still there; it
reports how many were not. Nothing is written by a position the browser sent.

`AuditLedgerService.batch` records everything as one operation, one entry for
each record changed, and undoing the first entry undoes all. The texts are
written with `writeSourceTexts`, like a rename's rewrites. One action changes at
most 100 records, which keeps it and its undo within a transaction's time; for
more, the page offers the rest.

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

## "Not this one"

`unlinked_name_dismissals` keeps, for a record, a hash of the text's address,
the sentence, and the words, never the words themselves. A place comes back when
its sentence changes. "Ignore this name" keeps a row without a text and hides
every place of that name for that record. Both can be taken back.

They are not in the world's history: they change no record, and an entry for
each would hide the edits that do. They are not in the project export either.

## Joining feat/writing-together

There, an open document takes in every committed ledger change of its record.
This feature writes through the ledger and nowhere else, so linking needs no
code of its own. Words that are typed but not saved yet are not in the text that
is searched. A place whose sentence is being edited is reported as changed.

## Speed

The search reads the texts when it is asked, with no index of its own.

Measured through the API on a desktop PC, with Postgres in Docker and another
request sent every 120 ms meanwhile:

| World                         | Whole world | One record | One text | Link 100 records | Undo it |
| ----------------------------- | ----------- | ---------- | -------- | ---------------- | ------- |
| 3,000 records, 6 MB of text   | 2 to 4 s    | 2 to 4 s   | 0.2 s    | 10 s             | 7 s     |
| 20,000 records, 40 MB of text | 11 to 16 s  | 12 to 15 s | 0.6 s    | 28 s             | 11 s    |

The other request waited half a second at most. The longest case took 30 s to
link and 17 s to undo while the PC was busy with other work; an undo has 30 s.
In the 40 MB, finding the names takes 3 s and the rest is reading the texts. The
time to link and to undo is the ledger's work for each record, as in a rename.

A scan hands the process back every 15 ms, two run at once in a process, and the
routes take 40 requests a minute from one person. A record's page searches when
the author asks.

## Rejected

- **A table of places kept up to date.** A new or changed name would make every
  text of the world stale, for a list that is opened now and then.
- **A queue job for the whole world.** It would need a stored result and a
  progress view, for a wait of a few seconds.
- **The search index of feat/workspace-search.** It isn't in this branch, and it
  stores folded words without the positions, links, and code around them.
