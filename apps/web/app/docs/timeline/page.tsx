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

export const metadata = { title: "Timeline" };

export default function TimelineDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Timeline"
        lede="Events and eras on a Gantt-style chart, with standard dates or a calendar of your own."
      />

      <H2 id="events">Events</H2>
      <P>
        An event has a name, a description, a date, and an optional end date for
        events that span time. You can link the entities that take part under{" "}
        <Ui>Involved</Ui>, tag it, assign it to an era, and give it a
        significance.
      </P>
      <DefinitionTable
        mono
        head={["Significance", "Use it for"]}
        rows={[
          ["minor", "Background detail"],
          ["moderate", "Events that matter to a few characters"],
          ["major", "Turning points"],
          ["critical", "Events that reshape the world"],
        ]}
      />
      <P>
        On the chart you can double-click an era&apos;s section, or choose{" "}
        <Ui>New event</Ui>, to add an event, then name it in the card that
        opens. Drag an event to move it, and drag the ends of a span to change
        its start and end. A selected point has a handle you can drag right to
        make it a span. Moves snap to whole years, or to finer steps while you
        hold <Ui>Alt</Ui>. Choose <Ui>Edit</Ui> in the card to change the name,
        dates, era, significance, the entities under <Ui>Involved</Ui>, and the
        description, then <Ui>Save</Ui> or <Ui>Cancel</Ui>. While the card is
        open for editing, its event cannot be dragged. <Ui>Ctrl</Ui> +{" "}
        <Ui>Z</Ui> undoes moves, saved edits, and deletes, and <Ui>Ctrl</Ui> +{" "}
        <Ui>Shift</Ui> + <Ui>Z</Ui> redoes them. Events also appear on the pages
        of the entities linked to them.
      </P>

      <H2 id="views">Views</H2>
      <P>
        The timeline opens as a Gantt chart. Choose <Ui>List</Ui> to see the
        events in date order under their eras.
      </P>
      <P>
        Choose <Ui>Full window</Ui> in the chart&apos;s toolbar to give the
        chart the whole browser window. The chart keeps its zoom, position, and
        selected event, and everything on it works as before. While the chart
        fills the window, its toolbar has a <Ui>New event</Ui> button. Press{" "}
        <Ui>Esc</Ui> or choose <Ui>Exit full window</Ui> to return. If an
        event&apos;s card is open, the first <Ui>Esc</Ui> closes the card and
        the next one leaves full window.
      </P>

      <H2 id="eras">Eras</H2>
      <P>
        Eras are named periods with a start, an end, and a colour. They run
        along the top of the chart so every event sits in its historical
        context.
      </P>
      <P>
        To move an era and all its events together, drag its header row or its
        band along the top of the chart. Moves snap to whole years, or to finer
        steps while you hold <Ui>Alt</Ui>, and a label shows the new range and
        how far it moves. Press <Ui>Esc</Ui> to cancel a move. Clicking the
        header opens the era&apos;s settings, and <Ui>Ctrl</Ui> + <Ui>Z</Ui>{" "}
        moves the era and its events back in one step.
      </P>

      <H2 id="calendars">Calendars</H2>
      <P>
        Open <Ui>Timeline Configuration</Ui> on the timeline page to choose how
        dates work in this world.
      </P>
      <H3 id="standard">Standard</H3>
      <P>Real-world dates. Set the earliest and latest year the chart shows.</P>
      <H3 id="custom">Custom</H3>
      <P>
        A numbered scale for worlds that don&apos;t count years the way ours
        does. Set a start value, an end value, and an optional label prefix and
        suffix, so year 1182 can read as <Ui>Year 1182 AR</Ui>. To count earlier
        years down from zero, set a prefix or suffix before zero: with the
        suffix <Ui>ABY</Ui> and the suffix before zero <Ui>BBY</Ui>, -19 reads
        as <Ui>19 BBY</Ui> and 4 as <Ui>4 ABY</Ui>. <Ui>Year 0</Ui> chooses
        which side year 0 is on: after zero reads <Ui>0 ABY</Ui>, and before
        zero reads <Ui>0 BBY</Ui>, as Star Wars canon writes it.
      </P>

      <H2 id="ai">From an AI client</H2>
      <List
        items={[
          <>
            <Code>get_timeline</Code>, <Code>get_timeline_event</Code>, and{" "}
            <Code>list_eras</Code> read the timeline.
          </>,
          <>
            <Code>timeline</Code> creates and updates events and eras, and{" "}
            <Code>delete</Code> removes them.
          </>,
          <>
            <Code>world</Code>&apos;s <Code>timeline_config</Code> sets the
            calendar mode, the start and end, the label prefixes and suffixes,
            and <Code>zeroSide</Code>, the side of zero year 0 is on.
          </>,
          <>
            <Code>get_project</Code> returns a date guide that tells the client
            which date fields to fill for this world&apos;s calendar.
          </>,
        ]}
      />
      <P>
        See the <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
