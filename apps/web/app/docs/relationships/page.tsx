import { PageHeader } from "@/components/page-header";
import { Code, DocLink, H2, List, P, Ui } from "@/components/docs/prose";

export const metadata = { title: "Relationships" };

export default function RelationshipsDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Relationships"
        lede="A relationship is a record of its own: a link between two entities with a label for each side, an optional period, and an optional description."
      />

      <H2 id="anatomy">What a relationship holds</H2>
      <List
        items={[
          <>
            A source and a target, which can be any two entities in the project,
            including custom types
          </>,
          <>
            A label for each side, read from that side, such as{" "}
            <Ui>Father of</Ui> from the source and <Ui>Son of</Ui> from the
            target
          </>,
          "An optional period: when the relationship starts and ends",
          "An optional description for the history behind it",
        ]}
      />

      <H2 id="labels">Labels for both sides</H2>
      <P>
        Each entity reads a relationship from its own side, so Anakin&apos;s
        page lists <Ui>Father of Luke Skywalker</Ui> and Luke&apos;s page lists{" "}
        <Ui>Son of Anakin Skywalker</Ui>. Leave the other side&apos;s label
        empty for a one-way relationship. The target&apos;s page then shows the
        source&apos;s label with the source&apos;s name, as in{" "}
        <Ui>Obi-Wan Kenobi: Mentor of</Ui>.
      </P>
      <P>
        Both label fields suggest common labels, and you can type any label of
        up to 100 characters. When you choose or type a label that has a known
        counterpart, Loreum fills in the other side&apos;s label with the word
        for the other entity&apos;s gender: <Ui>Father of</Ui> pointing at a
        female character fills in <Ui>Daughter of</Ui>, and a target without a
        gender gets <Ui>Child of</Ui>. The filled-in label is plain text that
        you can edit. Loreum fills it in only while the field is empty or still
        holds what it filled in, so a label you typed there is kept.
      </P>

      <H2 id="periods">Periods</H2>
      <P>
        A relationship can start and end at a timeline event or at a date in the
        world&apos;s calendar, with the same pickers as the periods of other
        names. Leave a side open when it has no start or no end. A relationship
        with neither holds throughout the story, which is how every relationship
        made before periods existed reads until you give it one.
      </P>
      <P>
        When an event that starts or ends a relationship is deleted, the
        relationship keeps the event&apos;s date and is marked as needing an
        event. Undoing the delete links the event again.
      </P>

      <H2 id="membership">Membership</H2>
      <P>
        A relationship between a character and an organization can be a
        membership. Turn on <Ui>Membership</Ui> in the relationship dialog, or
        add a member from the organization&apos;s page. A new membership reads{" "}
        <Ui>Member of</Ui> from the character&apos;s side and{" "}
        <Ui>Has member</Ui> from the organization&apos;s, and you can change the
        character&apos;s label to a role such as <Ui>Leader of</Ui>.
      </P>
      <P>
        A character can have several memberships in one organization, for
        example after leaving and rejoining, but their periods can&apos;t
        overlap. A membership that ends at an event and one that starts at the
        same event don&apos;t overlap. When moving an event makes two
        memberships overlap, Loreum flags them on the organization&apos;s page
        and in the relationships list so you can fix the periods. The
        organization&apos;s member list shows every membership with its period,
        and a membership that has ended is listed as former.
      </P>

      <H2 id="ages">Ages</H2>
      <P>
        When a character has a birth on the timeline, or an organization has a
        founding, its relationships show its age at each relationship&apos;s
        start: <Ui>Father of Luke Skywalker, from 19 BBY, age 22</Ui>. An
        organization reads <Ui>founded 25 years earlier</Ui>. Loreum takes the
        birth or founding from status changes such as Born, Alive, Founded, or
        Established, and the end of a life from changes such as Died or
        Dissolved, after which the age reads <Ui>died at 45, in 4 ABY</Ui>. Each
        page shows only its own entity&apos;s age. The public wiki uses only
        status changes that aren&apos;t secret.
      </P>

      <H2 id="gender">Changing a character&apos;s gender</H2>
      <P>
        When you change a character&apos;s gender so that a different word
        applies, such as <Ui>Son of</Ui> becoming <Ui>Daughter of</Ui>, Loreum
        lists the labels on the character&apos;s side that use a word for the
        old gender and asks which ones to change. The gender and the labels you
        check are saved together as one change, so one undo reverses all of it.
        Labels you wrote yourself, which aren&apos;t words from the suggestions,
        are left alone. If someone changes one of those relationships or the
        character&apos;s gender before you save, Loreum saves nothing and asks
        you to review the list again.
      </P>

      <H2 id="graph">The graph</H2>
      <P>
        The <Ui>Relationships</Ui> page opens on an interactive graph of the
        whole world. You can switch to a list view with the toggle beside{" "}
        <Ui>New relationship</Ui>. The list shows both labels and each
        relationship&apos;s period.
      </P>
      <List
        items={[
          "Drag entities to arrange the graph. The layout is saved with the project.",
          "Drag from one entity to another to create a relationship between them.",
          "Click a relationship to edit or delete it. You can undo a delete from History.",
          "Open an entity from its node to see its full page.",
        ]}
      />

      <H2 id="entity-pages">On entity pages and the wiki</H2>
      <P>
        Every entity page lists its relationships in both directions, each read
        from that entity&apos;s side, with its period and age. On the public
        wiki, an entry also charts its relationships that have a period on the
        world&apos;s timeline, and lists the others as holding throughout the
        story.
      </P>

      <H2 id="ai">From an AI client</H2>
      <P>
        Use <Code>list_relationships</Code> to read the graph, optionally for
        one entity, <Code>relationships</Code> to create and update
        relationships, including both labels, the kind, and the period, and{" "}
        <Code>delete</Code> to remove them. A gender change made by an AI client
        doesn&apos;t relabel anything; the client gets the labels that could
        change and asks you first. See the{" "}
        <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
