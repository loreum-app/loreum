# Map layers, regions, and plot structures (0.16.0)

## Scope

- **Layers:** named groups of a map's pins, roads, and regions that a reader can show or hide.
- **Regions:** areas drawn on a map, such as a kingdom's borders, which can change as the story goes on.
- **Plot structures:** a plotline can start from the Hero's Journey, Save the Cat, the Snowflake Method, or a structure the writer made.

Left out: a separate picture for each layer. A writer's own plot structures stay in the world they were made in, and are not shared with their other worlds.

## Maps

### Data

| Table or column                                | Notes                                                                                                                                                                                                                             |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `map_layers`                                   | `id`, `projectId`, `mapId`, `name`, `sortOrder`, `shownAtFirst` (default true), `secret` (default false). Deleted with the map.                                                                                                   |
| `map_regions`                                  | `id`, `projectId`, `mapId`, `layerId?`, `name`, `color` (a name from a fixed palette), `entityId?` (the place or organization it belongs to; deleting that keeps the region). These do not change over time.                      |
| `map_region_shapes`                            | A region's borders from a point in the story on: `id`, `projectId`, `mapId`, `regionId`, `position`, `points` (JSON list of `{x, y}`, fractions of the image, 3 to 500, or empty while the region is off the map), and its start. |
| `map_placements.layerId`, `map_routes.layerId` | Null means the map's base layer, which can't be hidden or made secret.                                                                                                                                                            |

Every `layerId` refers to a layer of the same map through a composite foreign key. Deleting a layer moves what is on it to the base layer, after a warning that names the count. If the layer was secret, the warning says that players will see its contents.

Layers and regions are part of the map's state in the ledger, as pins and routes are, so each save is one update of the map and one undo.

### Regions over time

- A region has one or more shapes. The first applies from the start of the timeline, or from its own start. Each later shape starts at an event or a date and replaces the one before it.
- A start is stored as the start of a relationship is. Moving its event moves the shape. Deleting its event keeps the shape at the event's date and marks it for the writer as needing an event, and undoing the delete links them again.
- The map's view has every shape a reader may see with its position on the time axis, so the browser can move the time slider without asking the API again.
- Regions are stored separately, each with its own corners, and corners are saved exactly as sent. The editor works out which regions share a corner. When the writer moves it, the editor changes all of them for the same span of story time.
- One request creates and changes any number of a map's regions, all or nothing, as one entry in the history and one undo. It is refused when one of the regions was deleted or is on another map.

### What readers see

- A secret layer, its name, and everything on it are left out for players and the public wiki. A pin on it is left out even when its place is not secret.
- A region that belongs to a hidden record is left out.
- A shape that starts at an event the reader can't see, or after the story cutoff, is left out, and nothing in the response shows that it exists. The same rule applies to every region, so a reader never sees one side of a shared border move without the other.
- A road or journey is left out when either end is a pin that is left out.
- The rules run on the API, in the code that builds the map for a reader, and the canary-leak test covers them.

### Screens

- The map's controls get a Layers list with a checkbox for each layer. A reader's choice is kept in their browser and changes nothing for others.
- While editing, the list also adds, renames, orders, and deletes layers, and sets the layer that new pins, roads, and regions go on.
- Drawing a region: choose Region, click each corner, and click the first corner or press Enter to close it. Escape cancels, and Backspace removes the last corner. Afterwards its corners can be dragged, added, and removed, as a road's waypoints can. A corner snaps to a neighboring region's corners when the writer wants it to, and a corner that regions share moves in all of them. One Save covers every region that changed.
- A region is a light tint with an outline and its name. Selecting it shows its details and a link to the record it belongs to.
- Every action also works from the region's details without drawing precisely: rename, color, layer, record, delete.

### AI apps

The maps tool reads and writes layers and regions in the same call as pins and roads.

## Plot structures

Applying a structure creates a plotline with one plot point for each beat. Plot points can already link to a scene, an event, a place, and characters, and they already have history, undo, and AI tools.

### Data

| Table or column              | Notes                                                                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plotlines.structureName`    | The structure it started from, for display.                                                                                                                                       |
| `plot_points.guidance`       | What the beat is for, copied from the structure.                                                                                                                                  |
| `plot_points.targetPosition` | Where the beat usually falls, from 0 to 1. Null for steps with no place in the story.                                                                                             |
| `plot_structures`            | The writer's own: `id`, `projectId`, `name`, `description?`, `beats` (JSON list of `{ name, guidance?, targetPosition? }`, 1 to 60). A ledger model with names unique in a world. |

Built-in structures are a table in `packages/types`, and are not stored in worlds. Beat names are the ones writers know them by. Guidance is written for Loreum in our own words and never copied from the books.

- **Hero's Journey:** the twelve stages.
- **Save the Cat:** the fifteen beats, with their usual positions.
- **Snowflake Method:** its ten planning steps, with no positions.

A new plot point takes the beat's name as its title and its label. The writer then changes the title to what happens in their story, and the label keeps the beat's name.

### What readers see

- The public wiki leaves out empty beats and numbers the rest without gaps. A beat whose only links are to records the public can't see is empty there.
- Guidance, usual positions, and structure names never reach the wiki.
- Players don't see the storyboard.

### Screens

- "New plotline" asks whether to start blank or from a structure, and shows the structure's beats before creating anything.
- On a plotline, each plot point shows its guidance until the writer hides it. The filled and empty beats are visible at a glance: a beat counts as filled when it has a description, a title that differs from its label, or a link to a scene, event, place, or entity.
- When a beat has a target position and a scene, the plotline shows both places, such as "Usually around 50%. Yours is at 62%." The scene's place is counted in words in its work, or in scenes when the work has no words yet.
- "Save as a structure" on a plotline makes one of the writer's own from its points. Their own structures can be edited and deleted, which changes no plotline already made from them.

## Migrations

All expand-only. New columns are nullable, foreign keys on existing tables are added `NOT VALID` and validated in a later migration, and indexes on existing tables are built concurrently. 0.15.0 ignores the new tables. Because 0.15.0 doesn't know a secret layer and would show what is on it, layers can be made secret only once `MAP_LAYERS_ENABLED` is on, after the previous slot has drained.
