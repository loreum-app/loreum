import { WORK_FORMAT_RULES } from "@loreum/types";
import { PageHeader } from "@/components/page-header";
import {
  Code,
  DefinitionTable,
  DocLink,
  H2,
  H3,
  List,
  P,
  Ui,
} from "@/components/docs/prose";

export const metadata = { title: "Storyboard" };

export default function StoryboardDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Storyboard"
        lede="Plan the story alongside the world: plotlines hold the beats of each arc, and works, chapters, and scenes hold the telling."
      />

      <H2 id="plotlines">Plotlines</H2>
      <P>
        A plotline is one arc of the story, with a description and an optional
        thematic statement. Plotlines can nest under a parent plotline for
        subplots.
      </P>
      <H3 id="plot-points">Plot points</H3>
      <P>
        Plot points are the ordered beats of a plotline. Each one can name the
        entities involved, a location, the timeline event it happens during, and
        the scene that tells it. Drag a plot point by its handle to reorder it,
        or use Move up and Move down in its menu.
      </P>
      <P>
        A plot point counts as written when it has a description, a title of its
        own, or a link to a scene, event, place, or entity. A title that only
        repeats the plot point&apos;s type doesn&apos;t count. The plotline page
        shows how many are written, and draws the others with a dashed border.
      </P>
      <H3 id="structures">Starting from a structure</H3>
      <P>
        A new plotline can start blank or from a plot structure, such as Save
        the Cat. You see the structure&apos;s plot points before you create
        anything. The plotline gets a copy of them, so you can rename, reorder,
        add, and delete them freely.
      </P>
      <P>
        Each copied plot point keeps its guidance, which says what it is for,
        and most also have a usual position in the story. Once you link a scene,
        the page compares the two, for example &quot;Usually around 50%. Yours
        is at 62%.&quot; Your place is counted in words within the scene&apos;s
        work, or in scenes while the work has no words. You can edit a plot
        point&apos;s guidance and usual position in its form, and hide the
        guidance on a plotline in your browser.
      </P>
      <P>
        Save as a structure on a plotline keeps its plot points&apos; order,
        names, guidance, and usual positions as a structure of this world. Your
        structures on the Plotlines page lists the ones you saved, where you can
        rename, edit, and delete them. Plotlines you already started from a
        structure stay as they are.
      </P>
      <P>
        The <DocLink href="/docs/public-wiki">public wiki</DocLink> leaves out
        guidance, usual positions, and the plot points that aren&apos;t written
        yet.
      </P>

      <H2 id="works">Works and chapters</H2>
      <P>
        A work is a book, script, season, or campaign. Works have a synopsis, a
        status, and two orders, so a prequel can come later in release order but
        first in chronological order.
      </P>
      <P>
        Each work has a format, which decides what its parts are called. You can
        change the format at any time in the work&apos;s Details panel, and the
        outline and writing stay as they are. These pages say chapter for a part
        of any work.
      </P>
      <DefinitionTable
        head={["Format", "Parts"]}
        rows={Object.values(WORK_FORMAT_RULES).map(({ label, parts }) => [
          label,
          parts,
        ])}
      />
      <DefinitionTable
        mono
        head={["Status", "Meaning"]}
        rows={[
          ["concept", "An idea"],
          ["outlining", "Being planned"],
          ["drafting", "Being written"],
          ["revision", "Being revised"],
          ["complete", "Finished"],
        ]}
      />
      <P>
        Chapters belong to a work and are ordered within it. Drag chapters and
        scenes by their handles to reorder them, and drag a scene into another
        chapter to move it there. From the keyboard, focus a handle, press Space
        to pick the item up, move it with the arrow keys, and press Space again
        to drop it; each row's menu also has Move up, Move down, and, for
        scenes, Move to another chapter.
      </P>
      <P>
        Each reorder is one entry in the{" "}
        <DocLink href="/docs/change-history">change history</DocLink>, so one
        undo puts the whole previous order back. An undo is refused if the order
        has changed again since, for example after a scene was added.
      </P>

      <H2 id="scenes">Scenes</H2>
      <P>A scene belongs to a chapter and records:</P>
      <List
        items={[
          "The characters in it and, in a novel, whose point of view it is told from",
          "Where it takes place and the timeline event it happens during",
          "The plotline it advances",
          <>
            Style notes that override the{" "}
            <DocLink href="/docs/style-guide">style guide</DocLink> for this
            scene, such as a dream told in present tense
          </>,
          "Its manuscript: the prose itself, with its word count and a draft status of outline, drafting, revising, or final",
        ]}
      />

      <H2 id="grid">Story grid</H2>
      <P>
        Choose Story grid on a work to see its scenes in reading order against
        its characters, plotlines, or places. A line runs through a column from
        the first appearance to the last, and is dashed where the character,
        plotline, or place is absent for ten scenes or more.
      </P>
      <List
        items={[
          <>
            Order the columns by longest absence to find who disappears, or show
            only those that appear once or never.
          </>,
          <>
            Select a column to read where it first and last appears, and to go
            to its longest absence.
          </>,
          <>
            Select a cell, then click it again or press Space to add or remove
            the character, plotline, or place in that scene. You can undo each
            change. On a phone, a tap opens the cell&apos;s details, with a
            button to add or remove.
          </>,
          <>
            From the keyboard, move the selection with the arrow keys. Enter
            opens the scene, or opens and closes a chapter.
          </>,
          <>
            Close the chapters to compare them by how many of their scenes each
            column is in.
          </>,
        ]}
      />
      <P>
        In a world with quests, the quests of a chapter follow its scenes in the
        character and place grids. A quest there has its giver, the characters
        and places of its steps, and those who speak in its conversations. The
        last scene a plotline appears in is followed by an absence to the end of
        the work, so a dropped plotline is among the longest absences.
      </P>

      <H2 id="manuscript">Writing the manuscript</H2>
      <P>
        Open a scene from its work to write it. The writing view gives the prose
        a wide editor and keeps the scene&apos;s outline, with its characters
        and location, in a side panel you can hide. On a phone, the panel opens
        over the text from the button at the top. Point at a part of the outline
        and choose Add or Edit to change it without leaving the text. Type{" "}
        <Code>[[</Code> to link a character, place, or event, as in any other
        text field.
      </P>
      <P>
        In a novel, add the characters first, then choose POV on the one whose
        point of view the scene is told from.
      </P>
      <P>
        The text saves by itself while you write, and the line under it says
        when it is saved. Your co-authors can write in the same scene at the
        same time, and changes from another tab or an AI client appear in the
        text as they are made. History at the top of the scene lists its earlier
        versions, and Restore brings one back. See{" "}
        <DocLink href="/docs/writing-together">Writing together</DocLink>.
      </P>
      <P>
        Word counts are computed from the prose on every save and add up per
        chapter and per work. A reference counts as the words it shows, and
        Markdown symbols are not counted. Read manuscript on a work, or Read
        chapter on a chapter, shows the scenes as one continuous text with
        chapter headings and totals.
      </P>
      <H3 id="download">Download as Word or EPUB</H3>
      <P>
        <Ui>Download</Ui> on a work&apos;s page makes a Word document or an EPUB
        of the whole work, or of the chapters you choose. A Word file has a
        standard manuscript layout, double spaced with your name, the title, and
        the page number on each page, or a plain one. The world&apos;s owner and
        Authors/GMs can download it.
      </P>
      <P>
        The file has the scenes&apos; text and the pictures you uploaded to the
        world. Links become plain words. Summaries, scene titles, style notes,
        and comments are left out, and so are chapters without text and pictures
        from other websites, which leave their captions. Text between{" "}
        <Code>{"<!--"}</Code> and <Code>{"-->"}</Code> is left out too. The file
        names an author only if you type one.
      </P>
      <H3 id="manuscript-privacy">Manuscripts and the public wiki</H3>
      <P>
        Manuscript text is private by default, even in a public world: the{" "}
        <DocLink href="/docs/public-wiki">public wiki</DocLink> shows chapter
        and scene titles and descriptions, never the prose. To share a
        work&apos;s text, use Publish manuscript on the work page. References
        inside published prose are not listed in the wiki&apos;s backlinks.
      </P>
      <P>
        You can also let the world&apos;s players or readers open the storyboard
        in the app, where they read what the wiki shows. See{" "}
        <DocLink href="/docs/members#storyboard">Members and players</DocLink>.
      </P>

      <H2 id="ai">From an AI client</H2>
      <List
        items={[
          <>
            <Code>get_storyboard</Code>, <Code>get_plotline</Code>,{" "}
            <Code>list_plot_structures</Code>, <Code>get_work</Code>, and{" "}
            <Code>list_scenes</Code> read the storyboard, and{" "}
            <Code>get_scene_manuscript</Code> reads a scene&apos;s prose a page
            at a time.
          </>,
          <>
            <Code>story</Code> creates and updates plotlines, plot points,
            works, chapters, and scenes, replaces or appends to a scene&apos;s
            prose, changes their order, and saves plotlines as structures.{" "}
            <Code>delete</Code> removes them.
          </>,
        ]}
      />
      <P>
        See the <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
