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

export const metadata = { title: "Worlds & entities" };

export default function WorldsDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Worlds & entities"
        lede="Everything in a world, from characters to cities to custom item types, is an entity with its own page."
      />

      <H2 id="projects">Worlds</H2>
      <P>
        Each world has a name, a description, a visibility setting, and its own
        MCP URL. World-wide settings, including visibility, timeline
        configuration, connected AI apps, API keys, and{" "}
        <DocLink href="/docs/export">exports</DocLink>, are under{" "}
        <Ui>Settings</Ui> in the world sidebar. Renaming a world changes its web
        address, so old links to it stop working.
      </P>

      <H3 id="templates">Templates</H3>
      <P>
        When you create a world you can start from a template, which sets up
        custom types, custom fields, kinds, tags, and the calendar for a genre.
        A template can then ask for the first characters and places before the
        world opens; type each name and press Enter. The setup is one entry in{" "}
        <DocLink href="/docs/change-history">History</DocLink>, so you can undo
        it, and everything it adds is ordinary data you can rename, extend, or
        delete.
      </P>
      <DefinitionTable
        head={["Template", "Sets up"]}
        rows={[
          [
            "5e campaign",
            "Character and creature sheets with ability scores and their modifiers, hit point bars, tick boxes for spell slots, death saves, and exhaustion, an attacks table, and a calculated proficiency bonus, spell save DC, and Passive Perception; player character and NPC kinds; Spells, Equipment, Creatures, Quests, and Sessions types; and tags for the party and quests.",
          ],
          [
            "Fantasy novel",
            "Kinds of places and groups, Magic systems and Artifacts types, and a numbered calendar.",
          ],
        ]}
      />
      <P>
        In a 5e campaign, a character&apos;s inventory and spells are
        relationships, so they show on both pages: a character <Ui>Carries</Ui>{" "}
        equipment, <Ui>Knows</Ui> or <Ui>Has prepared</Ui> a spell, and a
        creature is a <Ui>Companion of</Ui> a character. Keep GM-only
        information in each entry&apos;s secrets field, or{" "}
        <DocLink href="/docs/members#secrets">
          mark the whole entry secret
        </DocLink>
        . Homebrew spells, items, and house-rule fields are added the same way
        as any other entry or field.
      </P>
      <P>
        The 5e campaign template is compatible with fifth edition and uses terms
        from the System Reference Document 5.2.1. This work includes material
        from the System Reference Document 5.2.1 (&quot;SRD 5.2.1&quot;) by
        Wizards of the Coast LLC, available at{" "}
        <DocLink href="https://www.dndbeyond.com/srd">
          https://www.dndbeyond.com/srd
        </DocLink>
        . The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0
        International License, available at{" "}
        <DocLink href="https://creativecommons.org/licenses/by/4.0/legalcode">
          https://creativecommons.org/licenses/by/4.0/legalcode
        </DocLink>
        .
      </P>

      <H3 id="themes">Themes</H3>
      <P>
        Each world has a theme: Loreum, Flat, Fantasy, or Console. It sets the
        look of the workspace and the public wiki. Loreum and Flat follow your
        light or dark setting; Fantasy is always light and Console is always
        dark. Choose it when you create the world, or change it under{" "}
        <Ui>Settings</Ui>. Theme changes are not recorded in history.
      </P>

      <H3 id="pronouns">Use pronouns</H3>
      <P>
        Turn on <Ui>Use pronouns</Ui> in the world settings to give characters a
        pronouns field. Their pronouns then show in the workspace, on the public
        wiki, and to AI clients. The setting is off by default. While it is off,
        the field is hidden and pronouns can&apos;t be saved, and turning it off
        keeps pronouns already saved, so they show again when you turn it back
        on. Changing the setting isn&apos;t recorded in History.
      </P>

      <H2 id="entity-types">Entity types</H2>
      <P>
        Three types are built in, each with a few type-specific fields. Anything
        else becomes a custom type.
      </P>
      <DefinitionTable
        head={["Type", "Built-in fields"]}
        rows={[
          [
            "Character",
            "Status, species, age, gender, pronouns when the world uses them, role, and voice notes",
          ],
          ["Location", "Region and condition"],
          [
            "Organization",
            "Ideology, territory, status, a parent organization, and members, which are membership relationships",
          ],
          [
            "Custom types",
            "Whatever you define: a name, icon, colour, and a set of fields",
          ],
        ]}
      />

      <H3 id="common-fields">Fields every entity has</H3>
      <List
        items={[
          "A name, a short summary, and a longer description",
          "A backstory",
          "Notes for you and your co-authors, which players and wiki readers never see",
          "Tags, shared across the whole world",
          <>
            A <Ui>secrets</Ui> field for plot twists and GM notes. It is never
            shown on the public wiki.
          </>,
        ]}
      />

      <H2 id="custom-types">Custom types</H2>
      <P>
        Use <Ui>Add new type</Ui> in the world sidebar and choose{" "}
        <Ui>Your own</Ui> to define types such as weapons or ships. A type has a
        name, an icon chosen from the icon picker, a colour, and its own list of
        fields. Open the type&apos;s list page and choose <Ui>Fields</Ui> to
        define them, or use <Ui>Edit fields</Ui> when editing the type. Deleting
        a type that still holds entities asks whether to move those entities to
        another type or delete them.
      </P>
      <P>
        Fields can describe game stats. A number field can have a unit such as
        rounds or MJ, a minimum and maximum, and a step. Give fields a section
        such as Offense, Defense, or Logistics to show them as a stat block.
        Fields marked as required are asked for when you create a new entry.
      </P>

      <H3 id="ready-made-types">Ready-made types</H3>
      <P>
        Use <Ui>Add new type</Ui> in the world sidebar, or <Ui>Add a type</Ui>{" "}
        on the Entities page, and choose <Ui>Ready-made</Ui> to add species,
        cultures, languages, magic systems, spells and abilities, or
        technologies with their fields and a stat sheet already set up. They
        work like types you made yourself, so you can rename them and change or
        delete their fields. If your world already has a type with the same
        name, Loreum uses that type and adds only the links between the types.
      </P>
      <P>
        With species added, a character&apos;s species links to a record of its
        own instead of being plain text. Loreum can make those records from the
        species you have already written on your characters. A species stays as
        text if it is longer than 100 characters, contains <Code>[[ ]]</Code> or{" "}
        <Code>|</Code>, or the character&apos;s kind has no species field. A
        species&apos; page lists its characters. A species that is marked secret
        stays hidden from players and the public wiki, also on the characters
        that have it.
      </P>

      <H2 id="custom-fields">Custom fields</H2>
      <P>
        Characters, locations, organizations, and your own types can carry extra
        fields you define for each world, such as a rank, hit points, or a table
        of weapons. Open the type&apos;s list page and choose{" "}
        <Ui>Fields and sheet</Ui> to design them, or choose the type under{" "}
        <Ui>Settings</Ui>, then <Ui>Custom fields</Ui>. Each field is shown
        either in the summary, beside the page&apos;s text and in the
        wiki&apos;s infobox, or on the sheet in the main column, grouped by
        section. Fields can hold text, numbers, choices, dates, links, dice,
        pools, tables, and values calculated from a formula. In the workspace, a
        character, location, or organization whose sheet is blank shows one line
        with <Ui>Fill in the sheet</Ui>, and the wiki shows only the sheet
        fields that have a value.
      </P>
      <P>
        <DocLink href="/docs/sheets">Sheets and formulas</DocLink> explains each
        field type, formulas, tables, and the switch that keeps a type&apos;s
        sheet off the public wiki.
      </P>

      <H2 id="ai">From an AI client</H2>
      <P>
        The MCP tools <Code>entities</Code> and <Code>entity_types</Code> do the
        same work from Claude, Cursor, or any other MCP client.{" "}
        <Code>upload_image</Code> and the <Code>gallery</Code> tool add images
        to an entity and arrange them. See the{" "}
        <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
