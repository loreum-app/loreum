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
  Steps,
  Ui,
} from "@/components/docs/prose";

export const metadata = {
  title: "Sheets and formulas",
  description:
    "Design the fields and sheet of a type, with dice, pools, tables, and values that formulas calculate.",
};

export default function SheetsDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Sheets and formulas"
        lede="Design the fields of a character, place, or custom type, lay them out as a sheet, and let formulas work out the numbers that follow from them."
      />

      <H2 id="designer">Open the designer</H2>
      <P>
        Every type has a designer page where you add its fields, arrange them,
        and preview the sheet. To open it, go to the type&apos;s list, such as{" "}
        <Ui>Characters</Ui> or one of your custom types, and choose{" "}
        <Ui>Fields and sheet</Ui>, or choose the type under <Ui>Settings</Ui>,
        then <Ui>Custom fields</Ui>. On a record&apos;s page,{" "}
        <Ui>Edit fields and sheet</Ui> opens the designer of that record&apos;s
        type. Only authors and GMs see these buttons; players can fill in their
        own characters&apos; sheets but can&apos;t change the fields.
      </P>
      <P>
        The designer lists the fields on the left, grouped as the record page
        shows them. Choose a field to change its settings on the right, or
        choose <Ui>Preview</Ui> to see the sheet. <Ui>Preview as</Ui> fills the
        preview with one of the type&apos;s records, or with{" "}
        <Ui>Sample values</Ui>. Nothing is saved until you choose <Ui>Save</Ui>{" "}
        at the top of the page, and the app records the whole save as one entry
        in the change history.
      </P>
      <P>
        On a phone, the designer shows <Ui>Fields</Ui> and <Ui>Preview</Ui> as
        two tabs, a field&apos;s settings open as their own screen, and{" "}
        <Ui>Move up</Ui> and <Ui>Move down</Ui> take the place of dragging.
      </P>

      <H2 id="fields">Add and arrange fields</H2>
      <Steps
        items={[
          <>
            Choose <Ui>Add field</Ui>. The app adds the new field to the section
            of the field you have selected.
          </>,
          <>
            Give it a <Ui>Name</Ui>, such as Strength, and choose its{" "}
            <Ui>Type</Ui>.
          </>,
          <>
            Under <Ui>Show in</Ui>, choose <Ui>Summary, beside the article</Ui>{" "}
            for short facts that belong in the infobox, or{" "}
            <Ui>Sheet, in the main column</Ui> for stats.
          </>,
          <>
            Type a <Ui>Section</Ui> to group sheet fields under a heading, such
            as Defense or Weapons. <Ui>Add section</Ui> starts a new one.
          </>,
          <>
            Choose <Ui>Save</Ui>.
          </>,
        ]}
      />
      <P>
        Drag a field in the list to move it within its section or into another
        one. Nothing is saved until you choose <Ui>Save</Ui>, which saves every
        change on the page together. Until then the page lists what is unsaved,{" "}
        <Ui>Undo</Ui> takes back one change at a time, and{" "}
        <Ui>Discard changes</Ui> returns to the last save. The app makes each
        field&apos;s <Ui>Key</Ui> from its name, such as <Code>strength</Code>.
        Formulas, AI clients, and the API refer to the field by its key, and a
        saved key can&apos;t change, because each record&apos;s values are
        stored under it. <Ui>Delete field</Ui> removes a field from the type;
        records keep the values they had, and undoing the save in the change
        history brings the field back.
      </P>
      <P>
        Characters, locations, and organizations can have <Ui>Kinds</Ui>, such
        as Droid for characters. Set a field&apos;s <Ui>Kind</Ui> to show it
        only on records of that kind, or leave it at <Ui>Every kind</Ui>.
      </P>

      <H3 id="field-types">Field types</H3>
      <DefinitionTable
        head={["Type", "Holds"]}
        rows={[
          [<Ui key="t">Text</Ui>, "One line, such as a rank or title."],
          [<Ui key="t">Long text</Ui>, "Paragraphs, such as a history."],
          [
            <Ui key="t">Number</Ui>,
            "A stat, with a unit, a format, and a range.",
          ],
          [
            <Ui key="t">Pool</Ui>,
            "A current value and a maximum, such as hit points or fuel.",
          ],
          [
            <Ui key="t">Dice</Ui>,
            "A dice expression such as 2d6+1, D6, or a plain number.",
          ],
          [
            <Ui key="t">Calculated</Ui>,
            "A value the app works out from other fields with a formula.",
          ],
          [
            <Ui key="t">Table</Ui>,
            "Rows with your own columns, such as weapons or hardpoints.",
          ],
          [<Ui key="t">Yes / No</Ui>, "A checkbox."],
          [<Ui key="t">Select</Ui>, "One choice from a list you write."],
          [
            <Ui key="t">Multi-select</Ui>,
            "Any number of choices from a list you write.",
          ],
          [<Ui key="t">Date</Ui>, "A calendar date."],
          [<Ui key="t">URL</Ui>, "A web address."],
          [<Ui key="t">Link</Ui>, "A link to another record in this world."],
        ]}
      />

      <H3 id="numbers">Number formats</H3>
      <P>
        A number field&apos;s <Ui>Format</Ui> decides how the sheet shows it:
      </P>
      <List
        items={[
          <>
            <Ui>Plain</Ui> shows the number as typed.
          </>,
          <>
            <Ui>Signed</Ui> shows the sign, as in +3 or −1, which suits
            modifiers and bonuses.
          </>,
          <>
            <Ui>Percent</Ui> shows a percentage. You type 25.3 for 25.3%, and
            formulas read it as 0.253.
          </>,
          <>
            <Ui>Roll to beat</Ui> shows a target such as 3+. Formulas read it as
            3.
          </>,
        ]}
      />
      <P>
        You can also give a number a <Ui>Unit</Ui>, such as m/s or lb, a fixed
        number of <Ui>Decimals</Ui>, and a <Ui>Minimum</Ui>, <Ui>Maximum</Ui>,
        and <Ui>Step</Ui>. Calculated fields and table columns take the same
        format, unit, and decimals.
      </P>

      <H3 id="score-boxes">Score boxes</H3>
      <P>
        Under <Ui>Show as</Ui>, a number can be <Ui>A cell of the grid</Ui> or{" "}
        <Ui>A large score box</Ui>. A score box can show a calculated field on
        its <Ui>Second line in the box</Ui>, such as the modifier under a
        Strength of 16. A field shown in a box isn&apos;t shown again as its own
        cell. Score boxes and the <Ui>Signed</Ui> format replace the ability
        score and signed number options of earlier versions.
      </P>

      <H3 id="pools">Pools</H3>
      <P>
        A pool holds a current value and a maximum, such as hit points 31 of 45,
        shields, or ammunition. Under <Ui>Show as</Ui>, choose how the sheet
        draws it:
      </P>
      <List
        items={[
          <>
            <Ui>A bar</Ui> that fills to the current value.
          </>,
          <>
            <Ui>Tick boxes</Ui>, one per point, for small pools such as spell
            slots or death saves. They suit a maximum of 30 or less.
          </>,
          <>
            <Ui>31 / 45</Ui>, the two numbers as text.
          </>,
        ]}
      />
      <P>
        The <Ui>Maximum</Ui> is either <Ui>Typed on each record</Ui> or{" "}
        <Ui>Calculated</Ui> from a formula, such as{" "}
        <Code>level * 8 + strength_modifier</Code>. A record&apos;s current
        value can&apos;t be more than its maximum.
      </P>

      <H2 id="formulas">Formulas</H2>
      <P>
        A calculated field, a calculated table column, and a pool&apos;s
        calculated maximum each have a formula. The app works out the result
        whenever a record is shown, so it always follows the values it reads,
        and nothing calculated is stored. While you edit a record, calculated
        values update as you type.
      </P>
      <P>
        A formula reads other fields by their keys. Under the formula box you
        can insert the fields it can read, and pick from a <Ui>Functions</Ui>{" "}
        menu. A table column shows the other columns of its table as buttons,
        and a longer list of fields opens as a search. The designer checks the
        formula as you type, shows its result for the record in the preview, and
        lists anything wrong under <Ui>Problems</Ui>. A type with problems
        can&apos;t be saved, so a formula that names a missing field, or two
        formulas that read each other, are caught before anyone sees them.
      </P>

      <H3 id="modifier">Example: a modifier from a score</H3>
      <P>
        Give a type a number field Strength, then a calculated field Strength
        modifier with this formula and the <Ui>Signed</Ui> format:
      </P>
      <P>
        <Code>floor((strength - 10) / 2)</Code>
      </P>
      <P>
        A Strength of 16 gives +3, and a Strength of 8 gives −1. To show the
        modifier inside Strength&apos;s score box, open Strength, choose{" "}
        <Ui>A large score box</Ui>, and set <Ui>Second line in the box</Ui> to
        Strength modifier.
      </P>

      <H3 id="language">What a formula can contain</H3>
      <List
        items={[
          <>
            Numbers, text in double quotes such as{" "}
            <Code>&quot;Stealth&quot;</Code>, and field keys.
          </>,
          <>
            <Code>+</Code>, <Code>-</Code>, <Code>*</Code>, and <Code>/</Code>,
            with parentheses to group.
          </>,
          <>
            Comparisons with <Code>=</Code>, <Code>!=</Code>, <Code>&lt;</Code>,{" "}
            <Code>&lt;=</Code>, <Code>&gt;</Code>, and <Code>&gt;=</Code>, which
            give yes or no.
          </>,
          <>
            A pool&apos;s key reads its current value, and{" "}
            <Code>hit_points.max</Code> reads its maximum.
          </>,
        ]}
      />
      <DefinitionTable
        head={["Function", "Gives"]}
        rows={[
          [<Code key="f">floor(x)</Code>, "x rounded down."],
          [<Code key="f">ceil(x)</Code>, "x rounded up."],
          [
            <Code key="f">round(x, digits)</Code>,
            "x rounded to a number of decimal digits; leave out digits to round to a whole number.",
          ],
          [<Code key="f">abs(x)</Code>, "x without its sign."],
          [
            <Code key="f">min(a, b, ...)</Code>,
            "The smallest of the values, or of a table column.",
          ],
          [
            <Code key="f">max(a, b, ...)</Code>,
            "The largest of the values, or of a table column.",
          ],
          [
            <Code key="f">if(condition, then, else)</Code>,
            "then when the condition is true, else otherwise.",
          ],
          [<Code key="f">and(...)</Code>, "Yes when every condition is true."],
          [<Code key="f">or(...)</Code>, "Yes when any condition is true."],
          [<Code key="f">not(x)</Code>, "The opposite of a yes or no."],
          [
            <Code key="f">has(field, &quot;Option&quot;)</Code>,
            "Whether a select or multi-select field has that option chosen.",
          ],
          [
            <Code key="f">ifempty(x, fallback)</Code>,
            "x, or the fallback when x is empty.",
          ],
          [
            <Code key="f">expected(dice)</Code>,
            "The average roll of a dice field: 2d6+1 gives 8.",
          ],
          [
            <Code key="f">sum(table.column)</Code>,
            "The total of a table column.",
          ],
          [
            <Code key="f">average(table.column)</Code>,
            "The average of a table column's filled cells.",
          ],
          [
            <Code key="f">count(table.column)</Code>,
            "How many rows have that column filled in.",
          ],
        ]}
      />
      <P>
        For example,{" "}
        <Code>
          strength_modifier + if(has(skills, &quot;Stealth&quot;), 2, 0)
        </Code>{" "}
        adds 2 when the Skills field includes Stealth, and{" "}
        <Code>expected(damage_dice) + strength_modifier</Code> gives the average
        damage of a 2d6+1 weapon in the hands of someone with +3 as 11.
      </P>

      <H3 id="empty-values">Empty values and errors</H3>
      <P>
        When a formula reads an empty field, its result is empty and the sheet
        shows a dash, so a new record doesn&apos;t show numbers worked out from
        blanks. Wrap a field in <Code>ifempty</Code> to count a blank as a
        value, as in <Code>ifempty(armor, 0) + 10</Code>. Table aggregates skip
        empty cells. A result that can&apos;t be worked out, such as a division
        by zero, also shows as a dash, and the workspace adds a warning that
        says why, such as &quot;Cooldown is 0, so DPS can&apos;t be divided by
        it.&quot;
      </P>

      <H2 id="tables">Tables</H2>
      <P>
        A table holds rows with columns you define, such as a character&apos;s
        attacks or a starship&apos;s hardpoints. A table always goes on the
        sheet. Choose <Ui>Table</Ui> as the field&apos;s type, then under{" "}
        <Ui>Columns</Ui> choose <Ui>Add column</Ui> for each column and give it
        a <Ui>Column name</Ui> and <Ui>Column type</Ui>. A column can be text, a
        number, dice, a select or multi-select, yes or no, a link, or
        calculated. A table has at most 20 columns and 200 rows.
      </P>
      <P>
        A calculated column works out a value for each row and reads the other
        columns of the same row by their keys. For an attacks table with Damage,
        Hits, and Cooldown columns, a DPS column with the formula{" "}
        <Code>damage * hits / cooldown</Code> shows each attack&apos;s damage
        per second.
      </P>
      <P>
        For totals and averages, add a calculated field beside the table that
        reads one of its columns: <Code>sum(attacks.dps)</Code> for the total,{" "}
        <Code>average(attacks.damage)</Code> for the average, or{" "}
        <Code>max(attacks.dps)</Code> for the best. Put it in the same section
        as the table so it shows under it.
      </P>

      <H3 id="link-columns">Link columns and linked values</H3>
      <P>
        A <Ui>Link</Ui> field or column points at another record, chosen from a
        list that can also create the record. Set <Ui>Links to</Ui> to a type so
        that formulas can read the linked record&apos;s fields; a link to{" "}
        <Ui>Any record</Ui> can&apos;t be read by formulas. A formula reads a
        linked field as <Code>link.field</Code>.
      </P>
      <P>
        For example, a Ship weapons type has number fields Damage, Hits, and
        Cooldown, and a calculated field DPS with the formula{" "}
        <Code>damage * hits / cooldown</Code>. A mass driver with Damage 40,
        Hits 2, and Cooldown 0.5 has a DPS of 160. A Starship type then has a
        Hardpoints table:
      </P>
      <DefinitionTable
        head={["Column", "Set up as"]}
        rows={[
          ["Hardpoint", <Ui key="c">Text</Ui>],
          [
            "Weapon",
            <>
              <Ui>Link</Ui>, with <Ui>Links to</Ui> set to Ship weapons
            </>,
          ],
          [
            "DPS",
            <>
              <Ui>Calculated</Ui>, with the formula <Code>weapon.dps</Code>
            </>,
          ],
        ]}
      />
      <P>
        Each row shows the fitted weapon&apos;s DPS, and a calculated field
        Total DPS with the formula <Code>sum(hardpoints.dps)</Code> adds them
        up. A ship with a mass driver on the nose and a 144 DPS cannon on a wing
        shows a Total DPS of 304. A hardpoint with no weapon shows a dash and
        adds nothing.
      </P>
      <P>
        The ship doesn&apos;t copy the weapon&apos;s values. The app reads them
        each time it shows the ship, so when you change the mass driver&apos;s
        cooldown, every ship fitted with one shows the new DPS. A formula reads
        at most one link away: the ship can read the weapon&apos;s DPS, but not
        a field of a record the weapon links to. The designer won&apos;t save a
        type that removes a field another type&apos;s formula reads through a
        link, and it names that formula.
      </P>

      <H2 id="filling">Fill in a sheet</H2>
      <P>
        On a record&apos;s page, each section of the sheet has its own{" "}
        <Ui>Edit</Ui> button and opens on its own, and its <Ui>Save</Ui> saves
        only that section&apos;s values. A character, location, or organization
        whose sheet is still blank shows one line with{" "}
        <Ui>Fill in the sheet</Ui>, so records that never need a sheet take no
        room.
      </P>
      <P>
        In a table, <Ui>Add row</Ui> adds a row, and each row&apos;s menu has{" "}
        <Ui>Move up</Ui>, <Ui>Move down</Ui>, <Ui>Duplicate</Ui>, and{" "}
        <Ui>Delete row</Ui>. A link cell to a record that has since been deleted
        shows <Ui>Deleted record</Ui>. On a phone, a table shows one card per
        row; choose <Ui>Edit row</Ui> in a row&apos;s menu to edit it, and{" "}
        <Ui>Done</Ui> to close it.
      </P>
      <P>
        Calculated values can&apos;t be typed over. To change one, change the
        values its formula reads.
      </P>

      <H2 id="history">Undo and change history</H2>
      <P>
        Each save of the designer and each saved section of a sheet is an entry
        in the world&apos;s{" "}
        <DocLink href="/docs/change-history">change history</DocLink>, and you
        can undo it there. The history describes sheet changes the way the sheet
        shows them, such as &quot;Attacks › Fireball: Damage 50 → 60&quot; or
        &quot;Attacks: moved Volley to first&quot;, and names the table rows
        that were added, removed, changed, or moved.
      </P>

      <H2 id="wiki">On the public wiki</H2>
      <P>
        When your world is{" "}
        <DocLink href="/docs/public-wiki">public or unlisted</DocLink>, the wiki
        shows each record&apos;s filled sheet fields, including pools, tables,
        and calculated values. To keep a type&apos;s sheets to yourself, such as
        your creatures&apos; hit points, turn off{" "}
        <Ui>Show the sheet on the public wiki</Ui> at the top of the type&apos;s
        designer and choose <Ui>Save</Ui>. The wiki then leaves out the
        type&apos;s sheet fields and calculated values, and still shows its
        summary fields in the infobox. The switch is on for every type until you
        turn it off.
      </P>
      <Callout title="Hidden records stay hidden">
        A link cell to a record the reader can&apos;t see, because the story
        cutoff or a secret hides it, shows as a dash, and formulas treat it as
        empty. A total on the wiki therefore never includes a value from a
        record the reader can&apos;t open.
      </Callout>

      <H2 id="template">The 5e campaign template</H2>
      <P>
        A new world made from it gets character and creature sheets with score
        boxes and calculated modifiers for the six abilities, hit points as a
        bar, tick boxes for spell slots, death saves, and exhaustion, an attacks
        table, and a calculated Proficiency bonus, Spell save DC, and Passive
        Perception. You can open its designer to see how each formula is built,
        and change anything in it.
      </P>
      <P>
        <DocLink href="/docs/worlds#ready-made-types">Ready-made types</DocLink>{" "}
        such as spells and technologies also come with a sheet that you can
        change. With the field types above you could lay out a skirmish
        game&apos;s unit profile with rolls to beat, a strategy game&apos;s unit
        with damage per second, or a spaceship&apos;s loadout of hardpoints and
        cargo.
      </P>

      <H2 id="read-only">Read-only worlds</H2>
      <P>
        When a world is read-only because the owner&apos;s plan covers fewer
        worlds than they have, its sheets and their calculated values still
        show. The buttons that open the designer and edit a sheet are hidden,
        and the fields can&apos;t change.
      </P>

      <H2 id="ai">From an AI client</H2>
      <P>
        An AI client connected over MCP can design a type&apos;s fields with
        formulas and turn the wiki switch on or off, with the tools listed under{" "}
        <DocLink href="/docs/mcp/tools#types">custom types</DocLink>. When it
        reads a record it receives the calculated values with the stored ones.
        To change a long table, it can add, change, or remove single rows by
        their ids without resending the rest of the table. It can&apos;t write a
        calculated value; the app answers by naming the fields the value is
        calculated from. See{" "}
        <DocLink href="/docs/mcp">Connect AI with MCP</DocLink> to set up a
        client.
      </P>
    </>
  );
}
