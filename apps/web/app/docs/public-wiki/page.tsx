import { PageHeader } from "@/components/page-header";
import {
  Callout,
  Code,
  DefinitionTable,
  DocLink,
  H2,
  List,
  P,
  Ui,
} from "@/components/docs/prose";

export const metadata = { title: "Public wiki" };

export default function PublicWikiDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Sharing & safety"
        title="Public wiki"
        lede="Publish your world as a read-only wiki for readers, players, or collaborators, without giving away its secrets."
      />

      <H2 id="visibility">Visibility</H2>
      <P>
        Set visibility at the top of the world&apos;s Dashboard, or under{" "}
        <Ui>Settings</Ui> in the world sidebar. You can change it at any time.
      </P>
      <DefinitionTable
        head={["Setting", "Who can see the wiki"]}
        rows={[
          ["Private", "Only you. This is the default."],
          [
            "Public",
            <>
              Anyone. The world is listed on{" "}
              <DocLink href="/worlds">Explore worlds</DocLink>.
            </>,
          ],
          ["Unlisted", "Anyone with the direct link. The world is not listed."],
        ]}
      />

      <H2 id="readers">What readers see</H2>
      <P>
        The wiki lives at <Code>loreum.app/worlds/your-world</Code> and covers:
      </P>
      <List
        items={[
          "Every entity, with its fields, relationships, and tags",
          <>
            The 3D{" "}
            <DocLink href="/docs/relationships#map">relationship map</DocLink>,
            with its timeline and a list of every relationship
          </>,
          "The timeline and its eras",
          "Lore articles",
          "The storyboard",
        ]}
      />
      <Callout title="Secrets stay private">
        Each entity&apos;s secrets field is never sent to the wiki, whatever the
        visibility. Scene prose stays private too unless you publish a
        work&apos;s manuscript from its page. Readers can&apos;t edit anything.
      </Callout>

      <H2 id="secret-records">Secret records</H2>
      <P>
        Set <Ui>Who knows this?</Ui> to <Ui>Secret</Ui> on a character, place,
        organization, item, lore article, event, era, or relationship to hide
        the whole record from the wiki and from players. Saying who knows it
        never shows it on the wiki. Links to it read as plain text, and a
        relationship is hidden while either of its ends is.
      </P>
      <P>
        A secret era hides only the era. Its events stay visible, without the
        era&apos;s name; mark an event secret to hide it too.
      </P>

      <H2 id="ai">From an AI client</H2>
      <P>
        The <Code>world</Code> tool can change visibility. Clients are asked to
        confirm with you before making a world public. See the{" "}
        <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
