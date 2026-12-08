# Relationship Galaxy (0.9.0, Part 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Execution order:** the 0.9.0 plans run in this order: the relationship model plan (`2026-12-06-090-relationship-model-and-ages.md`), then the themes plan (`2026-12-06-090-project-themes.md`), then this galaxy plan last. Both others are built and reviewed on `feat/relationship-model`, and this plan's Interfaces were reconciled with that code on 2026-12-07. Its `graphLayout` drop must be the last 0.9.0 migration.

**Goal:** Replace the React Flow relationship graph in the workspace and on the public wiki with a 3D relationship galaxy (entity browser, detail card, timeline slider, connect-mode editing), backed by one payload endpoint per audience, with a list fallback when WebGL is unavailable.

**Architecture:** The API builds one `GalaxyPayload` per world (workspace: everything; wiki: the public allow-list) with the model plan's `relationshipCore`, `lifeOf`, and `loadStatusCalendar`, the same way `PublicWikiService.listRelationships` builds the wiki list, so periods, lives, and ages arrive already resolved. The web app reads scene colors and values from the themes plan's `sceneTheme()` and `readThemeFont()`, and words relationships with the model plan's `sideRows`, `namePeriod`, and `ageText`. The web app keeps all galaxy logic in pure modules under `apps/web/lib/galaxy/` (tested in jsdom), a React shell under `apps/web/components/galaxy/` (panels, drawers, timeline, built from `packages/ui`), and a lazily imported React Three Fiber scene under `apps/web/components/galaxy/scene/`, which is the only code allowed to import Three.js. Workspace and wiki pages own data loading and (workspace only) the create, edit, and delete dialogs; the galaxy calls back into them.

**Tech Stack:** NestJS 12 + Prisma (API), Next.js 16 + React 19.2 (web), three 0.187.0, @react-three/fiber 9.8.2, @react-three/drei 10.7.9, d3-force-3d 3.0.8, Base UI 1.8 (`@base-ui/react/drawer`, slider, switch, toggle-group) wrapped in `packages/ui`, Vitest + Testing Library + supertest.

**Spec:** `docs/superpowers/specs/2026-12-05-release-0.9.0-design.md` (Part 4, plus the Part 1 and Part 2 data sections this plan consumes). UX reference: `docs/superpowers/prototypes/relationship-galaxy/galaxy-v5.html` and `build.py`.

## Global Constraints

- "Pages outside the map paying for Three.js" is an anti-goal: "Three.js and React Three Fiber load only on the galaxy page, through a dynamic import, so other pages don't download them."
- "The map is 3D only. There is no 2D map."
- "All controls are the real shadcn components from `packages/ui`, themed by the project theme. There are no native selects or unstyled inputs."
- "Tap targets are at least 44 px. One finger orbits, pinch zooms, and tap focuses."
- Editing is "workspace only, for people who can edit; the public wiki is read-only." Projects have no collaborator roles, so the workspace (owner-only) is always editable.
- "The wiki endpoint applies the same secrecy rules as the rest of the public wiki: no secret names, and nothing a reader can't already see." Secret status changes are never used on the public wiki, including for ages.
- "Positions come from the API. The client doesn't re-derive periods." "The client doesn't compute ages from raw dates. The galaxy slider's age comes from the entity's resolved start and end positions, which the galaxy payload includes." The server takes periods and ages from the model plan's `relationshipCore` and lives from its `lifeOf`; the client takes the slider-position age from `ageAtPosition`, its wording from `ageText`, side labels from `sideLabel` and `sideRows`, and period wording from `namePeriod`. This plan writes no period, age, side-label, or period-wording logic of its own.
- Client-only browser APIs (`readThemeFont`, `detectWebGL`, `window.location`, `localStorage`, `document.fonts`, `matchMedia`) are read in effects or event handlers, never during render: the wiki page server-renders `GalaxyView`, and `readThemeFont` throws on the server. Fonts load with `preload: false` (`apps/web/app/fonts.ts`), so canvas text waits for `document.fonts.load(...)`.
- Only theme CSS (`apps/web/app/themes.css`, "Theme touches") branches on a theme name. Components use tokens and `SceneTheme` values. Small accent text uses `text-link` or `text-signal-text`, not `text-signal`.
- Tests: run one full suite at a time, never two at once (web Vitest runs at `maxWorkers: "50%"`; the API suite takes about 10 minutes). Run focused files while iterating and the package's full suite once before the task's commit.
- Delete confirmations say the delete can be undone from History. No copy in this plan says "This cannot be undone".
- "Bloom is used only where the theme calls for it: Loreum dark and, lightly, Console. When the frame rate stays low, bloom is turned off."
- "Respect `prefers-reduced-motion`. Camera moves become cuts, and play steps without animation."
- "Placement reruns when the camera or the focus changes, not every frame."
- URL state: "focus and year are kept in the URL (for example `?focus=han-solo&year=-19`)".
- Large worlds: threshold "500 is the starting point"; it is tuned on "a test copy of Star Wars ... filled out to well over the threshold". Test data is generated only in a database named `*_galaxy`, never in production and never in the dev database `lorekeeper`.
- Dependencies are pinned to exact versions, and the reason is recorded in `docs/SYSTEM_ARCHITECTURE.md`.
- Tests follow the repo CLAUDE.md: full-output assertions where the output is a contract, names that state a condition and outcome, API integration tests on `*_test` databases only.
- Console theme visuals "must not copy any franchise's interface, colors, or fonts."
- Copy follows the user's voice rules; no em or en dashes in UI copy (the prototype's copy rule).
- Commits: `git add` only this task's files, never `git stash`, never push. Retry a commit that fails on an index lock.

## Review Focus

1. **A world with no placeable time** (no events, eras, periods, or statuses, so `range` is null): the map still shows every entity and relationship, the timeline bar shows "No timeline yet" with its controls disabled, and arrow keys and Space do nothing. Test in Task 15.
2. **A stale or hostile URL** (`?focus=` naming a deleted entity, a former slug, or a secret other name's slug on the wiki; `?year=abc` or a year outside the range): the focus is ignored and the overview shows; the year falls back to the default or clamps to the range. Test in Task 8.
3. **Self-relationships and several relationships between one pair**: a relationship whose source and target are the same entity is listed in the detail card and never drawn; two or more relationships between one pair draw one line and share one label ("Confronted by · Father of"). Tests in Tasks 4 and 7.
4. **Reloading the payload after an edit when the focused entity or the connect source no longer exists** (deleted in another tab, or by an MCP client): focus clears to the overview, connect mode cancels, the focus history drops the missing entity, and the slider keeps its year. Test in Task 8.
5. **Names outside plain ASCII** ("Padmé Amidala", "フォルトゥナ", a name starting with an emoji): search for "padme" finds Padmé, and a portrait-less node shows the first grapheme of the name rather than a broken surrogate half. Tests in Tasks 5 and 9.

---

## Interfaces

### Consumes from the model plan

Every name below exists in the built code (checked 2026-12-07). This plan uses them as they are and doesn't re-derive periods, lives, ages, side labels, or period wording.

| What                                  | Name and location                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Relationship types                    | `Relationship`, `RelationshipCore`, `RelationshipKind`, `RelationshipBound`, `TimelinePeriod`, `EntityAge`, `EntityLife` from `@loreum/types` (`packages/types/src/relationships/types.ts`). `RelationshipCore` carries `id`, `kind`, `label`, `targetLabel` (null for one-way), the deprecated `bidirectional`, `description`, `start`/`end` (`RelationshipBound \| null`: `eventId`, `eventName`, `eventDate`, `date`, `dateValue`, `needsEvent`), `period: TimelinePeriod` (numeric positions; null means open or unplaceable), and `sourceAge`/`targetAge` (`EntityAge \| null`, each side's age at `period.start`). `Relationship` adds `projectId`, `sourceEntityId`, `targetEntityId`, `metadata`, `createdAt`, `sourceEntity`, and `targetEntity` |
| Character fields                      | `Character.gender: string \| null`, `Character.pronouns: string \| null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Use pronouns setting                  | `Project.usePronouns: boolean`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Relationship view (API)               | `relationshipCoreSelect` and `relationshipCore(row: RelationshipCoreRow, calendar: StatusCalendar, lives: ReadonlyMap<string, EntityLife>): RelationshipCore` in `apps/api/src/relationships/relationship-view.ts`. The row adds `sourceEntity` and `targetEntity` selects with at least `type`. `PublicWikiService.listRelationships` (`apps/api/src/projects/public-wiki.service.ts`) is the pattern this plan follows. `loadRelationships(db, projectId, { includeSecret, entity?, id? })` returns full `Relationship[]` newest first and reads its own lives; the galaxy doesn't use it, because the galaxy already holds every entity's status rows                                                                                                  |
| Lives (API)                           | `lifeOf(rows: readonly EntityStatusRow[], calendar: StatusCalendar): EntityLife` in `apps/api/src/entities/entity-life.ts`, applied to each entity's status rows as the entity query loads them (`entityStatusesInclude`, or `publicEntityStatusesInclude` without secret rows). `loadEntityLives(db, projectId, ids \| "all", { includeSecret, calendar? })` exists too; using it here would read the statuses a second time                                                                                                                                                                                                                                                                                                                             |
| Calendar (API)                        | `loadStatusCalendar(db, projectId): Promise<StatusCalendar>` (`{ mode, labels }`), `statusPosition`, `inTimelineOrder`, `entityStatusesInclude`, `publicEntityStatusesInclude` in `apps/api/src/entities/entity-statuses.ts`; `entityNamesInclude`, `publicEntityNamesInclude` in `apps/api/src/entities/entity-names.ts`; `eventExtent`, `sortChronologically`, `timelineMode` in `apps/api/src/timeline/era-calendar.ts`                                                                                                                                                                                                                                                                                                                                |
| Pronoun visibility                    | `visiblePronouns(usePronouns, pronouns)` in `apps/api/src/entities/pronouns.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Relationship endpoints                | `GET /projects/:projectSlug/relationships` (`Relationship[]`, newest first; workspace list view), `GET /projects/:projectSlug/relationships/:id`, `DELETE /projects/:projectSlug/relationships/:id`, `GET /worlds/:slug/relationships` (`WikiRelationship[]` by label; wiki list view). A membership write that overlaps another membership of the same pair answers 409; the dialogs show it                                                                                                                                                                                                                                                                                                                                                             |
| Shared rules (client)                 | `holdsAt(period, at)`, `ageAtPosition(life, kind: "character" \| "organization" \| null, at, mode: CalendarMode)`, `ageText(age)`, and `sideLabel(rel, side): { text, oneWay }` from `@loreum/references`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Side rows and period wording (client) | `sideRows(entity)`, `SideRow<E>`, `RelatedEntity`, `sentenceParts` from `apps/web/components/relationships/relationship-text.ts`: an entity's relationships read from its side (outgoing, then incoming; a self-relationship once), with `label`, `oneWay` (true only on the target side of a one-way relationship), `period`, `start`, `end`, and `age` (this side's own). `namePeriod(bounds)` ("from X to Y", "from X", "until Y", or null; X and Y are event names or dates) from `apps/web/lib/entity-names.ts`                                                                                                                                                                                                                                      |
| Create dialog                         | `CreateRelationshipDialog` (`apps/web/components/dialogs/create-relationship-dialog.tsx`) props `{ open, onOpenChange, projectSlug, onCreated(rel: Relationship), initialSourceSlug?, initialTargetSlug?, initialKind? }`. The dialog supplies the second label, gender pre-fill, membership switch, and period fields, and loads the world's calendar itself with `usePeriodTimeline(projectSlug)` and passes it to `RelationshipFields`, so dates keep the world's labels (BBY/ABY). The page passes no calendar                                                                                                                                                                                                                                        |
| Edit dialog                           | `EditRelationshipDialog` (`apps/web/components/edit-relationship-dialog.tsx`) props `{ open, onOpenChange, projectSlug, relationship: Relationship \| null, onUpdated(rel), onDeleted(id) }`. It loads the calendar the same way. Its delete step already says "Both entities stay; only the connection between them is removed. You can undo the delete from History."                                                                                                                                                                                                                                                                                                                                                                                   |
| Workspace list                        | `RelationshipList({ relationships: Relationship[], onEdit(rel: Relationship) })` from `apps/web/components/relationships/relationship-list.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| UI primitives                         | `Switch`, `Checkbox`, `Collapsible`, `DropdownMenu`, `Input`, `Button`, `Sheet` already exist in `packages/ui/src`; this plan adds only `toggle`, `toggle-group`, `slider`, and `drawer`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Migration order                       | `20261215000000` to `20261215000400` (model) and `20261215000500_project_theme` (themes) exist; this plan's `20261215000600_drop_graph_layout` is last. `docs/DEPLOYMENT.md`'s 0.9.0 note lists the first six "so far"; Task 21 completes it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

### Consumes from the themes plan

Every name below exists in the built code (checked 2026-12-07). This plan defines no CSS variables of its own; there are no `--scene-*` tokens.

| What                   | Name and location                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Theme type             | `ProjectTheme` from `@loreum/types`; `Project.theme`, `WikiOverview.theme`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Current theme and mode | `useProjectTheme(): RenderedTheme` (`{ theme: ProjectTheme; mode: ColorMode }`, `ColorMode` = `"light" \| "dark"` from `apps/web/lib/themes/project-themes.ts`) from `apps/web/lib/themes/use-project-theme.ts`. It observes `<html>`'s `data-project-theme` and `dark` class; its server snapshot is `{ theme: "loreum", mode: "dark" }`                                                                                                                                                                                                                                                  |
| Scene values           | `sceneTheme(theme, mode): SceneTheme` from `apps/web/lib/themes/scene.ts`, deeply readonly and frozen (shared by every caller; never mutate it). Fields: `background` (null for Fantasy's transparent canvas), `fog`, `node.card`/`node.ink`, `typeColors` (the four built-in kinds), `edge` (`color`, `width`, `focusWidth`, `baseOpacity`, `blending`, `mixTypeColors`), `signal`, `labelHalo`, `bloom`, `extras` (`readonly SceneExtra[]`), `labelWeight` (`600 \| 700`), `nodeArtwork` (`"standard" \| "heraldic"`). `SceneExtra` and `SceneExtraKind` are exported from the same file |
| Canvas fonts           | `readThemeFont(role: "display" \| "body" \| "mono"): string` from the same file. It throws on the server, so read it in an effect, then `await document.fonts.load(...)` before drawing canvas text (fonts use `preload: false`)                                                                                                                                                                                                                                                                                                                                                           |
| DOM fonts and tokens   | Tailwind `font-display`, `font-sans`, `font-mono` (fed by `--font-heading`, `--font-sans`, `--font-mono`); CSS tokens `--grid-line`, `--glow`, `--signal`, `--panel-shadow` for DOM chrome around the canvas; `text-link` and `text-signal-text` (`--link`, `--signal-text`) for small accent text                                                                                                                                                                                                                                                                                         |
| Theme runtime          | `window.__loreumTheme.applyProjectTheme(theme, slug \| null)` (typed in `apps/web/lib/themes/runtime.ts`), for switching themes while verifying in the browser                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Mode lock              | `useTheme().modeLocked` from `apps/web/components/use-theme.tsx`; the top bar doesn't add its own light/dark control                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Panel frames           | `SignalPanel` (`apps/web/components/signal-panel.tsx`) and its `data-slot` names `signal-frame`, `signal-corner`, `signal-dot`, `signal-panel-header`, when the galaxy's panels use it                                                                                                                                                                                                                                                                                                                                                                                                     |
| Theme touches          | `apps/web/app/themes.css` "Theme touches" section, where every rule carries the nearest-theme guard `:not([data-project-theme="X"] [data-project-theme]:not([data-project-theme="X"]) *)`; `apps/web/app/theme-touches.test.ts` tests them                                                                                                                                                                                                                                                                                                                                                 |

### Produced by this plan (shared contract)

`packages/types/src/galaxy/index.ts` (replaces the unused `packages/types/src/graph/`):

```ts
export interface GalaxyCalendar {
  timelineMode: "standard" | "custom";
  timelineStart: number | null;
  timelineEnd: number | null;
  timelineLabelPrefix: string | null;
  timelineLabelSuffix: string | null;
  timelineBeforeZeroPrefix: string | null;
  timelineBeforeZeroSuffix: string | null;
  timelineZeroSide: "before" | "after";
}
/** Positions are era years in standard calendars and values in custom ones. */
export interface GalaxyEntity {
  id: string;
  slug: string;
  name: string;
  type: EntityType;
  /** A custom (item) type; color is the owner's chosen color, null for none. */
  itemType: { slug: string; name: string; color: string | null } | null;
  summary: string | null;
  imageUrl: string | null;
  imageCrop: ImageCrop | null;
  tags: string[];
  otherNames: string[];
  gender: string | null;
  pronouns: string | null; // pronouns from visiblePronouns: null while "Use pronouns" is off
  /** From lifeOf over the audience's status rows; { start: null, end: null, endDate: null } when none resolves. */
  life: EntityLife;
  statuses: { status: string; position: number }[]; // placeable only, timeline order
}
/**
 * A relationship as relationshipCore returns it, with its two entities' ids.
 * It keeps every RelationshipCore field so the web app's sideRows and
 * namePeriod take it unchanged; the map doesn't read `bidirectional`.
 */
export type GalaxyRelationship = RelationshipCore &
  Pick<Relationship, "sourceEntityId" | "targetEntityId">;
export interface GalaxyEvent {
  id: string;
  name: string;
  start: number;
  end: number;
  significance: Significance;
  eraId: string | null;
  entityIds: string[];
}
export interface GalaxyEra {
  id: string;
  slug: string;
  name: string;
  color: string | null;
  start: number;
  end: number;
}
export interface GalaxyPayload {
  world: { name: string; slug: string; description: string | null };
  calendar: GalaxyCalendar;
  range: { start: number; end: number } | null;
  entities: GalaxyEntity[]; // by name
  relationships: GalaxyRelationship[]; // newest first, as the workspace list orders them
  events: GalaxyEvent[]; // timeline order, placeable only
  eras: GalaxyEra[]; // by sortOrder
}
```

`GalaxyCalendar` has the same fields as the web app's `TimelineConfig` (`apps/web/lib/timeline-dates.ts`), so `formatEraBound(value, payload.calendar)` formats any position. Relationship periods are worded with `namePeriod` from the bounds, never from positions.

### File map

```
apps/api/src/galaxy/                      galaxy.module.ts, galaxy.service.ts, galaxy.controller.ts,
                                          public-galaxy.controller.ts, galaxy.spec.ts
apps/api/src/maintenance/galaxy-stress.ts(+.spec.ts)  pure stress-world planner and DB-name guard
apps/api/scripts/galaxy-stress-world.ts   writes the planned world into a *_galaxy database
packages/types/src/galaxy/index.ts        payload types (graph/ removed)
packages/ui/src/{toggle,toggle-group,slider,drawer}.tsx   (switch.tsx already exists)
apps/web/lib/galaxy/
  model.ts        indexes, side rows (from sideRows), pairs
  time.ts         holds/exists/state at a position, status line, life line, steps, era/events at
  browse.ts       search, filters, sort, counts
  depth.ts        visible set for large worlds, GALAXY_SCENE_LIMIT, GALAXY_DEFAULT_DEPTH
  layout.ts       force layout (d3-force-3d), focus ring targets, layout cache
  layout.worker.ts
  labels.ts       label ranking and collision placement
  state.ts        reducer, keyboard mapping
  url-state.ts    read and write ?focus, ?year, ?view
  scene-style.ts  nodeShape, nodeColor, initialOf (values come from sceneTheme)
  webgl.ts        detectWebGL
  test-fixtures.ts
apps/web/components/galaxy/
  galaxy-view.tsx, galaxy-top-bar.tsx, entity-browser.tsx, detail-card.tsx,
  galaxy-timeline.tsx, galaxy-legend.tsx, depth-control.tsx, galaxy-mobile.tsx,
  galaxy-fallback-note.tsx
  scene/ galaxy-scene.tsx, node-sprites.tsx, edge-lines.tsx, camera-rig.tsx,
         backdrop.tsx, bloom-pass.tsx, node-art.ts (canvas only, no three import), label-layer.tsx
apps/web/app/projects/[slug]/relationships/page.tsx   map + list views, dialogs
apps/web/app/worlds/[slug]/relationships/page.tsx     map + list views (server page)
apps/web/components/wiki/wiki-galaxy-view.tsx         client wrapper that supplies entityHref on the wiki
apps/web/components/wiki/wiki-relationship-list.tsx   the wiki list, extracted unchanged
apps/web/components/wiki/wiki-shell.tsx               article grid split out for the full-screen map
apps/web/components/relationship-graph.tsx            deleted
```

### Test fixture used by web tests

`apps/web/lib/galaxy/test-fixtures.ts` exports `galaxyFixture(overrides?: Partial<GalaxyPayload>): GalaxyPayload`, a custom-calendar world (`timelineLabelSuffix: " ABY"`, `timelineBeforeZeroSuffix: " BBY"`, `timelineZeroSide: "before"`, other labels null, `timelineStart`/`timelineEnd` null):

| id       | name             | type         | life (start / end / endDate) | statuses                | otherNames  | tags       |
| -------- | ---------------- | ------------ | ---------------------------- | ----------------------- | ----------- | ---------- |
| anakin   | Anakin Skywalker | CHARACTER    | -41 / 4 / "4 ABY"            | Born -41, Deceased 4    | Darth Vader | Jedi, Sith |
| luke     | Luke Skywalker   | CHARACTER    | -19 / null / null            | Born -19                |             | Jedi       |
| leia     | Leia Organa      | CHARACTER    | -19 / null / null            | Born -19                |             | Rebel      |
| padme    | Padmé Amidala    | CHARACTER    | -46 / -19 / "19 BBY"         | Born -46, Deceased -19  |             |            |
| rebels   | Rebel Alliance   | ORGANIZATION | -2 / 4 / "4 ABY"             | Founded -2, Dissolved 4 |             | Rebel      |
| tatooine | Tatooine         | LOCATION     | null / null / null           |                         |             |            |

| id  | sourceEntityId → targetEntityId | kind       | label / targetLabel        | start bound   | end bound     | period.start | period.end |
| --- | ------------------------------- | ---------- | -------------------------- | ------------- | ------------- | ------------ | ---------- |
| r1  | anakin → luke                   | general    | Father of / Son of         | event `birth` | none          | -19          | null       |
| r2  | anakin → leia                   | general    | Father of / Daughter of    | event `birth` | none          | -19          | null       |
| r3  | luke → leia                     | general    | Twin of / Twin of          | event `birth` | none          | -19          | null       |
| r4  | leia → rebels                   | membership | Leader of / Led by         | date "2 BBY"  | date "4 ABY"  | -2           | 4          |
| r5  | luke → anakin                   | general    | Confronted / Confronted by | date "3 ABY"  | date "4 ABY"  | 3            | 4          |
| r6  | anakin → padme                  | general    | Married to / Married to    | date "22 BBY" | date "19 BBY" | -22          | -19        |
| r7  | luke → tatooine                 | general    | Raised on / null           | none          | date "0 BBY"  | null         | 0          |

The array is in this order (the payload's newest-first order is otherwise arbitrary here). An event bound is `{ eventId: "birth", eventName: "Birth of the twins", eventDate: "19 BBY", date: null, dateValue: null, needsEvent: false }`; a date bound is `{ eventId: null, eventName: null, eventDate: null, date: "<label>", dateValue: <position>, needsEvent: false }`; "none" is null. `bidirectional` is true for r3 and r6 and false otherwise; `description` is null.

Events: `birth` "Birth of the twins" -19 critical [luke, leia, padme]; `yavin` "Battle of Yavin" 0 critical [luke, leia]; `endor` "Battle of Endor" 4 major [anakin, luke, leia]. Eras: `empire` "Rise of the Empire" -32 to 0; `rebellion` "Galactic Civil War" 0 to 4. Range: -46 to 4. Ages, written out as `EntityAge` values the API would send: r1 `sourceAge: { kind: "character", years: 22, ended: false, endDate: null }`, `targetAge: { kind: "character", years: 0, ended: false, endDate: null }`; r4 `sourceAge: { kind: "character", years: 17, ended: false, endDate: null }`, `targetAge: { kind: "organization", years: 0, ended: false, endDate: null }`; every other age is null. Slugs equal ids; images null; `itemType` null; summaries one short sentence each.

---

### Task 1: Dependencies and the Three.js import boundary

**Files:**

- Modify: `apps/web/package.json`, `pnpm-lock.yaml`
- Modify: `apps/web/eslint.config.js`
- Modify: `docs/SYSTEM_ARCHITECTURE.md` (component table row for the frontend, plus a short "Frontend dependencies" note)

**Interfaces:**

- Produces: the packages below, and an ESLint rule that fails any import of `three`, `three/*`, or `@react-three/*` outside `apps/web/components/galaxy/scene/**`, and any import of `d3-force-3d` outside `apps/web/lib/galaxy/layout.ts`.

- [ ] **Step 1: Confirm the pinned versions are still current and compatible**

Run: `npm view three version; npm view @react-three/fiber@9.8.2 peerDependencies; npm view @react-three/drei@10.7.9 peerDependencies; npm view d3-force-3d version types`
Expected: three 0.187.0 or newer; fiber's peer range includes react 19.2.8; drei's peer range includes fiber 9 and three 0.187; d3-force-3d ships `dist/d3-force-3d.d.ts`. If a newer patch exists, pin that instead and use it everywhere this plan names a version.

- [ ] **Step 2: Add the dependencies with exact versions**

Run: `pnpm --filter web add --save-exact three@0.187.0 @react-three/fiber@9.8.2 @react-three/drei@10.7.9 d3-force-3d@3.0.8 && pnpm --filter web add -D --save-exact @types/three@0.187.0`
Expected: `apps/web/package.json` lists the five without `^`.

- [ ] **Step 3: Add the import boundary rule**

In `apps/web/eslint.config.js`, append a config object with `no-restricted-imports` patterns `three`, `three/*`, `@react-three/*` (message: "Three.js loads only inside components/galaxy/scene, through the galaxy's dynamic import.") and `d3-force-3d`, plus an override object for `components/galaxy/scene/**` and `lib/galaxy/layout.ts` that turns the rule off for its own package.

- [ ] **Step 4: Verify the rule fires**

Create a scratch file `apps/web/lib/boundary-check.ts` containing `import "three";`, run `pnpm --filter web lint`, expect an error naming that file and the rule message; delete the file and run lint again, expect no new errors.

- [ ] **Step 5: Record the reason**

In `docs/SYSTEM_ARCHITECTURE.md`, change "relationship graph" to "relationship galaxy" in the frontend row, and add a "Frontend dependencies" note: three, React Three Fiber, and drei render the relationship galaxy (drei supplies orbit controls, fat lines, and the performance monitor); d3-force-3d computes its 3D force layout with a Barnes-Hut octree, which an O(n²) layout can't do at the large-world threshold; all are pinned exactly because the scene code depends on Three.js internals that change between minor versions; they load only on the galaxy page (the ESLint rule enforces this).

- [ ] **Step 6: Commit**

```bash
git add apps/web/package.json pnpm-lock.yaml apps/web/eslint.config.js docs/SYSTEM_ARCHITECTURE.md
git commit -F <message file>   # "Galaxy: add Three.js, R3F, drei, d3-force-3d behind an import boundary"
```

---

### Task 2: Galaxy payload types and the workspace endpoint

**Files:**

- Create: `packages/types/src/galaxy/index.ts`; delete `packages/types/src/graph/` and its export in `packages/types/src/index.ts`
- Create: `apps/api/src/galaxy/galaxy.module.ts` (imports `ProjectsModule` for `ProjectsService` and `ImageStorageModule` for `EntityImageUrls`; `PrismaModule` is global), `galaxy.service.ts`, `galaxy.controller.ts`; register the module in `apps/api/src/app.module.ts`
- Test: `apps/api/src/galaxy/galaxy.spec.ts`

**Interfaces:**

- Consumes: from the model plan, `relationshipCoreSelect`, `relationshipCore`, `lifeOf`, `loadStatusCalendar`, `visiblePronouns`, and the types `Relationship`, `RelationshipCore`, `EntityLife`, `EntityAge`, `TimelinePeriod`; `Character.gender`/`pronouns`, `Project.usePronouns`. Existing: `entityNamesInclude`/`publicEntityNamesInclude`, `entityStatusesInclude`/`publicEntityStatusesInclude`, `statusPosition`, `inTimelineOrder`, `eventExtent`, `sortChronologically`, `timelineMode`, `EntityImageUrls.resolve`, `ProjectsService.findBySlug` (returns the full Prisma `Project` row; 404 when missing, 403 for another owner).
- Produces: `GalaxyService.build(project: Project, audience: "workspace" | "public"): Promise<GalaxyPayload>` (`Project` is the Prisma model type, as `findBySlug` and `findPublicBySlug` return it, so the service doesn't read the project row again); `GET /v1/projects/:projectSlug/galaxy` (owner only, `ApiKeyAuthGuard`).

- [ ] **Step 1: Write the failing tests**

Build the fixture through REST, as `relationships.spec.ts` does: a custom-calendar project (`timelineMode: "custom"`, suffix " ABY", before-zero suffix " BBY", zero side "before"), characters Anakin and Luke, location Tatooine, events "Birth of Luke" (value -19, critical, entities [Luke]) and "Battle of Endor" (value 4, major, entities [Anakin, Luke]), an era "Rebellion" 0 to 10, an undated event "Someday" (no value), Luke's status "Born" at the birth event, Anakin's other name "Darth Vader", a tag "Jedi" on both characters, and the relationship Anakin → Luke "Father of" / "Son of" starting at the birth event.

```ts
it("returns the whole world in one payload with resolved positions", async () => {
  const res = await get(`/v1/projects/${slug}/galaxy`).expect(200);
  expect(res.body).toEqual({
    world: { name: "Galaxy World", slug, description: null },
    calendar: {
      timelineMode: "custom", timelineStart: null, timelineEnd: null,
      timelineLabelPrefix: null, timelineLabelSuffix: " ABY",
      timelineBeforeZeroPrefix: null, timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: "before",
    },
    range: { start: -19, end: 10 },
    entities: [
      { id: anakin.id, slug: "anakin-skywalker", name: "Anakin Skywalker", type: "CHARACTER",
        itemType: null, summary: null, imageUrl: null, imageCrop: null,
        tags: ["Jedi"], otherNames: ["Darth Vader"], gender: null, pronouns: null,
        life: { start: null, end: null, endDate: null }, statuses: [] },
      { id: luke.id, slug: "luke-skywalker", name: "Luke Skywalker", type: "CHARACTER",
        itemType: null, summary: null, imageUrl: null, imageCrop: null,
        tags: ["Jedi"], otherNames: [], gender: null, pronouns: null,
        life: { start: -19, end: null, endDate: null }, statuses: [{ status: "Born", position: -19 }] },
      { id: tatooine.id, slug: "tatooine", name: "Tatooine", type: "LOCATION",
        itemType: null, summary: null, imageUrl: null, imageCrop: null,
        tags: [], otherNames: [], gender: null, pronouns: null,
        life: { start: null, end: null, endDate: null }, statuses: [] },
    ],
    relationships: [
      { id: father.id, sourceEntityId: anakin.id, targetEntityId: luke.id, kind: "general",
        label: "Father of", targetLabel: "Son of", bidirectional: false, description: null,
        // eventDate is the event's stored date, written out as relationship-periods.spec.ts writes it
        start: { eventId: birth.id, eventName: "Birth of Luke", eventDate: <birth's stored date>,
                 date: null, dateValue: null, needsEvent: false },
        end: null,
        period: { start: -19, end: null },
        sourceAge: null, targetAge: { kind: "character", years: 0, ended: false, endDate: null } },
    ],
    events: [
      { id: birth.id, name: "Birth of Luke", start: -19, end: -19, significance: "critical",
        eraId: null, entityIds: [luke.id] },
      { id: endor.id, name: "Battle of Endor", start: 4, end: 4, significance: "major",
        eraId: null, entityIds: [anakin.id, luke.id] },
    ],
    eras: [{ id: era.id, slug: "rebellion", name: "Rebellion", color: null, start: 0, end: 10 }],
  });
});

it("includes the world's own timeline range when it is wider than its content", ...)
// PATCH timeline config timelineStart -50, timelineEnd 60; expect range { start: -50, end: 60 }.

it("returns a null range for a world with nothing on its timeline", ...)
// fresh project with one entity and no events, eras, periods, or statuses; expect range null.

it("leaves pronouns out while Use pronouns is off and returns them when it is on", ...)
// set Luke's gender "Male" and pronouns "he/him" with usePronouns on, then turn it off:
// off -> luke.gender "Male", luke.pronouns null; on -> luke.pronouns "he/him".

it("carries a custom type's own color for the map", ...)
// item type "Starship" with color "#3366ff" and an item "Millennium Falcon" of that type:
// the item's entity has itemType { slug: "starship", name: "Starship", color: "#3366ff" }.

it("refuses another user's world", ...)
// second authenticated user GETs the galaxy; expect the same status findBySlug gives elsewhere (403), body unchanged from other endpoints.
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter api test -- src/galaxy/galaxy.spec.ts`
Expected: FAIL with 404 on `/galaxy`.

- [ ] **Step 3: Add the types**

Write `packages/types/src/galaxy/index.ts` exactly as in "Produced by this plan" and export it from `packages/types/src/index.ts`; remove `graph/` (no code imports it; `apps/web/components/landing/hud.tsx` declares its own local `GraphNode`).

- [ ] **Step 4: Implement `GalaxyService.build(project, audience)`**

One query per collection plus `loadStatusCalendar`, in a single `Promise.all`. Entities load with their names and status rows through the audience's includes (`entityStatusesInclude` and `entityNamesInclude` for the workspace, the `public*` variants for the wiki). Each entity's `life` is `lifeOf(entity.statuses, calendar)`, so the lives follow the same secrecy rule as the statuses; those lives also go into the `Map<string, EntityLife>` passed to `relationshipCore`. Relationships load with `select: { ...relationshipCoreSelect, sourceEntity: { select: { type: true } }, targetEntity: { select: { type: true } } }`, ordered `[{ createdAt: "desc" }, { id: "desc" }]` as `loadRelationships` orders them, and each becomes `{ ...relationshipCore(row, calendar, lives), sourceEntityId: row.sourceEntityId, targetEntityId: row.targetEntityId }`, as `PublicWikiService.listRelationships` builds its rows. The service doesn't read bound columns itself, compute positions for relationships, or compute ages. Rules the tests don't fully pin:

- `range` is the min and max over `timelineStart`/`timelineEnd` when set, era bounds, event extents, relationship `period` ends, life bounds, and status positions; null when there are none; when start equals end, widen by 1 on each side.
- Events without a position in the world's calendar are left out; the rest are in `sortChronologically` order; `entityIds` is the event's linked entities followed by entities with a status change on it, without duplicates, limited to entities in the payload.
- `otherNames` excludes the main name; `statuses` holds placeable rows in `inTimelineOrder`.
- `pronouns` is `visiblePronouns(project.usePronouns, character.pronouns)`; `gender` and `pronouns` are null for non-characters.
- `itemType` includes the item type's `color`.
- `audience: "public"` passes `publicEntityNamesInclude` and `publicEntityStatusesInclude` (non-secret rows) to the same code, and the event query's status-change links filter `secret: false`, so names, statuses, lives, ages, and event links all follow the public rules. Task 3 tests this.
- Entities go through `EntityImageUrls.resolve`, as the wiki does.

- [ ] **Step 5: Add the controller**

`@Controller("projects/:projectSlug/galaxy")`, `@UseGuards(ApiKeyAuthGuard)`, `GET` calls `findBySlug(projectSlug, user.id)` then `build(project, "workspace")`. Add the route to the MCP parity spec's excluded list only if that spec lists GET routes (it lists writes; check and leave it alone otherwise).

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm --filter api test -- src/galaxy/galaxy.spec.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/types/src apps/api/src/galaxy apps/api/src/app.module.ts
git commit -F <message file>   # "Galaxy: one payload endpoint for the workspace map"
```

---

### Task 3: Wiki galaxy endpoint with the public secrecy rules

**Files:**

- Create: `apps/api/src/galaxy/public-galaxy.controller.ts` (`@ApiTags("Public Wiki")`, `@Controller("worlds/:slug/galaxy")`, no guard, like `PublicWikiController`)
- Modify: `apps/api/src/galaxy/galaxy.module.ts` (register the controller). `GalaxyModule` already imports `ProjectsModule`, so the route can't live in `PublicWikiController`: `ProjectsModule` importing `GalaxyModule` back would make the modules circular.
- Test: `apps/api/src/galaxy/galaxy.spec.ts` (new `describe("GET /worlds/:slug/galaxy")`)

**Interfaces:**

- Consumes: `GalaxyService.build` (Task 2), `ProjectsService.findPublicBySlug` (404 for a missing or private world).
- Produces: `GET /v1/worlds/:slug/galaxy` → `GalaxyPayload` with the public allow-list.

- [ ] **Step 1: Write the failing tests**

Fixture: a public custom-calendar world. Anakin has other names "Ani" (public) and "Lord Vader" (secret), statuses "Born" at -41 (public) and "Deceased" at 4 (secret, on the event "Battle of Endor", which links only Luke). Luke has "Born" at -19. Relationship Anakin → Luke "Father of" / "Son of" from -19.

```ts
it("leaves secret names and secret status changes out of the public galaxy", async () => {
  const res = await request(server).get(`/v1/worlds/${slug}/galaxy`).expect(200);
  const anakinView = res.body.entities.find((e) => e.id === anakin.id);
  expect(anakinView).toEqual({
    id: anakin.id, slug: "anakin-skywalker", name: "Anakin Skywalker", type: "CHARACTER",
    itemType: null, summary: null, imageUrl: null, imageCrop: null, tags: [],
    otherNames: ["Ani"], gender: null, pronouns: null,
    life: { start: -41, end: null, endDate: null },
    statuses: [{ status: "Born", position: -41 }],
  });
  expect(res.body.events.find((e) => e.id === endor.id).entityIds).toEqual([luke.id]);
  expect(res.body.relationships[0].sourceAge).toEqual({ kind: "character", years: 22, ended: false, endDate: null });
});

it("uses secret status changes in the workspace galaxy", ...)
// same world via /v1/projects/:slug/galaxy: anakin.otherNames ["Ani", "Lord Vader"],
// life { start: -41, end: 4, endDate: "4 ABY" }, statuses Born -41 then Deceased 4, endor.entityIds [luke.id, anakin.id].

it("never returns entity secrets, notes, or legacy status fields on the wiki", ...)
// set secrets "hidden plan", notes "draft", character.status "legacy"; assert JSON.stringify(res.body)
// contains none of the three strings.

it("answers 404 for a private world", ...)
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter api test -- src/galaxy/galaxy.spec.ts`
Expected: the new tests FAIL with 404.

- [ ] **Step 3: Add `PublicGalaxyController`**

`GET` calls `findPublicBySlug(slug)` then `galaxy.build(project, "public")`. If a test fails because `build` still uses secret rows for the public audience, fix it in `GalaxyService`, not in the controller.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter api test -- src/galaxy/galaxy.spec.ts src/projects/public-wiki.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/galaxy/public-galaxy.controller.ts apps/api/src/galaxy/galaxy.module.ts apps/api/src/galaxy/galaxy.spec.ts apps/api/src/galaxy/galaxy.service.ts
git commit -F <message file>   # "Galaxy: public payload with the wiki's secrecy rules"
```

---

### Task 4: Galaxy model and time rules

**Files:**

- Create: `apps/web/lib/galaxy/test-fixtures.ts` (see "Test fixture used by web tests")
- Create: `apps/web/lib/galaxy/model.ts`, `apps/web/lib/galaxy/time.ts`
- Test: `apps/web/lib/galaxy/model.test.ts`, `apps/web/lib/galaxy/time.test.ts`

**Interfaces:**

- Consumes: `GalaxyPayload` types (Task 2); `formatEraBound`, `timelineMode`, and `TimelineConfig` from `@/lib/timeline-dates`; from the model plan, `holdsAt`, `ageAtPosition`, and `ageText` in `@loreum/references`, and `sideRows` and `SideRow` from `@/components/relationships/relationship-text`.
- Produces:
  - `buildGalaxyModel(payload: GalaxyPayload): GalaxyModel` with `{ payload; byId: Map<string, GalaxyEntity>; relationshipById: Map<string, GalaxyRelationship>; relationshipsOf: Map<string, GalaxyRelationship[]>; rowsOf: Map<string, SideRow<GalaxyEntity>[]> (each entity's relationships from its side, built with sideRows); drawn: GalaxyRelationship[] (self-relationships removed); pairs: Map<string, GalaxyRelationship[]> (key from pairKey); degree: Map<string, number> (total relationships); eventsOf: Map<string, GalaxyEvent[]>; firstAppearance: Map<string, number | null>; range: { start: number; end: number } | null }`
  - `pairKey(a: string, b: string): string` (order-independent)
  - `otherEnd(rel: GalaxyRelationship, viewerId: string): string`
  - `existsAt(entity, at): boolean` (`holdsAt(entity.life, at)`, so an entity with no life on the timeline exists throughout); `hasEndedAt(entity, at): boolean`. Whether a relationship holds is `holdsAt(rel.period, at)` from `@loreum/references`, called directly; this plan doesn't define its own.
  - `isActiveAt(model, rel, at): boolean` (`holdsAt(rel.period, at)`, and both entities' lives have started; an entity's end does not end it, as in the prototype)
  - `connectionState(model, rel, at): "active" | "ended" | "later"`
  - `activeDegree(model, entityId, at): number`
  - `statusLine(entity, at, calendar: TimelineConfig): string | null`; `lifeLine(entity, at, calendar: TimelineConfig): string | null`
  - `eraAt(eras, at): GalaxyEra | null`; `eventsAt(events, at, tolerance: number): GalaxyEvent[]`
  - `sliderSteps(range): { small: number; large: number }`
  - Side labels and period wording are not produced here: callers use `model.rowsOf` (whose rows carry `label`, `oneWay`, and `age`), `sideLabel` for a single relationship, and `namePeriod(row)` for the period.

- [ ] **Step 1: Write the failing tests**

```ts
it("reads each entity's relationships from its own side, outgoing first", () => {
  const rows = (id: string) =>
    model.rowsOf.get(id)!.map((r) => [r.id, r.label, r.oneWay, r.other.id]);
  expect(rows("luke")).toEqual([
    ["r3", "Twin of", false, "leia"],
    ["r5", "Confronted", false, "anakin"],
    ["r7", "Raised on", false, "tatooine"],
    ["r1", "Son of", false, "anakin"],
  ]);
  expect(rows("tatooine")).toEqual([["r7", "Raised on", true, "luke"]]);
});
it("lists a self-relationship for its entity but never draws it", () => {
  const model = buildGalaxyModel(
    galaxyFixture({
      relationships: [
        ...fx.relationships,
        {
          ...fx.relationships[0],
          id: "self",
          targetEntityId: "anakin",
          label: "Haunted by",
          targetLabel: null,
        },
      ],
    }),
  );
  expect(model.relationshipsOf.get("anakin")!.map((r) => r.id)).toEqual([
    "r1",
    "r2",
    "r5",
    "r6",
    "self",
  ]);
  expect(
    model.rowsOf.get("anakin")!.filter((r) => r.id === "self"),
  ).toHaveLength(1);
  expect(model.drawn.map((r) => r.id)).toEqual([
    "r1",
    "r2",
    "r3",
    "r4",
    "r5",
    "r6",
    "r7",
  ]);
});
it("groups the two relationships between Luke and Anakin into one pair", () => {
  expect(model.pairs.get(pairKey("luke", "anakin"))!.map((r) => r.id)).toEqual([
    "r1",
    "r5",
  ]);
});
it("counts first appearance from birth or the first event, whichever is earlier", () => {
  expect(model.firstAppearance.get("padme")).toBe(-46);
  expect(model.firstAppearance.get("tatooine")).toBeNull();
});
```

```ts
it("counts a membership as active from its start through its end, both inclusive", () => {
  expect(
    [-20, -2, 0, 4, 5].map((y) => isActiveAt(model, rel("r4"), y)),
  ).toEqual([false, true, true, true, false]);
  // r4 runs -2 to 4; Leia and the Alliance both exist throughout it
});
it("marks a connection as later before it starts and ended after it ends", () => {
  expect(connectionState(model, rel("r5"), 0)).toBe("later");
  expect(connectionState(model, rel("r5"), 3.5)).toBe("active");
  expect(connectionState(model, rel("r6"), 0)).toBe("ended");
});
it("treats a relationship as inactive before either entity exists", () => {
  expect(holdsAt(rel("r7").period, -20)).toBe(true); // the shared rule from @loreum/references
  expect(isActiveAt(model, rel("r7"), -20)).toBe(false); // Luke is born in 19 BBY
});
it("describes a character's life at the slider position", () => {
  expect(lifeLine(entity("anakin"), 0, fx.calendar)).toBe("Age 41 in 0 BBY");
  expect(lifeLine(entity("anakin"), 10, fx.calendar)).toBe(
    "Died at 45, in 4 ABY",
  );
  expect(lifeLine(entity("luke"), -18.5, fx.calendar)).toBe(
    "Under a year old in 18.5 BBY",
  );
  expect(lifeLine(entity("luke"), -30, fx.calendar)).toBeNull();
  expect(lifeLine(entity("tatooine"), 0, fx.calendar)).toBeNull();
});
it("describes an organization's age at the slider position", () => {
  expect(lifeLine(entity("rebels"), 0, fx.calendar)).toBe(
    "Founded 2 years earlier, in 0 BBY",
  );
  expect(lifeLine(entity("rebels"), 10, fx.calendar)).toBe(
    "Dissolved after 6 years, in 4 ABY",
  );
});
it("states the latest status at the slider position", () => {
  expect(statusLine(entity("anakin"), 10, fx.calendar)).toBe(
    "Deceased by 10 ABY",
  );
  expect(statusLine(entity("luke"), -30, fx.calendar)).toBe(
    "Not yet born in 30 BBY",
  );
  expect(statusLine(entity("anakin"), 0, fx.calendar)).toBeNull(); // only the status that started its existence
});
it("steps the slider by a round fraction of the range", () => {
  expect(sliderSteps({ start: -46, end: 4 })).toEqual({ small: 1, large: 5 });
  expect(sliderSteps({ start: 2040, end: 2046 })).toEqual({
    small: 0.1,
    large: 0.5,
  });
  expect(sliderSteps({ start: 0, end: 5000 })).toEqual({
    small: 100,
    large: 500,
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter web test -- lib/galaxy/model.test.ts lib/galaxy/time.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `model.ts` and `time.ts`**

`rowsOf` calls `sideRows` with each entity's outgoing relationships as `{ ...rel, targetEntity: byId.get(rel.targetEntityId) }` and incoming ones as `{ ...rel, sourceEntity: byId.get(rel.sourceEntityId) }`; `GalaxyEntity` satisfies `RelatedEntity`. `lifeLine` doesn't do age arithmetic. It calls `ageAtPosition(entity.life, kind, at, timelineMode(calendar))` from `@loreum/references`, where `kind` is `"character"` for CHARACTER, `"organization"` for ORGANIZATION, and null otherwise (locations, items, and custom types get no line, spec "Wording by kind"), and words the result with `ageText`. It upper-cases the first letter and adds the moment: `" in <slider year>"` for a living character, `", in <slider year>"` for an organization that hasn't ended, `", in <age.endDate>"` for an ended organization, and nothing for an ended character, whose `ageText` already names the date ("died at 45, in 4 ABY"). `statusLine` shows the latest status change at or before `at`, skipping the one at `life.start`, and falls back to "Not yet born", "Not yet founded", "Not yet built" (items), or "Not yet known" (locations) when the entity's `life.start` is after `at`, matching the prototype's copy. `sliderSteps.small` is the largest of 1, 2, or 5 × 10^k not above span / 40; `large` is 5 × `small`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter web test -- lib/galaxy/model.test.ts lib/galaxy/time.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/galaxy/test-fixtures.ts apps/web/lib/galaxy/model.ts apps/web/lib/galaxy/time.ts apps/web/lib/galaxy/model.test.ts apps/web/lib/galaxy/time.test.ts
git commit -F <message file>   # "Galaxy: model, viewer-side labels, and time rules"
```

---

### Task 5: Browsing, filters, and the large-world visible set

**Files:**

- Create: `apps/web/lib/galaxy/browse.ts`, `apps/web/lib/galaxy/depth.ts`
- Test: `apps/web/lib/galaxy/browse.test.ts`, `apps/web/lib/galaxy/depth.test.ts`

**Interfaces:**

- Consumes: `GalaxyModel`, `activeDegree` (Task 4).
- Produces:
  - `interface GalaxyFilters { query: string; types: EntityType[]; tags: string[]; connectedNow: boolean }` (empty `types` means all types); `EMPTY_FILTERS`
  - `type GalaxySort = "connections" | "name" | "first"`
  - `matchesFilters(model, entity, filters, at): boolean`; `filterCount(filters): number`; `filtersActive(filters): boolean`
  - `browseEntities(model, filters, sort, at): GalaxyEntity[]` ("connections" sorts by total relationships, `model.degree`, then by name)
  - `typeCounts(model): Record<EntityType, number>`; `allTags(model): string[]`
  - `GALAXY_SCENE_LIMIT = 500`, `GALAXY_DEFAULT_DEPTH: GalaxyDepth = 2`, `type GalaxyDepth = 1 | 2 | 3 | "all"`
  - `visibleEntityIds(model, { focusId: string | null; depth: GalaxyDepth; limit: number }): Set<string> | null` (null means "show everything")

- [ ] **Step 1: Write the failing tests**

```ts
it("finds an entity by an other name, ignoring case and accents", () => {
  expect(
    browseEntities(model, { ...EMPTY_FILTERS, query: "vader" }, "name", 0).map(
      (e) => e.id,
    ),
  ).toEqual(["anakin"]);
  expect(
    browseEntities(model, { ...EMPTY_FILTERS, query: "padme" }, "name", 0).map(
      (e) => e.id,
    ),
  ).toEqual(["padme"]);
});
it("narrows to the chosen types and any of the chosen tags", () => {
  const f = { ...EMPTY_FILTERS, types: ["CHARACTER"], tags: ["Rebel", "Sith"] };
  expect(browseEntities(model, f, "name", 0).map((e) => e.id)).toEqual([
    "anakin",
    "leia",
  ]);
});
it("keeps only entities with an active relationship when connected now is on", () => {
  const f = { ...EMPTY_FILTERS, connectedNow: true };
  expect(browseEntities(model, f, "name", -21).map((e) => e.id)).toEqual([
    "anakin",
    "padme",
  ]);
});
it("counts each active filter, one per tag", () => {
  expect(
    filterCount({
      query: "a",
      types: ["CHARACTER"],
      tags: ["Jedi", "Sith"],
      connectedNow: true,
    }),
  ).toBe(5);
  expect(filterCount(EMPTY_FILTERS)).toBe(0);
});
it("sorts by connections, then by name", () => {
  expect(
    browseEntities(model, EMPTY_FILTERS, "connections", 0).map((e) => e.id),
  ).toEqual(["anakin", "luke", "leia", "padme", "rebels", "tatooine"]);
});
it("sorts by first appearance with entities never on the timeline last", () => {
  expect(
    browseEntities(model, EMPTY_FILTERS, "first", 0).map((e) => e.id),
  ).toEqual(["padme", "anakin", "leia", "luke", "rebels", "tatooine"]);
});
```

```ts
// chain fixture: a-b, b-c, c-d, and e isolated; plus 3 extra leaves on b
it("shows everything while the world is within the limit", () => {
  expect(
    visibleEntityIds(chain, { focusId: null, depth: 2, limit: 500 }),
  ).toBeNull();
});
it("shows the most connected entities up to the limit when nothing is focused", () => {
  expect(
    visibleEntityIds(chain, { focusId: null, depth: 2, limit: 3 }),
  ).toEqual(new Set(["b", "c", "a"]));
});
it("shows the focused entity and everything within the chosen steps", () => {
  expect(visibleEntityIds(chain, { focusId: "a", depth: 2, limit: 3 })).toEqual(
    new Set(["a", "b", "c", "b1", "b2", "b3"]),
  );
  expect(
    visibleEntityIds(chain, { focusId: "a", depth: "all", limit: 3 }),
  ).toEqual(new Set(["a", "b", "c", "d", "b1", "b2", "b3"]));
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter web test -- lib/galaxy/browse.test.ts lib/galaxy/depth.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

Search normalizes with `normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()` on both sides. Ties in "most connected" break by name. The BFS uses all relationships regardless of the slider, so scrubbing doesn't reshuffle the scene. `"all"` with a focus is the connected component.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter web test -- lib/galaxy/browse.test.ts lib/galaxy/depth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/galaxy/browse.ts apps/web/lib/galaxy/depth.ts apps/web/lib/galaxy/browse.test.ts apps/web/lib/galaxy/depth.test.ts
git commit -F <message file>   # "Galaxy: search, filters, sort, and the large-world visible set"
```

---

### Task 6: Force layout, focus ring, and the layout cache

**Files:**

- Create: `apps/web/lib/galaxy/layout.ts`, `apps/web/lib/galaxy/layout.worker.ts`, `apps/web/components/galaxy/use-galaxy-layout.ts`
- Test: `apps/web/lib/galaxy/layout.test.ts`

**Interfaces:**

- Consumes: `GalaxyModel` (Task 4).
- Produces:
  - `type Vec3 = [number, number, number]`
  - `computeLayout(input: { ids: string[]; links: [string, string][] }, options: { seed: number; warmStart?: Map<string, Vec3> }): Map<string, Vec3>`
  - `layoutSignature(model): string`
  - `interface RingBasis { right: Vec3; up: Vec3; back: Vec3 }`
  - `type FocusArrangement = "sphere" | "disc"`; `FOCUS_RADIUS = { active: 120, inactive: 185 }`
  - `focusTargets(model, home: Map<string, Vec3>, focusId: string | null, at: number, basis: RingBasis, neighbors?: Map<string, FocusNeighbor> | null, arrangement?: FocusArrangement, discBasis?: RingBasis): Map<string, Vec3>`
  - `useGalaxyLayout(model, cacheKey: string): Map<string, Vec3> | null` (null while the worker runs)

- [ ] **Step 1: Write the failing tests**

```ts
it("lays out the same graph the same way for the same seed", () => {
  expect(computeLayout(input, { seed: 7 })).toEqual(
    computeLayout(input, { seed: 7 }),
  );
});
it("keeps connected entities closer together than unconnected ones", () => {
  const pos = computeLayout(input, { seed: 7 }); // input from the fixture's drawn relationships
  expect(dist(pos, "anakin", "luke")).toBeLessThan(
    dist(pos, "tatooine", "rebels"),
  );
});
it("places entities without relationships on an outer belt beyond every connected one", () => {
  const pos = computeLayout(
    { ids: [...input.ids, "loner"], links: input.links },
    { seed: 7 },
  );
  const maxLinked = Math.max(...input.ids.map((id) => radius(pos.get(id)!)));
  expect(radius(pos.get("loner")!)).toBeGreaterThan(maxLinked);
});
it("starts from cached positions so existing entities barely move when one is added", () => {
  const before = computeLayout(input, { seed: 7 });
  const after = computeLayout(
    { ids: [...input.ids, "new"], links: [...input.links, ["new", "luke"]] },
    { seed: 7, warmStart: before },
  );
  expect(dist2(before.get("anakin")!, after.get("anakin")!)).toBeLessThan(25);
});
it("places active connections on a nearer sphere than inactive ones around the focus", () => {
  const t = focusTargets(model, home, "luke", 3.5, IDENTITY_BASIS);
  expect(t.get("luke")).toEqual([0, 0, 0]);
  expect(radius(t.get("anakin")!)).toBeCloseTo(120, 5); // r1 and r5 active at 3.5
  expect(radius(t.get("tatooine")!)).toBeCloseTo(185, 5); // r7 ended at 0
  expect(radius(t.get("rebels")!)).toBeGreaterThan(400); // not connected to Luke
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter web test -- lib/galaxy/layout.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `computeLayout`**

`forceSimulation(nodes, 3)` from d3-force-3d with `randomSource` set to a seeded mulberry32 (the prototype's `rand`), `forceManyBody().strength(-60)`, `forceLink(links).distance(95)`, `forceCenter()`, `forceY().strength(0.2)` to flatten the disc as the prototype's `vel.y *= 0.8` does; `stop()` then `tick(300)`, or `tick(80)` when every id but the new ones has a warm start. Loners go on a belt at `maxLinkedRadius + 80`, angle `i / n · 2π`, y `-40 + sin(i · 2.3) · 14`. Tune the force constants by eye on the prototype's Star Wars data; the tests fix only the properties above.

- [ ] **Step 4: Implement `focusTargets`.** User decision 2026-12-07: the map is 3D, so connections go on two Fibonacci-lattice spheres around the focus (active at radius 120, inactive at 185), oriented by the basis captured when the focus is set. The `disc` arrangement places them on two rings in the plane facing the camera when the arrangement is switched on. Either way the layout stays fixed in world space and rotates with the camera; nothing re-faces the camera. Others are pushed out to `460 + 0.5 · distance` and back 200 along the basis, as the prototype's `targets()` does. Built in 6cacd36, 1aefc02, and b8c566c, which also added the occluder fade, focus framing from the radius and FOV (`focusFrameDistance`), and the least-occluded start direction (`leastOccludedDirection`) in `components/galaxy/scene/focus-view.ts`.

- [ ] **Step 5: Implement the worker and hook**

`layout.worker.ts` receives `{ ids, links, seed, warmStart }` and posts the result as plain arrays. `useGalaxyLayout` reads `localStorage["loreum:galaxy-layout:v1:" + cacheKey]` (`{ signature, positions }`), returns cached positions immediately when the signature matches, otherwise posts to `new Worker(new URL("../../lib/galaxy/layout.worker.ts", import.meta.url))` with the cache as warm start, and writes the result back. A storage error (quota, private mode) skips caching and is not shown. Check `node_modules/next/dist/docs/` for the worker syntax this Next version supports before writing it.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm --filter web test -- lib/galaxy/layout.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/lib/galaxy/layout.ts apps/web/lib/galaxy/layout.worker.ts apps/web/lib/galaxy/layout.test.ts apps/web/components/galaxy/use-galaxy-layout.ts
git commit -F <message file>   # "Galaxy: seeded 3D force layout in a worker, with a client cache"
```

---

### Task 7: Label ranking and collision placement

**Files:**

- Create: `apps/web/lib/galaxy/labels.ts`
- Test: `apps/web/lib/galaxy/labels.test.ts`

**Interfaces:**

- Consumes: `GalaxyModel`, `isActiveAt`, `pairKey` (Task 4); `sideLabel` from `@loreum/references` for each relationship's label from the focus's side.
- Produces:
  - `interface LabelBox { id: string; x: number; y: number; width: number; height: number }` (screen px, top-left)
  - `orderLabelCandidates(ids: string[], ctx: { focusId: string | null; connectionIds: Set<string>; hoverId: string | null; degree: Map<string, number> }): string[]`
  - `placeLabels(ordered: LabelBox[], viewport: { width: number; height: number }, placed?: LabelBox[]): LabelBox[]` (returns placed boxes, input order)
  - `placeEdgeLabel(pointAt: (t: number) => { x: number; y: number }, size: { width: number; height: number }, placed: LabelBox[], viewport): { x: number; y: number } | null`
  - `pairLabelText(model, focusId: string, otherId: string, at: number): string | null`
  - `EDGE_LABEL_STOPS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74]`

- [ ] **Step 1: Write the failing tests**

```ts
it("ranks the focus, then its connections, then the hovered entity, then the rest by connections", () => {
  const ctx = {
    focusId: "luke",
    connectionIds: new Set(["anakin", "leia", "tatooine"]),
    hoverId: "rebels",
    degree: model.degree,
  };
  expect(
    orderLabelCandidates(
      ["padme", "rebels", "tatooine", "leia", "anakin", "luke"],
      ctx,
    ),
  ).toEqual(["luke", "anakin", "leia", "tatooine", "rebels", "padme"]);
});
it("hides a label whose box overlaps one already placed, and labels outside the viewport", () => {
  const boxes = [
    box("a", 10, 10),
    box("b", 40, 12),
    box("c", 300, 10),
    box("d", 2000, 10),
  ]; // 100x16 boxes
  expect(
    placeLabels(boxes, { width: 1000, height: 800 }).map((b) => b.id),
  ).toEqual(["a", "c"]);
});
it("slides a relationship label along its line until it clears placed labels", () => {
  const line = (t: number) => ({ x: 100 + t * 400, y: 300 });
  const blocked = [box("mid", 300, 292, 40, 16)]; // covers the label at t = 0.5, not at t = 0.42
  expect(placeEdgeLabel(line, { width: 60, height: 14 }, blocked, vp)).toEqual({
    x: 268,
    y: 300,
  }); // t = 0.42
});
it("hides a relationship label that clears nothing along its line", () => {
  expect(
    placeEdgeLabel(line, size, [box("wall", 0, 280, 1000, 40)], vp),
  ).toBeNull();
});
it("joins the labels of every active relationship between a pair, from the focus's side", () => {
  expect(pairLabelText(model, "luke", "anakin", 3.5)).toBe(
    "Son of · Confronted",
  );
  expect(pairLabelText(model, "luke", "anakin", 0)).toBe("Son of");
  expect(pairLabelText(model, "luke", "padme", 0)).toBeNull();
});
```

- [ ] **Step 2: Run to verify failure**, `pnpm --filter web test -- lib/galaxy/labels.test.ts`, expect module not found.

- [ ] **Step 3: Implement.** Placement is greedy in the given order, O(n²) in placed boxes, which is fine for the few hundred labels the visible set allows. Pair text joins with " · " in relationship order.

- [ ] **Step 4: Run to verify pass**, same command, expect PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/galaxy/labels.ts apps/web/lib/galaxy/labels.test.ts
git commit -F <message file>   # "Galaxy: ranked label placement without overlaps"
```

---

### Task 8: Galaxy state, keyboard mapping, and URL state

**Files:**

- Create: `apps/web/lib/galaxy/state.ts`, `apps/web/lib/galaxy/url-state.ts`
- Test: `apps/web/lib/galaxy/state.test.ts`, `apps/web/lib/galaxy/url-state.test.ts`

**Interfaces:**

- Consumes: `GalaxyModel`, `sliderSteps` (Task 4); `GalaxyFilters`, `GalaxySort`, `GalaxyDepth` (Task 5).
- Produces:
  - `interface GalaxyState { focusId: string | null; history: string[]; hoverId: string | null; locateId: string | null; year: number; playing: boolean; filters: GalaxyFilters; sort: GalaxySort; depth: GalaxyDepth; panels: { browser: boolean; detail: boolean }; cinema: boolean; legend: boolean; connect: { sourceId: string } | null; pendingConnection: { sourceId: string; targetId: string } | null; sheet: { which: "browse" | "details"; snap: "part" | "full" } | null }`
  - `type GalaxyAction` = `{ type: "pick"; id: string | null }` | `focus` `{ id; push?: boolean }` | `back` | `crumb` `{ index }` | `hover` | `locate` | `setYear` `{ year }` | `step` `{ direction: -1 | 1; large: boolean }` | `togglePlay` | `tick` `{ seconds }` | `setFilters` `{ filters }` | `clearFilters` | `setSort` | `setDepth` | `togglePanel` `{ panel }` | `toggleCinema` | `toggleLegend` | `startConnect` | `cancelConnect` | `connectionHandled` | `openSheet` `{ which; snap }` | `closeSheet` | `escape` | `reconcile` `{ model }`
  - `initialGalaxyState(model, url: { focusId: string | null; year: number | null }, options: { mobile: boolean }): GalaxyState`
  - `galaxyReducer(model: GalaxyModel, reducedMotion: boolean): (state, action) => GalaxyState`
  - `keyToAction(key: { key: string; shiftKey: boolean; inTextField: boolean; onButton: boolean }, ctx: { editable: boolean; focusId: string | null }): GalaxyAction | "focus-search" | null`
  - `readGalaxyUrl(params: URLSearchParams, model): { focusId: string | null; year: number | null; view: "map" | "list" }`
  - `writeGalaxyUrl(params: URLSearchParams, state: { focusSlug: string | null; year: number; view: "map" | "list" }, steps): string` (query string, other params kept)
  - `PLAY_SECONDS = 20` (the whole range plays in 20 s)

- [ ] **Step 1: Write the failing tests**

```ts
it("pushes the previous focus onto the history and goes back to it", () => {
  let s = reduce(initial, { type: "focus", id: "luke" }, { type: "focus", id: "anakin" });
  expect(s.history).toEqual(["luke"]);
  s = reduce(s, { type: "back" });
  expect([s.focusId, s.history]).toEqual(["luke", []]);
});
it("proposes a connection instead of refocusing when an entity is picked in connect mode", () => {
  const s = reduce(initial, { type: "focus", id: "luke" }, { type: "startConnect" }, { type: "pick", id: "rebels" });
  expect([s.focusId, s.connect, s.pendingConnection]).toEqual(["luke", null, { sourceId: "luke", targetId: "rebels" }]);
});
it("stays in connect mode when the source itself is picked", ...);
it("cancels connect mode on a second Connect press", () => {
  const s = reduce(initial, { type: "focus", id: "luke" }, { type: "startConnect" }, { type: "startConnect" });
  expect([s.focusId, s.connect, s.pendingConnection]).toEqual(["luke", null, null]);
}); // spec: "Esc or a second press cancels"
it("lets Escape cancel connect mode, then cinema, then focus, in that order", () => {
  let s = reduce(initial, { type: "focus", id: "luke" }, { type: "toggleCinema" }, { type: "startConnect" });
  s = reduce(s, { type: "escape" }); expect([s.connect, s.cinema, s.focusId]).toEqual([null, true, "luke"]);
  s = reduce(s, { type: "escape" }); expect([s.cinema, s.focusId]).toEqual([false, "luke"]);
  s = reduce(s, { type: "escape" }); expect(s.focusId).toBeNull();
});
it("clamps stepping to the range and uses the large step with Shift", () => {
  const s = reduce({ ...initial, year: 2 }, { type: "step", direction: 1, large: true });
  expect(s.year).toBe(4);
});
it("stops playing at the end of the range", () => {
  const s = reduce({ ...initial, year: 3, playing: true }, { type: "tick", seconds: 5 });
  expect([s.year, s.playing]).toEqual([4, false]);
});
it("plays in whole steps without easing when reduced motion is on", () => {
  // reducer built with reducedMotion true; tick of 0.3 s advances 0; tick reaching a 0.5 s beat advances one small step
});
it("does nothing on time actions in a world with no timeline", () => {
  const empty = buildGalaxyModel(galaxyFixture({ range: null, events: [], eras: [] }));
  const s = reduceWith(empty, initialGalaxyState(empty, { focusId: null, year: null }, { mobile: false }),
    { type: "step", direction: 1, large: false }, { type: "togglePlay" });
  expect([s.year, s.playing]).toEqual([0, false]);
});
it("clears a focus, connect source, and history entries that no longer exist after a reload", () => {
  const s0 = reduce(initial, { type: "focus", id: "tatooine" }, { type: "focus", id: "luke" }, { type: "startConnect" });
  const reloaded = buildGalaxyModel(galaxyFixture({ entities: fx.entities.filter((e) => e.id !== "luke" && e.id !== "tatooine") }));
  const s = galaxyReducer(reloaded, false)({ ...s0, year: -5 }, { type: "reconcile", model: reloaded });
  expect([s.focusId, s.history, s.connect, s.year]).toEqual([null, [], null, -5]);
});
```

```ts
it("maps the documented keys", () => {
  const k = (key: string, extra = {}) => keyToAction({ key, shiftKey: false, inTextField: false, onButton: false, ...extra }, { editable: true, focusId: "luke" });
  expect([k("/"), k("Escape"), k("ArrowLeft"), k("ArrowRight", { shiftKey: true }), k(" "), k("f"), k("Backspace"), k("c")]).toEqual([
    "focus-search", { type: "escape" }, { type: "step", direction: -1, large: false },
    { type: "step", direction: 1, large: true }, { type: "togglePlay" }, { type: "toggleCinema" },
    { type: "back" }, { type: "startConnect" },
  ]);
});
it("ignores keys typed into a text field except Escape", ...);
it("ignores C on the wiki and when nothing is focused", ...);
it("leaves Space to a focused button", ...);
```

```ts
it("reads focus by slug and a year inside the range", () => {
  expect(
    readGalaxyUrl(new URLSearchParams("focus=luke&year=-19"), model),
  ).toEqual({ focusId: "luke", year: -19, view: "map" });
});
it("ignores an unknown focus and a year that is not a number, and clamps one outside the range", () => {
  expect(
    readGalaxyUrl(new URLSearchParams("focus=han-solo&year=abc"), model),
  ).toEqual({ focusId: null, year: null, view: "map" });
  expect(readGalaxyUrl(new URLSearchParams("year=900"), model).year).toBe(4);
});
it("writes focus and a rounded year and keeps other parameters", () => {
  expect(
    writeGalaxyUrl(
      new URLSearchParams("tab=x"),
      { focusSlug: "luke", year: -19.04, view: "map" },
      { small: 1, large: 5 },
    ),
  ).toBe("tab=x&focus=luke&year=-19");
  expect(
    writeGalaxyUrl(
      new URLSearchParams(),
      { focusSlug: null, year: 0, view: "list" },
      { small: 1, large: 5 },
    ),
  ).toBe("year=0&view=list");
});
```

The default year with no `?year` is the end of the range, so every entity that ever existed is placed; 0 when the range is null.

- [ ] **Step 2: Run to verify failure**, `pnpm --filter web test -- lib/galaxy/state.test.ts lib/galaxy/url-state.test.ts`.

- [ ] **Step 3: Implement.** `startConnect` while connect mode is on cancels it, so the `C` key and the Connect button both toggle. The focus history keeps at most 12 entries without duplicates (the prototype's rule). `pick(null)` clears focus outside connect mode and closes the browse sheet on mobile. `locate` sets `locateId`; the view clears it after 3 s. Year rounding in the URL uses the small step's decimals.

- [ ] **Step 4: Run to verify pass.**

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/galaxy/state.ts apps/web/lib/galaxy/url-state.ts apps/web/lib/galaxy/state.test.ts apps/web/lib/galaxy/url-state.test.ts
git commit -F <message file>   # "Galaxy: state, keyboard, and URL rules"
```

---

### Task 9: Node shapes and colors from the scene theme, WebGL detection, and initials

**Files:**

- Create: `apps/web/lib/galaxy/scene-style.ts`, `apps/web/lib/galaxy/webgl.ts`
- Test: `apps/web/lib/galaxy/scene-style.test.ts`

**Interfaces:**

- Consumes (themes plan, `apps/web/lib/themes/scene.ts`): `SceneTheme` and `sceneTheme(theme, mode)`. Every scene color, fog, edge style, bloom strength, backdrop extra, label halo, label weight, and node artwork set comes from `SceneTheme`. This task adds only what `SceneTheme` leaves to the consumer: which shape each type gets under a `nodeArtwork` set, and which color each node gets.
- Produces:
  - `type NodeShape = "circle" | "hex" | "square" | "diamond" | "seal" | "star" | "shield"`
  - `nodeShape(artwork: SceneTheme["nodeArtwork"], type: EntityType): NodeShape`: `standard` gives circle / hex / square / diamond for CHARACTER / LOCATION / ORGANIZATION / ITEM, and `heraldic` gives seal / star / shield / diamond (prototype `SHAPE` and `FANTASY_SHAPE`, galaxy-v5.html lines 613 and 643)
  - `nodeColor(scene: SceneTheme, entity: Pick<GalaxyEntity, "type" | "itemType">): string`: `entity.itemType?.color` when the entity has a custom type with a chosen color, otherwise `scene.typeColors[entity.type]`
  - `initialOf(name: string): string`
  - `detectWebGL(): boolean` (in `webgl.ts`)

**Call: scene colors.** The scene uses the theme's `typeColors` for the four built-in kinds, so a world's map matches its theme. A built-in type's appearance color, which an owner can set in the workspace, doesn't change the scene; it still applies to icons elsewhere. A custom type keeps its owner-chosen color in every theme, because the theme has no color for it and the owner picked that color to tell the type apart. A custom type with no chosen color uses the theme's ITEM color.

- [ ] **Step 1: Write the failing tests**

```ts
it("draws each type in its standard shape, and heraldic shapes for the heraldic artwork", () => {
  const types = ["CHARACTER", "LOCATION", "ORGANIZATION", "ITEM"] as const;
  expect(types.map((t) => nodeShape("standard", t))).toEqual([
    "circle",
    "hex",
    "square",
    "diamond",
  ]);
  expect(types.map((t) => nodeShape("heraldic", t))).toEqual([
    "seal",
    "star",
    "shield",
    "diamond",
  ]);
});
it("colors built-in types from the theme and custom types with their own color", () => {
  const scene = sceneTheme("console", "dark");
  expect([
    nodeColor(scene, { type: "CHARACTER", itemType: null }),
    nodeColor(scene, {
      type: "ITEM",
      itemType: { slug: "starship", name: "Starship", color: "#3366ff" },
    }),
    nodeColor(scene, {
      type: "ITEM",
      itemType: { slug: "relic", name: "Relic", color: null },
    }),
  ]).toEqual(["#59f0c8", "#3366ff", "#ff6f86"]);
});
it("uses the first letter after a leading article, and whole graphemes", () => {
  expect(
    ["The Force", "Padmé", "フォルトゥナ", "👑 Crown", "luke"].map(initialOf),
  ).toEqual(["F", "P", "フ", "👑", "L"]);
});
```

The expected colors are Console's `typeColors.CHARACTER` and `typeColors.ITEM` in `apps/web/lib/themes/scene.ts`, written out.

- [ ] **Step 2: Run to verify failure**, `pnpm --filter web test -- lib/galaxy/scene-style.test.ts`.

- [ ] **Step 3: Implement.** `initialOf` strips a leading "The " only (the prototype's "Count", "Emperor", and "Darth" were Star Wars specific) and takes the first grapheme with `Intl.Segmenter`, upper-cased. `detectWebGL` tries `webgl2` then `webgl` on a detached canvas and returns false on an exception. Three.js takes `#rrggbb` strings directly, so `SceneTheme` colors need no conversion.

- [ ] **Step 4: Run to verify pass.**

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/galaxy/scene-style.ts apps/web/lib/galaxy/webgl.ts apps/web/lib/galaxy/scene-style.test.ts
git commit -F <message file>   # "Galaxy: node shapes and colors from the scene theme"
```

---

### Task 10: The R3F scene: nodes, edges, camera, picking, and context loss

**Files:**

- Create: `apps/web/components/galaxy/scene/galaxy-scene.tsx`, `node-sprites.tsx`, `edge-lines.tsx`, `camera-rig.tsx`, `node-art.ts`

**Interfaces:**

- Consumes: Tasks 4 to 9.
- Produces the scene contract the shell renders:

```ts
export interface GalaxySceneProps {
  model: GalaxyModel;
  home: Map<string, Vec3>;
  visibleIds: Set<string> | null;
  focusId: string | null;
  hoverId: string | null;
  locateId: string | null;
  year: number;
  matchIds: Set<string> | null; // null when no filter is active
  scene: SceneTheme; // sceneTheme(theme, mode) from useProjectTheme()
  displayFont: string; // loaded display font family, from GalaxyView's state (Task 12)
  freeRect: () => { left: number; top: number; right: number; bottom: number }; // container px
  reducedMotion: boolean;
  onPick: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onContextLost: () => void; // called once when the context can't be restored
}
export function GalaxyScene(props: GalaxySceneProps): JSX.Element;
```

This task has no jsdom tests: WebGL does not run there, and the logic the scene uses is tested in Tasks 4 to 9. Verification is in the browser.

- [ ] **Step 1: Build `GalaxyScene`**

`<Canvas dpr={[1, 2]} gl={{ antialias: true, alpha: true }} camera={{ fov: 50, near: 1, far: 6000, position: [0, 90, 560] }}>` with `FogExp2(scene.fog.color, scene.fog.density)`. The clear color is `scene.background`; when it is null (Fantasy), the canvas stays transparent so the page's parchment shows. In `onCreated`, listen for `webglcontextlost` (call `preventDefault`) and `webglcontextrestored`; if not restored within 5 s, call `onContextLost`. Wrap the Canvas in an error boundary that also calls `onContextLost`, so a failed context creation shows the list.

- [ ] **Step 2: Port node drawing to `node-art.ts`**

`drawNode(scene: SceneTheme, font: { family: string; weight: number }, node: { name: string; shape: NodeShape; color: string }, image: HTMLImageElement | null, crop: ImageCrop | null, size = 160): HTMLCanvasElement`, `drawRing(scene: SceneTheme): HTMLCanvasElement`, `greyscale(canvas)`, ported from galaxy-v5.html lines 647 to 745. `node-art.ts` draws on 2D canvases only and imports nothing from `three`, because the legend (Task 15) imports it outside the lazy scene chunk. Card and ink come from `scene.node`, the shape from `nodeShape(scene.nodeArtwork, type)`, the color from `nodeColor(scene, entity)` (Task 9), and the initial's font from `displayFont` at `scene.labelWeight`. Portraits load from `sizedImageUrl(url, 160)` (`@/lib/images`) with `crossOrigin = "use-credentials"` when `isUploadedImageUrl(url)` and `"anonymous"` otherwise, square-cropped at the entity's `imageCrop` (object-position percentages, `CENTERED` from `@/lib/image-crop` when null, the same rule `cropStyle` applies to `<img>`); a load or CORS failure draws the initial.

- [ ] **Step 3: Build `NodeSprites`**

One `THREE.Sprite` per visible entity. Textures are created when an entity enters the visible set and disposed when it leaves; the greyscale texture is created on first death. Per frame, ease position toward `focusTargets`, and opacity and scale by the prototype's rules (lines 1257 to 1272): alive at the year, neighbor weighting when focused, filter fading (`matchIds`), hover emphasis. With `reducedMotion`, set targets directly.

- [ ] **Step 4: Build `EdgeLines`**

Two layers. Background relationships are one `THREE.LineSegments` with a 4-component color attribute (alpha per vertex) and 12 segments per quadratic curve (the prototype's `bez`), rewritten each frame into one buffer, colored `scene.edge.color` at `scene.edge.baseOpacity` and width `scene.edge.width`, with `AdditiveBlending` when `scene.edge.blending` is `"additive"`. When `scene.edge.mixTypeColors` is true (Flat), a background edge's color is its two ends' node colors mixed half and half, then mixed 55% toward `scene.edge.color` (prototype line 1294). The focused entity's connections and the hovered entity's connections are drei `<Line>` (Line2) with width `scene.edge.focusWidth`, color `scene.signal`. One line per pair (`model.pairs`), active if any relationship in the pair is active. Opacity eases as in the prototype (lines 1280 to 1286), instantly with `reducedMotion`.

- [ ] **Step 5: Build `CameraRig`**

drei `<OrbitControls enableDamping dampingFactor={0.07} minDistance={80} maxDistance={1600} />`, auto-rotate when nothing is focused and motion is allowed. Focus changes fly the camera over about 0.9 s with cubic ease-out (prototype lines 1042 to 1057 and `frameDistance`); with `reducedMotion` they cut. Each frame, `camera.setViewOffset` centers the view in `freeRect()` (prototype `updateViewOffset`). Pointer up within 6 px of pointer down picks via raycast against visible sprites and calls `onPick`; mouse move calls `onHover`. Touch: one finger orbits, pinch zooms (OrbitControls defaults).

- [ ] **Step 6: Verify in the browser**

Temporarily render `GalaxyScene` from a scratch page at `apps/web/app/dev-galaxy/page.tsx` fed with `galaxyFixture()`; run `pnpm --filter web dev`; check that nodes and edges draw, clicking focuses and flies, hover highlights, and that DevTools "Rendering > Emulate CSS prefers-reduced-motion" turns flights into cuts. Delete the scratch page before committing. Run `pnpm --filter web lint && pnpm --filter web check-types`; expect no errors.

- [ ] **Step 7: Commit**

```bash
git add apps/web/components/galaxy/scene
git commit -F <message file>   # "Galaxy: R3F scene with nodes, edges, camera, and picking"
```

---

### Task 11: Scene look per theme: backdrop, bloom, and the label layer

**Files:**

- Create: `apps/web/components/galaxy/scene/backdrop.tsx`, `bloom-pass.tsx`, `label-layer.tsx`
- Modify: `apps/web/components/galaxy/scene/galaxy-scene.tsx`, `apps/web/app/themes.css` (the Flat label touch, in the "Theme touches" section), `apps/web/app/theme-touches.test.ts` (a case for it)

**Interfaces:**

- Consumes: `SceneTheme.extras`, `.bloom`, `.labelHalo`, `.labelWeight` (themes plan); `orderLabelCandidates`, `placeLabels`, `placeEdgeLabel`, `pairLabelText` (Task 7).
- Produces: `GalaxyScene` with backdrops, bloom, and labels; no new props.

- [ ] **Step 1: Backdrop.** Port the prototype's extras (lines 795 to 829) as components keyed by `SceneExtraKind`, one per entry in `scene.extras`, seeded, drawn with each extra's own `color`, `minorColor`, and `opacity`. The Console sweep stops rotating under reduced motion.

- [ ] **Step 2: Bloom.** `BloomPass` builds `EffectComposer` + `RenderPass` + `UnrealBloomPass(strength = scene.bloom, radius 0.6, threshold 0.1)` + `OutputPass` from `three/examples/jsm/postprocessing/*` and renders in `useFrame(..., 1)`; it is mounted only when `scene.bloom > 0`. drei `<PerformanceMonitor onDecline={() => setBloomAllowed(false)}>` turns it off for the rest of the visit when the frame rate stays low. Fog density scales with zoom as the prototype does (line 1302).

- [ ] **Step 3: Labels.** `LabelLayer` is an absolutely positioned DOM overlay over the canvas (pointer-events none), styled with the Tailwind `font-sans` (entity labels) and `font-display` (the focused entity) classes, and a `text-shadow` halo in `scene.labelHalo` passed as a `--galaxy-label-halo` inline custom property. Each label carries `data-slot="galaxy-label"`. The Flat theme's pill labels (prototype line 313: the halo as a background, no shadow) are a theme touch in `themes.css`'s "Theme touches" section under `[data-project-theme="flat"] [data-slot="galaxy-label"]` with the section's nearest-theme guard, so the component doesn't branch on the theme. Add a `theme-touches.test.ts` case: a galaxy label on a Flat page gets the pill, and one inside a Loreum preview nested in a Flat page doesn't. Each frame it projects positions and writes `transform` on placed labels only. It reruns placement (rank, measure with cached `offsetWidth` per text and class, `placeLabels`, then `placeEdgeLabel` for each of the focused entity's pairs with `pairLabelText`) when the focus, hover, year (rounded to the small step), or visible set changes, and on OrbitControls `change`, throttled to once per 150 ms plus once at `end`. Relationship labels show only for the focused entity.

- [ ] **Step 4: Verify in the browser** on the scratch page from Task 10 under each of the four themes and their modes (apply them with the theme runtime, `window.__loreumTheme.applyProjectTheme(theme, null)`, and switch Loreum and Flat modes with `window.__loreumTheme.setUserMode(mode)`): backdrops match the prototype, bloom appears only in Loreum dark and Console, labels never overlap with Luke focused, and orbiting doesn't flicker labels. Delete the scratch page; run lint and type checks.

- [ ] **Step 5: Commit**

```bash
git add apps/web/components/galaxy/scene apps/web/app/themes.css apps/web/app/theme-touches.test.ts
git commit -F <message file>   # "Galaxy: theme backdrops, bloom with a frame-rate cutoff, and placed labels"
```

---

### Task 12: GalaxyView shell, lazy scene, fallback, URL and keyboard wiring

**Files:**

- Create: `apps/web/components/galaxy/galaxy-view.tsx`, `galaxy-top-bar.tsx`, `galaxy-fallback-note.tsx`
- Modify: `apps/web/components/wiki/wiki-shell.tsx` (its `/` shortcut skips events the galaxy already handled; see Step 3)
- Test: `apps/web/components/galaxy/galaxy-view.test.tsx`, `apps/web/components/wiki/wiki-shell.test.tsx` (new)

**Interfaces:**

- Consumes: Tasks 4 to 11.
- Produces:

```ts
export interface GalaxyViewProps {
  payload: GalaxyPayload;
  cacheKey: string; // project slug
  entityHref: (entity: GalaxyEntity) => string;
  list: React.ReactNode; // the page's relationships list
  editing?: {
    // workspace only
    onAdd: (sourceSlug: string, targetSlug?: string) => void;
    onEdit: (relationshipId: string) => void;
    onDelete: (relationshipId: string) => void;
  };
  toolbar?: React.ReactNode; // page actions shown in the top bar
}
export function GalaxyView(props: GalaxyViewProps): JSX.Element;
```

`GalaxyView` loads the scene with `next/dynamic(() => import("./scene/galaxy-scene").then((m) => m.GalaxyScene), { ssr: false })`, owns the reducer, mirrors focus to the URL with `window.history.pushState` and the year with `replaceState` (debounced 300 ms) so the wiki's server page isn't refetched, follows `popstate`, takes `{ theme, mode }` from `useProjectTheme()` and passes `sceneTheme(theme, mode)` to the scene, and dispatches `reconcile` when `payload` changes. The top bar also carries the arrangement control (user decision 2026-12-07): a shadcn toggle group labeled Sphere and Disc that dispatches `setArrangement`, shown while an entity is focused, and a Face view button that dispatches `faceView`, enabled only in the disc arrangement. The arrangement goes to the URL as `arr=disc` through `url-state.ts` with the rest of the state. The container is `relative h-full overflow-hidden`; panels are absolutely positioned inside it, and `freeRect` is measured from the container and panel rects.

The wiki renders `GalaxyView` on the server, so nothing browser-only runs during render. The part that owns the reducer renders only after mount, so its `useReducer` lazy initializer can call `initialGalaxyState(model, readGalaxyUrl(new URLSearchParams(window.location.search), model), { mobile })` in the browser; an effect sets `webgl` state from `detectWebGL()`. The display font is state too: an effect keyed on `theme` and `mode` reads `readThemeFont("display")`, awaits `document.fonts.load(\`${scene.labelWeight} 64px ${family}\`)`(fonts use`preload: false`, so canvas text drawn earlier would use a fallback face), and then stores the family unless the effect was cleaned up. Until the URL, WebGL check, and font are known, the view renders its panels and a loading state in place of the scene; the scene and the legend's node icons (Task 15) mount only with a loaded `displayFont`.

- [ ] **Step 1: Write the failing tests**

Mock the scene module with a stub that renders `data-focus` and calls `onPick` from a button, and mock `@/lib/galaxy/webgl`. jsdom has no `document.fonts`, so the test setup stubs `document.fonts.load` with a resolved promise, and the theme's CSS variables aren't set, so `readThemeFont` returns an empty string there.

```ts
it("shows the list with a note when the device can't draw 3D graphics", () => {
  detectWebGL.mockReturnValue(false);
  render(<GalaxyView {...props} list={<p>The list</p>} />);
  expect(screen.getByText("The list")).toBeInTheDocument();
  expect(screen.getByRole("note")).toHaveTextContent("The relationship map needs 3D graphics, which this device doesn't support.");
  expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
});
it("falls back to the list when the scene reports a lost context", async () => { ... onContextLost() ... same expectations });
it("opens on the entity and year named in the address", async () => {
  window.history.replaceState(null, "", "/x?focus=luke&year=-19");
  render(<GalaxyView {...props} />);
  expect(await screen.findByTestId("galaxy-scene")).toHaveAttribute("data-focus", "luke");
  expect(screen.getByRole("slider", { name: "Story year" })).toHaveAttribute("aria-valuenow", "-19");
});
it("adds the focus to the address so Back returns to the previous view", async () => {
  ... pick "anakin" ... expect(window.location.search).toBe("?focus=anakin&year=4");
});
it("hides both panels and the top bar in cinema mode and keeps the timeline", ...);
it("clears the focus when the focused entity disappears from a new payload", ...);
```

- [ ] **Step 2: Run to verify failure**, `pnpm --filter web test -- components/galaxy/galaxy-view.test.tsx`.

- [ ] **Step 3: Implement** `GalaxyView`, `GalaxyTopBar` (reset view, legend toggle, cinema, panel tabs when collapsed, and `toolbar`; all `Button` from `@loreum/ui/button` with `aria-label`s), and `GalaxyFallbackNote` (`role="note"`). Keyboard: one `keydown` listener on `window` in the capture phase while the view is mounted, through `keyToAction`; it calls `preventDefault()` on every key it handles. `"focus-search"` focuses the browser's search input (opening the browse drawer on mobile). On the wiki, `WikiShell` (`apps/web/components/wiki/wiki-shell.tsx`) already opens the wiki search on `/` from a bubble-phase `window` listener; modify it to skip events whose `defaultPrevented` is true, so `/` on the map focuses the galaxy's search and `/` elsewhere on the wiki keeps opening the wiki search (Cmd or Ctrl+K still opens the wiki search on the map). Add a `GalaxyView` test that `/` focuses the galaxy search, and a `WikiShell` test that a `/` whose default was prevented doesn't open the wiki search.

- [ ] **Step 4: Run to verify pass.**

- [ ] **Step 5: Commit**

```bash
git add apps/web/components/galaxy/galaxy-view.tsx apps/web/components/galaxy/galaxy-top-bar.tsx apps/web/components/galaxy/galaxy-fallback-note.tsx apps/web/components/galaxy/galaxy-view.test.tsx apps/web/components/wiki/wiki-shell.tsx apps/web/components/wiki/wiki-shell.test.tsx
git commit -F <message file>   # "Galaxy: view shell with lazy scene, list fallback, and URL state"
```

---

### Task 13: Entity browser panel and depth control

**Files:**

- Create: `packages/ui/src/toggle.tsx`, `packages/ui/src/toggle-group.tsx`, `packages/ui/src/slider.tsx` (`packages/ui/src/switch.tsx` already exists from the model plan; don't regenerate it)
- Create: `apps/web/components/galaxy/entity-browser.tsx`, `apps/web/components/galaxy/depth-control.tsx`
- Modify: `apps/web/components/galaxy/galaxy-view.tsx`
- Test: `apps/web/components/galaxy/entity-browser.test.tsx`

**Interfaces:**

- Consumes: `browseEntities`, `filterCount`, `typeCounts`, `allTags`, `activeDegree`, `GALAXY_SCENE_LIMIT` (Tasks 4, 5); reducer actions (Task 8); existing `Switch`, `Collapsible`, `Input`, `Button` from `packages/ui`.
- Produces: `EntityBrowser({ model, state, dispatch, entityHref, searchRef, compact }: ...)` (`compact` collapses filters behind a "Filters" button with a count, for the mobile drawer); `DepthControl({ value, onChange })`, rendered only when `model.payload.entities.length > GALAXY_SCENE_LIMIT`; `Slider` (Task 15's timeline reuses it).

- [ ] **Step 1: Add the primitives**

Run: `pnpm dlx shadcn@latest add toggle toggle-group slider --cwd packages/ui` (style `base-nova`). Expected: three new files importing from `@base-ui/react/*`, no change to `switch.tsx` or any other existing file, and no new package in `packages/ui/package.json`. If the CLI changes an existing file or adds a dependency, revert that and write the wrappers by hand in the style of `packages/ui/src/switch.tsx`.

- [ ] **Step 2: Write the failing tests**

```ts
it("lists every entity with its active and total relationship counts", () => {
  render(<EntityBrowser {...at(0)} />);
  expect(cards()).toEqual([
    "Anakin Skywalker Character 2/4", "Luke Skywalker Character 3/4", "Leia Organa Character 3/3",
    "Padmé Amidala Character 0/1", "Rebel Alliance Organization 1/1", "Tatooine Location 1/1",
  ]);
});
it("shows Clear filters with the number of active filters and clears them", async () => {
  await user.type(search(), "sky"); await user.click(chip("Characters"));
  await user.click(screen.getByRole("button", { name: "Clear filters (2)" }));
  expect(dispatch).toHaveBeenLastCalledWith({ type: "clearFilters" });
});
it("picks an entity when its card is clicked and highlights it on hover", ...); // dispatches { type: "pick", id }, so connect mode takes the card as its target
it("locates an entity without focusing it", ...);   // locate button dispatches { type: "locate", id }
it("links each card to the entity's page", ...);    // href from entityHref
it("keeps filters behind a Filters button with a count in the compact layout", ...);
it("shows the Steps from focus slider only in worlds above the scene limit", ...); // 501 generated entities: slider with stops 1, 2, 3, All (aria-valuetext "All" at the last stop); 500 shows none
```

(`cards()` reads each card's accessible text; the counts come from the fixture at year 0: Anakin r1, r2 active, r5 later, r6 ended; Luke r1, r3 active, r7 active through 0, r5 later.)

- [ ] **Step 3: Run to verify failure**, `pnpm --filter web test -- components/galaxy/entity-browser.test.tsx`.

- [ ] **Step 4: Implement.** Search is `Input` with a `/` hint; type chips are `ToggleGroup` multiple with the type counts; tags in a `Collapsible`; "Connected now" is `Switch`; sort is a `ToggleGroup` single (Connections, Name, First appearance); depth is a `Slider` with four stops (1, 2, 3, All) labelled "Steps from focus", as the spec's "a slider for how many steps out" requires. Clicking a card dispatches `pick`, the same action as a scene click, so connect mode works from the browser panel (spec: "in the scene or the browser panel"). Card hit areas are at least 44 px tall on mobile. Filtered-out entities fade in the scene through `matchIds`.

- [ ] **Step 5: Run to verify pass.**

- [ ] **Step 6: Commit**

```bash
git add packages/ui/src/toggle.tsx packages/ui/src/toggle-group.tsx packages/ui/src/slider.tsx apps/web/components/galaxy/entity-browser.tsx apps/web/components/galaxy/depth-control.tsx apps/web/components/galaxy/galaxy-view.tsx apps/web/components/galaxy/entity-browser.test.tsx
git commit -F <message file>   # "Galaxy: entity browser with search, filters, sort, and depth"
```

---

### Task 14: Detail card

**Files:**

- Create: `apps/web/components/galaxy/detail-card.tsx`
- Modify: `apps/web/components/galaxy/galaxy-view.tsx`
- Test: `apps/web/components/galaxy/detail-card.test.tsx`

**Interfaces:**

- Consumes: `model.rowsOf`, `model.relationshipById`, `connectionState`, `statusLine`, `lifeLine`, `eventsAt` (Task 4); `namePeriod` from `@/lib/entity-names` and `ageText` from `@loreum/references` (model plan); `editing` callbacks (Task 12).
- Produces: `DetailCard({ model, state, dispatch, entityHref, editing? })`.

- [ ] **Step 1: Write the failing tests**

```ts
it("shows the focused entity's header with other names, status, age, and page link", () => {
  render(<DetailCard {...focused("anakin", 10)} />);
  expect(header()).toEqual({
    name: "Anakin Skywalker", type: "Character", otherNames: "Also known as Darth Vader",
    status: "Deceased by 10 ABY", age: "Died at 45, in 4 ABY",
  });
  expect(screen.getByRole("link", { name: "Open page" })).toHaveAttribute("href", "/e/anakin");
});
it("shows gender and pronouns next to the name when they are set", ...);
it("groups connections by the label on the focused entity's side, with period, age, and state", () => {
  render(<DetailCard {...focused("luke", 0)} />);
  expect(connectionGroups()).toEqual([
    { label: "Raised on", rows: ["Tatooine · until 0 BBY"] },
    { label: "Son of", rows: ["Anakin Skywalker · from Birth of the twins · under a year old"] },
    { label: "Twin of", rows: ["Leia Organa · from Birth of the twins"] },
    { label: "Confronted", rows: ["Anakin Skywalker · from 3 ABY to 4 ABY · Later"] },
  ]);
});
it("refocuses on a connection when it is clicked", ...);
it("moves the slider to an event in On the timeline", ...);   // dispatch { type: "setYear", year: -19 }
it("shows the world overview and the most connected entities with nothing focused", ...);
it("offers Add relationship, Connect, and per-connection Edit and Delete only when editing is allowed", ...);
it("shows the breadcrumb of the focus history and goes back", ...);
```

Rows are the focused entity's `model.rowsOf` entries, so the label, one-way flag, and age come from the model plan's `sideRows`; the period is `namePeriod(row)` (left out when null) and the age is `ageText(row.age)` (left out when null). Groups are keyed by `row.label`. Groups with an active connection come first, then by label, as the prototype orders them. A `oneWay` row (the focus is the target of a relationship with no target label) reads as `sentenceParts` writes it, with the other entity's name before the label. The state uses `connectionState(model, model.relationshipById.get(row.id)!, year)`.

- [ ] **Step 2: Run to verify failure**, `pnpm --filter web test -- components/galaxy/detail-card.test.tsx`.

- [ ] **Step 3: Implement.** The connection menu is `DropdownMenu` from `@loreum/ui/dropdown-menu`. "Connect" is a `Button` with `aria-pressed` while connect mode is on and shows "Pick an entity to connect, or press Esc" under the header.

- [ ] **Step 4: Run to verify pass.**

- [ ] **Step 5: Commit**

```bash
git add apps/web/components/galaxy/detail-card.tsx apps/web/components/galaxy/galaxy-view.tsx apps/web/components/galaxy/detail-card.test.tsx
git commit -F <message file>   # "Galaxy: detail card with ages, connections, and timeline"
```

---

### Task 15: Timeline bar and legend

**Files:**

- Create: `apps/web/components/galaxy/galaxy-timeline.tsx`, `apps/web/components/galaxy/galaxy-legend.tsx`
- Modify: `apps/web/components/galaxy/galaxy-view.tsx`
- Test: `apps/web/components/galaxy/galaxy-timeline.test.tsx`

**Interfaces:**

- Consumes: `Slider` (Task 13), `eraAt`, `eventsAt`, `sliderSteps`, `formatEraBound`, reducer actions; `drawNode` (Task 10's `scene/node-art.ts`, which imports no Three.js); `displayFont` from `GalaxyView`'s state (Task 12).
- Produces: `GalaxyTimeline({ model, state, dispatch, compact })` (compact for the mobile top bar); `GalaxyLegend({ scene, displayFont, mobile }: { scene: SceneTheme; displayFont: string; mobile: boolean })`, mounted only once `displayFont` has loaded.

- [ ] **Step 1: Confirm the slider** from Task 13 is in `packages/ui/src/slider.tsx`; this task adds no primitive.

- [ ] **Step 2: Write the failing tests**

```ts
it("shows the year, the current era, and the events at the slider", () => {
  render(<GalaxyTimeline {...at(-19)} />);
  expect(screen.getByText("19 BBY")).toBeInTheDocument();
  expect(screen.getByText("Rise of the Empire")).toBeInTheDocument();
  expect(screen.getByText("Birth of the twins")).toBeInTheDocument();
});
it("draws era bands and event ticks across the whole range, critical events taller", () => {
  expect(bands()).toEqual([{ name: "Rise of the Empire", left: "28%", width: "64%" }, { name: "Galactic Civil War", left: "92%", width: "8%" }]);
  expect(ticks()).toEqual([{ name: "Birth of the twins", left: "54%", tall: true }, { name: "Battle of Yavin", left: "92%", tall: true }, { name: "Battle of Endor", left: "100%", tall: false }]);
});
it("says Between eras outside every era", ...);
it("disables play, step, and the slider in a world with no timeline", () => {
  render(<GalaxyTimeline {...noRange} />);
  expect(screen.getByText("No timeline yet")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
});
it("names its controls for assistive technology", ...); // "Story year" slider, "Play"/"Pause", "Step back", "Step forward"
```

- [ ] **Step 3: Run to verify failure**, then **Step 4: implement**, then **Step 5: run to verify pass.** The bar runs a `requestAnimationFrame` loop dispatching `tick` while playing. The legend shows one icon per type drawn with `drawNode` at 64 px, "Focused", "Active now", "Grey means died or destroyed", and on desktop the key hints.

- [ ] **Step 6: Commit**

```bash
git add apps/web/components/galaxy/galaxy-timeline.tsx apps/web/components/galaxy/galaxy-legend.tsx apps/web/components/galaxy/galaxy-view.tsx apps/web/components/galaxy/galaxy-timeline.test.tsx
git commit -F <message file>   # "Galaxy: timeline bar with eras, events, and play"
```

---

### Task 16: Mobile layout: top timeline, drawers, and dock

**Files:**

- Create: `packages/ui/src/drawer.tsx`
- Create: `apps/web/components/galaxy/galaxy-mobile.tsx`
- Modify: `apps/web/components/galaxy/galaxy-view.tsx`
- Test: `apps/web/components/galaxy/galaxy-mobile.test.tsx`

**Interfaces:**

- Consumes: `useIsMobile` from `@/hooks/use-mobile` (`apps/web/hooks/use-mobile.ts`); `EntityBrowser` compact, `DetailCard`, `GalaxyTimeline` compact; `sheet` state.
- Produces: `Drawer`, `DrawerContent`, `DrawerHeader`, `DrawerTitle` wrapping `@base-ui/react/drawer` with `snapPoints` (`@base-ui/react` 1.8.0 is already a `packages/ui` dependency and ships `drawer`, so no vaul); `GalaxyMobile({ ... })`.

- [ ] **Step 1: Write `packages/ui/src/drawer.tsx`** in the style of `packages/ui/src/sheet.tsx`, exposing `snapPoints`, `snapPoint`, `onSnapPointChange`, and `modal` (default false here so the scene and timeline stay usable).

- [ ] **Step 2: Write the failing tests** (`matchMedia` stubbed to mobile)

```ts
it("puts the timeline at the top and Browse, Details, and Legend in the bottom dock", () => {
  render(<GalaxyView {...props} />);
  expect(region("Timeline").compareDocumentPosition(region("Map"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(dockButtons()).toEqual(["Browse", "Details", "Legend"]);
});
it("opens the details drawer part way when an entity is focused", ...);
it("lowers the browse drawer when locate is used, to show the entity", ...);
it("keeps dock buttons at least 44 px", ...); // class contract: min-h-11 min-w-11
```

- [ ] **Step 3: Run to verify failure**, **Step 4: implement**, **Step 5: run to verify pass.** Snap points are part way (`0.45`) and full; at full height the drawer stops below the compact timeline (`max-height: calc(100% - <timeline height>)`), so scrubbing works with a drawer open. `freeRect` subtracts the drawer's resting height, as the prototype does.

- [ ] **Step 6: Commit**

```bash
git add packages/ui/src/drawer.tsx apps/web/components/galaxy/galaxy-mobile.tsx apps/web/components/galaxy/galaxy-view.tsx apps/web/components/galaxy/galaxy-mobile.test.tsx
git commit -F <message file>   # "Galaxy: mobile drawers, dock, and top timeline"
```

---

### Task 17: Workspace page: map and list views, editing from the map, and removing React Flow

**Files:**

- Modify: `apps/web/app/projects/[slug]/relationships/page.tsx`
- Delete: `apps/web/components/relationship-graph.tsx`; remove `@xyflow/react` from `apps/web/package.json`
- Test: `apps/web/app/projects/[slug]/relationships/page.test.tsx`

**Interfaces:**

- Consumes: `GET /projects/:slug/galaxy` (Task 2), `GalaxyView` (Task 12), `ToggleGroup` (Task 13); from the model plan, `GET /projects/:projectSlug/relationships` (`Relationship[]`), `DELETE /projects/:projectSlug/relationships/:id`, `RelationshipList({ relationships, onEdit(rel) })`, `CreateRelationshipDialog` (`initialSourceSlug`, `initialTargetSlug`; it loads the calendar itself), and `EditRelationshipDialog` (`relationship: Relationship \| null`, `onUpdated`, `onDeleted`); existing `ConfirmDeleteDialog` (`{ open, onOpenChange, title, description, confirmLabel?, onConfirm(): Promise<void> }`, `apps/web/components/confirm-delete-dialog.tsx`) and `entityPath(projectSlug, type, itemTypeSlug, slug)` (`apps/web/lib/references.ts`).
- Produces: the workspace page; `?view=list` selects the list.

- [ ] **Step 1: Write the failing tests** (mock `@/lib/api` and the scene module)

```ts
it("opens on the map and switches to the list", ...);
it("opens the create dialog with both entities filled after a connect pick", async () => {
  // stub scene: focus luke, press C, pick rebels
  expect(createDialogProps()).toMatchObject({ open: true, initialSourceSlug: "luke", initialTargetSlug: "rebels" });
});
it("opens the create dialog with the focused entity as the source from Add relationship", ...);
it("opens the edit dialog on the relationship chosen from the map", ...); // editDialogProps().relationship is r1 from the loaded list; no extra request
it("shows an error with Retry when the map can't load, and no empty world", ...); // galaxy GET rejects -> role="alert" text and a Retry button; no "No relationships yet"
it("deletes after confirmation and reloads the map without moving the slider", async () => {
  // year -19 in the URL; Delete r1 > confirm
  expect(api).toHaveBeenCalledWith("/projects/p/relationships/r1", { method: "DELETE" });
  // after the DELETE, the galaxy and the list are each requested once more; the scene stub no longer shows r1
  expect(slider()).toHaveAttribute("aria-valuenow", "-19");
});
it("says a delete from the map can be undone from History", async () => {
  // Delete r1 from the connection menu
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Both entities stay; only the connection between them is removed. You can undo the delete from History.");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("cannot be undone");
});
it("reloads the map after a create so the new relationship appears without a page reload", ...);
it("shows the empty state with New relationship when the world has no entities", ...);
```

- [ ] **Step 2: Run to verify failure**, `pnpm --filter web test -- "app/projects/\[slug\]/relationships/page.test.tsx"`.

- [ ] **Step 3: Implement.** The page loads the galaxy payload and `GET /projects/:projectSlug/relationships` together. A failed load shows the error and a Retry button; the current page's `.catch(() => setRelationships([]))`, which shows a failed load as an empty world, goes. The list view is the model plan's `RelationshipList`, with `onEdit` opening `EditRelationshipDialog`; it is also the fallback `GalaxyView` shows without WebGL. The map's Edit takes the `Relationship` with that id from the loaded list (both are reloaded together after every write) and opens `EditRelationshipDialog`; Add relationship and connect mode open `CreateRelationshipDialog` with `initialSourceSlug` (and `initialTargetSlug` after a connect pick). The dialogs bring the second label, gender pre-fill, membership switch, and period fields with them, so this page passes nothing else. The map's Delete opens `ConfirmDeleteDialog` with the description `Both entities stay; only the connection between them is removed. You can undo the delete from History.`, the same copy as the edit dialog's own delete step. The map view fills the inset below the project header with no page padding. The toolbar holds the Map/List `ToggleGroup` and "New relationship". After create, update, or delete, it refetches only `/galaxy` (and the list) and passes the new payload in; `GalaxyView` keeps focus and year and new edges fade in from zero opacity.

- [ ] **Step 4: Remove React Flow.** Delete `relationship-graph.tsx`, run `pnpm --filter web remove @xyflow/react`, and grep `apps/web` for `xyflow` and `graph-layout` (expect no hits).

- [ ] **Step 5: Run to verify pass**, then `pnpm --filter web lint && pnpm --filter web check-types`.

- [ ] **Step 6: Commit**

```bash
git add "apps/web/app/projects/[slug]/relationships" apps/web/components/relationship-graph.tsx apps/web/package.json pnpm-lock.yaml
git commit -F <message file>   # "Workspace relationships open on the galaxy, with connect mode"
```

---

### Task 18: Wiki page: galaxy by default, list as the second view

**Files:**

- Modify: `apps/web/app/worlds/[slug]/relationships/page.tsx`
- Create: `apps/web/components/wiki/wiki-relationship-list.tsx`, `apps/web/components/wiki/wiki-galaxy-view.tsx`
- Modify: `apps/web/components/wiki/wiki-shell.tsx` (the article grid is inside `WikiShell`, not `layout.tsx`), `apps/web/app/worlds/[slug]/layout.tsx`, `apps/web/app/worlds/[slug]/layout.test.tsx`; create `apps/web/app/worlds/[slug]/(article)/layout.tsx` and move the other wiki pages into `(article)` with `git mv` (see Step 3)
- Test: `apps/web/app/worlds/[slug]/relationships/page.test.tsx` (exists; it renders the async server page with `wikiGet` mocked)

**Interfaces:**

- Consumes: `GET /worlds/:slug/galaxy` (Task 3) and the model plan's `GET /worlds/:slug/relationships` (`WikiRelationship[]`) via `wikiGet`, `GalaxyView` without `editing`.
- Produces: the wiki relationships page; `?view=list` selects the list; the list is in the server-rendered HTML in both views. `WikiGalaxyView({ payload, worldSlug, list })` is a client component: a server page can't pass the `entityHref` function to a client component, so the wrapper builds `/worlds/${worldSlug}/entities/${entity.slug}` itself.

- [ ] **Step 1: Write the failing tests**

```ts
it("renders the relationship list in the HTML in both views, for search engines and readers without WebGL", ...);
it("shows no editing controls on the wiki", ...); // no "Add relationship", "Connect", or connection menus
it("links entities to their wiki articles", ...); // /worlds/w/entities/luke
```

- [ ] **Step 2: Run to verify failure.**

- [ ] **Step 3: Implement.** The page fetches overview, galaxy, and relationships in one `Promise.all` and passes `WikiRelationshipList` as `list` to `WikiGalaxyView`. `WikiRelationshipList` is the current page's list markup (grouped by source label with `bothLabels`, `namePeriod` per row), extracted into `apps/web/components/wiki/wiki-relationship-list.tsx` without changing its output. The page is cached and served to every reader, so it can't read `?view` on the server: `WikiGalaxyView` reads it on mount (Task 12's rule). In map view the list follows the full-screen map in the HTML, so search engines and readers who scroll past the map get it; `?view=list` shows the list alone. The wiki's three-column article grid is rendered by `WikiShell`, and it is too narrow for the map's two panels. Split it out of `WikiShell` into an exported `WikiArticleGrid` (the desktop nav aside, the `data-wiki-article` column, and On this page), used by a route-group layout `app/worlds/[slug]/(article)/layout.tsx`; move the other wiki pages into `(article)` with `git mv` (URLs don't change). `app/worlds/[slug]/layout.tsx` keeps `ProjectThemeScript`, `ProjectThemeScope`, and `WikiShell` (search provider, menu and search bar, sheets), so every wiki page keeps its theme. On the map page the menu and search bar shows at every width, so desktop readers keep the wiki menu without the nav aside. The map page is full screen below the wiki header (user decision, 2026-12-06: "the relationship map is sort of a full screen affair"). Screenshots of the desktop and phone wiki map page go in the final review report.

- [ ] **Step 4: Run to verify pass**, plus `pnpm --filter web test -- app/worlds components/wiki` to catch regressions from the route group move and the shell split.

- [ ] **Step 5: Commit**

```bash
git add "apps/web/app/worlds/[slug]" apps/web/components/wiki
git commit -F <message file>   # "Wiki relationships open on the galaxy, with the list kept"
```

---

### Task 19: Drop `graphLayout`

**Files:**

- Create: `apps/api/prisma/migrations/20261215000600_drop_graph_layout/migration.sql` (`ALTER TABLE "projects" DROP COLUMN "graphLayout";`). It sorts after the model plan's `20261215000000` to `20261215000400` and the themes plan's `20261215000500_project_theme`, as the spec's order requires.
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/projects/projects.controller.ts` (remove both `graph-layout` routes), `apps/api/src/projects/projects.service.ts` (`patchGraphLayout`), `apps/api/src/maintenance/slug-backfill.ts` and its spec, `apps/api/src/mcp/mcp-parity.spec.ts` (exclusion entry), `apps/api/src/audit/record-snapshot.ts` (the `delete ... graphLayout` line and its mention in the comment; the model plan's `PLAIN_PROJECT_SETTINGS` stripping next to it stays)
- Keep: `apps/api/src/audit/describe-entry.ts` still ignores `graphLayout` in old entries.
- Test: `apps/api/src/projects/projects.spec.ts`

- [ ] **Step 1: Write the failing tests**

```ts
it("no longer serves the graph layout routes", async () => {
  await get(`/v1/projects/${slug}/graph-layout`).expect(404);
  await patch(`/v1/projects/${slug}/graph-layout`)
    .send({ a: { x: 1, y: 2 } })
    .expect(404);
});
it("undoes a project settings change recorded with a graph layout in its snapshot", async () => {
  // PATCH /projects/:slug { description: "new" }; add graphLayout: { a: { x: 1, y: 2 } } to the
  // recorded before-snapshot's project row in the ledger table; POST its undo; expect 2xx and description restored.
});
```

- [ ] **Step 2: Run to verify failure**, `pnpm --filter api test -- src/projects/projects.spec.ts`.

- [ ] **Step 3: Remove the column, routes, service method, backfill step, parity entry, and snapshot line; write the migration.** If the undo test fails because restore writes the stale key, strip `graphLayout` from stored Project rows in the restore path and say why in a one-line comment.

- [ ] **Step 4: Run to verify pass**, plus `pnpm --filter api test -- src/maintenance src/mcp/mcp-parity.spec.ts src/audit` and `pnpm --filter api check-types`.

- [ ] **Step 5: Commit**

```bash
git add apps/api/prisma apps/api/src/projects apps/api/src/maintenance apps/api/src/mcp/mcp-parity.spec.ts apps/api/src/audit/record-snapshot.ts
git commit -F <message file>   # "Drop graphLayout and its endpoints"
```

---

### Task 20: Enlarged Star Wars test world and threshold tuning

**Files:**

- Create: `apps/api/src/maintenance/galaxy-stress.ts`, `apps/api/src/maintenance/galaxy-stress.spec.ts`, `apps/api/scripts/galaxy-stress-world.ts`
- Modify: `apps/web/lib/galaxy/depth.ts` (tuned constants and a comment with the measurements)

**Interfaces:**

- Produces:
  - `assertGalaxyStressDatabase(url: string | undefined): void` (throws unless the database name ends in `_galaxy`)
  - `planStressWorld(input: { seed: number; counts: { characters: number; locations: number; organizations: number }; range: { start: number; end: number }; anchors: { id: string; type: EntityType }[] }): { entities: StressEntity[]; relationships: StressRelationship[] }` with `StressEntity { key: string; type: EntityType; name: string; born: number | null; ended: number | null }` and `StressRelationship { source: string; target: string; kind: "general" | "membership"; label: string; targetLabel: string; start: number | null; end: number | null }` (keys are new entity keys or anchor ids)

- [ ] **Step 1: Write the failing tests** (pure; no database)

```ts
it("refuses any database not named for the galaxy test", () => {
  for (const name of ["lorekeeper", "lorekeeper_test", "loreum_prod"]) {
    expect(() => assertGalaxyStressDatabase(`postgresql://u:p@localhost:5432/${name}`)).toThrow(/_galaxy/);
  }
  expect(() => assertGalaxyStressDatabase("postgresql://u:p@localhost:5432/lorekeeper_galaxy")).not.toThrow();
});
it("plans the same world for the same seed", ...);
it("plans exactly the requested numbers of entities", ...);
it("never relates an entity to itself", ...);
it("runs every membership from a character to an organization without overlapping periods", ...);
it("keeps every period inside both entities' lifetimes and the range", ...);
it("connects about a third of new entities to the real anchors", ...); // between 25% and 40%
```

- [ ] **Step 2: Run to verify failure**, `pnpm --filter api test -- src/maintenance/galaxy-stress.spec.ts`.

- [ ] **Step 3: Implement the planner** with a seeded PRNG and preferential attachment, so a few hubs collect many relationships as in real worlds; labels from the spec's pair table plus "Friends with", "Rival of", "Served on", "Born on"; gendered labels neutral.

- [ ] **Step 4: Implement the script.** It calls `assertGalaxyStressDatabase(process.env.DATABASE_URL)` first, refuses when `NODE_ENV === "production"`, finds the `star-wars` project, reads its entities as anchors and its timeline range, and writes the plan with Prisma `createMany` (entities, character/location/organization rows, status rows for born and ended, relationships with the model plan's columns: `kind`, `targetLabel`, and `startDateValue`/`endDateValue` in a custom calendar or `startDate`/`endDate` in a standard one, in the formats `prepareBounds` in `apps/api/src/relationships/relationship-writes.ts` stores). Writing rows directly skips the membership overlap check (the API answers 409 for an overlap), so the planner's no-overlap test is what keeps the data valid. It writes no history entries, which is acceptable only because the database is throwaway; the header comment says so.

- [ ] **Step 5: Run the tests to verify they pass.**

- [ ] **Step 6: Commit the generator**

```bash
git add apps/api/src/maintenance/galaxy-stress.ts apps/api/src/maintenance/galaxy-stress.spec.ts apps/api/scripts/galaxy-stress-world.ts
git commit -F <message file>   # "Galaxy: seeded stress-world generator for threshold tuning"
```

- [ ] **Step 7: Build the test world (local only)**

```bash
docker exec loreum-postgres createdb -U lorekeeper lorekeeper_galaxy
# DATABASE_URL: the dev URL from apps/api/.env with only the database name swapped to
# lorekeeper_galaxy, set by a small script so the credentials are never printed or written here.
pnpm --filter api exec prisma migrate deploy
pnpm --filter api db:seed
pnpm --filter api exec tsx scripts/galaxy-stress-world.ts --seed 7 --characters 500 --locations 180 --organizations 90
```

Expected: the script prints the counts it wrote; `lorekeeper` is untouched (the guard refuses it).

- [ ] **Step 8: Tune.** Run the API and web app against `lorekeeper_galaxy` and open `/worlds/star-wars/relationships` (the seeded world is public). With the limit temporarily raised past the world size, record frame rate (DevTools FPS meter on a mid-range laptop; remote debugging on a mid-range Android phone and an iPhone) and label readability at 300, 500, 700, and all entities, unfocused and focused on a hub. Set `GALAXY_SCENE_LIMIT` to the largest size that holds 50 fps on the laptop and 30 fps on the phones with readable labels, and `GALAXY_DEFAULT_DEPTH` to the depth that keeps a hub's neighborhood under that limit. Put the measurements in a comment above the constants. The phone runs need the user's devices; ask before this step.

- [ ] **Step 9: Commit the tuned constants**

```bash
git add apps/web/lib/galaxy/depth.ts
git commit -F <message file>   # "Galaxy: tune the large-world threshold on the enlarged test world"
```

---

### Task 21: Docs, changelog, and end-to-end verification

**Files:**

- Modify: `apps/web/app/docs/relationships/page.tsx` ("The graph" section, `id="graph"`, becomes "The map"; its "Drag entities to arrange the graph. The layout is saved with the project." goes), `apps/web/app/docs/public-wiki/page.tsx`, `apps/web/components/docs/nav.ts`, `docs/API_REFERENCE.md` (galaxy endpoints added, `graph-layout` removed), `docs/ERD.md` (`graphLayout` removed), `docs/DEPLOYMENT.md` (finish the 0.9.0 note; see Step 1), `CHANGELOG.md` (Unreleased)
- Modify: copy that promises dragging, saved layouts, or drag-to-connect: `apps/web/app/page.tsx` (the "graph" feature: "a graph you can rearrange", "Drag from one entity to another to connect them", "Arrange the graph once and the layout is saved with the project") and `apps/web/components/features/data.ts` (the `knowledge-graph` feature's summary, lede, and the "Drag to connect" and "Layouts that stay put" points; keep the slug so its URL doesn't change). Also `apps/web/app/about/page.tsx`, `apps/web/app/compare/page.tsx`, `apps/web/app/templates/page.tsx`, and `README.md`, if they describe dragging or a 2D graph

- [ ] **Step 1: Write the docs.** The relationships docs page explains the map: browsing and filters, focusing, the timeline slider, connect mode (`C`), the keyboard keys, cinema mode (`F`), and that the list view is the second view. In `docs/DEPLOYMENT.md`'s 0.9.0 note, replace "This note covers the relationship and theme migrations so far." and "The galaxy's `20261215000600_drop_graph_layout` still follows. The relationship and theme migrations run in this order:" with wording that covers all seven migrations in order, and add a seventh bullet: `20261215000600_drop_graph_layout` drops `graphLayout` from `projects`, discarding saved relationship graph positions; history entries that contain it still undo, because the history reader ignores the field. No "so far" or "still follows" wording remains. CHANGELOG bullets go under the existing Unreleased headings, one short line each. Under "Relationships": "The relationship map is now a 3D galaxy with a timeline you can scrub, in the workspace and on the public wiki." "Connect two entities from the map with connect mode, which replaces drag-to-connect." "Saved positions on the old relationship graph are no longer kept." Under "API": "Breaking: the saved graph layout endpoints are removed."

- [ ] **Step 2: Run the full checks**

Run, one after another and with no other suite running: `pnpm --filter web test && pnpm --filter web lint && pnpm --filter web check-types && pnpm --filter api test && pnpm --filter api check-types && pnpm --filter web build`. The full API suite takes about 10 minutes; it runs here because Task 19 changed a column other modules read.
Expected: all pass; the build's route table shows `/projects/[slug]/entities` and `/worlds/[slug]` First Load JS unchanged from `main` within a few kB.

- [ ] **Step 3: Check that Three.js stays on the map page**

In `pnpm --filter web start`, open `/projects/<slug>/entities` and `/worlds/<slug>` with DevTools Network (JS, "Search" for `WebGLRenderer`): no matches. Open the relationships pages: one lazily loaded chunk contains it.

- [ ] **Step 4: Browser walkthrough** (workspace and wiki, each theme and mode): focus, back, breadcrumb, filters, sort, locate, keyboard keys, play, reduced motion (emulated), cinema, URL share and Back, connect mode create, Add relationship, Edit, Delete then undo from History, WebGL disabled (`--disable-webgl` or DevTools "Disable WebGL") shows the list with the note.

- [ ] **Step 5: Real devices.** Test on a real iOS and a real Android device before release, as the spec requires: drawers part way and full, scrubbing with a drawer open, one-finger orbit, pinch, tap focus, 44 px targets. This needs the user; report what was tested.

- [ ] **Step 6: Commit**

```bash
git add apps/web/app/docs apps/web/components/docs/nav.ts docs/API_REFERENCE.md docs/ERD.md docs/DEPLOYMENT.md CHANGELOG.md apps/web/app/page.tsx apps/web/components/features/data.ts apps/web/app/about apps/web/app/compare apps/web/app/templates README.md
git commit -F <message file>   # "Docs and changelog for the relationship galaxy"
```

---

## Self-review notes

- **Spec coverage (Part 4):** where it appears (Tasks 17, 18), theme skin (9, 11), entity browser (13), detail card (14), timeline (15), scene behavior (10, 11), editing and connect mode (8, 14, 17), keyboard (8, 12), panels and cinema (12), URL state (8, 12), shadcn controls (13, 15, 16), fallback without 3D (12), mobile (16, 21), labels (7, 11), data and secrecy (2, 3), lazy loading (1, 12, 21), large worlds (5, 13, 20), bloom (11), reduced motion (8, 10, 15), what's dropped (17, 19). Part 1 and 2 items shown in the galaxy: viewer-side labels (4), gender and pronouns on the card (2, 14), ages on connections and in the header (2, 4, 14).
- **Proportion:** code blocks are test assertions and contract types; scene bodies are left to the implementer with prototype line references.

## Calls made while reconciling with the model and themes plans

- **Scene colors:** the scene uses the theme's `typeColors` for the four built-in kinds and ignores built-in appearance colors there. Custom (item) types keep their owner-chosen color in every theme, and fall back to the theme's ITEM color when they have none. Details in Task 9.
- **Values `SceneTheme` lacked:** the galaxy needed Flat's mixed edge colors and a label halo, so the themes plan's `SceneTheme` gained `edge.mixTypeColors` and `labelHalo`. This plan reads nothing from CSS for the scene.
- **Relationship deletes** say they can be undone from History, in the edit dialog (model plan) and the map's delete confirmation (Task 17).

## Reconciled with the built code (2026-12-07)

- **One relationship shape:** `GalaxyRelationship` is `RelationshipCore` plus `sourceEntityId` and `targetEntityId`, so the web app reuses `sideRows`, `sideLabel`, and `namePeriod` from the model plan. The plan's own `viewerLabel` and `periodText` are gone; periods read "from Birth of the twins" or "until 0 BBY", as the workspace list and the wiki already write them.
- **Server reuse:** `GalaxyService` builds relationships with `relationshipCore` and lives with `lifeOf` over the status rows it already loads, as `PublicWikiService.listRelationships` does, so statuses are read once and the public lives follow the public status rows.
- **Wiki endpoint:** `GET /worlds/:slug/galaxy` is a controller in `GalaxyModule`, because adding it to `PublicWikiController` would make `ProjectsModule` and `GalaxyModule` import each other.
- **Client-only reads:** the display font, the WebGL check, and the URL are read after mount, because the wiki server-renders `GalaxyView` and `readThemeFont` throws on the server; canvas text waits for `document.fonts.load`.
- **Primitives:** `Switch` already exists; the depth control is a `Slider`, as the spec says, so `slider.tsx` moves to Task 13.
- **Wiki shell:** the article grid is inside `WikiShell`, so Task 18 splits it out; `WikiShell`'s `/` shortcut yields to the galaxy's search on the map page.

The preflight table and rulings are in `.superpowers/sdd/2026-12-06-090-relationship-galaxy/preflight.md`.
