# Story grid

## Scope

One page per work shows its scenes, in reading order and grouped by chapter, against the characters, plotlines, or places of the story. It answers questions such as who disappears for ten scenes, which plotline is dropped, and which place is used once.

The grid is a view of what scenes already hold. It adds no table, column, or migration.

Out of scope: a grid across several works, moving scenes in the grid, notes in cells, and exporting the grid.

## Rows

- A row is a scene. A heading row for each chapter counts, for each column, the scenes that have it. Chapters can be collapsed, which leaves an overview of the whole work.
- The heading uses the word of the work's format, such as act or mission.
- In a world with quests, the quests that belong to a chapter follow its scenes as rows of the Characters and Places grids, because a game's missions often have quests and no scenes. A quest meets its giver, the characters on its steps, and the speakers of the conversations it uses, and its own places and those of its steps. A quest has no plotline, so the Plotlines grid leaves quests out. Quest rows open the quest and aren't edited in the grid.
- Loreum has no record of a play session, so sessions have no rows.

## Cells

| Grid       | A cell shows                                                                        |
| ---------- | ----------------------------------------------------------------------------------- |
| Characters | Point of view, or in the scene. The character's role in the scene is in the details |
| Plotlines  | The main plotline, or another one, and the plot points that link to the scene       |
| Places     | The main place, or another one                                                      |

A plot point linked to a scene counts as its plotline appearing there, also when the scene doesn't list the plotline.

A line runs through a column between its first and last appearance, and is marked where it is absent for ten rows or more. The details describe the selected cell, scene, or column. For a column they give the number of appearances, the first and last, and the longest absence.

An absence is a run of rows without the column after its first appearance. The run after the last appearance counts too, since that is how a dropped plotline looks. Rows before the first appearance don't count. Filters on rows never change these numbers.

## Finding things

- Columns: find by name, only those absent for 5, 10, or 20 rows, only those that appear once, and only those that never appear. Every plotline of the world is a column. Characters and places are columns when the work uses them, and others can be added from a list.
- Order of columns: first appearance, name, most appearances, or longest absence.
- Rows: one chapter, or one draft status.

## API

`GET storyboard/works/:slug/grid` returns the whole grid in one compact answer: the parts with their scenes and quests, which name records by id, and the records once. It is read from one snapshot of the database. The access level is `read-all`, as for the other storyboard reads, so players and the public wiki get nothing.

`PATCH storyboard/scenes/:id` gains `removeCharacterSlugs`, `addPlotlineSlugs`, `removePlotlineSlugs`, `addLocationSlugs`, and `removeLocationSlugs`, beside the existing `addCharacterSlugs`. The older fields replace a whole list, so two authors who edit one scene would lose each other's change. An added plotline or place goes last, and is the main one when the scene had none. Removing the main one makes the next one the main one. The response names the history entry, which the page uses for undo. MCP `update_scene` takes the same fields.

## Page

`storyboard/works/:workSlug/grid`, linked from the work's page.

- **Size.** Every row and column has a fixed size, so the page calculates which cells are in view and renders only those. This needs no library.
- **Keyboard.** The grid is one tab stop. Arrow keys, Page Up, Page Down, Home, and End move the selection, also with Ctrl. Space adds or removes, and Enter opens the scene.
- **Pointer.** The first click selects a cell and a second click changes it, so that a tap while scrolling on a phone changes nothing. The details have a button that does the same.
- **Details.** They are beside the grid on wide screens and below it on others, and list where the column first and last appears and its longest absence, each of which can be gone to.
- **Saving.** A change shows at once and requests run one at a time. Undo and redo use the world's history.
- **Writing together.** The page stays up to date like the work's own page: it shows what others change once its own requests are done, says who else has the work open, and follows the work when it is renamed.
- **Narrow screens.** The scene column is narrower, filters are behind a button, and the header row and scene column stay in place.
