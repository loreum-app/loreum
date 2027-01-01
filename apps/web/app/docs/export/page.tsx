import { PageHeader } from "@/components/page-header";
import { CodeBlock } from "@/components/docs/code-block";
import {
  Callout,
  Code,
  DefinitionTable,
  DocLink,
  H2,
  H3,
  List,
  P,
  Steps,
  Ui,
} from "@/components/docs/prose";

export const metadata = { title: "Exporting your world" };

const REFERENCE =
  "https://github.com/loreum-app/loreum/blob/main/docs/GAME_DATA_EXPORT.md";

export default function ExportDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Sharing & safety"
        title="Exporting your world"
        lede="Download a world as a backup, as files to read, or as data for a game."
      />

      <H2 id="download">Download an export</H2>
      <P>
        Press <Ui>Export</Ui> at the top of the world&apos;s Dashboard. The
        world&apos;s owner and Authors/GMs with admin rights can export it. To
        download a story&apos;s text as a Word document or an EPUB, see{" "}
        <DocLink href="/docs/storyboard#download">
          Download as Word or EPUB
        </DocLink>
        .
      </P>
      <DefinitionTable
        head={["Export", "What you get"]}
        rows={[
          [
            "Whole world",
            "One JSON file with every record, for a backup. Images are listed with links that download them for a limited time. A world can be downloaded this way once a day, and a backup script that uses the API shares that limit.",
          ],
          [
            "Readable files",
            "A ZIP file with a Markdown file for each character, place, article, chapter, quest, conversation, and note, and one file each for the timeline, relationships, story facts, and style guide. Maps, images, comments, and who knows what are only in the JSON file.",
          ],
          [
            "Game data",
            "A ZIP file with quests, conversations, and stat sheets as JSON tables for a game engine.",
          ],
        ]}
      />
      <Callout title="Exports contain secrets">
        The JSON and Markdown files hold every secret record, secret section,
        and shared note, and your own private notes. They never hold another
        member&apos;s private notes. For game data, clear{" "}
        <Ui>Include secrets and notes</Ui> to leave secrets out.
      </Callout>

      <H2 id="game-data">Game data</H2>
      <P>
        Each table is a list of rows with the same columns. A row&apos;s{" "}
        <Code>Name</Code> is its id, which stays the same when you rename the
        character or quest, so a new export updates your game&apos;s data
        without breaking links between tables. A field&apos;s column keeps its
        name for good. When you add a field whose column would have the same
        name as another&apos;s, the new column&apos;s name gets a short code,
        and <Code>manifest.json</Code> lists it under <Code>warnings</Code>.
      </P>
      <DefinitionTable
        head={["Tables", "What they hold"]}
        rows={[
          [
            "Quests, QuestSteps, QuestPaths",
            "Each quest with its giver and reward, its steps, and the ways between them",
          ],
          [
            "Conversations, ConversationLines",
            "Lines with their speakers, replies, skill checks, and endings",
          ],
          [
            "Facts, Conditions, Outcomes",
            "What the story remembers as a yes or no, a number, or a text, what each choice needs, and what it changes",
          ],
          [
            "A Translations table for each language",
            <>
              What translators sent back in{" "}
              <DocLink href="/docs/voice-and-translation">
                translation sheets
              </DocLink>
            </>,
          ],
          [
            "Records, Fields, and a Sheet table for each type",
            "Characters, places, organizations, creatures, and items, with a column for each field you designed",
          ],
          [
            "RecordLinks",
            "What needs what, such as a skill tree, what is strong against what, and who is family",
          ],
          [
            "RecordRequirements",
            "The level or era that a record needs, from the level lines in your trees",
          ],
        ]}
      />
      <P>
        Leaving secrets out removes secret records and their sheets, secret
        sections, the secrets field, voice notes, the descriptions of story
        facts, and all notes. Quests and conversations stay, including those
        your players can&apos;t see yet, and so do sheets you hide from players.
        If you wrote about a secret in other text, that text stays as you wrote
        it, and a link to a secret record still shows the record&apos;s current
        name.
      </P>

      <H3 id="unreal">Unreal Engine</H3>
      <Steps
        items={[
          <>
            Copy the row structs from the{" "}
            <DocLink href={REFERENCE}>game data reference</DocLink> into your
            project, or make Blueprint structs with the same variable names.
          </>,
          <>
            Drag a file from <Code>tables</Code> into the Content Browser and
            choose <Ui>DataTable</Ui> with the matching struct.
          </>,
          <>
            Leave <Ui>Import Key Field</Ui> empty, so <Code>Name</Code> becomes
            the row name.
          </>,
          <>
            To update a table later, replace the file and choose{" "}
            <Ui>Reimport</Ui>.
          </>,
        ]}
      />

      <H3 id="unity">Unity</H3>
      <P>
        Copy <Code>tables</Code> into <Code>Assets</Code>. Unity&apos;s{" "}
        <Code>JsonUtility</Code> reads an object and not a list, so wrap the
        text before you read it:
      </P>
      <CodeBlock
        label="C#"
        code={`[Serializable]
public class LoreumTable<T>
{
    public T[] Rows;

    public static T[] Read(TextAsset file) =>
        JsonUtility.FromJson<LoreumTable<T>>("{\\"Rows\\":" + file.text + "}").Rows;
}`}
      />

      <H3 id="godot">Godot</H3>
      <P>
        Copy <Code>tables</Code> into your project and add <Code>*.json</Code>{" "}
        to the non-resource files in your export preset. Each table reads as an
        array of dictionaries:
      </P>
      <CodeBlock
        label="GDScript"
        code={`var quests: Array = JSON.parse_string(
    FileAccess.get_file_as_string("res://tables/Quests.json"))`}
      />

      <H3 id="reference">Every table and column</H3>
      <P>
        Each table in the download has a schema file that describes its columns.
        The <DocLink href={REFERENCE}>game data reference</DocLink> also covers:
      </P>
      <List
        items={[
          "How to play through a quest and a conversation",
          "What your game should do with facts it doesn't know yet",
          "Which columns each kind of sheet field becomes",
        ]}
      />
    </>
  );
}
