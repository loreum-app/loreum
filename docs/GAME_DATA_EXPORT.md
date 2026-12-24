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
| `tables`          | Each table's `name`, `file`, `schema`, and `rows`. A sheet also has its `type`, and `typeId` for a type you made                                                                          |
| `warnings`        | Values that could not be written, and names that have a code (see [Names](#names)), each with its `table`, `row`, `column`, and `message`. `row` is empty for a name. Lists 1,000 at most |
| `warningCount`    | How many there are in all                                                                                                                                                                 |

## Tables

| Table                  | One row per                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `Quests`               | Quest, with its giver, place, and reward                                            |
| `QuestSteps`           | Step, choice, conversation, or ending of a quest                                    |
| `QuestPaths`           | Way from one step to the next                                                       |
| `Conversations`        | Conversation                                                                        |
| `ConversationLines`    | Line, reply, check, jump, section, or ending of a conversation                      |
| `Conditions`           | Fact that a path or line needs                                                      |
| `Outcomes`             | Fact that a step, path, or line changes                                             |
| `Facts`                | Fact that a condition or outcome names                                              |
| `Records`              | Character, place, organization, or entry of your own types                          |
| `Sheet_<Type>`         | Record of that type, with a column for each field                                   |
| `Sheet_<Type>_<Field>` | Row of a table field on that type's sheet, such as a creature's attacks             |
| `Fields`               | Column of a sheet in this export that comes from one of your fields, with its label |

- **Rows.** `Name` is the row's id and is unique in its table, ignoring case. Every row has every column.
- **Columns.** A column has one type in every row. No value is `null`: text and ids are `""`, numbers are `0`, and lists are `[]` when empty.
- **References.** A column ending in `Id` or `Ids` holds the `Name` of rows in another table. The schema says which.
- **Renaming.** Renaming a character, quest, or field label changes no id and no column. A fact's id is made from its words, so changing the words makes another fact. Renaming one of your own types renames its sheet's table and file; the manifest's `typeId` stays the same.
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

| Column                | Now       | Meaning                                                   |
| --------------------- | --------- | --------------------------------------------------------- |
| `Facts.Type`          | `Boolean` | Values are `true` and `false`                             |
| `Conditions.Operator` | `Equals`  | The condition holds while the fact has exactly this value |
| `Outcomes.Operator`   | `Set`     | The fact takes this value                                 |

When `SetByStory` is false, nothing in the world changes the fact. "Persuasion 14 or higher" is one, and your game decides whether it holds.

Later exports may add types and operators without a new `version`. When your game meets one it doesn't know:

- Log its row name.
- Treat a condition as not met, so nothing opens by mistake.
- Skip an outcome, and leave the fact as it was.
- Keep a fact of an unknown type as text, and don't guess a value.

Read `Type` and `Operator` as names and not as an enum, so an added value still imports.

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

- Percentages are fractions: 25% is `0.25`.
- `Unset` lists the columns a record has no value for, so an empty number can be told from `0`. A calculated value or pool maximum whose formula fails is listed there and in the manifest's `warnings`.

### Names

A field whose name the table already uses gets `Field` after it, such as `NameField`. When two names would still be the same, ignoring case, a short code tells them apart, such as `HitPoints_1a2b3c4d`, and the manifest's `warnings` name each one that has a code.

- **Fields.** Every field whose columns would share a name gets a code. This happens with keys that differ only in underscores or capitals, such as `hit_points` and `hitpoints`, and with a key that spells out another field's column:
  - a pool `hp` and a field `hp_max`
  - a link `patron` and a field `patron_id`
  - a calculated field `initiative` and a field `initiative_text`
  - the fields `name` and `name_field`
- **Types.** The oldest type keeps the plain name, and only the newer ones get a code.

An existing name changes in these cases:

- You add a field whose column would have the same name as an existing field's. Both columns then have a code, and so do the file and rows of a table field.
- You remove such a field. The one that is left loses its code.
- You delete or rename the older of two types that share a name. The oldest one left takes the plain name.
- You rename an older type so that it shares a newer one's name. The newer one then gets a code.

## Secrets

An export with secrets has everything the world's owner can read. Without them, it leaves out:

- records marked secret, with their sheets
- secret sections of text
- the secrets, notes, and voice notes of every record, and the notes of quests and conversations
- `Fields` rows of sheets that have no rows left

An id that would name a left-out record is empty. A line whose speaker was left out has `SpeakerLeftOut` set. These stay in the export:

- quests and conversations, also those not shown to players
- sheets that you hide from players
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
	FName Type;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FString DefaultValue;
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	bool SetByStory = false;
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
```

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

Every number reads as a `float`, so use `int()` where you need a whole number. Add `*.json` to the non-resource files in the export preset's Resources tab, or the exported game won't have the tables. See Godot's guides to [`JSON`](https://docs.godotengine.org/en/stable/classes/class_json.html) and [exporting](https://docs.godotengine.org/en/stable/tutorials/export/exporting_projects.html).

## Another engine

Read `manifest.json`, then each table's `file`. The files in `schemas` are enough to check the rows or to generate types for them. Files are UTF-8 without a byte order mark.

## Versions

Within a version, a later export may add tables, columns, fact types, and operators, so ignore what you don't know. Removing or renaming a table or column, or changing what one means, raises `version`.
