import { PageHeader } from "@/components/page-header";
import { Code, DocLink, H2, List, P, Ui } from "@/components/docs/prose";

export const metadata = { title: "Style guide" };

export default function StyleGuideDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Style guide"
        lede="Write down how the prose of this world should read, once, so every scene and every AI session follows it."
      />

      <H2 id="guide">The world guide</H2>
      <P>
        Open <Ui>Tools</Ui> in the world sidebar, then <Ui>Style Guide</Ui>. It
        covers:
      </P>
      <List
        items={[
          "Point of view and tense",
          "Voice and tone",
          "Pacing",
          "Dialogue rules",
          "Prose style and vocabulary preferences",
          "Any custom rules of your own",
        ]}
      />

      <H2 id="layers">Layers</H2>
      <P>The guide is the base. Two narrower layers sit on top of it:</P>
      <List
        items={[
          <>
            <Ui>Voice notes</Ui> on each character describe how that character
            speaks.
          </>,
          <>
            <Ui>Style notes</Ui> on a scene override the guide for that scene,
            for flashbacks, dreams, and tonal shifts.
          </>,
        ]}
      />

      <H2 id="ai">From an AI client</H2>
      <P>
        <Code>get_style_guide</Code> reads the guide, and the <Code>world</Code>{" "}
        tool&apos;s <Code>style_guide</Code> changes only the fields it is
        given. Character voice notes come back with <Code>get_entity</Code>, and
        scene style notes with <Code>list_scenes</Code>. See the{" "}
        <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
