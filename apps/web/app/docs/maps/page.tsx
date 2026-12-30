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

export const metadata = {
  title: "Maps and journeys",
  description:
    "Upload maps of your world, pin your locations, draw routes and regions, record journeys, and see where everyone was at any point in the story.",
};

export default function MapsDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Maps and journeys"
        lede="Upload a map of your world, pin your locations on it, and move through the story's time to see what happened where and who was there."
      />

      <H2 id="create">Create a map</H2>
      <P>
        A map is an image you upload, such as a drawing of a continent, a city
        plan, or a dungeon layout. Each world can have as many maps as you need.
      </P>
      <Steps
        items={[
          <>
            Choose <Ui>Maps</Ui> in the world sidebar, then <Ui>New map</Ui>.
          </>,
          <>
            Give the map a <Ui>Name</Ui> and choose its <Ui>Image</Ui>. The
            image can be a PNG, JPEG, WebP, or GIF file of at most 8 MB.
          </>,
          <>
            If the map shows one of your locations, such as a city, choose it
            under <Ui>Place it shows</Ui>. You can leave this empty for a map of
            the whole world.
          </>,
          <>
            Choose <Ui>Create map</Ui>. The app uploads the image and opens the
            new map.
          </>,
        ]}
      />
      <P>
        To rename a map, replace its image, or change the place it shows, open
        the map and choose <Ui>Edit map</Ui> (the pencil). When you replace the
        image, the pins keep their positions on the new one. You can drag the
        map to pan it and zoom with the mouse wheel, a pinch, or the{" "}
        <Ui>Zoom in</Ui> and <Ui>Zoom out</Ui> buttons. <Ui>Fit the map</Ui>{" "}
        shows the whole image again.
      </P>

      <H2 id="pins">Pin your locations</H2>
      <P>
        Pins put your world&apos;s locations on the map. Only locations can be
        pinned, so create the places first, from <Ui>Locations</Ui> in the world
        sidebar or from an event or scene form.
      </P>
      <Steps
        items={[
          <>
            Open the map and choose <Ui>Edit pins</Ui>.
          </>,
          <>
            Under <Ui>Place a location</Ui>, choose a location that has no pin
            on this map yet.
          </>,
          "Click the map where the place should go.",
          <>
            Drag any pin to move it. To take a pin off, click it and choose{" "}
            <Ui>Remove pin</Ui>. The location itself stays in your world.
          </>,
          <>
            Choose <Ui>Done</Ui> when you have finished.
          </>,
        ]}
      />
      <P>
        A location has at most one pin on each map, and you can pin it on as
        many maps as you like. Clicking a pin opens the place in the side panel
        with every event and scene set there, in timeline order, and a link to
        the location&apos;s page.
      </P>

      <H3 id="nested-maps">Maps inside maps</H3>
      <P>
        When a map shows a place, that place&apos;s pins on your other maps lead
        to it. For example, if you create a map of the city of Ashford and set{" "}
        <Ui>Place it shows</Ui> to Ashford, then clicking Ashford&apos;s pin on
        the world map shows <Ui>Open the map Ashford</Ui> in the side panel. You
        can nest maps as deep as your world needs, from a continent to a city to
        a single building.
      </P>

      <H2 id="time">Move through time</H2>
      <P>
        The bar under the map holds the story&apos;s time. It shows the current
        date in your world&apos;s calendar, the era it falls in, a tick for each
        event set at a pinned place, and the eras as coloured bands. Critical
        events have taller ticks.
      </P>
      <List
        items={[
          "Drag the slider to move to any point in the story.",
          <>
            Choose <Ui>Play</Ui> to move through the whole timeline in about
            forty seconds, and <Ui>Pause</Ui> to stop. Play starts from the
            beginning when the slider is at the end.
          </>,
          <>
            <Ui>Step back</Ui> and <Ui>Step forward</Ui> move the time by one
            small step.
          </>,
        ]}
      />
      <P>
        A world with no dated events has no timeline yet, so the bar says{" "}
        <Ui>No timeline yet</Ui> and the map shows only its pins and routes.
      </P>

      <H2 id="at-a-moment">What the map shows at a moment</H2>
      <P>
        The map reads your timeline and storyboard, so you don&apos;t place
        anything on it by hand except pins, routes, and journeys. As the time
        changes, the side panel and the map update together.
      </P>
      <List
        items={[
          <>
            <Ui>Around</Ui> lists the events and scenes near the chosen time at
            places pinned on this map. Clicking one selects its place. Places
            with something happening are highlighted on the map.
          </>,
          <>
            <Ui>Who is where</Ui> lists the characters at each pinned place, and
            those <Ui>On the way to</Ui> a place on a journey. The map shows the
            same people under each pin, and travelers move along the way of
            their journey.
          </>,
          <>
            <Ui>Under way</Ui> lists the journeys in progress at that time, with
            where they left from, their length when the map has a scale, and who
            is travelling.
          </>,
        ]}
      />
      <P>
        An event appears on a map when you set its <Ui>Location</Ui> on the
        timeline to a place pinned on that map. A scene appears when its first
        location is pinned and the scene is linked to a timeline event, which
        gives it a date.
      </P>
      <P>
        A character is at the location of the latest event they take part in, or
        the latest scene they appear in, that has a location and starts at or
        before the chosen time. Before their first such event or scene they
        don&apos;t appear on the map. Events and scenes after a character&apos;s
        death don&apos;t move them, and the map leaves the dead out unless you
        check <Ui>Show the dead where they died</Ui>.
      </P>
      <P>
        In the workspace, you put characters in places through timeline events,
        scenes, and journeys. In a timeline event&apos;s form, add them under{" "}
        <Ui>Involved</Ui> and set its <Ui>Location</Ui>. In a scene&apos;s form
        on the storyboard, add them under <Ui>POV characters</Ui> or{" "}
        <Ui>Characters</Ui>, set the scene&apos;s <Ui>Locations</Ui>, and choose
        its <Ui>Timeline event</Ui>. When you record a journey on a map, the app
        makes its travelers take part in the journey&apos;s event and in its
        arrival event. An AI client or script sets who takes part with the{" "}
        <Code>timeline</Code> tool&apos;s <Code>entitySlugs</Code>.
      </P>

      <H3 id="follow">Follow a character</H3>
      <P>
        To see the path someone took, check the box beside their name under{" "}
        <Ui>Who is where</Ui>, or pick them in{" "}
        <Ui>Follow someone&apos;s travels...</Ui>. The app draws their path up
        to the chosen time in its own colour, along roads and journeys where
        they travelled by one. The list of followed people below says where each
        of them is at that moment, including whether they are on another map or
        haven&apos;t appeared yet. You can follow several people at once, and
        choose the cross beside a name to stop following them.
      </P>

      <H2 id="routes">Draw routes</H2>
      <P>
        A route is a line between two pinned places, such as a road, a river
        crossing, or a sea lane. When a character&apos;s story takes them
        between two places joined by a route, the app draws their path along it.
      </P>
      <Steps
        items={[
          <>
            Under <Ui>Routes</Ui>, choose <Ui>Draw route</Ui>. The map needs at
            least two pins.
          </>,
          "Click the pin where the route starts.",
          <>
            Click the map for each point the route passes through. Press{" "}
            <Ui>Backspace</Ui> to take back the last point.
          </>,
          "Click the pin where the route ends. The app saves the route.",
        ]}
      />
      <P>
        Press <Ui>Esc</Ui> or choose <Ui>Stop drawing</Ui> to stop without
        saving. Two places have at most one road between them on each map, so
        drawing a second route between the same pair replaces the first.
      </P>
      <P>
        Click a route to select it. The side panel shows the places it joins and
        its length when the map has a scale. You can give it a <Ui>Name</Ui>,
        such as The Ember Road, and change its shape: drag a point to move it,
        click the line to add a point, and double-click a point to remove it.{" "}
        <Ui>Delete route</Ui> takes it off the map and leaves its pins.
      </P>

      <H2 id="journeys">Record a journey</H2>
      <P>
        A journey records a group leaving one place on a date and arriving at
        another later. While the time is between the two dates, the travelers
        move along the way you draw. The app saves a journey as a timeline event
        with the travelers linked to it, so it also appears on the timeline and
        on their pages.
      </P>
      <P>
        Under <Ui>Journeys</Ui>, choose <Ui>Record a journey</Ui>. The map needs
        at least one pin. The form takes you through four steps.
      </P>

      <H3 id="journey-leaving">Who leaves, from where, and when</H3>
      <Steps
        items={[
          <>
            Set <Ui>Leaves</Ui> to the date they set out. The field starts at
            the slider&apos;s time, so you can move the slider to the moment
            first.
          </>,
          <>
            Under <Ui>From</Ui>, choose the pinned place they leave from.
          </>,
          <>
            Under <Ui>Who travels</Ui>, add the travelers. The list offers the
            characters at that place on that date, and those marked{" "}
            <Ui>No place yet</Ui> because nothing has placed them anywhere.
            Anyone elsewhere, already travelling, or dead at that time
            isn&apos;t offered.
          </>,
          <>
            Choose <Ui>Draw the way</Ui>.
          </>,
        ]}
      />
      <P>
        Everyone on a journey leaves from one place. If a change to the date or
        place means some travelers are somewhere else, the form names them and
        where they are, and you can record a separate journey for each group.
      </P>

      <H3 id="journey-way">Draw the way</H3>
      <P>
        Click the map for each point of the way, starting from the place they
        leave. <Ui>Backspace</Ui> takes back the last point. To end at a place
        that already has a pin on this map, click that pin. To end somewhere
        without a pin, click the last point and choose <Ui>Finish here</Ui>.{" "}
        <Ui>Back</Ui> returns to the first step.
      </P>

      <H3 id="journey-end">Where it ends</H3>
      <P>When you finish at a point without a pin, choose what is there:</P>
      <List
        items={[
          <>
            <Ui>A new place</Ui> creates a location with the name you give it
            and pins it at the last point. <Ui>A waypoint</Ui> is checked to
            start with; see <DocLink href="#waypoints">waypoints</DocLink>.
          </>,
          <>
            <Ui>A location not on this map</Ui> pins one of your existing
            locations there. Choose it under <Ui>Location to pin here</Ui>.
          </>,
        ]}
      />
      <P>
        Then choose <Ui>Continue</Ui>.
      </P>

      <H3 id="journey-arrival">When they arrive</H3>
      <P>Give the arrival in one of three ways:</P>
      <List
        items={[
          <>
            <Ui>Arrives</Ui>: type the date they arrive.
          </>,
          <>
            <Ui>Length</Ui>: type how many days the journey takes, or calendar
            units in a world with a custom calendar. The app fills in the
            arrival date. When the map has a scale, you can enter the
            travelers&apos; <Ui>Pace</Ui> and choose the suggested length; the
            app remembers the pace for this map.
          </>,
          <>
            <Ui>Arrives at an event</Ui>: choose an existing timeline event, and
            the journey arrives when that event starts.
          </>,
        ]}
      />
      <P>
        To create the arrival event with the journey, type its name in{" "}
        <Ui>Arrives at an event</Ui> and choose <Ui>New event</Ui>. The app
        saves the new event at the destination on the arrival date, with the
        travelers linked to it.
      </P>
      <P>
        The journey&apos;s own event is named <Ui>Journey to</Ui> its
        destination unless you type another <Ui>Event name</Ui>. Choose{" "}
        <Ui>Save journey</Ui> to save everything: the new place or pin, the
        journey event, its way on the map, and the arrival event. They form one
        entry in the change history, so one undo removes the whole journey.
      </P>
      <P>
        To change a journey&apos;s dates or places later, open its event on the
        timeline. A journey&apos;s event has <Ui>Travelled from</Ui> and{" "}
        <Ui>Arrives at</Ui> fields, and its travelers are listed under{" "}
        <Ui>Travelers</Ui>, which offers no locations. Clearing{" "}
        <Ui>Travelled from</Ui> makes it an ordinary event. When you add a
        traveler or change where or when the journey leaves, Loreum checks that
        everyone is at the starting place then, and names anyone who isn&apos;t.
        To change the way, click it on the map and edit its points as you would
        a route&apos;s.
      </P>

      <H2 id="waypoints">Waypoints</H2>
      <P>
        A waypoint is a minor place, such as a camp or a ford, that a journey
        ends at. Maps draw waypoints as small dots, and the list of locations
        leaves them out unless you choose <Ui>Show waypoints</Ui>. A waypoint is
        a full location in every other way, so events and scenes can be set
        there. To promote one, open its page and choose{" "}
        <Ui>Make it a full place</Ui>.
      </P>

      <H2 id="scale">Scale and distances</H2>
      <P>
        Once a map has a scale, the app shows the length of routes and journeys,
        suggests journey lengths from a pace, and lets anyone measure on the
        map.
      </P>
      <Steps
        items={[
          <>
            Under <Ui>Distance</Ui>, choose <Ui>Set scale</Ui>.
          </>,
          "Click two points on the map whose distance you know, such as the ends of the image's scale bar or two cities.",
          <>
            Type the distance in <Ui>The line is</Ui>, and the <Ui>Unit</Ui>,
            which can be any word, such as miles, leagues, or parsecs.
          </>,
          <>
            Choose <Ui>Save scale</Ui>.
          </>,
        ]}
      />
      <P>
        The <Ui>Distance</Ui> section then gives the distance across the map. To
        measure, choose <Ui>Measure</Ui> and click the map at each point along
        the line; the app adds up the length as you go. <Ui>Backspace</Ui> takes
        back a point, and <Ui>Esc</Ui> or <Ui>Done</Ui> stops.{" "}
        <Ui>Clear scale</Ui> removes the scale.
      </P>

      <H2 id="layers">Layers</H2>
      <P>
        Layers sort what is on a map into groups that anyone can hide, such as
        trade roads or political borders. Everything starts on the{" "}
        <Ui>Base map</Ui>, which is always shown. Under <Ui>Layers</Ui>, clear
        the box beside a layer to hide its pins, routes, journeys, and regions.
        Your browser remembers the choice for each map, and nobody else&apos;s
        view changes.
      </P>
      <Steps
        items={[
          <>
            Choose <Ui>Add layer</Ui> and give the layer a <Ui>Name</Ui>.
          </>,
          <>
            Clear <Ui>Shown at first</Ui> if the layer should start hidden when
            someone first opens the map.
          </>,
          <>
            In a world with other people, check <Ui>Secret</Ui> if only the
            writers should see the layer and what is on it.
          </>,
          <>
            Choose <Ui>Save layer</Ui>.
          </>,
        ]}
      />
      <P>
        <Ui>New pins, roads, journeys, and regions go on</Ui> sets the layer for
        whatever you add next. To move a pin or a route that is already on the
        map, click it and choose another <Ui>Layer</Ui>. The button beside a
        layer&apos;s count opens its settings, where you can rename it, move it
        up or down the list, or delete it. When you delete a layer, everything
        on it moves to the base map, so what was on a secret layer becomes
        visible.
      </P>

      <H2 id="regions">Regions</H2>
      <P>
        A region is an area of the map, such as a kingdom, a forest, or a
        guild&apos;s territory. Clicking one shows its name and a link to the
        location or organization it belongs to.
      </P>
      <Steps
        items={[
          <>
            Under <Ui>Regions</Ui>, choose <Ui>Draw a region</Ui>.
          </>,
          <>
            Click the map at each corner. <Ui>Backspace</Ui> takes back the last
            corner, and <Ui>Esc</Ui> stops without saving.
          </>,
          <>
            Click the first corner again, or press <Ui>Enter</Ui>, to finish.
          </>,
          <>
            Give the region a <Ui>Name</Ui> and a color, and choose the location
            or organization it <Ui>Belongs to</Ui>.
          </>,
          <>
            Choose <Ui>Save region</Ui>.
          </>,
        ]}
      />
      <P>
        To change a region, click it. Drag a corner to move it, drag a small
        circle between two corners to add one, and double-click a corner to
        remove it. The app saves nothing until you choose <Ui>Save changes</Ui>,
        and <Ui>Cancel</Ui> drops your changes.
      </P>

      <H3 id="shared-borders">Regions that share a border</H3>
      <P>
        With <Ui>Snap to neighboring regions</Ui> on, corners join the borders
        close to them, and a new region follows a neighbor&apos;s border between
        two points on it. Hold <Ui>Alt</Ui> to place a corner freely.
      </P>
      <P>
        With <Ui>Move shared borders together</Ui> on, a corner that several
        regions share moves in all of them. The panel names the other regions
        that change, and one save covers them all.
      </P>

      <H3 id="borders-over-time">Borders over time</H3>
      <P>
        A region&apos;s borders can change during the story. The map draws the
        borders that apply at the time on the slider.
      </P>
      <Steps
        items={[
          "Click the region, then move the time slider to the moment its borders change.",
          <>
            Under <Ui>Borders over time</Ui>, choose{" "}
            <Ui>Change borders from</Ui> that event or date.{" "}
            <Ui>Choose another time...</Ui> lets you pick any event or date.
          </>,
          "Move the corners. The borders before that time stay as they were, for neighbors that share them too.",
          <>
            Choose <Ui>Save changes</Ui>.
          </>,
        ]}
      />
      <P>
        <Ui>Remove from the map from</Ui> takes the region off the map from that
        time on, and <Ui>Start this region at</Ui> leaves it off the map until
        then. A change that starts at an event moves with the event when you
        change its date. <Ui>Start</Ui> beside a change sets another time for
        it, and <Ui>Remove</Ui> removes it.
      </P>

      <H2 id="show">Choose what the map shows</H2>
      <P>
        Under <Ui>Show</Ui>, you can turn <Ui>Routes</Ui>, <Ui>Journeys</Ui>,{" "}
        <Ui>Place names</Ui>, and <Ui>People&apos;s names</Ui> on or off. Your
        browser remembers these choices for each map.
      </P>
      <P>
        To show only some people, pick them in{" "}
        <Ui>Show only these people...</Ui>. The map then shows only them and
        their journeys, and dims the roads they never travel.{" "}
        <Ui>Follow their travels</Ui> draws all their paths at once, and{" "}
        <Ui>Show everyone</Ui> clears the choice.
      </P>

      <H2 id="undo">Undo and change history</H2>
      <P>
        The app saves each change to a map as you make it, except changes to
        layers and regions, which you save yourself. It records every saved
        change in the world&apos;s{" "}
        <DocLink href="/docs/change-history">change history</DocLink>.{" "}
        <Ui>Undo</Ui> at the top of the map, or <Ui>Ctrl</Ui> + <Ui>Z</Ui>,
        undoes your changes from this visit one at a time, most recent first.
        Older changes can be undone from <Ui>History</Ui>, under <Ui>Tools</Ui>{" "}
        in the world sidebar.
      </P>
      <P>
        <Ui>Delete map</Ui> (the bin) removes the map with its layers, regions,
        pins, and routes. The locations stay, and you can restore the map from{" "}
        <Ui>History</Ui>.
      </P>

      <H2 id="read-only">Read-only worlds</H2>
      <P>
        When a world is read-only because the owner&apos;s plan covers fewer
        worlds than they have, its maps still open with the time slider, the
        side panel, following, measuring, and the <Ui>Show</Ui> choices. The
        buttons that create, edit, and delete maps, layers, regions, pins,
        routes, journeys, and scales are hidden.
      </P>

      <H2 id="wiki">On the public wiki</H2>
      <P>
        When your world is{" "}
        <DocLink href="/docs/public-wiki">public or unlisted</DocLink>, its wiki
        has a <Ui>Maps</Ui> page. Readers can move through time, play the
        timeline, follow characters, measure, and choose what the map shows, and
        they can&apos;t edit anything.
      </P>
      <Callout title="What readers don't see">
        The wiki&apos;s maps leave out what the world&apos;s story cutoff hides,
        including maps of places it hides. Secret status changes are left out
        too, so a secret death doesn&apos;t stop a character on the public map.
        Secret layers are left out with everything on them.
      </Callout>

      <H2 id="ai">From an AI client</H2>
      <P>
        An AI client connected over MCP can read your maps and where characters
        are at any time. With write access it can also create and edit maps, pin
        locations, draw routes, add layers and regions, and record journeys as
        timeline events. The{" "}
        <DocLink href="/docs/mcp/tools#maps">tool reference</DocLink> lists the
        map tools, and <DocLink href="/docs/mcp">Connect AI with MCP</DocLink>{" "}
        explains how to set up a client.
      </P>
    </>
  );
}
