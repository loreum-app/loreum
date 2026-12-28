# Invented calendars: design for 0.20.0

An author defines the months, days outside months, leap rules, weekdays, seasons, and moons of a world, and every date in the world uses them. `api/` = `apps/api/src/`, `web/` = `apps/web/`, `refs/` = `packages/references/src/`. The code was read at `ca2b7052`.

## Findings that shape the design

- **Most custom worlds count in years.** The app already treats one custom value as one year: durations and era moves say "years" (`web/lib/timeline-chart/calendar.ts`, `era-shift.ts`), and ages are the plain difference rounded down (`refs/entity-life.ts`).
- **Standard worlds are positioned in years too.** `msToEraYear` (`api/timeline/era-calendar.ts`) places a day at its year plus the share of that year that has passed. Eras store that number.
- **Stored values keep six decimal places** (`roundCustomValue`).
- **Three kinds of position are in use.** The API and maps use UTC era years, the chart uses local milliseconds in standard worlds, and custom worlds use their own values everywhere.
- **The label in `date` is a copy.** Most custom-world reads rebuild it from `dateValue`. Search results and the ChatGPT document tools print the stored text (`api/search/search.service.ts`, `api/mcp/tools/chatgpt.tools.ts`).
- **Undo writes stored rows back** (`restoreUpdated`, `restoreDeleted` in `api/audit/record-snapshot.ts`). A position computed under an earlier calendar would come back wrong.

## 1. Storage

### The unit

**One unit of the timeline stays one year.** A date's position is

```
position = year + (day of the year - 1) / (days in that year)     rounded to 6 decimals
```

In a year of 365 days where 14 Frostfall is day 314, 14 Frostfall 1182 is `1182.857534`. The year 1182 is `1182`.

- Comparisons, sorting, periods, the story cutoff, eras, maps, and the sliders keep working on one number.
- A stored `1182` already means the year 1182, so adding months converts no year and no whole-year era.
- Standard worlds have the same scale, so one set of functions serves both.

Rejected: counting days from an epoch. It would rewrite every date and era when an author adds months, move every era on each calendar edit, and give older clients numbers such as 431,744 in place of 1182.

| Limit                                | Value                     | Reason                                                             |
| ------------------------------------ | ------------------------- | ------------------------------------------------------------------ |
| Days in a year                       | 1 to 10,000               | The rounding error is then at most 0.005 days, so a day reads back |
| Years a month or day can be given in | -10,000,000 to 10,000,000 | Doubles hold six decimals there with room to spare                 |
| Smallest step                        | One day                   | Events on one day keep their `sortOrder`; hours are out of scope   |
| Months and days outside months       | 60                        |                                                                    |
| Weekdays, seasons, moons, leap rules | 20, 12, 10, 20            |                                                                    |

Years have different lengths when there are leap days, so a day's width on the scale varies slightly. Weekdays, moons, day counts, and ages are therefore computed from the date's year, month, and day, never by multiplying positions.

### The written date is the source

A new nullable text column stores what the author wrote. The position is computed from it.

| Written as                  | `dateWritten` | Position      |
| --------------------------- | ------------- | ------------- |
| 14 Frostfall 1182           | `1182/m11/14` | that day      |
| Frostfall 1182              | `1182/m11`    | its first day |
| Winter 1182                 | `1182/s17`    | its first day |
| 1182                        | `1182`        | `1182`        |
| Midwinter 1182 (a festival) | `1182/x13/1`  | that day      |
| March 2040, standard world  | `2040-03`     | 1 March 2040  |

`m11`, `x13`, and `s17` are ids inside the calendar, numbered by one counter (`nextId`). They are never reused, so renaming or reordering months leaves written dates alone.

Columns, all nullable text: `TimelineEvent.dateWritten`, `endDateWritten`; `EntityName` and `Relationship` `startDateWritten`, `endDateWritten`; `EntityStatus.dateWritten`; `Era.startWritten`, `endWritten`; `MapRegionShape.startDateWritten`; `KnowledgeGrant.fromDateWritten`; `Project.publicUntilWritten`, `playersNowWritten`. `dateValue` and `date` stay, and every write fills them.

**Reading rule.** One function reads a date from its columns:

1. `dateWritten`, if its position equals `dateValue` (in a standard world, if its first day equals `date`).
2. Otherwise the date is a **plain number**, such as 1182 or 1182.5. It is shown and compared as it is today, also after the author adds months.

The comparison in rule 1 matters because an older release can change `dateValue` without knowing about `dateWritten`. The older text then stops counting, and no date shows a day the author moved it away from.

### The calendar

`Project.timelineCalendar`, nullable JSON, with `timelineMode` still `"custom"`. Null keeps today's plain numbers. The name matches the fields that Authors may change and undo (`AUTHOR_PROJECT_FIELD`).

```ts
interface WorldCalendar {
  version: 1;
  nextId: number;
  /** The year in order: months, and days outside any month. */
  parts: {
    id: string;
    kind: "month" | "outside";
    name: string;
    days: number;
    inWeek: boolean;
  }[];
  leap: {
    partId: string;
    days: number;
    every: number;
    except: number | null;
    unless: number | null;
    from: number;
  }[];
  week: {
    days: string[];
    restarts: "never" | "month" | "year";
    /** A day whose weekday is known. Null when the week restarts. */
    anchor: { date: string; weekday: number } | null;
  } | null;
  seasons: {
    id: string;
    name: string;
    start: { partId: string; day: number };
  }[];
  moons: {
    id: string;
    name: string;
    color: string;
    cycleDays: number;
    fullOn: string;
  }[];
}
```

It is JSON on the project because it is always read and saved whole, belongs to exactly one world, and gets history and undo from the Project ledger model. This replaces the planned `CalendarSystem` table in `docs/ERD.md`. If a world later has several timelines, the column moves to the timeline together with the other `timeline*` settings. A world has one calendar. A second one could later be shown from the same positions and day counts, so nothing is stored for it now.

The arithmetic, the text parser, the labels, and `checkCalendar` (validation, used by the API and by the editor) go in `refs/calendar/`. Both apps already import that package, and ages and map positions are there. The real-world calendar is written there as a constant of the same type, which gives standard worlds month and year dates and the month view.

`StatusCalendar` (`api/entities/entity-statuses.ts`) gains the calendar. Functions that take a `TimelineMode` today take it instead, so the compiler finds every caller.

## 2. Existing worlds

| World                                       | After the update                                                    | Converted                                            |
| ------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------- |
| Custom, counts in years                     | Unchanged until the author adds months. 1182 is still shown as 1182 | Nothing                                              |
| Custom, with eras or before-zero labels     | Same. Eras keep their numbers, and "19 BBY" stays the year -19      | Nothing                                              |
| Custom, decimals such as 1182.5             | Still shown as 1182.5, in the same place                            | Nothing. The app doesn't guess a day                 |
| Custom, counts something else, such as days | Unchanged. Adding months would read "Day 412" as the year 412       | Nothing. The review shows sample dates before saving |
| Standard                                    | Unchanged. Dates can also be a month or a year                      | Only if the author switches                          |

**From standard to invented.** Today a switch leaves the dates unreadable. In 0.20, "Make this calendar my own" first saves an exact copy of the real calendar with ids `m1` to `m12` and gives every ISO date its written form, for example `2040/m3/5`. Positions are the same. The author then renames and edits from there. The switch loses nothing, so undo computes the ISO dates back. Dates that aren't ISO keep their text and stay without a position.

**Removing a calendar** sets the column to null and leaves `dateWritten` stored. Dates show as numbers, and undo brings the months back.

**Expand, migrate, contract**

- _Expand:_ one migration adds nullable columns. No index, default, or constraint is needed.
- _Migrate:_ the reading rule makes null valid forever, so there is no backfill.
- _Contract:_ nothing is dropped. `date` and `dateValue` remain the sortable form and the form for older clients.
- _During a switch or after a rollback,_ 0.19 shows such dates as numbers ("1182.9 AR") and saves them as numbers. If it moves a date, or deletes an event and copies its date to a period, that date stays a number until an author sets it again. Nothing is shown at a wrong time.

**Undo**

- An entry without the new fields, from before 0.20, restores a plain number or an ISO date. In a world that has since switched from standard, the ISO date is mapped to `m1` to `m12`.
- Every restore passes the rows through `fitDates`, which computes positions and labels again with the current calendar. It is called where `reconcileEventLinks` is called today.
- A snapshot keeps `dateWritten` only if the reading rule accepts it.
- 0.19 can't write rows that name the new columns. Restore data leaves them out when they are null, as `withoutUnneededFormat` does for a work's format. Undoing a change to a month or day date needs 0.20.

**Old exports** stay valid: they have no written dates and no calendar, which is the plain-number case. The repository has no reader for `loreum-export` files.

## 3. Editing a calendar that has dates in it

The rule: **a date keeps what the author wrote, and its position follows.** After a 30-day month is added before Frostfall, 14 Frostfall 1182 is still 14 Frostfall 1182, and its position moves from `1182.857534` to `1182.868354`.

| Edit                                          | Effect on dates                                                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rename a month                                | New labels                                                                                                                                             |
| Add, reorder, or lengthen a month; leap rules | New positions                                                                                                                                          |
| Shorten a month                               | Dates on days that no longer exist keep only the month                                                                                                 |
| Remove a month                                | The author chooses: keep only the year (default), or move the dates to another month, which keeps a day that exists there and otherwise only the month |
| Remove a season                               | Its dates keep only the year                                                                                                                           |
| Weekdays, moons                               | None. A save is refused while the known day of the week or of a moon no longer exists                                                                  |

**Saving**

1. The editor sends the calendar to a preview route, which returns the dates that lose a day or month, periods that would end before they start, and records that the public wiki or players would start or stop seeing. The route is for authors only, because it names hidden records.
2. A save that changes any of these is refused with 409 and the same list, unless the request accepts it by sending back the preview's digest. The digest covers the dates and the calendar, so an edit made in between asks again.
3. Periods that would end before they start are always refused, with their names. The author fixes those first.
4. In one ledger transaction, the API reads all dated rows, computes the new values, and writes them in batches of 500 with `UPDATE ... FROM jsonb_to_recordset(...)`.

**History.** The save is one entry on the world, such as "Changed the calendar; 12 dates now give only the month". Positions and labels are derived, so they get no entries of their own. The 12 rewritten dates are stored in the entry's restore data with their old and new text. Undo puts back each one that still holds the new text, restores the calendar, and recomputes all positions. Later edits to other records don't block it. One entry per record was rejected: a removed month can touch hundreds of records, and an undo has 30 seconds.

**Concurrent writes.** Every write or undo that stores a date takes a shared advisory lock on the world's calendar before any other lock, and a calendar save or its undo takes the exclusive one. No date can be computed with a calendar that is being replaced.

## 4. Dates known only to the month, year, or season

The label always comes from the written date: "1182", "Frostfall 1182", "Winter 1182". Weekdays and moons are shown only for exact days.

A partial date has a **first day**, which is its stored position, and a **last day**, which is computed. For an exact day, a plain number, and a world without months, both are the position, so existing worlds behave as they do now.

| Question                                   | Rule                                                                                                                 |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Order on the timeline                      | First day, then `sortOrder`                                                                                          |
| Does a period contain a moment?            | From its start's first day to its end's last day. The later start wins, as today                                     |
| Does a period end before it starts?        | Only if the end's last day is before the start's first day                                                           |
| Do two memberships overlap?                | Only if they must: each start's last day is before the other's end's first day                                       |
| Is a record after the story cutoff?        | Yes if its last day is after the cutoff's last day. A written "1182" is hidden while the cutoff is 14 Frostfall 1182 |
| Is a grant active at the players' present? | Only when its last day is not after the present's last day                                                           |
| Era bounds                                 | The first day. An era that ends at 1200 ends as 1200 begins, as today                                                |

The cutoff and grant rules hide a record that may be later, so an imprecise date reveals nothing early. A written cutoff of "1182" includes the whole year.

**Plain numbers never become uncertain.** The hiding rule applies only between two written dates. If the record or the cutoff is a plain number, the positions are compared as they are today: the record is hidden when its number is greater. This has three effects:

- A world without months shows its players and its public wiki exactly what it shows now. None of its dates are written dates.
- Adding months hides nothing and reveals nothing, because it writes no dates. An event at the plain number 1182 stays visible, and so does one at 1182 after the author sets the cutoff to 14 Frostfall 1182.
- A date becomes a written date when an author sets it with the new date field, or a client sends `dateWritten`. Renaming the event or editing its text leaves a plain number plain.

The same holds for grants and the players' present.

**Ages** compare year, month, and day. If one date is less exact than the other and the birthday can't be placed, the age is written "about 18". Two plain years give 18, as today, and a plain whole number counts as a year here. `AgeValue` gains `approximate`.

**Moving dates.** A drag, an era move, or a shift never uses a unit smaller than the date has. "Frostfall 1182" moves by months or years and stays a month.

**Seasons** are named by the year they begin in. A winter that begins in the last month of 1182 and runs into 1183 is "Winter 1182". Standard worlds have months and years but no seasons, because those depend on the hemisphere.

## 5. Calendar rules

- **Leap days.** A rule adds days to the end of a part: every N years, except every M, unless every K. M must be a multiple of N, and K of M. `from` shifts the count. A part can have 0 days and exist only in leap years. The number of days before a year has a closed form, so far years cost nothing extra.
- **Days outside any month** are parts of the year with `kind: "outside"`. A part of one day is written without a number ("Midwinter 1182"), and a longer one as "2 Midwinter 1182". `inWeek: false` makes the week skip them.
- **Weekdays** continue without a break, or restart with each month or each year. With "never", the author gives one date and its weekday.
- **Moons.** Each has a cycle in days, with decimals, and one date on which it was full. The phase of a day is taken at its middle. New moon, first quarter, full moon, and last quarter are marked on the day they fall in.
- **Years before zero.** The year -19 runs from -19 to -18, so its months pass in the usual order and "14 Frostfall 19 BBY" is after "1 Frostfall 19 BBY". Leap rules count through zero. Year 0 exists and is on the side the world chose. The value -0.01, which stands for year 0 on the other side, stays a plain number with its label. In a world with months that side has no year 0 of its own.
- **Names.** Month, outside-day, and season names are unique in a calendar, ignoring case, and can't be only a number, so typed dates have one reading.
- **Labels** are day, month, then the year with the world's prefix and suffix: "14 Frostfall 1182 AR", or "14 Frostfall, Year 1182" with a prefix.

Not included: a calendar without a year 0, several calendars in one world, hours, and eclipses or moon cycles that change. Authors who don't use year 0 can leave it empty, as today, and ages across it count it.

## 6. Screens

**Making the calendar.** `web/components/timeline-config-panel.tsx` keeps the mode, range, and labels, and gains a "Months, weeks, and moons" row that opens `/projects/[slug]/timeline/calendar`. A calendar starts from three questions: how many months, how many days in each, and how many weekdays. They create "Month 1", "Month 2", and so on, for the author to rename. The answers are filled in already (12 months of 30 days, 7 weekdays), and the author can start from the real calendar instead. A standard world keeps its month ids that way, so none of its dates change. The app switches the world to the custom mode with the first save, so the author never chooses it. The page has four sections (Year, Week, Seasons, Moons) and shows the month grid beside them with the unsaved calendar. It uses the draft, unsaved-changes, and merge helpers that the settings panel uses. Saving opens the review from section 3 only when it has something to list.

**The date field.** `web/components/calendar-date-field.tsx` stays the one field for all forms. With months it is a text field that reads "14 Frostfall 1182", "Frostfall 1182", "Winter 1182", or "1182", with a button for a month grid, as `packages/ui/src/date-picker.tsx` works. The popup has "Only the month" and "Only the year". Under the field, the app shows how it read the text, with the weekday and moons for an exact day. Unreadable text blocks saving through the existing `unreadable` state. The story cutoff, the players' present, era bounds, journeys, and region times use this field in place of their number inputs. The relationship map's opening range stays in years.

**The timeline chart** uses positions in years for worlds with months, as custom worlds do now. Ticks, snapping, minimum zoom, durations, and "make it a span" use the calendar's days and months. A partial date is drawn as a bar with faded ends from its first to its last day, and its label gives only what was written.

**Month view.** The timeline page gains "Month" beside Gantt and List. One component, `web/components/calendar/month-grid.tsx`, serves the workspace, the wiki, the calendar editor, and the date field's popup.

- Columns are the weekdays, or rows of ten days without a week. Days outside months are full-width rows between months.
- Events are on their days, and spans run across them. Events known to the month, season, or year are in lists above the grid: "Sometime in Frostfall", "Sometime in 1182".
- Moon phases are small icons with text for screen readers. Arrow keys move between days.
- Clicking a day adds an event there. Clicking an event opens the existing event card.
- The wiki's month view stops at the story cutoff.

**The sliders** on the relationship map and maps step by days, months, or years, depending on the range (`sliderSteps`), and name the time at that step: "Frostfall 1182" when a step is a month. Journey lengths are in days for worlds with months.

## 7. Where dates are read and written

### Shared packages

| File                                                                                                                                                                              | Change                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `refs/calendar/` (new)                                                                                                                                                            | Calendar type, arithmetic, parser, labels, `checkCalendar` |
| `refs/entity-life.ts`                                                                                                                                                             | Ages, `holdsAt`, `periodsOverlap` with last days           |
| `refs/map-positions.ts`                                                                                                                                                           | Deaths and visits with last days                           |
| `packages/types/src/timeline/types.ts`, `entities/types.ts`, `entities/request.ts`, `relationships`, `knowledge`, `maps/index.ts`, `galaxy/index.ts`, `wiki/index.ts`, `projects` | Written dates and the calendar in requests and responses   |
| `packages/ui/src/date-picker.tsx`, `calendar.tsx`, `lib/typed-date.ts`                                                                                                            | Month-only and year-only text for standard worlds          |

### API

| File                                                                                                                                                                                      | Reads or writes                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `prisma/schema.prisma`                                                                                                                                                                    | The columns in section 1                                                                                       |
| `timeline/era-calendar.ts`                                                                                                                                                                | Extents, order, era growth, shifts, labels                                                                     |
| `timeline/period-bounds.ts`                                                                                                                                                               | Period ends: check, position, view, kept detachment                                                            |
| `timeline/timeline.service.ts`, `timeline/dto/*`                                                                                                                                          | Event writes; an event's delete copies its date to periods, statuses, shapes, grants, and the players' present |
| `timeline/eras.service.ts`                                                                                                                                                                | Era bounds, moving an era                                                                                      |
| `timeline/event-deletion-impact.ts`, `timeline/journey-travelers.ts`                                                                                                                      | Dates after a delete; who is where at a departure                                                              |
| `entities/entity-names.ts`, `entity-statuses.ts`, `entity-life.ts`, `entity-moments.ts`, `entity-patches.ts`, `entities.service.ts`, `dto/entity-name.dto.ts`, `dto/entity-status.dto.ts` | Name periods, status changes, lives, names and ages at events                                                  |
| `relationships/relationship-writes.ts`, `relationship-view.ts`                                                                                                                            | Relationship periods, membership overlap                                                                       |
| `maps/journeys.service.ts`, `map-view.service.ts`, `map-region-shapes.ts`, `map-layers.service.ts`, `map-contents.ts`, `visits.ts`, `dto/record-journey.dto.ts`                           | Journeys, map times, region shapes                                                                             |
| `galaxy/galaxy.service.ts`                                                                                                                                                                | Positions and range                                                                                            |
| `knowledge/knowledge.service.ts`, `knowledge-writes.ts`, `moment-view.ts`, `dto/knowledge.dto.ts`                                                                                         | Grants and the players' present                                                                                |
| `sections/section-reads.ts`                                                                                                                                                               | Grant dates in raw SQL, which the compiler doesn't check                                                       |
| `world-access/world-knowledge.ts`, `visibility.ts`, `world-access.service.ts`                                                                                                             | Whether a grant is active, previewing at a moment                                                              |
| `world-access/hidden-set-reads.ts`                                                                                                                                                        | The fields that decide what is hidden                                                                          |
| `projects/story-cutoff.ts`                                                                                                                                                                | Cutoff, everything it hides                                                                                    |
| `projects/projects.service.ts`, `projects.controller.ts`                                                                                                                                  | Settings, calendar save and preview, `dateGuide`                                                               |
| `projects/public-wiki.service.ts`, `public-wiki.controller.ts`                                                                                                                            | Wiki dates, calendar, range up to the cutoff                                                                   |
| `projects/project-export.service.ts`                                                                                                                                                      | Rows as stored; see the risk for WP6                                                                           |
| `audit/record-snapshot.ts`, `audit-ledger.service.ts`, `describe-entry.ts`                                                                                                                | Snapshots, event links, restore, field names in history                                                        |
| `storyboard/storyboard.service.ts`                                                                                                                                                        | Event dates on scenes and plot points                                                                          |
| `search/search.service.ts`                                                                                                                                                                | Prints the stored label                                                                                        |
| `templates/templates.service.ts`, `fantasy-novel.ts`                                                                                                                                      | Labels only. Templates get no months                                                                           |
| `mcp/tool-utils.ts`, `mcp/tools/timeline.tools.ts`, `entity.tools.ts`, `entity-relationships.ts`, `knowledge.tools.ts`, `map.tools.ts`, `chatgpt.tools.ts`, `write.tools.ts`              | Tool fields and descriptions                                                                                   |
| `prisma/seed.ts`, `scripts/mcp-eval/*`, `scripts/galaxy-stress-world.ts` (in `apps/api`)                                                                                                  | Sample worlds                                                                                                  |

### Web

| File                                                                                                                                                                                                               | Reads or writes                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| `lib/timeline-dates.ts`, `lib/wiki-dates.ts`, `lib/entity-names.ts`                                                                                                                                                | Labels, order, era bounds                    |
| `lib/timeline-chart/calendar.ts`, `view.ts`, `drag.ts`, `era-shift.ts`, `undo.ts`                                                                                                                                  | Positions, ticks, snapping, durations, moves |
| `lib/galaxy/model.ts`, `time.ts`, `state.ts`, `view-range.ts`, `url-state.ts`                                                                                                                                      | Slider times, ages, status lines             |
| `lib/maps/time.ts`, `journey.ts`, `model.ts`, `region-shapes.ts`, `region-starts.ts`                                                                                                                               | Map times, journey lengths, region starts    |
| `components/calendar-date-field.tsx`, `workspace/period-bound-field.tsx`                                                                                                                                           | The date inputs                              |
| `components/timeline-config-panel.tsx`, `members/world-setup-panel.tsx`, `members/players-present.tsx`                                                                                                             | Settings, cutoff, players' present           |
| `components/era-form.tsx`, `edit-timeline-event-sheet.tsx`, `dialogs/create-timeline-event-dialog.tsx`                                                                                                             | Era and event forms                          |
| `components/timeline-chart/timeline-chart.tsx`, `event-card.tsx`, `use-timeline-editor.ts`                                                                                                                         | The chart                                    |
| `components/workspace/names-section.tsx`, `status-section.tsx`, `event-picker.tsx`                                                                                                                                 | Names, statuses, choosing an event           |
| `components/relationships/relationship-fields.tsx`                                                                                                                                                                 | Relationship periods                         |
| `components/maps/journey-form.tsx`, `region-times.tsx`, `map-time-bar.tsx`, `map-viewer.tsx`                                                                                                                       | Journeys, region times, slider               |
| `components/galaxy/galaxy-timeline.tsx`, `detail-card.tsx`, `scene/label-layer.tsx`                                                                                                                                | Slider and labels                            |
| `components/knowledge/who-knows-panel.tsx`                                                                                                                                                                         | Who knows what, from when                    |
| `components/quests/quest-panel.tsx`, `storyboard/scene-form.tsx`, `plot-point-form.tsx`                                                                                                                            | Dates of linked events                       |
| `components/wiki/status-history.tsx`, `relationship-chart.tsx`                                                                                                                                                     | Wiki dates                                   |
| `app/projects/[slug]/timeline/page.tsx`, `maps/[mapSlug]/page.tsx`, `entities/_components/entity-sections.tsx`, `lore/[loreSlug]/_components/article-sections.tsx`, `storyboard/plotlines/[plotlineSlug]/page.tsx` | Workspace pages                              |
| `app/worlds/[slug]/(article)/` timeline, entity, lore, plotline, and work pages                                                                                                                                    | Wiki pages                                   |

### Work on other branches that also reads dates

| Branch                                   | Files                                                                                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `feat/story-facts`, `feat/voice-scripts` | `api/projects/export/markdown-export.ts`                                                                                                                                 |
| `feat/ai-consistency`                    | `api/consistency/world-rules.ts` (its `latest()` becomes the shared last day), `world-check.service.ts`, `api/ai/consistency/world-text.service.ts`, `api/ai/grounding/` |
| `feat/generators-and-bible`              | `api/world-bible/bible-records.ts`, `bible-outline.ts`, `web/components/world-bible/bible-document.tsx`                                                                  |
| `feat/webhooks`                          | A calendar change sends one "world" event                                                                                                                                |

Notes' session dates and all account and billing dates are real-world dates and don't change.

### Work packages, in order

| Package                            | Contents                                                                                                                                                | Main risks                                                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WP1 Arithmetic**                 | `refs/calendar/`: positions, days, weekdays, moons, leap rules, parser, labels, validation. No callers yet                                              | Off-by-one days before year 0 and in leap years. Test every day of generated calendars both ways, and the built-in real calendar against `Date`                                                   |
| **WP2 Storage and reading**        | Migration, reading rule, `StatusCalendar` in every API function, first and last days, written dates copied when an event is deleted, `fitDates` in undo | A missed reader shows a wrong name or reveals a record. Existing suites must pass unchanged for worlds without months. `sections/section-reads.ts` and `hidden-set-reads.ts` need their own tests |
| **WP3 Saving a calendar**          | Preview, save, batch update, locks, history, undo, standard to invented                                                                                 | Deadlocks with event and era writes; time for large worlds. Measure 10,000 dates against the 30-second limit                                                                                      |
| **WP4 REST and MCP**               | Fields in section 8, `dateGuide`, tool descriptions, docs                                                                                               | Older clients. Contract tests send today's requests to worlds with months                                                                                                                         |
| **WP5 Date field and editor**      | Field in every form, calendar page, review dialog                                                                                                       | A form that keeps only `dateValue` loses the month. Each form gets a save-and-reopen test                                                                                                         |
| **WP6 Exports**                    | Labels in Markdown and the world bible; `calendar` table in the game data export; written dates in the full export                                      | An incremental export finds changed records through history, and a calendar save has one entry. When the calendar changed since the cursor, the export sends all dated records                    |
| **WP7 Chart, sliders, ages, wiki** | Section 6, except the month view                                                                                                                        | The chart uses local milliseconds only for standard worlds. Mixing the two scales moves dates                                                                                                     |
| **WP8 Month view and moons**       | Grid, moon icons, wiki month view                                                                                                                       | Keyboard use, narrow screens, months of up to 10,000 days, which need paging by 100 days                                                                                                          |
| **WP9 Release**                    | Guide page, `docs/API_REFERENCE.md`, `docs/ERD.md`, `docs/PRODUCT_SPEC.md`, changelog, What's New, roadmap                                              |                                                                                                                                                                                                   |

WP1 to WP4 can merge without a visible change. The calendar page in WP5 turns the feature on, so WP5 to WP8 ship together. WP6 and WP7 can run beside WP5.

## 8. API and MCP

**Responses** keep every field they have. `dateValue` is the position in years, and `date` is the label, such as "14 Frostfall 1182 AR". Each date also gets its written form (`dateWritten`, `endDateWritten`, and so on), null for a plain number. In standard worlds `date` stays a full ISO date: March 2040 is `"2040-03-01"` with `dateWritten: "2040-03"`. The timeline config, wiki, relationship map, and map payloads include the calendar.

**Requests**, in order of precedence:

1. `dateWritten`: the stored form (`1182/m11/14`) or text in the world's calendar ("14 Frostfall 1182"). Null clears it.
2. `dateValue`, as today. If it equals the stored value, the written date stays. Otherwise it is a year or a plain number.
3. `date` without `dateValue`, in a world with months: read as text in the calendar.

An unreadable date is refused with 400 and names the world's months. Rule 2 lets an older client send a whole event back without losing the month. In worlds without months, all three fields behave as they do now.

- `PUT /projects/:slug/timeline-config` accepts `timelineCalendar`, `dateChanges` (what happens to dates in removed months), and `acceptedPreview`. Leaving out `timelineCalendar` keeps it. Changing `timelineMode` to `standard` while a calendar exists is refused with 409. `publicUntil` accepts `dateWritten`.
- `POST /projects/:slug/timeline-config/calendar-preview` returns the review.
- `POST /timeline/eras/:slug/shift` accepts `year`, `month`, and `day` in worlds with months. `value` still works and means years.
- `POST /:mapSlug/journeys` accepts written dates for both ends.
- Eras accept `startWritten` and `endWritten`. `startDate` and `endDate` remain numbers.

**MCP** uses the same fields and the same rules. `get_project` returns the calendar, and `dateGuide` says to send text such as "14 Frostfall 1182", lists the months, and says that a month or a year alone is allowed. `update_timeline_config` takes the calendar. If dates would change, it returns the review, and the tool description tells the assistant to show it to the author before accepting it.

## Verification

- WP1's round trips cover calendars with leap rules, outside days, and years on both sides of zero.
- A world without an invented calendar shows exactly what it shows now. One test builds a world of plain years, decimals, eras, before-zero years, periods, a cutoff, and grants, and compares what the public, a player, and an author read with results recorded from the code before WP2. The only accepted difference is the new null fields.
- The same world after months are added shows the public and the players the same records.
- For each kind of date: save month-only, read it from REST, MCP, the wiki, and an export, and find no day in any of them.
- For the cutoff and grants: a partial date that may be later stays hidden from the public and from players.
- Undo of a record's change made before a calendar edit, undo of the calendar edit, and undo of a standard-to-invented switch.
- 0.19 and 0.20 write to the same world in turn, and no date shows a day that differs from its position.
