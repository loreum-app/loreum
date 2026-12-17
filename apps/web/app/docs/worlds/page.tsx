import { PageHeader } from "@/components/page-header";
import {
  Callout,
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
        configuration, connected AI apps, and API keys, are under{" "}
        <Ui>Settings</Ui> in the world sidebar.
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
            "Character sheets with ability scores, hit points, proficiencies, conditions, spell slots, and coins; player character and NPC kinds; Spells, Equipment, Creatures, Quests, and Sessions types; and tags for the party and quests.",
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
        information in each entry&apos;s secrets field. Homebrew spells, items,
        and house-rule fields are added the same way as any other entry or
        field.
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
          "A backstory and free-form notes",
          "Tags, shared across the whole world",
          <>
            A <Ui>secrets</Ui> field for plot twists and GM notes. It is never
            shown on the public wiki.
          </>,
        ]}
      />

      <H2 id="custom-types">Custom types</H2>
      <P>
        Use <Ui>Add new type</Ui> in the world sidebar to define types such as
        weapons, spells, ships, or species. A type has a name, an icon chosen
        from the icon picker, a colour, and its own list of fields. Open the
        type&apos;s list page and choose <Ui>Fields</Ui> to define them, or use{" "}
        <Ui>Edit fields</Ui> when editing the type. Deleting a type that still
        holds entities asks whether to move those entities to another type or
        delete them.
      </P>
      <P>
        Fields can describe game stats. A number field can have a unit such as
        rounds or MJ, a minimum and maximum, and a step. Give fields a section
        such as Offense, Defense, or Logistics to show them as a stat block.
        Fields marked as required are asked for when you create a new entry.
      </P>

      <H2 id="custom-fields">Custom fields</H2>
      <P>
        Characters, locations, and organizations can carry extra fields you
        define per project. Open the list page for the type and choose{" "}
        <Ui>Custom fields</Ui>. Each field has a label, a key, a type, and an
        optional section, and both built-in and custom types use these field
        types:
      </P>
      <DefinitionTable
        mono
        head={["Field type", "Holds"]}
        rows={[
          ["text", "A single line of text"],
          ["textarea", "Longer text"],
          ["number", "A number"],
          ["boolean", "Yes or no"],
          ["select", "One option from a list you define"],
          ["multi_select", "Several options from a list you define"],
          ["date", "A date"],
          ["url", "A link"],
          ["entity_ref", "A link to another entity, chosen from a list"],
        ]}
      />
      <P>
        A number field can be shown as an ability score: the app then shows its
        fifth edition modifier after the value, as in 16 (+3). Only the score is
        stored.
      </P>
      <P>
        Each field is shown in the summary or on the sheet; choose with{" "}
        <Ui>Show in</Ui>. Summary fields are listed beside the page&apos;s text,
        in the workspace and in the wiki&apos;s infobox. Sheet fields are laid
        out in the main column by section, with ability scores as score boxes,
        short values as a grid, and long text at full width. In the workspace, a
        record whose sheet is blank shows one line with{" "}
        <Ui>Fill in the sheet</Ui>, so characters without a sheet take no room.
        Once any sheet field has a value, the sheet lists every field; the wiki
        shows only the filled ones. Give fields a <Ui>Section</Ui> to group
        them, such as Combat or Spells; fields without one come first. The 5e
        campaign template keeps a character&apos;s Adventurer details in the
        summary and puts the rest of the character sheet on the sheet.
      </P>
      <Callout title="Choose keys carefully">
        A field&apos;s key is how its values are stored on each entity. Changing
        the key of a field that already holds values leaves those values behind
        under the old key.
      </Callout>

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
