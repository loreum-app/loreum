import { PageHeader } from "@/components/page-header";
import { Code, DocLink, H2, List, P, Ui } from "@/components/docs/prose";

export const metadata = { title: "Relationships" };

export default function RelationshipsDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Relationships"
        lede="A relationship is a record of its own: a labelled link from one entity to another, with an optional description."
      />

      <H2 id="anatomy">What a relationship holds</H2>
      <List
        items={[
          <>
            A source and a target, which can be any two entities in the project,
            including custom types
          </>,
          <>
            A label, such as <Ui>apprentice of</Ui> or <Ui>sworn enemies</Ui>
          </>,
          "An optional description for the history behind it",
          <>
            A direction: one-way by default, or two-way when it reads the same
            from both ends
          </>,
        ]}
      />

      <H2 id="graph">The graph</H2>
      <P>
        The <Ui>Relationships</Ui> page opens on an interactive graph of the
        whole world. You can switch to a list view with the toggle beside{" "}
        <Ui>New relationship</Ui>.
      </P>
      <List
        items={[
          "Drag entities to arrange the graph. The layout is saved with the project.",
          "Drag from one entity to another to create a relationship between them.",
          "Click a relationship to edit or delete it.",
          "Open an entity from its node to see its full page.",
        ]}
      />

      <H2 id="entity-pages">On entity pages</H2>
      <P>
        Every entity page lists its relationships in both directions, so a
        character page shows who they lead as well as who leads them.
      </P>

      <H2 id="ai">From an AI client</H2>
      <P>
        Use <Code>list_relationships</Code> to read the graph, optionally for
        one entity, and <Code>create_relationship</Code>,{" "}
        <Code>update_relationship</Code>, and <Code>delete_relationship</Code>{" "}
        to change it. See the{" "}
        <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
