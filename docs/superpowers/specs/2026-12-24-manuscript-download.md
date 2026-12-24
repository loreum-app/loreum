# Manuscript download: Word and EPUB

People who can edit a world download a work, or chosen chapters of it, as `.docx` or `.epub` from the work's page.

## What the file holds

- The title, the author name typed in the dialog, the headings of the work's parts, and each scene's text in reading order, with a scene break between scenes. The work's format names the parts ("Episode 3: The Ferry").
- Parts without text are left out.
- `[[Links]]` become the words they show. Web links stay links; links to pages of Loreum become plain words.
- Scene titles, summaries, style notes, and comments are left out, and so are HTML comments (`<!-- -->`) in the text.
- Scene text can't hold secret sections (`SECTION_FIELDS`), so there is no choice to include them. Any section marker in the text is removed.
- A footnote is written once, however often the text refers to it. In an EPUB, every reference links to it. Each of Word's footnotes has one reference, so later ones are `NOTEREF` fields that show its number.
- Pictures come from the world's own image storage, for images the person may open. A picture from another address is never fetched; its caption is written instead. Pictures are re-encoded, which removes their metadata, such as where a photo was taken.
- The files' metadata has the title, language, typed author, and date. An empty author is left empty. The EPUB identifier is a hash of the work's id, so a reading app replaces the earlier copy of the same book.

## How it runs

`POST /projects/:slug/export/manuscript` is a POST so the author name and the chapter list stay out of access logs.

1. `ProjectExportService` gives it one of the archives' slots and leases, with a daily limit of its own. It never uses a backup's slot.
2. `manuscript-source.ts` reads the scenes from one snapshot, then the pictures from storage, up to 3 million characters, 200 pictures, and 60 MB of pictures. More gets `422`, which asks for fewer chapters.
3. `build-manuscript.ts` makes the file in a worker thread with a heap limit of 768 MB, which holds everything but the pictures and the encoded file. The encoded file stays small because the writers count about how many bytes of XML they write, and stop at 100 MB: a short text can stand for much more, such as one long address that thousands of links share. In tests with texts made to use the most memory, the API's process grew by at most 0.9 GB, without pictures. The pictures and the file together have 75 seconds, as proxies give up on a silent response soon after. Reading Markdown and writing a long book take seconds of CPU, and must not stop the API from answering.
4. The finished file is sent with its length. A failure before then is an ordinary error, and a cut-off file is shorter than its declared length.

`markdown-blocks.ts` is the only code that knows Markdown. It turns a scene's text into plain blocks, which `word-file.ts` and `epub-file.ts` write.

## Libraries

- **`docx` for Word.** It is MIT licensed, has frequent releases and wide use, runs without native code, escapes text for XML, and supports heading styles, footnotes, numbering, headers, and right-to-left text. Its small dependencies are `fflate`, which the API already uses, and `nanoid`. It builds the document in memory, which the limits above bound. Writing WordprocessingML ourselves would allow streaming, at the cost of maintaining a complex format.
- **`remark-parse` and `remark-gfm`**, which the web app uses to show the same text.
- EPUB is XHTML in a ZIP file, written with `fflate`. The format needs an uncompressed first file, which `ZipStream` doesn't write, and the whole file is in memory anyway.

## Layouts

- **Standard manuscript:** Times New Roman 12 point, double spaced, indented first lines, one-inch margins, a title page with a rounded word count, and a header with the author, short title, and page number.
- **Plain:** Georgia 11 point, space between paragraphs, and a page number at the foot.

The paper is US Letter for English without a region and for countries that use it, and A4 otherwise.
