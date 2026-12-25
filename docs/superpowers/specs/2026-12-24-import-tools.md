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
2. A job in the `imports` queue turns the files into a **proposal** and deletes nothing.
3. The review is computed from the proposal, the author's choices, and the world as it is now. Every change of a choice computes it again, so clashes and warnings match what will be saved.
4. The author confirms, which fixes the name, kind, and action of every record as the review showed them. A second job uploads the pictures and saves the records.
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
| Pictures                  | Imported                                                                     |

An update replaces the texts and fields that the file has, adds tags, other names, and pictures, and keeps everything else. It never makes a secret record open.

A value that doesn't fit its field, and a field past a limit, is added to the record's text and named in a warning.

## What is secret

- A record is secret when its source says it is private, a draft, hidden, unpublished, or for the GM, and when such a mark can't be understood.
- Comments, secret callouts, and headings such as "Secrets" or "GM notes" become secret sections.
- Pictures inside a secret section stay in that section and are not added to a gallery.

The import is available only where secret records and secret sections are turned on, so nothing marked secret can be saved as open.

## Saving

All records are saved in one `AuditLedgerService.batch`, which one undo takes back. A large import is saved in parts of up to 100 records and pictures, each with its own entry in the history. The part's result is written to the import's row in the same transaction, so a job that runs again continues after the last saved part and never saves a record twice.

When saving fails, the review opens again with the reason. If earlier parts were saved, it says how many records are in the world and lists their history entries. A world made for the import stays when saving fails, and saving again goes on in it.

Ordinary creation checks everything: the services that REST and MCP use do the writing, so plan limits, name rules, field types, and storage limits are the same.

## Untrusted files

- Nothing is written to disk, so a path in an archive is only a label. Paths that are absolute or climb out of the archive are refused.
- The number of files in an archive, the unpacked size of each, and the total are limited. The limits count the bytes that unpacking really produces, whatever sizes the archive states. An archive that names a file twice is refused.
- Files are read in a queue job, in a thread of its own with limits on its memory and on the time it may go without an answer, so a hostile file can't hold up the API.
- A picture is accepted by its content, through `ImagesService.upload`.
- HTML becomes Markdown. Scripts, styles, and frames are dropped, and links keep only web and mail addresses.
- No address in a file is ever fetched. A remote picture becomes a link.
