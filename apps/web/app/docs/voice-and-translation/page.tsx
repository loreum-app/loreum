import { PageHeader } from "@/components/page-header";
import {
  Callout,
  Code,
  DefinitionTable,
  DocLink,
  H2,
  P,
  Steps,
  Ui,
} from "@/components/docs/prose";

export const metadata = { title: "Voice scripts and translations" };

export default function VoiceAndTranslationDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Sharing & safety"
        title="Voice scripts and translations"
        lede="Get a spreadsheet of your story for recording voices or for translation, and see what changed since the last one."
      />

      <H2 id="download">Download a sheet</H2>
      <P>
        Open <Ui>Quests</Ui> in the world sidebar and go to{" "}
        <Ui>Voice and translation</Ui>. Authors/GMs can use this page. The file
        opens in Excel, Google Sheets, and LibreOffice.
      </P>
      <DefinitionTable
        head={["Sheet", "What it holds"]}
        rows={[
          [
            "Voice script",
            "A row for each line and each of the player's replies, with its speaker, how it is said, your notes on how the character speaks, the lines before and after, and a name for the audio file.",
          ],
          [
            "Translation",
            "The same lines, and the names, summaries, rewards, steps, and options of quests, with an empty column for the translation.",
          ],
        ]}
      />
      <P>
        Choose a speaker, quest, or conversation to download only that part. The{" "}
        <Code>Id</Code> of a line never changes, and it is the same in the{" "}
        <DocLink href="/docs/export#game-data">game data</DocLink>. The
        suggested audio file name ends with it, so your game can find the
        recording of a line.
      </P>
      <Callout title="Sheets can contain secrets">
        Clear <Ui>Include secrets</Ui> to leave out who secret speakers are and
        your notes on how characters speak. The lines themselves are always in
        the sheet.
      </Callout>

      <H2 id="changes">See what changed</H2>
      <P>
        When you send a sheet, choose <Ui>Mark as recorded</Ui> or{" "}
        <Ui>Mark as sent</Ui>. Later sheets say in the <Code>Change</Code>{" "}
        column which rows are new, changed, or removed, with the older text
        beside the new one. Loreum keeps a separate mark for each language, and
        marks only what the filters cover, so you can mark one actor&apos;s
        lines at a time.
      </P>
      <P>
        If a line changes between your download and the mark, Loreum tells you
        and offers a new download. It remembers downloads in the browser you
        used.
      </P>
      <P>
        A line also counts as changed when its speaker or its direction changes.
        A line that you give to another character shows as removed in the first
        character&apos;s script. Renaming a character changes the lines that
        link to that character by name.
      </P>

      <H2 id="translations">Bring translations back</H2>
      <Steps
        items={[
          <>
            Ask the translator to fill in the <Code>Translation</Code> column
            and to leave the first row, <Code>Id</Code>, and{" "}
            <Code>Original</Code> as they are. Rows can be sorted, and a row
            without a translation is skipped. The file can have other sheets,
            such as the translator&apos;s notes.
          </>,
          <>
            Choose <Ui>Upload translations</Ui> and pick the file. It has to be
            an <Code>.xlsx</Code> file of at most 10 MB. Loreum reads the
            language from the sheet.
          </>,
          <>
            Check the review, then save. Nothing is saved before that, and you
            can undo the whole upload from the{" "}
            <DocLink href="/docs/change-history">change history</DocLink>.
          </>,
        ]}
      />
      <DefinitionTable
        head={["In the review", "What it means"]}
        rows={[
          [
            "Check these",
            "A variable such as {player}, a tag, or a formatting mark differs from the original. These aren't saved unless you choose to.",
          ],
          [
            "Out of date",
            "You changed the original after the sheet was made. The translation is saved and shows as out of date.",
          ],
          [
            "Not found",
            "No text has the row's id, for example because you deleted the line.",
          ],
        ]}
      />

      <H2 id="game">Use translations in your game</H2>
      <P>
        The <DocLink href="/docs/export#game-data">game data export</DocLink>{" "}
        has a table for each language, such as <Code>Translations_pt_BR</Code>.
        Each row names the text it translates and says whether it is up to date.
      </P>
      <P>
        When you delete a line, its translation leaves the game data at once.
        Loreum keeps it until you next mark the line&apos;s sheet, so the
        translator sees that the line was removed, and undoing the deletion
        brings the translation back.
      </P>
    </>
  );
}
