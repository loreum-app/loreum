# Cultures, species, magic, and technology

## What authors can already build

| Need                                                   | Already possible                                          |
| ------------------------------------------------------ | --------------------------------------------------------- |
| A record for a culture, language, spell, or technology | A custom type with its own fields, sheet, icon, and color |
| Rituals, traits, or words of a language                | A table field                                             |
| A character's culture                                  | A link field on characters                                |
| A spell that belongs to a school                       | A link field on spells                                    |
| "Ember needs Spark"                                    | A relationship with a label on each side                  |

These parts are missing:

- **Ready-made types.** Each world starts from nothing, unless a template made the type.
- **Species.** It is plain text on a character and can't lead to a record.
- **Meaning.** Loreum can't tell that a relationship labelled "Needs" is a requirement, so it can't draw or export a skill tree.
- **Game data.** Relationships are not in the export.

No new kind of record is needed.

## Ready-made types

| Type                 | Links to                                    | Tables  |
| -------------------- | ------------------------------------------- | ------- |
| Species              | Location                                    | Traits  |
| Cultures             | Location, Languages                         | Rituals |
| Languages            | Languages                                   | Words   |
| Magic systems        | Magic systems, for a school inside a system |         |
| Spells and abilities | Magic systems                               |         |
| Technologies         | Location                                    |         |

- An author picks types on the Entities page, and Loreum adds them in one history entry. They are ordinary custom types afterwards.
- `item_types.readyMade` remembers which ready-made type a type is, also after a rename. A world has one of each.
- A link to a ready-made type that the world doesn't have is left out. Loreum adds it when the author adds that type later. Adding Species or Cultures also gives characters a link field.
- When the world already has a type of that name, such as "Spells", adding it uses that type. Its own fields stay as they are, and only links are added.
- The world templates mark their own magic systems and spells the same way.

## Species and culture of a character

The link fields are ordinary custom fields of characters, with the keys `species` and `culture`. History, game data, the public wiki, and hidden records already work for them.

`Character.species` stays. When a character's `species` link is set:

- the stored text is emptied, so old words can't show a species that was made secret later
- `character.species` in every response holds the linked record's name, or null when the reader can't see that record
- writing another text is refused, with a message that says to change the link

Without the link field, or while the link is empty, the text works as before.

A record that characters link to as their species lists them on its page, in the workspace and on the public wiki, 50 at a time. The list is read from the characters' `species` values, since the index of `[[links]]` covers only links written in texts. It leaves out, and doesn't count, a character that the reader can't see or whose sheet doesn't show them the species.

When adding Species, an author can turn the species already written on characters into records. Characters with the same word, ignoring case, get the same record. A record that Loreum makes is secret when the public can't see any character that has it. At most 200 characters are linked at a time. The dialog offers to link the next ones, and says how many characters keep their text because it can't name a record.

Nothing may leave a linked character without a species, since it stores no text. The `species` field can't be removed or retyped while characters use it, and an undo that would remove the field or a species that characters were linked to later is refused.

## What needs what

`relationships.meaning` is null, `needs`, or `strong_against`, and is read from the source to the target. The labels stay the author's own words. A membership can't have a meaning, and two relationships with the same source and target can't have the same one.

A relationship was chosen over a table field with links because it shows on both records, joins records of different types, and already has secrets, history, MCP tools, and a place on the wiki.

Belonging to a school is a link field and not a meaning: a spell has one, and it becomes a column in the game data.

### Chart

The page is `/projects/:slug/relationships/chart`, opened from Relationships and from each custom type.

- It shows the records of one type, or every record that has a meaning. A second choice narrows it by a link field, such as one school.
- What is needed stands to the left of what needs it. The layout is made by the same code as Tidy up on quests, and places are not stored.
- Drawing a line between two cards makes a relationship. Selecting a line opens the relationship.
- Requirements that go in a circle are named, because nobody could ever meet them. "Strong against" can go in a circle.
- Narrow screens get a list with the same content.

The chart reads the same relationships and entities as the rest of the workspace, so a reader sees only what those routes give them. It adds no route.

## Game data

A new table, `RecordLinks`, has one row per relationship with a meaning: `FromId`, `ToId`, `Kind` (`Needs` or `StrongAgainst`), `Label`, `Note`, and `Secret`. An export without secrets leaves out secret relationships and those of secret records. `Species` on `Sheet_Characters` holds the linked record's name, and `SpeciesId` its id. The layout's version stays 1, because nothing is removed.

## Migration

One migration adds two enums and two nullable columns. The previous release ignores both.

## Out of scope

- requirements joined with "or", and ranks such as "needs rank 3"
- a chart on the public wiki
- places that an author gives to cards
