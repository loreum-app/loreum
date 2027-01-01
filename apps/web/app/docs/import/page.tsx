import { PageHeader } from "@/components/page-header";
import {
  Callout,
  Code,
  DocLink,
  H2,
  H3,
  List,
  P,
  Steps,
  Ui,
} from "@/components/docs/prose";

export const metadata = { title: "Import" };

export default function ImportDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Import"
        lede="Bring in a spreadsheet, Markdown notes, or a World Anvil export. You check the result before anything is added to your world."
      />

      <H2 id="steps">How it works</H2>
      <Steps
        items={[
          <>
            Press <Ui>Import files</Ui> at the top of your world&apos;s
            Dashboard, or <Ui>Import</Ui> above your list of worlds. Both open{" "}
            <DocLink href="/import">Import</DocLink>, where you choose your
            files, and a world to add them to or the name of a new one. One
            import can have 50 MB of files and 5,000 records.
          </>,
          <>
            Check the review. It counts what will be created and updated, and
            lists everything that Loreum couldn&apos;t use, with the file and
            the row. Under <Ui>Records</Ui>, you can change each record&apos;s
            type, hide it, or choose not to import it. Press a record&apos;s
            name to read or rename it.
          </>,
          <>
            Press <Ui>Import</Ui>. Until then, nothing is in your world. An
            import that you don&apos;t finish is deleted with its files after 7
            days.
          </>,
        ]}
      />
      <P>
        You need to be the world&apos;s owner or one of its authors. Loreum
        deletes the uploaded files once the import is done or removed.
      </P>

      <H2 id="other-formats">Notes in another format</H2>
      <P>
        Loreum can&apos;t read Word files, Google Docs, or plain text. An AI app
        that you already use can bring them in for you. The{" "}
        <DocLink href="/import">Import</DocLink> page has instructions that you
        can copy for both ways below. Loreum doesn&apos;t send your notes to an
        AI itself.
      </P>
      <H3 id="ai-app">Use your AI app</H3>
      <P>
        We recommend this way, because the app can add relationships, timeline
        events, and quests too.
      </P>
      <Steps
        items={[
          <>
            <DocLink href="/docs/mcp">Connect your AI app</DocLink> to the world
            with read and write access. An app can only connect to a world that
            exists, so create a new world first.
          </>,
          <>
            Choose the world on the Import page and press{" "}
            <Ui>Copy instructions</Ui>. Give the app the instructions and your
            notes.
          </>,
          <>
            Check the plan that the app shows you. The instructions tell it to
            wait for your OK before it adds anything.
          </>,
        ]}
      />
      <P>
        The app saves as it goes, so there is no review in Loreum. You can undo
        its changes in the world&apos;s{" "}
        <DocLink href="/docs/change-history">history</DocLink>, one batch at a
        time. It can add a map only if it can send Loreum the picture or give a
        public web address for it.
      </P>
      <H3 id="blank-spreadsheet">Use a spreadsheet</H3>
      <P>
        Press <Ui>Download blank spreadsheet</Ui> to get an <Code>.xlsx</Code>{" "}
        file with a sheet for each type. When you choose a world first, the file
        has that world&apos;s own types and fields too. Its first sheet explains
        every heading. Give the file, your notes, and the copied instructions to
        an AI chat that can make files, or fill it in yourself. Then upload it
        on the Import page.
      </P>
      <P>
        Keep the names of the sheets and the headings, and Loreum matches every
        column for you. It leaves the instructions and empty sheets out. A
        spreadsheet can&apos;t bring in relationships, timeline events, or maps.
      </P>

      <H2 id="same-name">Records with the same name</H2>
      <P>
        When your world has a record of the same type and name, you choose what
        happens. <Ui>Update the existing record</Ui> changes the record you
        have. <Ui>Add as a new record</Ui> makes a second one with a number
        after its name. <Ui>Don&apos;t import</Ui> skips it. Loreum suggests an
        update for spreadsheets, and suggests skipping the record for other
        files. An update replaces the texts and fields that the file has, adds
        its tags, other names, and pictures, and keeps the rest, your secret
        sections included.
      </P>

      <H2 id="secrets">Secrets</H2>
      <P>
        What a file marks as secret is hidden in Loreum from the start. A record
        is hidden when a property, column, tag, folder, or part of its name
        calls it secret, private, hidden, a spoiler, or for the GM (the person
        who runs a tabletop game), or when it is a draft or unpublished. Text
        under a heading such as <Ui>Secrets</Ui> or <Ui>GM notes</Ui>, in a
        comment, or in a spoiler becomes a{" "}
        <DocLink href="/docs/members">secret section</DocLink>. When Loreum
        can&apos;t tell, it hides, and the review lists what it hid. You can
        change whether a record is hidden in the review, and share secrets with
        players after the import.
      </P>
      <P>
        Loreum knows the common words for this in English, German, French,
        Spanish, Italian, and Portuguese. It can miss a mark in another language
        or one of your own, so look through the records before you import them.
        If you aren&apos;t sure, choose <Ui>Import everything hidden</Ui> in the
        review and share records in your world later. When the world is public
        or can be opened by link, the review says beside <Ui>Import</Ui> how
        many records everyone will be able to read.
      </P>

      <H2 id="spreadsheets">Spreadsheets</H2>
      <P>
        Use a <Code>.csv</Code> or <Code>.xlsx</Code> file whose first row holds
        the headings. Each row becomes a record, and each sheet one type of
        record. Loreum matches the columns by their headings. Under{" "}
        <Ui>Columns</Ui>, you see each column with its first values, and you can
        change where it goes in Loreum. Formulas are imported as their last
        result.
      </P>
      <List
        items={[
          <>
            A column that matches nothing goes into a field with its heading,
            such as <Ui>Field &quot;Role&quot;</Ui>. Loreum fills the field that
            matches, or adds a new one. In a lore article, it becomes one of the
            facts.
          </>,
          <>Separate several tags or other names with commas.</>,
          <>
            A category is only for lore articles, and other names are only for
            the other types. Loreum imports such a column for the rows that can
            have it.
          </>,
          <>
            Only authors can read <Ui>Notes</Ui>. <Ui>Secrets</Ui> are for
            authors too, and for the player that a character belongs to. In a
            lore article, both become secret sections.
          </>,
          <>
            <Ui>Marks hidden records (yes/no)</Ui> is for a column that says
            which records are secret. Yes hides the record. In a column named
            Public, no hides the record. If a value isn&apos;t clear, Loreum
            hides the record and saves the value under <Ui>Secrets</Ui>.
          </>,
          <>
            Choose <Ui>Don&apos;t import</Ui> to leave a column out.
          </>,
        ]}
      />

      <H2 id="markdown">Markdown and Obsidian</H2>
      <P>
        Put your vault or notes folder in a <Code>.zip</Code> file, or choose
        single <Code>.md</Code> files. Each note becomes a record.
      </P>
      <List
        items={[
          <>
            A <Code>type</Code> property or a folder such as <Ui>Characters</Ui>{" "}
            decides the type. Other notes become lore articles. You can change a
            whole folder at once, and then single records under <Ui>Records</Ui>
            . A record keeps the type that you choose for it, also when you
            change its folder afterwards.
          </>,
          <>
            Properties become fields, <Code>aliases</Code> other names, and{" "}
            <Code>tags</Code> tags.
          </>,
          <>
            <Code>[[Links]]</Code> between the notes keep working, also when you
            rename a record in the review.
          </>,
          <>
            Pictures in the vault go to the record&apos;s gallery, or stay in an
            article&apos;s text. Pictures from other sites become links.
          </>,
        ]}
      />

      <H2 id="world-anvil">World Anvil</H2>
      <P>
        Ask World Anvil for an export of your world, and upload the{" "}
        <Code>.zip</Code> file it gives you. Articles become characters,
        locations, organizations, your own types, or lore articles, depending on
        their template. Private articles, drafts, and author&apos;s notes are
        hidden.
      </P>
      <Callout title="Check the result">
        World Anvil hasn&apos;t published a description of its export file.
        Loreum reads it from what is publicly known about it, so compare the
        review with your world before you import it. The export doesn&apos;t
        contain your pictures, so add those afterwards.
      </Callout>

      <H2 id="undo">Undoing an import</H2>
      <P>
        Choose <Ui>Undo this import</Ui> on the import&apos;s page. Loreum takes
        back everything it imported, and you can leave the page meanwhile. The
        world&apos;s <DocLink href="/docs/change-history">history</DocLink>{" "}
        shows the import as one entry, with <Ui>Undo this import</Ui> for 7 days
        after you uploaded it.
      </P>
      <P>
        Choose <Ui>Show the changes</Ui> on that entry to see each record of the
        import and undo single ones, which other authors can do too. Loreum adds
        a large import to your world in steps of up to 100 records and pictures,
        and undoing the first entry of a step takes back the whole step. If the
        import stops partway, the page says what is already in your world. Press{" "}
        <Ui>Import</Ui> again to add the rest. How far back you can undo depends
        on how much history your plan keeps, so the oldest entries of a very
        large import can be out of reach. The review tells you before you import
        when that will happen, or when the import pushes older changes out of
        the history. Each undo counts as a change in the history too.
      </P>
      <P>
        If you imported into a new world, undoing the import removes the records
        but doesn&apos;t delete the world.
      </P>

      <H2 id="not-included">What isn&apos;t imported</H2>
      <P>
        Timelines, maps, and relationships aren&apos;t created from your files.
        Text about them stays in the records. You can also{" "}
        <DocLink href="/docs/mcp">connect an AI client</DocLink> and ask it to
        add them.
      </P>
    </>
  );
}
