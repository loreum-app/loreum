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
        <Ui>Son of Anakin Skywalker</Ui>. Every relationship needs both labels.
        When it reads the same from both sides, such as <Ui>Married to</Ui> or{" "}
        <Ui>Ally of</Ui>, check <Ui>Same label both ways</Ui> and write the
        label once.
      </P>
      <P>
        Relationships saved before each side had its own label have only the
        source&apos;s label. The source&apos;s page reads them as usual. Other
        pages list them last, under <Ui>Other connections</Ui>, from source to
        target, as in <Ui>Obi-Wan Kenobi → Mentor of → Luke Skywalker</Ui>. To
        complete one, open it and give the other side its label.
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

      <H2 id="chart">Skill trees and tech trees</H2>
      <P>
        A relationship can also say that one record needs another, or is strong
        against it. You can use this for a skill tree, a tech tree, or a ring of
        elements: the spell Blaze needs the spell Ember, and fire is strong
        against ice. Choose it under <Ui>In a skill or tech tree</Ui> in the
        relationship dialog, which offers it when one of the two is an entry of
        a custom type. The labels stay your own words.
      </P>
      <P>
        Open <Ui>Skill and tech trees</Ui> on the Relationships page, or{" "}
        <Ui>Skill tree</Ui> on the list page of a custom type. What is needed
        first is at the top, or on the left in a tech tree. An author can choose{" "}
        <Ui>Top to bottom</Ui>, <Ui>Bottom to top</Ui>, or{" "}
        <Ui>Left to right</Ui>, and everyone sees the tree that way.
      </P>
      <List
        items={[
          "Point at a card to see its dots, and drag from a dot to another card to draw a line",
          "Drag from a dot to an empty space to add a new record there with its line: the dot where the tree starts adds something the card needs, and the others add something that needs the card",
          "Click a line to turn it around, change what it means, or delete its relationship",
          "Drag a card to move it, and use Tidy up to line the cards up where you put them",
          "Use Add level line to draw a line across the tree, with a level or a name such as Bronze Age: every card past it needs that, and you can drag the line or click its label to change it",
          "Point at a card and use the button in its corner to choose its icon or image",
          "Narrow the tree to one type, and then to one link, such as the spells of one school",
        ]}
      />
      <P>
        A record also needs at least the level of everything it needs, wherever
        its card is. Its own page shows the level.
      </P>
      <P>
        When records need each other in a circle, nobody could ever get any of
        them, so Loreum names them above the tree. On a phone the tree is a
        list. The <DocLink href="/docs/export">game data export</DocLink> has a
        table of these relationships.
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

      <H2 id="map">The map</H2>
      <P>
        The <Ui>Relationships</Ui> page opens on a 3D map of the whole world, on
        which Loreum draws every entity as a point and every relationship as a
        line between two of them. You can switch to a list of every relationship
        with <Ui>Map</Ui> and <Ui>List</Ui> beside <Ui>New relationship</Ui>.
        The list shows both labels and each relationship&apos;s period. The
        public wiki has the same map and the same switch, and readers can browse
        the map but can&apos;t edit anything.
      </P>
      <P>
        You orbit the map by dragging it, and you zoom with the scroll wheel,
        with <Ui>Zoom in</Ui> and <Ui>Zoom out</Ui>, or with the <Ui>+</Ui> and{" "}
        <Ui>-</Ui> keys. <Ui>Reset view</Ui> or the <Ui>0</Ui> key returns you
        to the whole world. On a phone or tablet, you orbit with one finger,
        zoom with a pinch, and tap an entity to focus it, and you can pull the
        entity browser and the details up part way or fully. With a phone on its
        side, they open beside the map. When a device can&apos;t draw 3D
        graphics, Loreum shows the list with a note that explains why.
      </P>
      <P>
        The map stays still until you move it or play the timeline. When you
        open or close a panel, turn your phone, or resize the window, Loreum
        fits the world to the new space, unless you have moved the map yourself
        since it was last fitted. Loreum names as many entities as there is room
        for, the most connected first. When you point at an entity, Loreum names
        the entities it is connected to in the timeline&apos;s current year,
        shows their relationships on the lines, and fades the rest.
      </P>

      <H3 id="map-browse">Browsing and filters</H3>
      <P>
        The entity browser on the left has a card for every entity. You can
        search by name, choose <Ui>Types</Ui> and <Ui>Tags</Ui>, and turn on{" "}
        <Ui>Connected now</Ui> to keep only the entities that have a
        relationship in the timeline&apos;s current year, and Loreum fades the
        entities on the map that don&apos;t match. Under <Ui>Sort by</Ui>, you
        can order the cards by <Ui>Connections</Ui>, <Ui>Name</Ui>, or{" "}
        <Ui>First appearance</Ui>. Use the locate button on a card to highlight
        that entity on the map for a few seconds without focusing it. Loreum
        turns the map to the entity when it is out of view. The legend gives the
        colour of each type and of focused and active lines. A dashed line is a
        membership. When two entities also have another relationship in that
        year, Loreum draws a solid line. You can close the legend with its{" "}
        <Ui>Hide legend</Ui> button and open it again with <Ui>Show legend</Ui>{" "}
        in the same corner. Loreum draws an entity in grey once it has died or
        been destroyed by the timeline&apos;s current year.
      </P>

      <H3 id="map-focus">Focusing</H3>
      <P>
        Click an entity on the map, a card in the browser, or a connection in
        the details panel to focus it. Loreum moves the camera to the entity and
        arranges its connections around it, with the relationships that hold in
        the current year closest to it. In the details panel, you see the
        entity&apos;s connections grouped by label, each with its period and
        age, the events it takes part in, and <Ui>Open page</Ui>. When you
        choose one of those events, Loreum moves the timeline to it.
      </P>
      <P>
        While an entity is focused, you can choose <Ui>Sphere</Ui> to spread its
        connections over two spheres around it, or <Ui>Disc</Ui> to lay them on
        two flat rings facing you. After you orbit away from a disc, use{" "}
        <Ui>Face view</Ui> to turn the camera back to face it. When another
        entity is between you and the focused one, Loreum fades that entity and
        its lines so the focus stays visible, and shows it in full again while
        you point at it.
      </P>
      <P>
        When you point at a relationship&apos;s line, Loreum highlights it and
        shows the relationship at the middle of the line, read from the focused
        entity&apos;s side when the line is one of its connections. You can
        point at faint lines too. While an entity is focused, you can also point
        at one of its connections, on the map or in the details panel. When an
        entity is under the pointer, Loreum highlights the entity rather than a
        line behind it.
      </P>
      <P>
        The breadcrumb at the top of the details panel names the entities you
        focused before, and you can go back to any of them. To return to the
        whole world, choose <Ui>All</Ui> in the breadcrumb, click an empty part
        of the map, or use <Ui>Reset view</Ui>. With nothing focused, the
        details panel gives the world&apos;s counts and its most connected
        entities. In a world with more than 300 entities, Loreum shows the 300
        most connected until you focus one, and then shows the entities within
        the number of steps you choose under <Ui>Steps from focus</Ui> in the
        browser. Entities that match your search or filters come first, and one
        you locate is always shown.
      </P>

      <H3 id="map-timeline">The timeline</H3>
      <P>
        You set the year the map shows with the slider along the bottom, and
        Loreum names the era and the events at that year beside it. Loreum draws
        the relationships that hold in that year brightly and dims the others.
        Use <Ui>Play</Ui> to move through the years until you pause, and the
        step buttons to move one step back or forward. A world with nothing
        placed on its timeline shows <Ui>No timeline yet</Ui> in place of a
        usable slider. When your device asks for reduced motion, Loreum cuts the
        camera to each new view and plays the years without animation.
      </P>

      <H3 id="map-share">Sharing a view</H3>
      <P>
        Loreum keeps the focused entity, the year, and the disc arrangement in
        the page address, so anyone who opens a copied link sees the same view.
        Each entity you focus adds a step to your browser&apos;s history, and
        the browser&apos;s Back button returns you to the previous one.
      </P>

      <H3 id="map-editing">Editing from the map</H3>
      <P>
        In the workspace, the details panel of a focused entity has{" "}
        <Ui>Add relationship</Ui>, which opens the relationship dialog with that
        entity filled in, and <Ui>Connect</Ui>, which starts connect mode. In
        connect mode, pick the other entity on the map or in the browser, and
        Loreum opens the dialog with both entities filled in. While connect mode
        is on, the map&apos;s top bar says so. To leave connect mode without
        creating anything, select <Ui>Cancel</Ui> there, press <Ui>Esc</Ui>, or
        press <Ui>Connect</Ui> again. Turning on full screen also ends connect
        mode. Each connection in the details panel has a menu with{" "}
        <Ui>Edit relationship</Ui> and <Ui>Delete relationship</Ui>. You can
        undo a delete from History. You can also click or tap a line on the map
        to open its relationship for editing. When two entities have more than
        one relationship, Loreum asks which one you want to edit.
      </P>

      <H3 id="map-full-screen">Full screen</H3>
      <P>
        In full screen, Loreum shows the map across the whole screen with only
        the timeline, and hides the panels, the legend, and the controls above
        the map. Turn it on with <Ui>Full screen</Ui> or <Ui>F</Ui>, and leave
        it with <Ui>Exit full screen</Ui>, <Ui>F</Ui>, <Ui>Esc</Ui>, or your
        browser&apos;s own control. On a browser that can&apos;t show a page
        full screen, such as Safari on iPhone, Loreum still hides the controls.
        In full screen, clicking a line doesn&apos;t open it for editing.
      </P>

      <H3 id="map-keys">Keyboard</H3>
      <DefinitionTable
        head={["Key", "Action"]}
        mono
        rows={[
          ["/", "Go to the entity search"],
          [
            "← and →",
            "Move the slider one step back or forward; hold Shift for a larger step",
          ],
          ["Space", "Play or pause"],
          ["F", "Turn full screen on or off"],
          [
            "C",
            "Start or leave connect mode for the focused entity, in the workspace",
          ],
          ["Backspace", "Go back to the entity you focused before"],
          [
            "Esc",
            "Leave connect mode, then full screen, then the focus, one per press",
          ],
        ]}
      />
      <P>
        While you type in a text field, only <Ui>Esc</Ui> acts on the map. The
        arrow keys and <Ui>Space</Ui> keep their usual meaning while a button,
        link, switch, or slider has the keyboard focus.
      </P>

      <H2 id="family-tree">Family tree</H2>
      <P>
        The family tree draws parents, children, and partners around one
        character, with one row for each generation. You open it with{" "}
        <Ui>Family tree</Ui> on the <Ui>Relationships</Ui> page or beside the
        relationships of a character who has family. You can switch between{" "}
        <Ui>Tree</Ui> and <Ui>List</Ui>, which has the same people by
        generation, in words. On a phone, the page opens on the list.
      </P>
      <P>
        Loreum knows what the suggested labels mean when both sides agree, such
        as <Ui>Mother of</Ui> with <Ui>Daughter of</Ui>. For a label of your
        own, choose what it means under <Ui>In the family tree</Ui> when you
        create or edit the relationship. <Ui>Your own labels</Ui> on the family
        tree page lists the labels Loreum doesn&apos;t know, so you can give one
        a meaning everywhere it is used. The number on that button counts the
        labels left out until you do. <Ui>Leave it to the labels</Ui> takes your
        choice back. A relationship without a meaning is left out of the tree.
        Everyone who can see a relationship can see its meaning.
      </P>
      <List
        items={[
          "Birth is a solid line. Adoption, step and foster families, and other kinds of parent have dashed lines, and the card names the kind.",
          "A partnership is a double line, which is dashed once the relationship has ended.",
          "Everyone has one card. When a line can't reach it, such as for relatives who marry, a small dashed card says that the person is also shown elsewhere and leads to their card.",
          "Each card has buttons that open and close its parents above it and its partners and children below it.",
        ]}
      />
      <P>
        Select a person to see their family and to add a parent, child, partner,
        or sibling. Loreum opens the relationship dialog with that person and
        the labels filled in, and you can undo the change after you save it.
        With the keyboard, the arrow keys move between cards, <Ui>Enter</Ui>{" "}
        selects one, <Ui>+</Ui> and <Ui>-</Ui> open and close its branches, and{" "}
        <Ui>Home</Ui> goes back to the person the tree starts from.
      </P>
      <P>
        Players and readers of the public wiki have the same page, with only the
        people, relationships, names, and dates they may see. Nothing in the
        tree says that something is hidden.
      </P>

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
        Use <Code>list_relationships</Code> to read the relationships,
        optionally for one entity, <Code>relationships</Code> to create and
        update relationships, including both labels, the kind, and the period,
        and <Code>delete</Code> to remove them. A gender change made by an AI
        client doesn&apos;t relabel anything; the client gets the labels that
        could change and asks you first. See the{" "}
        <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
