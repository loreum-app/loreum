import { PageHeader } from "@/components/page-header";
import {
  Callout,
  DefinitionTable,
  DocLink,
  H2,
  List,
  P,
  Ui,
} from "@/components/docs/prose";

export const metadata = { title: "Change history" };

export default function ChangeHistoryDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Sharing & safety"
        title="Change history"
        lede="Every change to a world is recorded with what changed, who made it, and when, whether it came from you, a script, or an AI client."
      />

      <H2 id="what">What is recorded</H2>
      <P>
        Creating, updating, and deleting entities, relationships, lore, timeline
        events, eras, storyboard items, custom types, the style guide, and world
        settings each add an entry. Automatic saves of the same text are grouped
        into one entry. A new entry starts after 5 minutes without changes,
        after 15 minutes of writing, and when most of a text is removed at once.
      </P>
      <DefinitionTable
        mono
        head={["Entry", "Meaning"]}
        rows={[
          ["CREATE", "Something was added"],
          [
            "UPDATE",
            "Something was changed; the entry keeps the before and after",
          ],
          ["DELETE", "Something was removed"],
          ["UNDO", "An earlier entry was undone"],
        ]}
      />
      <P>
        Each entry says in one sentence what it changed, such as &ldquo;Changed
        Status from Alive to Deceased&rdquo; or &ldquo;Added image
        &apos;Box&apos; to the gallery&rdquo;. When an entry changes several
        fields, the history lists each change under it. For long text such as
        descriptions and manuscripts, <Ui>Show changes</Ui> marks the words that
        were added and removed.
      </P>
      <P>
        Each entry names its author: <Ui>You</Ui>, an API key, or the connected
        MCP client. When several people write in the same text together, the
        entry names all of them.
      </P>

      <H2 id="where">Where to find it</H2>
      <List
        items={[
          <>
            <Ui>History</Ui>, under <Ui>Tools</Ui> in the world sidebar, lists
            every change in the world, newest first, and can be filtered by type
            of record.
          </>,
          <>
            Entity and lore pages have a <Ui>Change history</Ui> card with the
            changes to that one record. A scene&apos;s page opens the same list
            with <Ui>History</Ui> at the top.
          </>,
        ]}
      />

      <H2 id="undo">Undo</H2>
      <P>
        Choose <Ui>Undo</Ui> on an entry to see the changes it will reverse,
        then confirm. Undoing adds a new entry, such as &ldquo;Undid a change to
        character Brother Ostin&rdquo;, rather than erasing the original, so the
        record of what happened stays complete. Undoing an entry that several
        people wrote reverses what all of them wrote in it. One action can
        change several records, such as a rename that also changes the links to
        the record. Undoing its first entry takes back all of them, and Loreum
        tells you how many before you confirm.
      </P>
      <P>
        Undoing a very large change can take a few minutes. It goes on if you
        leave the page, and the history marks the change as being undone until
        it is done.
      </P>
      <P>
        An <DocLink href="/docs/import">import</DocLink> is one entry, however
        many records it saved. Choose <Ui>Show the changes</Ui> to see each of
        them, or <Ui>Undo this import</Ui> to take back all of them.
      </P>
      <P>
        When an undo gives something secret its earlier words back, or brings it
        back after you deleted it, Loreum shares it with nobody until you share
        it again. This applies to secret sections, secret names and status
        changes, and whole secret records. Someone may have joined your world or
        been given a character since those words were written. Loreum tells you
        what is affected before you confirm and after the undo.
      </P>
      <P>
        Undoing the deletion of a character also shares with that character what
        you had shared before. Loreum leaves out a secret section whose words
        may have changed since the deletion, and anything whose sharing you
        undid since, and tells you which records those are so that you can share
        them again.
      </P>

      <H2 id="restore">Restore an older version of a text</H2>
      <P>
        Choose <Ui>Restore</Ui> on an entry that changed a description, article,
        manuscript, or other long text to read the version it left, then
        confirm. Loreum saves the older version as a new change, so the text it
        replaces stays in the history. Only Authors/GMs can restore a text.
      </P>
      <P>
        Secret sections go back to that version too. A section that gets its
        earlier words back, or that was deleted since then, is shared with
        nobody until you share it again. A section whose words stay the same
        stays shared as it is. A section you added after that version is removed
        from the text, and a section you moved in from another text of the
        record stays. The confirmation says which of these will happen. When you
        undo a restore, the sections that get their words back are shared with
        nobody too.
      </P>
      <P>
        An older version can have open sentences that you have since moved into
        a secret section. The confirmation shows those sentences, because
        everyone who can read the record will see them after the restore. It
        doesn&apos;t show sentences of one or two words, or ones you have
        reworded since, so read the version before you confirm.
      </P>

      <H2 id="restore-world">Restore a whole world</H2>
      <P>
        If much went wrong at once, the owner and admins can take the whole
        world back to an earlier time. On the <Ui>History</Ui> page, choose a
        date and time, or <Ui>Restore world to before this</Ui> on a change.
        Loreum works out a preview first. It shows what comes back, what goes
        away, and what changes, and you can search the list of every record. The
        world stays as it is until you confirm.
      </P>
      <P>
        Nobody can change the world while Loreum restores it, which takes from a
        few seconds to a few minutes. The restore is one item in the history,
        and <Ui>Undo this restore</Ui> takes you back to where you were. If
        someone changes the world after your preview, Loreum shows you a new
        preview and asks you again.
      </P>
      <P>
        You can&apos;t undo a single change from before the restore while the
        restore stands, if the restore changed the same record. Undo the restore
        first. After that you can undo the older change, unless someone has
        changed the record since.
      </P>
      <List
        items={[
          <>
            What is secret now stays secret. A secret that gets its earlier
            words back, or that returns, is shared with nobody until you share
            it again.
          </>,
          <>
            Open records that return can be read by your readers again, on the
            public wiki too. The preview counts them. An earlier text can have
            words that are now in a secret or in a text for authors. The preview
            shows them, and you decide for each record whether its readers may
            see them again. A sentence of one or two words is shown only when a
            secret of the same record has it.
          </>,
          <>
            Members, sharing, comments, notes, and the world&apos;s settings
            stay as they are. The name, description, and calendar of the world
            go back too.
          </>,
          <>
            A character that goes away loses its player. If the character
            returns later, assign the player again.
          </>,
          <>
            The page says how far back you can go. That depends on how long your
            plan keeps the history, and on whether earlier changes were recorded
            with everything a restore needs.
          </>,
        ]}
      />

      <Callout title="AI clients and history">
        Every write an AI client makes over{" "}
        <DocLink href="/docs/mcp">MCP</DocLink> is recorded the same way as
        yours. Any client can list the history, and a client with read-write
        access can undo an entry with the same rules as this page, but can't
        restore a whole world. The changes one tool call makes are one entry
        that one undo reverses. If you would rather an assistant didn&apos;t
        edit your canon at all, connect it with read-only access.
      </Callout>
    </>
  );
}
