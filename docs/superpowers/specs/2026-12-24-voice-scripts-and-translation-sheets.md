# Voice scripts and translation sheets

## Scope

- **Voice script.** A spreadsheet with one row per spoken line, for recording.
- **Translation sheet.** A spreadsheet with one row per text of the quests and conversations, for one language. The filled sheet is uploaded, reviewed, and saved.
- **Changes since last time.** Loreum keeps the text that was last recorded, or last sent to translators, and later sheets show what is new, changed, or removed.
- **Game data.** The export has a table of translations for each language.

Out of scope: storing audio files, translating with AI, translating records other than quests and conversations, and showing translations in the app or on the wiki.

## What a sheet holds

| Text                            | Id in the sheet                  | Voice | Translation |
| ------------------------------- | -------------------------------- | ----- | ----------- |
| A spoken line or a reply        | the line's                       | yes   | yes         |
| A quest's name, summary, reward | the quest's, `_`, and the column | no    | yes         |
| A step's title and description  | the step's, `_`, and the column  | no    | yes         |
| An option of a choice           | the path's, `_Label`             | no    | yes         |

The ids and column names are those of the game data export. In a conversation, the names of endings and sections, what a check tests, and writer's notes are not texts a player reads, so they are left out. A text that is empty is left out too.

Texts are those the export gives, with links as plain words. When a linked character is renamed, the lines that say the name count as changed.

"Before" and "After" show the neighbouring lines, shortened. Conditions are the line's own, in words. The audio file name is the speaker's name and the line's id, so the end of the name still matches the line after a character is renamed.

## File format

`.xlsx`. Excel, Google Sheets, and LibreOffice open it with the right encoding, which CSV doesn't promise in Excel, and each cell says that it is text. A line that begins with `=`, `+`, `-`, or `@` therefore stays as written and never becomes a formula. The cells have the text format, so what a translator types that way stays text too. The translation column of a right-to-left language reads from right to left.

The API writes and reads the format with fflate and saxes, which it already uses for archives and SVG images. A spreadsheet library would add a large dependency for one table of text.

An uploaded sheet is untrusted, and a small archive can unpack to gigabytes whatever sizes it states. The API reads a sheet in a thread of its own, so other requests are answered meanwhile, and stops it at limits on time, memory, the bytes that are really unpacked, the rows, and the text. Two sheets are read at a time and eight more can wait, one for each person. A read whose request closes is dropped. It refuses an archive that has a name twice and a document type declaration. A formula, a number, or an error value in a cell that is read is refused with the row's number, since the words that were meant are gone.

A workbook can have other sheets, such as a translator's notes or the summary that Numbers adds. The API reads the first of its first 20 sheets that has the columns of a translation sheet.

## Data

| Table           | Holds                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `script_tracks` | One row per quest or conversation and purpose: recording, or one language                           |
| `script_texts`  | One row per text of a track: what was last sent, and the translation with the text it was made from |

A track with its texts is one record of the change history (`ScriptTrack`). Marking or saving a sheet is one change with an entry for each quest and conversation in it, and undoing it undoes them all.

### Texts of deleted lines

A track refers to its quest or conversation, and a text to its line, by id without a foreign key, as `quest_paths.endingLineId` does.

- The next sheet can then list a deleted line as removed, with its older text. The next mark that covers the line deletes the row and its translation.
- Until then the row is used for nothing else: it isn't counted and isn't in the game data.
- Undoing the deletion of a line, on this release or the previous one, brings its recording mark and translations back without restoring anything.

Deleting the row with the line would lose the "removed" rows, and translations would be lost for good when the previous release undoes a deletion, because its history entries don't hold them.

### Previous release

The migration only adds tables. The previous release never reads them, and its undo of a `ScriptTrack` entry is refused by the trigger that refuses undos of story facts.

## Changes

- A text is **new** when it was never marked, **changed** when it differs from what was marked, and **removed** when it was marked and is gone. For recording, a change of the speaker or of the direction counts as well.
- A line that another speaker got is **removed** in the first speaker's script. The stored row holds one speaker, so once the new speaker's lines are marked, the first speaker's script no longer lists it. When the first speaker's lines are marked before that, the row stays without a speaker, so the new speaker's script still shows the older line.
- A mark covers what the filters show. The page sends the version of the set it showed, and the API refuses the mark when the set has changed since.
- A downloaded file comes with the version of the set it was made from, which the browser remembers. For a file with every text, only the texts are compared, so a mark of a part of the set doesn't matter. When the set has changed since the download, the page says so before a mark and offers a new download, so an edit that isn't in the sheet is only marked when the author chooses it.
- Mark a set when its sheet is sent. Edits made after that show in the next sheet.

## Translations coming back

The language is read from the heading of the translation column. A row is matched by its id, and its original tells which text was translated.

| Row                                                             | What happens                            |
| --------------------------------------------------------------- | --------------------------------------- |
| Translation is empty                                            | Ignored; a saved translation stays      |
| No translation saved yet, or a different one                    | Saved                                   |
| The original in the sheet isn't the current text                | Saved, and marked as out of date        |
| The same, while the saved translation is up to date             | Not saved                               |
| Variables, tags, or formatting marks differ from the original's | Not saved unless the author asks for it |
| Unknown id                                                      | Not saved, and listed                   |

A sheet gives an out-of-date translation in a column of its own and leaves the translation cell empty, so an untouched row can't be taken for a new translation.

The review changes nothing. Saving sends the same file with the version the review returned, and the API refuses it when the story or the translations have changed since.

## Access

Authors only, on every route. In a world that the owner's plan made read-only, they can still download sheets. The records reach no player, wiki page, or search. Sheets include secrets unless they are turned off, as the game data export does: without them, the names of secret speakers and the notes on how a character speaks are left out.
