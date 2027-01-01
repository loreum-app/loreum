# Game data export

A world's quests, conversations, and stat sheets as JSON tables for a game engine. Download it under Settings, Export, or from [`GET /projects/:slug/export/game-data`](API_REFERENCE.md#get-projectsslugexportgame-data---built). The files hold no engine's own types, so the same export works in Unreal Engine, Unity, Godot, or an engine of your own.

## Files

```text
manifest.json
tables/Quests.json
schemas/Quests.schema.json
tables/Sheet_Creatures.json
schemas/Sheet_Creatures.schema.json
```

`manifest.json` lists the tables that have rows. A table with none has no file, because Unreal Engine refuses to import an empty array. Each table has a [JSON Schema](https://json-schema.org/draft/2020-12) that describes its columns.

| Manifest field    | Meaning                                                                                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`          | Always `loreum-game-data`                                                                                                                                                                 |
| `version`         | The version of the layout, now `1`. See [Versions](#versions)                                                                                                                             |
| `exportedAt`      | When the export was made                                                                                                                                                                  |
| `world`           | The world's `id`, `name`, and `slug`                                                                                                                                                      |
| `containsSecrets` | Whether the export has the world's secrets. See [Secrets](#secrets)                                                                                                                       |
| `tables`          | Each table's `name`, `file`, `schema`, and `rows`. A sheet also has its `type`, and `typeId` for a type you made. A table of translations has its `language`                              |
| `warnings`        | Values that could not be written, and names that have a code (see [Names](#names)), each with its `table`, `row`, `column`, and `message`. `row` is empty for a name. Lists 1,000 at most |
| `warningCount`    | How many there are in all                                                                                                                                                                 |

## Tables

| Table                     | One row per                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `Quests`                  | Quest, with its giver, place, and reward                                            |
| `QuestSteps`              | Step, choice, conversation, or ending of a quest                                    |
| `QuestPaths`              | Way from one step to the next                                                       |
| `Conversations`           | Conversation                                                                        |
| `ConversationLines`       | Line, reply, check, jump, section, or ending of a conversation                      |
| `Conditions`              | Fact that a path or line needs                                                      |
| `Outcomes`                | Fact that a step, path, or line changes                                             |
| `Facts`                   | Story fact, also one that nothing uses yet                                          |
| `Records`                 | Character, place, organization, or entry of your own types                          |
| `RecordLinks`             | Record that needs another one or is strong against it, and family relationship      |
| `RecordRequirements`      | Record that needs a level or era                                                    |
| `Sheet_<Type>`            | Record of that type, with a column for each field                                   |
| `Sheet_<Type>_<Field>`    | Row of a table field on that type's sheet, such as a creature's attacks             |
| `Fields`                  | Column of a sheet in this export that comes from one of your fields, with its label |
| `Translations_<Language>` | Text translated into that language, such as `Translations_pt_BR`                    |

- **Rows.** `Name` is the row's id and is unique in its table, ignoring case. Every row has every column.
- **Columns.** A column has one type in every row. No value is `null`: text and ids are `""`, numbers are `0`, and lists are `[]` when empty.
- **References.** A column ending in `Id` or `Ids` holds the `Name` of rows in another table. The schema says which. `MergedIds` is the exception: it names facts that no longer have a row.
- **Renaming.** Renaming a character, quest, fact, or field label changes no id and no column, and neither does adding a field. Renaming one of your own types renames its sheet's table and file; the manifest's `typeId` stays the same.
- **Order.** Rows are sorted by the id of the record they belong to, so two exports compare well in version control. Use `SortOrder` for the order a player sees.
- **Text.** `Summary`, `Description`, and `Backstory` are Markdown. Links such as `[[Mira|the ferryman]]` become the words they show.

### Playing a quest

1. Start at a step in `StartStepIds`.
2. Apply the step's `OutcomeIds`.
3. For a `Conversation` step, run its conversation. When it reaches an `Ending` line, follow the path whose `EndingLineId` is that line. When it ends any other way, follow the path whose `EndingLineId` is empty.
4. For any other step, offer the paths whose `FromStepId` is the step and whose conditions all hold.
5. Apply the path's `OutcomeIds` and go to `ToStepId`. An empty `ToStepId` leads nowhere yet.

A path out of a conversation repeats the conditions and outcomes of its ending line. Apply them once.

### Playing a conversation

1. Speak the first line in `StartLineIds` whose conditions all hold.
2. Apply its `OutcomeIds`, then go to `NextLineIds`: offer the replies whose conditions hold, or continue with the line that follows.
3. After a `Check`, continue with the line whose `Outcome` is the result.
4. At a `Jump`, continue at `GoesToId`. At a `Section`, speak its first line whose conditions hold.
5. After a `Line` that nothing follows, go back to the replies last offered.

### Facts, conditions, and outcomes

A fact is something the story remembers, such as "Met the ferryman". `Facts.Type` says what its values are, and `DefaultValue` is its value when the game starts. `Conditions` and `Outcomes` name the fact, an `Operator`, and a `Value`, which is always text in the form the fact's type uses.

| `Facts.Type` | Values                                                                    | Operators in `Conditions`                                          | Operators in `Outcomes`  |
| ------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------ |
| `Boolean`    | `true` and `false`                                                        | `Equals`                                                           | `Set`                    |
| `Number`     | Such as `5` or `-2.5`, with a point and at most 3 decimals in any country | `Equals`, `NotEquals`, `AtLeast`, `AtMost`, `MoreThan`, `LessThan` | `Set`, `Add`, `Subtract` |
| `Text`       | Any text, compared exactly. `DefaultValue` can be empty                   | `Equals`, `NotEquals`                                              | `Set`                    |

A path or line is open when all its conditions hold. Apply outcomes in the order of `OutcomeIds`.

A fact keeps its id when you rename it. When you merge two facts, the fact you keep lists the other one's id in `MergedIds`, so your game can move a saved value from the old id to the new one. Facts keep the ids they had in exports from before facts were records of their own.

When `SetByStory` is false, nothing in the world changes the fact. "Persuasion 14 or higher" is one, and your game decides whether it holds.

Later exports may add types and operators without a new `version`. When your game meets one it doesn't know:

- Log its row name.
- Treat a condition as not met, so nothing opens by mistake.
- Skip an outcome, and leave the fact as it was.
- Keep a fact of an unknown type as text, and don't guess a value.

Read `Type` and `Operator` as names and not as an enum, so an added value still imports.

### Skill trees, tech trees, and strengths

`RecordLinks` holds the relationships you put in a skill or tech tree, and those in the [family tree](#families).

| `Kind`          | Meaning                                   | Example                              |
| --------------- | ----------------------------------------- | ------------------------------------ |
| `Needs`         | A player must have `ToId` to get `FromId` | The spell Blaze needs Ember          |
| `StrongAgainst` | `FromId` beats `ToId`                     | The school Fire beats the school Ice |
| `Family`        | The two are family, and nothing else      | Mira is a parent of Tam              |

A record with several `Needs` rows needs all of them. Records can need each other in a circle, which nobody can meet. The chart in Loreum names such circles. Later exports may add kinds, so skip a row whose `Kind` your game doesn't know.

`RecordRequirements` says what a player needs because of the level lines in your trees. A record without a row needs none.

| Column           | Meaning                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| `Level`          | The level a player needs, or 0                                                                            |
| `LevelName`      | The name of a line without a level, such as `Bronze Age`                                                  |
| `LevelNameOrder` | The place of that name among the world's names, from 1. A player in a later era also has the earlier ones |

The rows already count the levels of everything a record needs, so your game has to check only the record's own row.

### Families

`RecordLinks.Family` says what `FromId` is to `ToId` in the world's family tree. It is empty for a relationship that isn't in the tree.

| `Family`                                                                | Meaning                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------- |
| `Parent`, `AdoptiveParent`, `StepParent`, `FosterParent`, `OtherParent` | `FromId` is that kind of parent of `ToId`                     |
| `Child`, `AdoptiveChild`, `StepChild`, `FosterChild`, `OtherChild`      | `FromId` is a child of `ToId`, who is the same kind of parent |
| `Partner`                                                               | The two are partners                                          |
| `Sibling`                                                               | The two are siblings                                          |

A relationship is written in the direction you made it, so look for a character's parents both ways: rows with a `Parent` value where the character is `ToId`, and rows with a `Child` value where it is `FromId`. The value is the one you chose for the relationship, or else what its labels mean, such as "Father of". A relationship that also is in a skill or tech tree keeps its `Needs` or `StrongAgainst` in `Kind`, so read `Family` and not `Kind` to find the family.

### Link fields

The school of a spell, the culture of a character, and other link fields are columns of the sheet, such as `SchoolId`.

### Sheets

The columns of a sheet come from the fields you designed for the type, named after each field's key: `hit_points` becomes `HitPoints`.

| Field                                     | Columns                                                                                  | Type         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- | ------------ |
| Text, long text, date, link, choice, dice | `Weapon`                                                                                 | Text         |
| Number                                    | `Speed`                                                                                  | Number       |
| Yes or no                                 | `Armored`                                                                                | Boolean      |
| Several choices                           | `Habitats`                                                                               | List of text |
| Pool                                      | `HitPointsCurrent`, `HitPointsMax`                                                       | Number       |
| Calculated                                | `Initiative` (yes or no is 1 or 0, and text is 0), `InitiativeText` (as Loreum shows it) | Number, text |
| Link to a record or quest                 | `PatronId`                                                                               | Id           |
| Table                                     | None. Its rows are in `Sheet_<Type>_<Field>`, which name the record in `RecordId`        |              |

- `Species` on `Sheet_Characters` is the name of the character's species. When your characters link to species records, `SpeciesId` holds the record's id.
- Percentages are fractions: 25% is `0.25`.
- `Unset` lists the columns a record has no value for, so an empty number can be told from `0`. A calculated value or pool maximum whose formula fails is listed there and in the manifest's `warnings`.

### Translations

A language gets a table once a filled translation sheet is saved for it. `Name` is the text's id in voice scripts and translation sheets:

| Text                  | `Name`                                                       |
| --------------------- | ------------------------------------------------------------ |
| A line or reply       | The line's id, as in `ConversationLines`                     |
| A text of a quest     | The quest's id with `_DisplayName`, `_Summary`, or `_Reward` |
| A text of a step      | The step's id with `_DisplayName` or `_Description`          |
| An option of a choice | The path's id with `_Label`                                  |

`Table`, `RowId`, and `Column` name the original. A text without a row isn't translated yet, so show the original. `UpToDate` is false when the original changed after it was translated.

The audio file names that voice scripts suggest end with the line's id, after the speaker's name and `_`. Match recordings by that id, since the name in front changes when a speaker is renamed.

### Names

A field whose name the table already uses gets `Field` after it, such as `NameField`. When two names would still be the same, ignoring case, a short code tells them apart, such as `HitPoints_1a2b3c4d`, and the manifest's `warnings` name each one that has a code.

- **Fields.** A field gets its names when you add it and keeps them for good, whatever you do to its label, its place, or other fields. When another field has the plain name already, the new one gets a code. This happens with keys that differ only in underscores or capitals, such as `hit_points` and `hitpoints`, and with a key that spells out another field's column:
  - a pool `hp` and a field `hp_max`
  - a link `patron` and a field `patron_id`
  - a calculated field `initiative` and a field `initiative_text`
  - the fields `name` and `name_field`
- **Deleted fields.** No other field gets the name of a field you deleted. A field that you add again with the same key gets its old name back.
- **Changed types.** A field that you give another type keeps its name. Where the new type has other columns, they are named after it: a number `HitPoints` that becomes a pool has `HitPointsCurrent` and `HitPointsMax`. If you change it back, the column is `HitPoints` again.
- **Tables.** The `<Field>` in `Sheet_<Type>_<Field>` and the columns of that table keep their names in the same way.
- **Types.** The oldest type keeps the plain name, and only the newer ones get a code.

A sheet's name, and with it the start of the names of its table fields' tables, changes in these cases:

- You rename the type.
- You delete or rename the older of two types that share a name. The oldest one left takes the plain name.
- You rename an older type so that it shares a newer one's name. The newer one then gets a code.

## Secrets

An export with secrets has everything the world's owner can read. Without them, it leaves out:

- records marked secret, with their sheets
- `RecordLinks` rows of secret records, and those marked secret
- `RecordRequirements` rows of secret records, and level lines in the tree of a secret link. A level that a record needs because of a secret one stays
- secret sections of text
- the descriptions of story facts
- the secrets, notes, and voice notes of every record, and the notes of quests and conversations
- the tables, schemas, and `Fields` rows of sheets that have no rows left, so also the names of types that only secret records have
- the names of kinds that only secret records have, and the columns and `Fields` rows of their fields

The names of tables and columns that stay are the same as in an export with secrets. An id that would name a left-out record is empty. A line whose speaker was left out has `SpeakerLeftOut` set. These stay in the export:

- quests and conversations, also those not shown to players
- sheets that you hide from players
- fields that every record of a type has, also when only secret records have a value for one
- words you wrote about a secret in other text. A link to a secret record there still shows that record's current name.

## Unreal Engine

1. Add the row structs below to your project's C++ code, or make Blueprint structs with the same variable names.
2. Drag a file from `tables` into the Content Browser, choose DataTable, and pick its struct as the row type.
3. Leave Import Key Field empty. Unreal Engine then uses `Name` as the row name.

Name each struct variable exactly as its column. `Name` is the row name and needs no variable. If your struct leaves out columns, turn on Ignore Extra Fields. To update a table, replace the file and choose Reimport. Ids are row names, so an `FName` from one table finds its row in another with `FindRow`.

```cpp
#pragma once

#include "CoreMinimal.h"
#include "Engine/DataTable.h"
#include "LoreumTables.generated.h"

USTRUCT(BlueprintType)
struct FLoreumQuestsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText DisplayName;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Summary;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Status;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName GiverId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName LocationId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Reward;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString RecommendedLevel;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> StartStepIds;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Notes;
};

USTRUCT(BlueprintType)
struct FLoreumQuestStepsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName QuestId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Kind;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText DisplayName;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Description;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName LocationId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> CharacterIds;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName ConversationId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> OutcomeIds;
};

USTRUCT(BlueprintType)
struct FLoreumQuestPathsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName QuestId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName FromStepId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName ToStepId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 SortOrder = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Label;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName EndingLineId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> ConditionIds;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> OutcomeIds;
};

USTRUCT(BlueprintType)
struct FLoreumConversationsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString DisplayName;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> StartLineIds;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Notes;
};

USTRUCT(BlueprintType)
struct FLoreumConversationLinesRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName ConversationId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName ParentId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 SortOrder = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Kind;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Text;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName SpeakerId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	bool SpeakerLeftOut = false;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Direction;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName GoesToId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Difficulty;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Outcome;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> NextLineIds;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> ConditionIds;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> OutcomeIds;
};

USTRUCT(BlueprintType)
struct FLoreumConditionsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName OwnerTable;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName OwnerId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 SortOrder = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName FactId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Operator;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Value;
};

USTRUCT(BlueprintType)
struct FLoreumOutcomesRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName OwnerTable;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName OwnerId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 SortOrder = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName FactId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Operator;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Value;
};

USTRUCT(BlueprintType)
struct FLoreumFactsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString DisplayName;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Description;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Type;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString DefaultValue;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	bool SetByStory = false;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FString> MergedIds;
};

USTRUCT(BlueprintType)
struct FLoreumRecordsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText DisplayName;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Type;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName SheetTable;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Kind;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Summary;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Description;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Backstory;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	bool Secret = false;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Secrets;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Notes;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString VoiceNotes;
};

USTRUCT(BlueprintType)
struct FLoreumRecordLinksRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName FromId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName ToId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Kind;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Family;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Label;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Note;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	bool Secret = false;
};

USTRUCT(BlueprintType)
struct FLoreumRecordRequirementsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName RecordId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 Level = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText LevelName;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 LevelNameOrder = 0;
};

USTRUCT(BlueprintType)
struct FLoreumFieldsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Table;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Column;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString FieldKey;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString DisplayName;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString FieldType;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Unit;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Section;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Kind;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FString> Options;
};

// For every Translations_<Language> table.
USTRUCT(BlueprintType)
struct FLoreumTranslationsRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Table;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName RowId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Column;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Text;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	bool UpToDate = false;
};
```

Keep each fact's value as an `FString`, starting from its `DefaultValue`. This function says whether a condition holds:

```cpp
bool ConditionHolds(const FLoreumConditionsRow& Condition, FName FactType, const FString& Current)
{
	const FName Operator = Condition.Operator;
	if (FactType == "Number")
	{
		const double Value = FCString::Atod(*Current);
		const double Wanted = FCString::Atod(*Condition.Value);
		if (Operator == "Equals") return Value == Wanted;
		if (Operator == "NotEquals") return Value != Wanted;
		if (Operator == "AtLeast") return Value >= Wanted;
		if (Operator == "AtMost") return Value <= Wanted;
		if (Operator == "MoreThan") return Value > Wanted;
		if (Operator == "LessThan") return Value < Wanted;
	}
	else
	{
		if (Operator == "Equals") return Current.Equals(Condition.Value, ESearchCase::CaseSensitive);
		if (Operator == "NotEquals") return !Current.Equals(Condition.Value, ESearchCase::CaseSensitive);
	}
	UE_LOG(LogTemp, Warning, TEXT("Unknown operator %s"), *Operator.ToString());
	return false;
}
```

After adding to or subtracting from a number, round it to 3 decimals before you store it, so that 0.1 and 0.2 make 0.3.

A sheet's columns are your own fields, so write its struct from the sheet's schema file with these types:

| Column in the schema      | Variable                                  |
| ------------------------- | ----------------------------------------- |
| `string` that names a row | `FName`                                   |
| Any other `string`        | `FString`, or `FText` for words on screen |
| `number`                  | `double`, or `int32` for whole numbers    |
| `integer`                 | `int32`                                   |
| `boolean`                 | `bool`                                    |
| `array` that names rows   | `TArray<FName>`                           |
| Any other `array`         | `TArray<FString>`                         |

For a type named Creatures with a pool, a calculated field, and a table of attacks:

```cpp
USTRUCT(BlueprintType)
struct FCreatureSheetRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText DisplayName;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName Kind;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> Unset;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 HitPointsCurrent = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 HitPointsMax = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 Initiative = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString InitiativeText;
};

USTRUCT(BlueprintType)
struct FCreatureAttackRow : public FTableRowBase
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName RecordId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	int32 SortOrder = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	TArray<FName> Unset;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Attack;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString Damage;
};
```

The export holds no asset paths. To give a character a mesh or a portrait, make a DataTable of your own with the same row names and a `TSoftObjectPtr` for each asset. Importing the export again then leaves your assets alone.

See Epic's guide to [data driven gameplay elements](https://dev.epicgames.com/documentation/en-us/unreal-engine/data-driven-gameplay-elements-in-unreal-engine).

## Unity

Copy `tables` into your project's `Assets` folder, where each file becomes a `TextAsset`. `JsonUtility` reads an object and not a list, so wrap the text first. Name each field exactly as its column, and leave out the ones you don't need.

```csharp
using System;
using UnityEngine;

[Serializable]
public class QuestRow
{
    public string Name;
    public string DisplayName;
    public string GiverId;
    public string Reward;
    public string[] StartStepIds;
}

[Serializable]
public class RecordRow
{
    public string Name;
    public string DisplayName;
    public string SheetTable;
    public string Summary;
    public string Description;
    public string Backstory;
}

[Serializable]
public class LoreumTable<T>
{
    public T[] Rows;

    public static T[] Read(TextAsset file) =>
        JsonUtility.FromJson<LoreumTable<T>>("{\"Rows\":" + file.text + "}").Rows;
}

// QuestRow[] quests = LoreumTable<QuestRow>.Read(questsFile);
// RecordRow[] records = LoreumTable<RecordRow>.Read(recordsFile);
```

Conditions and outcomes read the same way. Numbers use a point in every language, so read them with the invariant culture:

```csharp
using System;
using System.Globalization;
using UnityEngine;

[Serializable]
public class FactRow
{
    public string Name;
    public string Type;
    public string DefaultValue;
    public string[] MergedIds;
}

[Serializable]
public class ConditionRow
{
    public string Name;
    public string FactId;
    public string Operator;
    public string Value;

    public bool Holds(FactRow fact, string current)
    {
        if (fact.Type == "Number")
        {
            double value = double.Parse(current, CultureInfo.InvariantCulture);
            double wanted = double.Parse(Value, CultureInfo.InvariantCulture);
            switch (Operator)
            {
                case "Equals": return value == wanted;
                case "NotEquals": return value != wanted;
                case "AtLeast": return value >= wanted;
                case "AtMost": return value <= wanted;
                case "MoreThan": return value > wanted;
                case "LessThan": return value < wanted;
            }
        }
        else if (Operator == "Equals") return current == Value;
        else if (Operator == "NotEquals") return current != Value;
        Debug.LogWarning($"{Name} has an unknown operator: {Operator}");
        return false;
    }
}
```

Read columns such as `Kind` as `string`, because `JsonUtility` stores an enum as a number. See Unity's guide to [JSON serialization](https://docs.unity3d.com/6000.0/Documentation/Manual/json-serialization.html).

## Godot

Copy `tables` into the project. Each table reads as an array of dictionaries:

```gdscript
func read_table(path: String) -> Dictionary:
	var rows: Array = JSON.parse_string(FileAccess.get_file_as_string(path))
	var by_name := {}
	for row: Dictionary in rows:
		by_name[row["Name"]] = row
	return by_name

# var quests := read_table("res://tables/Quests.json")
# var records := read_table("res://tables/Records.json")
# var backstory: String = records[quests[quest_id]["GiverId"]]["Backstory"]
```

Turn each fact's text into a value of its type, and compare that:

```gdscript
func fact_value(type: String, text: String) -> Variant:
	match type:
		"Boolean": return text == "true"
		"Number": return text.to_float()
	return text

func condition_holds(condition: Dictionary, fact: Dictionary, current: Variant) -> bool:
	var wanted: Variant = fact_value(fact["Type"], condition["Value"])
	match condition["Operator"]:
		"Equals": return current == wanted
		"NotEquals": return current != wanted
		"AtLeast": return current >= wanted
		"AtMost": return current <= wanted
		"MoreThan": return current > wanted
		"LessThan": return current < wanted
	push_warning("Unknown operator in " + condition["Name"])
	return false

# var approval = fact_value("Number", facts["approval_1a2b3c4d"]["DefaultValue"])
```

Every number reads as a `float`, so use `int()` where you need a whole number. Add `*.json` to the non-resource files in the export preset's Resources tab, or the exported game won't have the tables. See Godot's guides to [`JSON`](https://docs.godotengine.org/en/stable/classes/class_json.html) and [exporting](https://docs.godotengine.org/en/stable/tutorials/export/exporting_projects.html).

## Another engine

Read `manifest.json`, then each table's `file`. The files in `schemas` are enough to check the rows or to generate types for them. Files are UTF-8 without a byte order mark.

## Versions

Within a version, a later export may add tables, columns, fact types, and operators, so ignore what you don't know. Removing or renaming a table or column, or changing what one means, raises `version`.
