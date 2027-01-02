import { PageHeader } from "@/components/page-header";
import { DocLink, H2, List, P, Ui } from "@/components/docs/prose";

export const metadata = {
  title: "Writing together",
  description:
    "Write in the same text at the same time as your co-authors, with texts that save by themselves.",
};

export default function WritingTogetherDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Sharing & safety"
        title="Writing together"
        lede="You and your co-authors can write in one text at the same time, and Loreum saves it while you write."
      />

      <H2 id="who">Who can write together</H2>
      <P>
        The owner of a world and its other Authors, GMs, or Designers write
        together. <DocLink href="/docs/members">Members and players</DocLink>{" "}
        explains the roles. Players and readers don&apos;t see your typing. Each
        version Loreum saves appears on the pages they have open, without the
        parts that are hidden from them.
      </P>

      <H2 id="texts">Texts save by themselves</H2>
      <P>
        Choose <Ui>Edit</Ui> on a description, a backstory, a lore article, or
        another long text of a record, or open a scene. The line under the text
        says <Ui>Saving...</Ui> and then <Ui>Saved</Ui>. You can choose{" "}
        <Ui>Done</Ui> to close a text, or press Ctrl+S (Cmd+S on a Mac) to save
        at once. Choosing <Ui>Edit</Ui> on another part of the page closes the
        text too, once it is saved.
      </P>
      <P>
        While others have the same text open, you see their names above it and
        their cursors in it. Undo in the editor takes back your own typing and
        leaves theirs.
      </P>

      <H2 id="connection">When the connection drops</H2>
      <P>
        Keep writing. Your browser keeps your changes, and Loreum saves them
        when you reconnect, together with what others wrote in the meantime. If
        you close the tab first, open the same text again in the same browser to
        have them saved. If a change can&apos;t be saved, for example because
        you were removed from the world, the page stays open and shows your
        words so that you can copy them.
      </P>

      <H2 id="forms">Names, dates, and other fields</H2>
      <P>
        Everything that you edit in a form, such as a name, a status, or an
        event, keeps its <Ui>Save</Ui> button. A player&apos;s own characters do
        too. A form closes when you choose <Ui>Edit</Ui> elsewhere on the page,
        unless it has changes that you haven&apos;t saved. The top of a
        record&apos;s page shows who else has it open and who is editing.
      </P>
      <P>
        Quests, conversations, skill trees, and maps show what your co-authors
        save on them while you have them open.
      </P>
      <P>
        When someone else saves the record while your form is open, Loreum keeps
        both changes. If you both changed the same field, the form shows the two
        versions and asks you to choose <Ui>Keep yours</Ui> or{" "}
        <Ui>Use theirs</Ui> before you save.
      </P>

      <H2 id="earlier">Go back to an earlier version</H2>
      <List
        items={[
          <>
            The <Ui>Change history</Ui> card on a record&apos;s page, or{" "}
            <Ui>History</Ui> at the top of a scene, lists the changes and who
            made them. Saves of the same text are grouped into one entry, and a
            new entry starts after 5 minutes without changes, after 15 minutes
            of writing, and when most of a text is removed at once.
          </>,
          <>
            <Ui>Restore</Ui> on an entry shows the text as it was then, and
            brings it back once you confirm. See{" "}
            <DocLink href="/docs/change-history#restore">
              Restore an older version of a text
            </DocLink>
            .
          </>,
        ]}
      />
    </>
  );
}
