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
        make it a span. <Ui>Drag by</Ui> sets how far each step of a drag goes,
        such as days or months, and holding <Ui>Alt</Ui> takes finer steps.
        Choose <Ui>Edit</Ui> in the card to change the name, dates, era,
        significance, the entities under <Ui>Involved</Ui>, and the description,
        then <Ui>Save</Ui> or <Ui>Cancel</Ui>. While the card is open for
        editing, its event cannot be dragged. <Ui>Ctrl</Ui> + <Ui>Z</Ui> undoes
        moves, saved edits, and deletes, and <Ui>Ctrl</Ui> + <Ui>Shift</Ui> +{" "}
        <Ui>Z</Ui> redoes them. Events also appear on the pages of the entities
        linked to them.
      </P>

      <H2 id="views">Views</H2>
      <P>
        The timeline opens as a Gantt chart. Choose <Ui>List</Ui> to see the
        events in date order under their eras.
      </P>
      <P>
        Choose <Ui>Month</Ui> to see one month at a time, when the world&apos;s
        calendar has months. Click a day to add an event on it. Events that are
        known only to the month, the season, or the year are listed above the
        days. <Ui>Earlier event</Ui> and <Ui>Later event</Ui> skip the months
        without events. With the keyboard, the arrow keys move between days, and{" "}
        <Ui>Page Up</Ui> and <Ui>Page Down</Ui> between months. Readers of the
        public wiki have the same view, up to the story cutoff.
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
        band along the top of the chart. It moves by the unit chosen in{" "}
        <Ui>Drag by</Ui>, and a label shows the new range and how far it moves.
        Press <Ui>Esc</Ui> to cancel a move. Clicking the header opens the
        era&apos;s settings, and <Ui>Ctrl</Ui> + <Ui>Z</Ui> moves the era and
        its events back in one step.
      </P>

      <H2 id="calendars">Calendars</H2>
      <P>
        Open <Ui>Settings</Ui> above the chart on the timeline page to choose
        how dates work in this world.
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
      <H3 id="months">Months, weeks, and moons</H3>
      <P>
        A world can have a calendar of its own. Choose <Ui>Calendar</Ui> on the
        timeline page and enter how many months a year has, how many days a
        month has, and how many days a week has. The months are listed below,
        where you can name each one and give it its own number of days. You can
        also start from January to December and change that.
      </P>
      <List
        items={[
          <>
            <Ui>Year</Ui>: name the months, put them in order, and give each its
            length. A festival between two months can be a day outside months.
            Leap years add days, such as one every fourth year.
          </>,
          <>
            <Ui>Week</Ui>: name the weekdays. The week can run on from month to
            month, or start again with each month or year.
          </>,
          <>
            <Ui>Seasons</Ui>: a season starts on a day you choose and lasts
            until the next one.
          </>,
          <>
            <Ui>Moons</Ui>: give each moon the days between two full moons and
            one day it was full. Months show the full and new moons, so a
            werewolf quest can fall on the right night.
          </>,
        ]}
      />
      <P>
        <Ui>Try a date</Ui> beside the form shows how the calendar writes a day,
        with its weekday and moons, while you change it.
      </P>
      <P>
        When you save a change, dates keep what you wrote: 14 Frostfall stays 14
        Frostfall after you add a month before it. If a date can&apos;t stay the
        same, because you removed its month or made it shorter, Loreum first
        lists each date with its old and its new text. It also lists what
        players or readers of the public wiki would start or stop seeing.
        Nothing is saved until you agree, and undo in the world&apos;s history
        puts it all back.
      </P>

      <H2 id="writing-dates">Writing dates</H2>
      <P>
        In a calendar with months, the real one included, you type dates in
        words or choose them from a month. A date can be as exact as you know
        it:
      </P>
      <List
        items={[
          <>
            a day, such as <Ui>14 Frostfall 1182</Ui>
          </>,
          <>
            a month, such as <Ui>Frostfall 1182</Ui>
          </>,
          <>
            a season, such as <Ui>Winter 1182</Ui>, in a calendar with seasons
          </>,
          <>
            a year, such as <Ui>1182</Ui>
          </>,
        ]}
      />
      <P>
        Loreum never shows a date more exactly than you wrote it. On the chart,
        an event known only to the month is a bar with faded ends over that
        month.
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
            and <Code>zeroSide</Code>, the side of zero year 0 is on. It also
            sets the world&apos;s own months, weeks, seasons, and moons.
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
