# Import from other tools (0.19)

## Scope

An author uploads files, sees what Loreum made of them, corrects it, and saves it into a new or an existing world. No AI is used.

- **Spreadsheets:** `.csv` and `.xlsx`. Every sheet is one kind of record, and its columns are matched to fields.
- **Markdown:** `.md` files, or a `.zip` of a folder such as an Obsidian vault.
- **World Anvil:** the `.zip` that World Anvil's own export makes.

Out of scope: relationships, timelines, maps, and a copy of the source's page layout.

## What is known about World Anvil's export

World Anvil says that the export is a zip archive with the world's contents in JSON. It has published no list of the fields. The reader is built from three public sources: that statement, the article schema of World Anvil's published API, and open-source converters that read exports. Our samples are invented from them. Each `.json` file holds one record with `title`, `entityClass` or `templateType`, `state`, `isDraft`, `content` in BBCode, `tags`, `category`, and the prompts of its template. The export lists pictures and doesn't contain them.

The page says that this import is new and asks the author to check the result. A file that the reader can't use is named in a warning.

## Stages

```mermaid
flowchart LR
  upload --> read[read job] --> proposal --> review
  review -- choices --> review
  review -- confirm --> save[save job] --> world
```

1. `POST /me/imports` keeps the files in private storage and adds an `imports` row.
2. A job in the `imports` queue turns the files into a **proposal** and deletes nothing. A person who reads a spreadsheet again with other columns gets the earlier review back when that fails.
3. The review is computed from the proposal, the author's choices, and the world as it is now. Every change of a choice computes it again, so clashes and warnings match what will be saved. It also says when the world can't take the import, such as at the plan's limit on worlds.
4. The author confirms, which fixes the name, kind, and action of every record as the review showed them. A job in the `import-saves` queue uploads the pictures and saves the records. One import of a person is saved at a time.
5. The files and the proposal are deleted after saving, when the author cancels, and 7 days after the upload.

An import belongs to the person who uploaded it, and nobody else can read it. For an existing world they must be able to write as an author, which is checked at the upload, in the review, and again in the save job.

## The proposal

`imports/proposal.ts` defines it. It names no source tool: a list of records and a list of warnings. A record has a key, a kind, a name, the place it came from (file, and row or page), a group for changing many at once, Markdown text, fields, other names, tags, pictures, secret sections, and whether it is secret. Everything after the reader uses only the proposal, so the later import of PDFs can produce one and use the same review and saving.

Links between records are written by key and become `[[Name]]` when saved, after the author has renamed or skipped records. A name that several records share gets its type as a prefix.

## Choices

| Choice                    | Default                                                                      |
| ------------------------- | ---------------------------------------------------------------------------- |
| Kind                      | From the source's type, front matter, folder, or sheet name; else an article |
| Name exists in the world  | Spreadsheets update the record, other sources skip theirs                    |
| Name repeats in the files | Make another, with a number after the name                                   |
| Secret                    | On when the source says so                                                   |
| Import everything hidden  | Off. On, it hides every record, whatever else is chosen                      |
| Pictures                  | Imported                                                                     |

An update replaces the texts and fields that the file has, adds tags, other names, and pictures, and keeps everything else. It never makes a secret record open.

A value that doesn't fit its field, and a field past a limit, is added to the record's text and named in a warning.

## What is secret

- A record is secret when its source says it is private, a draft, hidden, unpublished, a spoiler, or for the GM. The mark can be a property, a column, a tag, a folder, or a part of the name, such as "The hatch (draft)". `text/hiding-words.ts` has the words, in English, German, French, Spanish, Italian, and Portuguese.
- Comments, spoilers, secret callouts, HTML that its attributes hide, and headings such as "Secrets" or "GM notes" become secret sections.
- Text whose HTML is nested too deep to read becomes a secret section as it was typed, because it could show what an element hides.
- No list of words is complete. The author can therefore import everything hidden, and when the world is public or open by link, the review says beside the save button how many records everyone will be able to read.
- A mark that may mean hidden and can't be understood, such as `visibility: friends`, hides too, and the review lists it. So does a record, folder, tag, or heading whose whole name is one hiding word, such as "Referee" or "Draft", because that can also be the name of something.
- A column of notes or comments, and a property of that name, goes to the record's Notes, which only authors read. An article has no Notes, so there it becomes a secret section.
- A Spoiler column with words in it hides the record and keeps the words in its Secrets.
- A category that is only a mark, such as a `GM` folder, isn't created, because everyone can see a world's categories.
- Pictures inside a secret section or Notes stay there and are not added to a gallery.

The import is available only where secret records and secret sections are turned on, so nothing marked secret can be saved as open.

## Saving

All records are saved in one `AuditLedgerService.batch`, which one undo takes back. A large import is saved in parts of up to 100 records and pictures, each with its own entry in the history. The part's result is written to the import's row in the same transaction, so a job that runs again continues after the last saved part and never saves a record twice.

Each run of the save job writes its own id to the row, and a part is saved only while that id is still there. A run that was taken for dead can therefore not save beside its replacement. A save without progress for ten minutes goes back to the review.

Before each part, the job checks that the author may still write in the world. A record counts as saved while it is in the world and neither its part nor its own change is undone; otherwise the review shows it again and saving creates it again.

A plan limits how many changes a world's history holds. An import can push out older changes, and undoing it adds as many changes again, so its oldest parts can fall out of reach. The review says so before saving, and the undo dialog says how many records will stay. The entries of an import aren't counted as one, because the limit is there to bound what the history stores.

When saving fails, the review opens again with the reason. If earlier parts were saved, it says how many records are in the world and lists their history entries. A world made for the import stays when saving fails, and saving again goes on in it.

The world's history lists an import as one entry, and its undo as another. The import's entry opens to the entries of its records, where an author can undo one record or one part as before. Undoing the whole import from the history starts the same job as the import's page, so only the person who imported can do it, and only while the import is kept.

Undoing an import is a job in the same queue as saving, because thousands of records take minutes. It undoes one part after the other through `AuditLedgerService.undo`, the newest first, and checks before each that the author may still write in the world. A run after a crash goes on with the parts that are left. When a part can't be undone, such as after a later change to one of its records, the job stops there and the page says how many parts were undone.

Ordinary creation checks everything: the services that REST and MCP use do the writing, so plan limits, name rules, field types, and storage limits are the same.

## Untrusted files

- Uploads are written to disk under names that Loreum makes up, and archives are unpacked in memory, so a path in an archive is only a label. Paths that are absolute or climb out of the archive are refused.
- The number of files in an archive, the unpacked size of each, and the total are limited. The limits count the bytes that unpacking really produces, whatever sizes the archive states. An archive that names a file twice is refused.
- Files are read in a queue job, in a thread of its own with limits on its memory, on the time it works, and on the time it takes in all, so a hostile file can't hold up the API. One import of a person is read at a time, and reading stops when they cancel it.
- HTML nested past a limit isn't parsed further, because the parser's time grows with the square of the depth.
- A proposal has limits on its records, on every text and list in a record, on its pictures, on its characters in all, and on its size as JSON. Only planning threads parse it, never the thread that answers requests.
- A picture is accepted by its content, through `ImagesService.upload`.
- HTML becomes Markdown. Scripts, styles, and frames are dropped, and links keep only web and mail addresses.
- No address in a file is ever fetched. A remote picture becomes a link.
