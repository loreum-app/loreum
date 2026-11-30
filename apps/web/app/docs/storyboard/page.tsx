import { PageHeader } from "@/components/page-header";
import {
  Code,
  DefinitionTable,
  DocLink,
  H2,
  H3,
  List,
  P,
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
        the scene that tells it.
      </P>

      <H2 id="works">Works and chapters</H2>
      <P>
        A work is a book, script, season, or campaign. Works have a synopsis, a
        status, and two orders, so a prequel can come later in release order but
        first in chronological order.
      </P>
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
      <P>Chapters belong to a work and are ordered within it.</P>

      <H2 id="scenes">Scenes</H2>
      <P>A scene belongs to a chapter and records:</P>
      <List
        items={[
          "Its point-of-view character and the other characters present",
          "Where it takes place and the timeline event it happens during",
          "The plotline it advances",
          <>
            Style notes that override the{" "}
            <DocLink href="/docs/style-guide">style guide</DocLink> for this
            scene, such as a dream told in present tense
          </>,
          "Its prose, which AI clients can draft and revise",
        ]}
      />

      <H2 id="ai">From an AI client</H2>
      <List
        items={[
          <>
            <Code>get_storyboard</Code>, <Code>get_plotline</Code>,{" "}
            <Code>get_work</Code>, and <Code>list_scenes</Code> read the
            storyboard.
          </>,
          <>
            <Code>create_plotline</Code>, <Code>create_plot_point</Code>,{" "}
            <Code>update_plot_point</Code>, <Code>create_work</Code>,{" "}
            <Code>create_chapter</Code>, <Code>create_scene</Code>, and{" "}
            <Code>update_scene</Code> change it.
          </>,
        ]}
      />
      <P>
        See the <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
