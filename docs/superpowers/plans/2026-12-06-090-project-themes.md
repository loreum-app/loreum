# Project themes (0.9.0 part 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Execution order:** the 0.9.0 plans run in this order: the relationship model plan (`2026-12-06-090-relationship-model-and-ages.md`), then this themes plan, then the galaxy plan (`2026-12-06-090-relationship-galaxy.md`) last. This plan can run in parallel with the model plan's later tasks once the model plan's migrations `20261215000000` to `20261215000400` exist on the branch (its Tasks 3 and 6) and its Task 7 has published `PLAIN_PROJECT_SETTINGS`. Task 1 here needs both. Task 1 lands first: Tasks 3 to 8 depend on neither model-plan prerequisite, but they import Task 1's `ProjectTheme`, `Project.theme`, and `WikiOverview.theme` types from `@loreum/types`.

**Goal:** Each world has one of four themes (Loreum, Flat, Fantasy, Console). The theme is chosen at creation and in settings, and it styles the workspace and the public wiki from the first paint.

**Architecture:** `Project.theme` is a Postgres enum. It's written through the existing project DTOs and the MCP `world` tool as one of the model plan's plain project settings (`PLAIN_PROJECT_SETTINGS`), so it's kept out of history snapshots by the same mechanism as "Use pronouns". On the web side, each theme is a block of CSS custom properties in `app/themes.css`. The block is keyed on `[data-project-theme="…"]`, which a small runtime sets on `<html>`. That runtime is an inline script in the root layout that runs before paint. It picks the theme from a per-slug cache, or hides the page until the theme is known, applies the theme's light/dark lock, and exposes `window.__loreumTheme` so the server-rendered theme scripts and the client hooks share one implementation. The runtime also writes the last theme of each workspace to a cookie scoped to that project's path, so the workspace's server layout can render the theme into the HTML on repeat visits. Fonts are declared with `next/font` (`preload: false`), and only the theme's CSS block references them, so browsers download only the faces that are rendered.

**Tech Stack:** NestJS 11 + Prisma 7 + class-validator, MCP zod schemas, Next 16 App Router, React 19, Tailwind v4, shadcn tokens, Vitest (jsdom for web, real `*_test` Postgres for API), postcss + culori (new dev dependency) for the contrast test.

**Spec:** `docs/superpowers/specs/2026-12-05-release-0.9.0-design.md`, Part 3 (Project themes), plus the Release section. The token source is `docs/superpowers/prototypes/relationship-galaxy/galaxy-v5.html`, lines 11-48 (`body[data-skin=…]` blocks) and 611-642 (`SKINS`).

## Global Constraints

- Theme values are exactly `loreum`, `flat`, `fantasy`, and `console`. The default is `loreum`, and existing worlds stay on Loreum.
- The theme is a plain setting. Changing it writes no history entry and has no undo, and undoing any other project edit never changes it. It uses the model plan's plain-settings mechanism: append `"theme"` to `PLAIN_PROJECT_SETTINGS` in `apps/api/src/projects/plain-settings.ts`. Don't build a second mechanism.
- Themed routes are everything under `/projects/[slug]` and `/worlds/[slug]`. The landing and marketing pages, docs, account pages, the projects list (`/projects`), and sign-in always use Loreum.
- Loreum and Flat follow the person's own light/dark choice. Fantasy is always light, and Console is always dark. Inside Fantasy and Console the light/dark toggle is hidden, and the stored choice (`localStorage["loreum-theme"]`) is never changed.
- There must be no flash of Loreum or of the wrong mode on first paint.
- Each theme's fonts load only when that theme is rendered, using `next/font` with `preload: false`.
- Components don't branch on the theme. Theme-only touches are CSS scoped to `[data-project-theme="…"]`.
- WCAG AA: 4.5:1 for body text, and 3:1 for large text, focus rings, and UI boundaries (input borders included), in every mode a theme supports.
- Console must not copy any franchise's interface, colors, or fonts.
- Migration order (spec, Release): `Project.theme` is added after `OrgMember` is dropped and before `graphLayout` is dropped. The model plan owns `20261215000000` to `20261215000400`, and the galaxy plan's drop is `20261215000600_drop_graph_layout`. Name this migration `20261215000500_project_theme`.
- Tests use `*_test` databases only. The API suite creates and drops its own database through `src/test/global-setup.ts`.
- The "Use pronouns" setting belongs to the model plan. This plan only appends `"theme"` to its `PLAIN_PROJECT_SETTINGS` constant and doesn't otherwise touch it.
- CHANGELOG entries are one short line with no field names or endpoints. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. `git add` only your own files, and never use `git stash`.

## Review Focus

1. **Client-side navigation out of a themed scope.** A person who clicks the logo in a Fantasy workspace and goes to `/` or `/projects` must get Loreum in their own mode on the next paint. Task 4 pins this with `ProjectThemeScope` unmount tests.
2. **The OS switching light/dark, or a toggle press, while inside Fantasy or Console.** The lock holds, and the stored choice is untouched. After leaving, the person's mode comes back. Task 4 pins this with a runtime test for an OS change under a lock.
3. **Non-ASCII slugs.** Pathnames arrive percent-encoded (`/worlds/%D1%84…`), so the cache must be read with the decoded slug that the app writes. Task 4 pins this with a boot-script test.
4. **Storage that's unavailable or tampered with.** If `localStorage` throws, or holds `"neon"` or invalid JSON, the script must not throw. It treats the slug as uncached, and the page still appears. Task 4 pins this with boot-script tests.
5. **Undo after a theme change.** Undoing a rename made before a theme change must keep the current theme, and a theme-only save must write no history entry. Task 1 pins this with API integration tests.

---

## File map

| File                                                                                                                                                                                        | Responsibility                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/20261215000500_project_theme/migration.sql`                                                                                    | `ProjectTheme` enum, `Project.theme`                                                                    |
| `apps/api/src/projects/dto/project-theme.ts` (new)                                                                                                                                          | `PROJECT_THEMES` const shared by DTOs and MCP                                                           |
| `apps/api/src/projects/dto/{create,update}-project.dto.ts`, `projects.service.ts` (`create`), `public-wiki.service.ts`                                                                      | Accept, store, and return the theme                                                                     |
| `apps/api/src/projects/plain-settings.ts` (from the model plan)                                                                                                                             | Append `"theme"` to `PLAIN_PROJECT_SETTINGS`, which keeps it out of history and snapshots               |
| `apps/api/src/mcp/tools/project.tools.ts`, `write.tools.ts`                                                                                                                                 | `update_project.theme`, `get_project.theme`, `world` description                                        |
| `packages/types/src/projects/{types,request}.ts`, `packages/types/src/wiki/index.ts`                                                                                                        | `ProjectTheme`, `Project.theme`, request fields, `WikiOverview.theme`                                   |
| `apps/web/app/themes.css` (new)                                                                                                                                                             | Every theme's tokens and theme-only touches; Loreum's `:root`/`.dark` blocks move here                  |
| `apps/web/app/themes.test.ts` (new)                                                                                                                                                         | Token coverage and WCAG contrast                                                                        |
| `apps/web/app/fonts.ts` (new)                                                                                                                                                               | All `next/font` declarations; `fontVariables`                                                           |
| `apps/web/lib/themes/project-themes.ts` (new)                                                                                                                                               | Theme list, labels, mode locks                                                                          |
| `apps/web/lib/themes/boot-script.ts` (new)                                                                                                                                                  | `THEME_BOOT_SCRIPT`, the single runtime implementation                                                  |
| `apps/web/lib/themes/runtime.ts` (new)                                                                                                                                                      | Typed wrappers around `window.__loreumTheme`                                                            |
| `apps/web/lib/themes/project-theme-scope.tsx` (new)                                                                                                                                         | `ProjectThemeScope` (client) and `ProjectThemeScript` (server)                                          |
| `apps/web/lib/themes/theme-cookie.ts` (new)                                                                                                                                                 | `PROJECT_THEME_COOKIE`, `projectThemeFromCookie()` for server layouts                                   |
| `apps/web/app/projects/[slug]/project-workspace-layout.tsx` (new, moved)                                                                                                                    | Today's client workspace layout, wrapped by a server `layout.tsx` that reads the theme cookie           |
| `apps/web/lib/themes/use-project-theme.ts` (new)                                                                                                                                            | `useProjectTheme()`                                                                                     |
| `apps/web/lib/themes/scene.ts` (new)                                                                                                                                                        | `SceneTheme` values for the galaxy                                                                      |
| `apps/web/components/use-theme.tsx`, `app-bar.tsx`, `app/layout.tsx`                                                                                                                        | Mode via the runtime; toggle hidden under a lock                                                        |
| `apps/web/components/theme-picker.tsx` (new), `project-theme-panel.tsx` (new)                                                                                                               | Picker with previews; settings panel                                                                    |
| `apps/web/lib/use-plain-project-setting.ts` (new), `components/project-details-panel.tsx`                                                                                                   | One save-on-change hook for plain project settings, used by the Use pronouns switch and the theme panel |
| `apps/web/components/dialogs/create-project-dialog.tsx`, `app/projects/[slug]/settings/page.tsx`, `app/projects/[slug]/layout.tsx`, `app/projects/page.tsx`, `app/worlds/[slug]/layout.tsx` | Wiring                                                                                                  |
| `apps/web/components/signal-panel.tsx`, `gallery/gallery-lightbox.tsx`, `workspace/status-section.tsx`, `api-keys-panel.tsx`, `app/globals.css` (`hud-grid`)                                | Read tokens instead of fixed colors                                                                     |

---

### Task 1: Store and serve `Project.theme` (API and types)

**Files:**

- Modify: `apps/api/prisma/schema.prisma` (enum next to `WorldCreditKind`, field in `model Project` after `visibility`)
- Create: `apps/api/prisma/migrations/20261215000500_project_theme/migration.sql`
- Create: `apps/api/src/projects/dto/project-theme.ts`
- Modify: `apps/api/src/projects/dto/create-project.dto.ts`, `update-project.dto.ts`, `projects.service.ts` (`create` only), `public-wiki.service.ts` (`overview`)
- Modify: `apps/api/src/projects/plain-settings.ts` (created by the model plan's Task 7)
- Modify: `packages/types/src/projects/types.ts`, `request.ts`, `packages/types/src/wiki/index.ts`
- Modify (fixtures that build a full `Project` gain `theme: "loreum"`):
  - `apps/web/components/dialogs/create-project-dialog.test.tsx`, `components/dialogs/create-dialogs.test.tsx`, `components/settings-panels.test.tsx`, `components/project-details-panel.test.tsx`, `lib/project-context.test.tsx`
  - the six page tests under `apps/web/app/projects/[slug]/`: `entities/characters/[entitySlug]/page.test.tsx`, `entities/organizations/[entitySlug]/page.test.tsx`, `storyboard/plotlines/[plotlineSlug]/page.test.tsx`, `storyboard/works/[workSlug]/page.test.tsx`, `storyboard/works/[workSlug]/scenes/[sceneId]/page.test.tsx`, and `timeline/page.test.tsx`
- Test: `apps/api/src/projects/projects.spec.ts`, `public-wiki.spec.ts`, `apps/api/src/audit/undo-safety.spec.ts`

**Interfaces:**

- Consumes (model plan, Task 7): `PLAIN_PROJECT_SETTINGS` in `apps/api/src/projects/plain-settings.ts`. `ProjectsService.update` writes the listed fields without a ledger entry, and `captureOwnRows("Project")` drops them from snapshots.
- Produces: `type ProjectTheme = "loreum" | "flat" | "fantasy" | "console"` exported from `@loreum/types`, plus `Project.theme: ProjectTheme`, `CreateProjectRequest.theme?: ProjectTheme`, `UpdateProjectRequest.theme?: ProjectTheme`, and `WikiOverview.theme: ProjectTheme`.
- Produces: `export const PROJECT_THEMES = ["loreum", "flat", "fantasy", "console"] as const` in `apps/api/src/projects/dto/project-theme.ts`.
- Produces: `PLAIN_PROJECT_SETTINGS = ["usePronouns", "theme"] as const`. `ProjectsService.update(slug, userId, dto, audit?)` keeps its signature and gains no theme-specific branch.

- [ ] **Step 1: Write the failing API tests**

Add these to `projects.spec.ts`, using the existing `request(app.getHttpServer())` style:

- `"starts a new project on the Loreum theme when none is chosen"`: POST `{ name: "Middle Earth" }`, then `expect(res.body.theme).toBe("loreum")`.
- `"creates a project with the chosen theme"`: POST with `theme: "fantasy"`, then `res.body.theme === "fantasy"` and the stored row has `theme: "fantasy"`.
- `"rejects a theme outside the four themes"`: POST `theme: "neon"`, then expect 400 and `prisma.project.count()` to be `0`. This follows the existing visibility test, and also asserts that `res.body.message` names `theme`.
- `"changes the theme without writing a history entry"`: PATCH `{ theme: "console" }`, then expect 200 and `body.theme === "console"`, and `prisma.ledgerEntry.count({ where: { projectId } })` to be unchanged from before the PATCH.
- `"records a rename sent with a theme change, without the theme"`: PATCH `{ name: "Arda", theme: "flat" }`. Expect exactly one new `ledgerEntry` for the project, and neither its `beforeData` nor its `afterData` JSON contains the key `theme`. Assert `[JSON.stringify(entry.beforeData).includes('"theme"'), JSON.stringify(entry.afterData).includes('"theme"')]` equals `[false, false]`, and the stored row has `{ name: "Arda", theme: "flat" }`.

Add this to `undo-safety.spec.ts`, next to `"restores a project's earlier description and visibility"`:

- `"keeps the current theme when undoing an earlier project edit"`: PATCH `{ description: "A drowned world" }`, then PATCH `{ theme: "fantasy" }`, then undo the latest `Project` entry. Then `expect({ description, theme }).toEqual({ description: null, theme: "fantasy" })`.

Add this to `public-wiki.spec.ts`, under `describe("GET /worlds/:slug")`:

- `"reports the world's theme so the wiki renders in it"`: run `seedWorld("PUBLIC")`, update `theme: "console"`, then `expect(res.body.theme).toBe("console")`.

- [ ] **Step 2: Run them and confirm they fail**

Run: `pnpm --filter api test -- src/projects/projects.spec.ts src/projects/public-wiki.spec.ts src/audit/undo-safety.spec.ts`
Expected: the new tests FAIL (`theme` is undefined, or the PATCH is rejected by `forbidNonWhitelisted`). The existing tests pass.

- [ ] **Step 3: Add the schema, the migration, and the types**

- In `schema.prisma`, add `enum ProjectTheme { loreum flat fantasy console }` and the field `theme ProjectTheme @default(loreum)` with the doc comment `/// The world's look in the workspace and the public wiki. A plain setting: not recorded in history.`
- Put this in `migration.sql`:
  ```sql
  CREATE TYPE "ProjectTheme" AS ENUM ('loreum', 'flat', 'fantasy', 'console');
  ALTER TABLE "projects" ADD COLUMN "theme" "ProjectTheme" NOT NULL DEFAULT 'loreum';
  ```
  A constant default makes this a metadata-only change on Postgres 11+, so it doesn't rewrite the table.
- Run `pnpm --filter api exec prisma generate`.
- Add the `@loreum/types` fields from the Interfaces block. Add `theme: "loreum"` to every web test fixture listed under Files, then run `pnpm --filter web check-types` to confirm that no other fixture is missing it.

- [ ] **Step 4: Implement the DTOs and the service**

- In both DTOs, add `@ApiPropertyOptional({ enum: PROJECT_THEMES, example: "loreum" }) @IsOptional() @IsEnum(PROJECT_THEMES) theme?: ProjectTheme`.
- `create` passes `theme: dto.theme` to `tx.project.create`.
- Append `"theme"` to `PLAIN_PROJECT_SETTINGS`. `update` and `captureOwnRows` already handle every listed field (model plan, Task 7), so they need no change here. If a test shows a gap in that mechanism, fix it in the shared code so "Use pronouns" gets the same fix.
- `public-wiki.service.ts` `overview` returns `theme: project.theme`.

- [ ] **Step 5: Run the tests and confirm they pass**

Run: `pnpm --filter api test -- src/projects src/audit/undo-safety.spec.ts`, then `pnpm --filter web check-types`
Expected: all PASS, with no type errors.

- [ ] **Step 6: Commit**

```bash
git add apps/api/prisma/schema.prisma apps/api/prisma/migrations/20261215000500_project_theme/migration.sql \
  apps/api/src/projects/dto/project-theme.ts apps/api/src/projects/dto/create-project.dto.ts apps/api/src/projects/dto/update-project.dto.ts \
  apps/api/src/projects/projects.service.ts apps/api/src/projects/public-wiki.service.ts apps/api/src/projects/plain-settings.ts \
  apps/api/src/projects/projects.spec.ts apps/api/src/projects/public-wiki.spec.ts apps/api/src/audit/undo-safety.spec.ts \
  packages/types/src/projects/types.ts packages/types/src/projects/request.ts packages/types/src/wiki/index.ts \
  apps/web/components/dialogs/create-project-dialog.test.tsx apps/web/components/dialogs/create-dialogs.test.tsx \
  apps/web/components/settings-panels.test.tsx apps/web/components/project-details-panel.test.tsx apps/web/lib/project-context.test.tsx \
  "apps/web/app/projects/[slug]/entities/characters/[entitySlug]/page.test.tsx" \
  "apps/web/app/projects/[slug]/entities/organizations/[entitySlug]/page.test.tsx" \
  "apps/web/app/projects/[slug]/storyboard/plotlines/[plotlineSlug]/page.test.tsx" \
  "apps/web/app/projects/[slug]/storyboard/works/[workSlug]/page.test.tsx" \
  "apps/web/app/projects/[slug]/storyboard/works/[workSlug]/scenes/[sceneId]/page.test.tsx" \
  "apps/web/app/projects/[slug]/timeline/page.test.tsx"
git commit -F <message file>   # "Store a theme on each project, outside history"
```

---

### Task 2: MCP `world` tool and `get_project` carry the theme

**Files:**

- Modify: `apps/api/src/mcp/tools/project.tools.ts` (the `update_project` input and description)
- Modify: `apps/api/src/mcp/tools/write.tools.ts:317-331` (the `world` description)
- Modify: `apps/api/src/projects/projects.service.ts` (`getSummary` returns `theme`)
- Modify: `apps/web/app/docs/mcp/tools/page.tsx:46` (the world tool sentence)
- Test: `apps/api/src/mcp/mcp-write-tools.spec.ts`

**Interfaces:**

- Consumes: `PROJECT_THEMES` (Task 1).
- Produces: the `world` tool's `project` step accepts `theme: "loreum" | "flat" | "fantasy" | "console"`, and `get_project` returns a top-level `theme` field.

- [ ] **Step 1: Write the failing tests** (in `mcp-write-tools.spec.ts`, using the existing `write`/`refused` helpers)

- `"changes the world's theme without adding to its history"`: run `write("world", { project: { theme: "fantasy" } })`. Expect `out.historyEntryId` to be `null`, the stored `theme` to be `"fantasy"`, and `prisma.ledgerEntry.count({ where: { projectId } })` to be `0`.
- `"refuses an unknown theme and saves nothing"`: run `refused("world", { style_guide: { tone: "Salt-worn" }, project: { theme: "neon" } })`. It should equal `{ error: 'project failed, so nothing was saved: theme: Invalid option: expected one of "loreum"|"flat"|"fantasy"|"console"', failed: { list: "project" } }`, and the style guide count should be `0`.
- `"reports the world's theme in get_project"`: set the theme to `"console"` through prisma. `get_project` then returns `theme: "console"`.

- [ ] **Step 2: Run them and confirm they fail**

Run: `pnpm --filter api test -- src/mcp/mcp-write-tools.spec.ts`
Expected: the new tests FAIL with `Unrecognized key: "theme"`, or with `theme` undefined.

- [ ] **Step 3: Implement**

- Add `theme: z.enum(PROJECT_THEMES).optional().describe(…)` to `update_project`, using this exact description: `"The look of the workspace and the public wiki: loreum (the default), flat, fantasy (always light), or console (always dark). A plain setting: not recorded in history and not undoable; set it back to change it."`
- The tool description's first sentence becomes `"Change this world's name, description, visibility, theme, or whether characters use pronouns."`, and the rest stays. Append `" Theme changes the world's look and is not recorded in history."`
- Change the `world` description's first sentence to `"Change this world's settings: its name, description, visibility, theme, and whether characters use pronouns, the writing style guide, the timeline calendar, and the credit on its public pages."`
- `getSummary` adds `theme: project.theme` after `visibility`.
- The docs page sentence becomes: "Change the world's name, description, visibility, theme, or Use pronouns setting, the style guide, the timeline calendar (including which side of zero year 0 is on), and the credit on its public pages." The sentence after it stays.

These sentences keep the pronouns and zero-year wording that the model plan added. Read the current text before editing it.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `pnpm --filter api test -- src/mcp`
Expected: PASS, including `mcp-parity.spec.ts` and the tool description checks in `mcp-write-tools.spec.ts`.

- [ ] **Step 5: Commit** (`apps/api/src/mcp/tools/project.tools.ts`, `apps/api/src/mcp/tools/write.tools.ts`, `apps/api/src/mcp/mcp-write-tools.spec.ts`, `apps/api/src/projects/projects.service.ts`, `apps/web/app/docs/mcp/tools/page.tsx`): "Let AI clients read and set a world's theme"

---

### Task 3: Theme tokens, fonts, and the contrast test

**Files:**

- Create: `apps/web/app/themes.css`. Move the `:root` and `.dark` blocks out of `globals.css` into it, then add the other themes.
- Modify: `apps/web/app/globals.css`. Add `@import "./themes.css";` after the existing `@import` lines and before `@plugin` (CSS ignores an `@import` that follows other rules), delete the moved blocks, and rewrite the `hud-grid` utility's `--hud-line` as `var(--grid-line)`.
- Create: `apps/web/app/fonts.ts`
- Create: `apps/web/lib/themes/project-themes.ts`
- Modify: `apps/web/app/layout.tsx`. Font classes move from `<body>` to `<html className={fontVariables}>`, and the Sora/Onest/JetBrains declarations move to `fonts.ts`.
- Modify: `apps/web/package.json` (devDependencies `culori`, `@types/culori`) and `pnpm-lock.yaml`
- Test: `apps/web/app/themes.test.ts`

**Interfaces:**

- Consumes: `ProjectTheme` from `@loreum/types` (Task 1).
- Produces `apps/web/lib/themes/project-themes.ts`:
  - `PROJECT_THEMES: readonly ProjectTheme[]`, in the order `["loreum","flat","fantasy","console"]`.
  - `MODE_LOCK: Record<ProjectTheme, "light" | "dark" | null>`, with the values `{ loreum: null, flat: null, fantasy: "light", console: "dark" }`.
  - `supportedModes(theme: ProjectTheme): ("light" | "dark")[]`.
  - `PROJECT_THEME_OPTIONS: { value: ProjectTheme; label: string; description: string }[]`, with these labels and descriptions:
    - Loreum: "Neutral surfaces and an amber accent. Light or dark."
    - Flat: "A clean diagram look with solid shapes and crisp lines. Light or dark."
    - Fantasy: "Parchment and ink with a serif display face. Always light."
    - Console: "A sci-fi tactical display, mint on near-black. Always dark."
- Produces the CSS token contract in the **Interfaces: theme tokens** section below.
- Produces the selectors:
  - `:root` and `[data-project-theme="loreum"]` for Loreum light.
  - `.dark` and `.dark [data-project-theme="loreum"]` for Loreum dark.
  - `[data-project-theme="X"]` for a theme's base values.
  - `.dark[data-project-theme="flat"]` and `.dark [data-project-theme="flat"]` for Flat dark.

  The theme selectors match any element, not only `<html>`, so the picker's previews (Task 6) can render a theme inside another one. `themes.css` lists Loreum first, so a theme block beats `.dark` on equal specificity by source order.

#### Interfaces: theme tokens

Every theme and supported mode defines all of these:

- **shadcn:** `--background --foreground --card --card-foreground --popover --popover-foreground --primary --primary-foreground --secondary --secondary-foreground --muted --muted-foreground --accent --accent-foreground --destructive --border --input --ring --chart-1 … --chart-5 --radius --sidebar --sidebar-foreground --sidebar-primary --sidebar-primary-foreground --sidebar-accent --sidebar-accent-foreground --sidebar-border --sidebar-ring`
- **Theme:** `--signal` (accent for dots, rules, numerals, and selection), `--warning` (warning text), `--scrim` and `--scrim-foreground` (the photo-viewer surface), `--grid-line` (the measurement grid line color), `--glow` (the box-shadow for a selected chip or toggle, or `none`), `--panel-shadow` (the SignalFrame shadow), and `--dot-glow` (the SignalDot shadow, or `none`).
- **Fonts (role variables):** `--font-heading` (display), `--font-sans` (body), and `--font-mono`. They already feed Tailwind's `font-display`, `font-sans`, and `font-mono` through `@theme inline`.

Values (hex unless noted; Loreum keeps today's oklch values):

| Token                                                                                   | Loreum light                                                                               | Loreum dark                                   | Flat light                                                  | Flat dark                               | Fantasy (light)                                                                                  | Console (dark)                                                                        |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------- | ----------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| background                                                                              | today                                                                                      | today                                         | #eef0f3                                                     | #1a1d23                                 | #e6d6b2                                                                                          | #060b10                                                                               |
| foreground, card-fg, popover-fg, secondary-fg, accent-fg, sidebar-fg, sidebar-accent-fg | today                                                                                      | today                                         | #14181f                                                     | #eef0f3                                 | #2e2216                                                                                          | #d8f6ee                                                                               |
| card, popover                                                                           | today                                                                                      | today                                         | #ffffff                                                     | #23272f                                 | #f1e6cb                                                                                          | #071118                                                                               |
| primary, sidebar-primary                                                                | today                                                                                      | today                                         | #14181f                                                     | #eef0f3                                 | #8e1b1b                                                                                          | #59f0c8                                                                               |
| primary-fg, sidebar-primary-fg                                                          | today                                                                                      | today                                         | #ffffff                                                     | #14181f                                 | #f6ead0                                                                                          | #04140f                                                                               |
| secondary, muted                                                                        | today                                                                                      | today                                         | #e4e8ee                                                     | #2c313b                                 | #dbcba9                                                                                          | #0c1b1d                                                                               |
| accent, sidebar-accent                                                                  | today                                                                                      | today                                         | #e4e8ee                                                     | #2c313b                                 | #e0c9a7                                                                                          | #0d1d1f                                                                               |
| muted-foreground                                                                        | today                                                                                      | today                                         | #556070                                                     | #a8b1bf                                 | #5b4631                                                                                          | #8fb5ad                                                                               |
| destructive                                                                             | today                                                                                      | today                                         | #c62f3d                                                     | #ff6b6b                                 | #a12a1a                                                                                          | #ff6f86                                                                               |
| border, sidebar-border                                                                  | today                                                                                      | today                                         | #dde1e7                                                     | #333a45                                 | rgb(46 34 22 / 22%)                                                                              | rgb(89 240 200 / 16%)                                                                 |
| input                                                                                   | **oklch(0.64 0 0)** (was 0.87, 1.40:1)                                                     | **oklch(0.52 0 0)** (was 0.92 at 14%, 1.38:1) | #808896                                                     | #6b7585                                 | rgb(46 34 22 / 55%)                                                                              | rgb(89 240 200 / 42%)                                                                 |
| ring, sidebar-ring, signal                                                              | ring **oklch(0.66 0.16 54)** (was 0.7 0.15 56, which is 2.6:1); signal today               | today                                         | #2f62f0                                                     | #6f95ff                                 | #8e1b1b                                                                                          | #59f0c8                                                                               |
| sidebar                                                                                 | today                                                                                      | today                                         | #ffffff                                                     | #1f2329                                 | #efe3c6                                                                                          | #071118                                                                               |
| chart-1…5                                                                               | today                                                                                      | today                                         | #2f62f0 #0f9d76 #ef7d1a #d63e6c #7c5cd6                     | #6f95ff #2fc79a #ff9a40 #ff6b95 #b39dff | #8e1b1b #3f6b3a #2b4a7d #a9781f #5b4631                                                          | #59f0c8 #7aa7ff #ffc94a #ff6f86 #b48cff                                               |
| warning                                                                                 | oklch(0.52 0.12 60)                                                                        | oklch(0.82 0.15 80)                           | #8a5a00                                                     | #f5b83d                                 | #7a4a0c                                                                                          | #ffc94a                                                                               |
| scrim / scrim-fg                                                                        | #121212 / #f5f5f5                                                                          | same                                          | #0f1115 / #eef0f3                                           | same                                    | #1f160d / #f1e6cb                                                                                | #03070a / #d8f6ee                                                                     |
| radius                                                                                  | 0.625rem                                                                                   | —                                             | 0.625rem                                                    | —                                       | 0.1875rem                                                                                        | 0.25rem                                                                               |
| grid-line                                                                               | color-mix(in oklch, var(--border) 55%, transparent)                                        | same                                          | rgb(20 24 31 / 7%)                                          | rgb(238 240 243 / 6%)                   | rgb(91 70 49 / 10%)                                                                              | rgb(47 143 120 / 12%)                                                                 |
| glow                                                                                    | 0 0 0 1px var(--signal), 0 0 14px -2px color-mix(in oklch, var(--signal) 70%, transparent) | same                                          | none                                                        | none                                    | none                                                                                             | 0 0 0 1px var(--signal), 0 0 12px color-mix(in oklch, var(--signal) 50%, transparent) |
| panel-shadow                                                                            | 0 24px 60px -30px color-mix(in oklch, var(--signal) 45%, transparent)                      | same                                          | 0 1px 2px rgb(20 24 31 / 6%), 0 4px 16px rgb(20 24 31 / 6%) | 0 1px 2px rgb(0 0 0 / 30%)              | inset 0 0 0 4px var(--card), inset 0 0 0 5px var(--input), 0 10px 30px -12px rgb(60 36 12 / 45%) | inset 0 0 40px rgb(89 240 200 / 4%)                                                   |
| dot-glow                                                                                | 0 0 8px var(--signal)                                                                      | same                                          | none                                                        | none                                    | none                                                                                             | 0 0 10px var(--signal)                                                                |
| font-heading / sans / mono                                                              | Sora / Onest / JetBrains Mono                                                              | same                                          | IBM Plex Sans / IBM Plex Sans / IBM Plex Mono               | same                                    | Cinzel / EB Garamond / EB Garamond                                                               | Chakra Petch / Chakra Petch / IBM Plex Mono                                           |

The values come from the prototype's skins. The surface tokens that the prototype gives as `rgba` over the background are stored as their opaque composite, so the contrast test checks the color that's actually shown. The scratch measurements made while writing this plan (to be confirmed by the test) are: the lowest body-text pair is Flat light `--muted-foreground` on `--muted` at 5.18:1, and the lowest 3:1 pair is Flat light `--ring` on `--background` at 4.46:1.

`--input` is darkened (or lightened, in dark modes) in Loreum and Flat so input borders meet 3:1 on every surface an input is drawn on. Measured while reconciling the plans (to be confirmed by the test): Loreum light 3.18 on `--background` and 3.34 on `--card`; Loreum dark 3.50 and 3.25 (3.18 on `--popover`); Flat light 3.13 and 3.57; Flat dark 3.62 and 3.21; Fantasy 3.22 and 3.38; Console 3.16 and 3.20. Fantasy and Console already pass with the prototype's values. `--border` (card and divider outlines) is decorative and keeps its current values; the 3:1 rule applies to the borders that identify a control.

- [ ] **Step 1: Write the failing contrast and coverage test** in `apps/web/app/themes.test.ts`

The test reads `themes.css` with `fs` and parses it with `postcss`. It builds each theme-mode token set like this:

1. Start from Loreum, using `:root` for light, plus `.dark` for dark.
2. Overlay `[data-project-theme="X"]`.
3. For dark, also overlay the `.dark[data-project-theme="X"]` rule.

It ignores every other selector. It parses colors with `culori`'s `parse`. A color with alpha is composited over the pair's background with `culori`'s `blend`, and a background with alpha is composited over `--background` first. Contrast comes from `wcagContrast`.

The test names are:

- `it.each(themeModes)("defines every theme token for %s in %s mode", …)`, where `themeModes` is built from `PROJECT_THEMES` × `supportedModes`, giving exactly 6 combinations. It asserts that the list of missing tokens equals `[]`, using the token list above.
- `it.each(bodyTextCases)("keeps %s readable on %s in %s %s mode (4.5:1)", …)` for these pairs:
  - `foreground` on `background`, `card`, `popover`, and `muted`
  - `card-foreground` on `card`, and `popover-foreground` on `popover`
  - `primary-foreground` on `primary`
  - `muted-foreground` on `background` and `muted`
  - `secondary-foreground` on `secondary`, and `accent-foreground` on `accent`
  - `sidebar-foreground` on `sidebar`
  - `destructive` on `background`, and `warning` on `background`
  - `scrim-foreground` on `scrim`

  Each asserts `contrast >= 4.5`, and the failure message names the pair and ratio.

- `it.each(focusCases)("keeps the focus ring visible on the background in %s %s mode (3:1)", …)`, which checks `ring` on `background` at 3 or more.
- `it.each(inputBorderCases)("keeps input borders visible on %s in %s %s mode (3:1)", …)`, which checks `input` on `background`, `card`, and `popover` at 3 or more. An `input` with alpha is composited over the surface it's checked on.
- `"fails a pair below the threshold"`: run the pair checker on an inline CSS fixture `:root{--background:#ffffff;--foreground:#aaaaaa}` and expect `[{ pair: "foreground on background", ratio: 2.32, needed: 4.5 }]`. This proves the checker reports failures, so the suite isn't passing vacuously.

The pair checker is a test-local function, `checkPairs(tokens, pairs, threshold): { pair: string; ratio: number; needed: number }[]`, with ratios rounded to 2 decimals.

- [ ] **Step 2: Run it and confirm it fails**

Run: `pnpm --filter web test -- app/themes.test.ts`
Expected: FAIL. `themes.css` doesn't exist yet. After you create an empty file, the coverage cases fail for flat, fantasy, and console, the Loreum light focus case fails at 2.64:1, and the Loreum input border cases fail at about 1.4:1.

- [ ] **Step 3: Implement**

- Create `themes.css` from the token table. Order the blocks as Loreum light, Loreum dark, Flat light, Flat dark, Fantasy, then Console.
- Font role variables: each theme block sets the three role variables, for example `--font-heading: var(--font-cinzel)`. They resolve because the next/font variable classes now sit on `<html>`.
- `fonts.ts` calls `next/font/google` once per family, with `subsets: ["latin"]`, `preload: false`, and a variable named after the family:

  | Family         | Variable                | Weights                        |
  | -------------- | ----------------------- | ------------------------------ |
  | Sora           | `--font-sora`           | (variable font)                |
  | Onest          | `--font-onest`          | (variable font)                |
  | JetBrains_Mono | `--font-jetbrains-mono` | (variable font)                |
  | IBM_Plex_Sans  | `--font-ibm-plex-sans`  | 400 500 600 700                |
  | IBM_Plex_Mono  | `--font-ibm-plex-mono`  | 400 500                        |
  | Cinzel         | `--font-cinzel`         | 500 700                        |
  | EB_Garamond    | `--font-eb-garamond`    | 400 500 600, plus italic style |
  | Chakra_Petch   | `--font-chakra-petch`   | 400 500 600                    |

  It exports `fontVariables: string`, the joined `.variable` class names.

- Loreum's fonts also switch to `preload: false`. A Fantasy page must not download Sora. The trade-off is that marketing pages discover their fonts from the stylesheet instead of a preload link.
- Add the devDependencies with `pnpm --filter web add -D culori @types/culori`. culori implements the CSS Color 4 OKLCH conversion and WCAG contrast, and those conversions shouldn't be hand-rolled.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `pnpm --filter web test -- app/themes.test.ts`, then `pnpm --filter web check-types`, then `pnpm --filter web build`
Expected: PASS, and the build reports no CSS `@import` warning. If a pair fails, adjust that token in `themes.css` toward the prototype's hue. Never lower the threshold.

- [ ] **Step 5: Commit** (`apps/web/app/themes.css`, `themes.test.ts`, `fonts.ts`, `globals.css`, `layout.tsx`, `apps/web/lib/themes/project-themes.ts`, `apps/web/package.json`, `pnpm-lock.yaml`): "Define the four theme token sets and check their contrast"

---

### Task 4: Theme runtime: first paint, mode lock, and scope

**Files:**

- Create: `apps/web/lib/themes/boot-script.ts`, `runtime.ts`, `project-theme-scope.tsx`, `use-project-theme.ts`, `theme-cookie.ts`
- Modify: `apps/web/app/layout.tsx` (the inline script becomes `THEME_BOOT_SCRIPT`)
- Modify: `apps/web/components/use-theme.tsx`. `toggleTheme` calls `setUserMode`, the OS listener moves into the runtime, and the hook returns `modeLocked`. Its `MutationObserver` uses `attributeFilter: ["class", "data-mode-lock"]`, so `modeLocked` updates when a locked theme is applied without a mode change (a light-mode person entering Fantasy changes no class).
- Modify: `apps/web/app/themes.css`. Add `html[data-project-theme-pending] body { visibility: hidden; }`.
- Test: `apps/web/lib/themes/boot-script.test.ts`, `project-theme-scope.test.tsx`, `theme-cookie.test.ts`

**Interfaces:**

- Consumes: `PROJECT_THEMES` and `MODE_LOCK` (Task 3), which are interpolated into the script string with `JSON.stringify`, so the list exists once.
- Produces these DOM attributes on `<html>`:
  - `data-project-theme="<theme>"`, present only inside a themed scope.
  - `data-mode-lock="light|dark"`, present only for Fantasy and Console.
  - `data-project-theme-pending`, present while the theme is unknown.
  - The existing `dark` class and `style.colorScheme` stay the source of truth for mode.
- Produces `window.__loreumTheme: LoreumThemeRuntime`, defined by the boot script:
  ```ts
  interface LoreumThemeRuntime {
    /**
     * Unknown values apply "loreum". When slug is non-null, remembers the theme for slug in
     * localStorage, and on a workspace page (pathname under /projects/) also in the project's
     * theme cookie. Clears pending.
     */
    applyProjectTheme(theme: string, slug: string | null): void;
    /** Removes theme, lock, and pending; applies the person's own mode. */
    clearProjectTheme(): void;
    /** Stores the person's choice; applies it unless a lock is active. */
    setUserMode(mode: "light" | "dark"): void;
    rememberedProjectTheme(slug: string): ProjectTheme | null;
    rememberProjectThemes(
      entries: { slug: string; theme: ProjectTheme }[],
    ): void;
    markProjectThemePending(): void;
  }
  ```
- Produces typed wrappers in `runtime.ts` with the same names, which call `window.__loreumTheme`, plus `THEME_STORAGE_KEY = "loreum-theme"` and `PROJECT_THEME_CACHE_KEY = "loreum-project-themes"`. The cache is one JSON object of slug to theme, capped at 100 entries, and the oldest entries are dropped first.
- Produces the project theme cookie, written by `applyProjectTheme` when it has a slug and `location.pathname` starts with `/projects/`: name `PROJECT_THEME_COOKIE = "loreum-project-theme"`, value the theme, `Path=/projects/<encodeURIComponent(slug)>`, `Max-Age=31536000`, `SameSite=Lax`. The path scope means the browser sends each project's cookie only with that project's workspace requests, so one cookie name serves every project and no request carries the whole cache. Wiki pages don't write it: the wiki's server render already knows the theme, and writing it there would set a cookie for every public world a visitor opens. Wiki pages still update the localStorage cache. A cookie write that throws is ignored, like a storage error.
- Produces `apps/web/lib/themes/theme-cookie.ts` (server-safe): `PROJECT_THEME_COOKIE` and `projectThemeFromCookie(value: string | undefined): ProjectTheme | null`, which returns null for a missing value or one outside `PROJECT_THEMES`.
- Produces `ProjectThemeScope({ slug, theme }: { slug: string; theme: ProjectTheme | null }): null`, a client component:
  - In `useLayoutEffect`, if `theme` is set, it calls `applyProjectTheme(theme, slug)`.
  - If `theme` is null and the slug is remembered, it applies the remembered theme.
  - Otherwise it calls `markProjectThemePending()`.
  - Cleanup calls `clearProjectTheme()`.
- Produces `ProjectThemeScript({ slug, theme }): JSX.Element`, a server-safe inline script. Its body is `window.__loreumTheme.applyProjectTheme(<json theme>,<json slug>)`, with `<` escaped as `<`.
- Produces `useProjectTheme(): { theme: ProjectTheme; mode: "light" | "dark" }`. It observes `<html>`'s `class` and `data-project-theme`, returns `"loreum"` when no attribute is set, and its server snapshot is `{ theme: "loreum", mode: "dark" }`.
- Produces `useTheme(): { theme: "light" | "dark"; toggleTheme(): void; modeLocked: boolean }`. It re-renders on changes to `<html>`'s `class` and `data-mode-lock`.

**What the boot script does** (ES5 inside a template string, wrapped in try/catch so it can't break the page):

1. It defines the runtime.
2. It finds the scope slug from `location.pathname`. A path of `/projects/<slug>` or `/worlds/<slug>` gives a slug, but `/projects` and `/worlds` alone don't. The slug segment is run through `decodeURIComponent`, and a failed decode is treated as no scope.
3. With a scope, it applies the remembered theme if there is one. If not, it marks the page pending, and clears pending on `DOMContentLoaded` and after a 3000 ms timeout (only if still pending), so an unknown world or an error page is never left blank.
4. Without a scope, it applies the person's mode.
5. It registers one `prefers-color-scheme` listener. The listener re-applies the person's mode only when no choice is stored and no lock is active.
6. A thrown `localStorage` error, a missing key, or a value outside `PROJECT_THEMES` all count as "not remembered".

- [ ] **Step 1: Write the failing tests**

`boot-script.test.ts` evaluates `new Function(THEME_BOOT_SCRIPT)()` after it sets `window.history.replaceState(null, "", path)`, seeds `localStorage`, and stubs `matchMedia`. The stub is a test-local fake with a `setDark(bool)` that fires `change`. Reset `<html>` attributes and storage in `beforeEach`. Each test asserts the complete snapshot `{ theme: html.dataset.projectTheme ?? null, lock: html.dataset.modeLock ?? null, pending: html.hasAttribute("data-project-theme-pending"), dark: html.classList.contains("dark") }`.

| Test                                                                               | Setup                                                                                  | Expected                                                           |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| "paints a remembered Fantasy world light even when the person prefers dark"        | path `/worlds/ashen`, cache `{"ashen":"fantasy"}`, stored `dark`                       | `{ theme: "fantasy", lock: "light", pending: false, dark: false }` |
| "paints a remembered Console workspace dark for a person who prefers light"        | `/projects/ashen/timeline`, `{"ashen":"console"}`, stored `light`                      | `{ theme: "console", lock: "dark", pending: false, dark: true }`   |
| "keeps the person's mode in a Flat world"                                          | `/worlds/ashen`, `{"ashen":"flat"}`, stored `dark`                                     | `{ theme: "flat", lock: null, pending: false, dark: true }`        |
| "hides an unremembered world until its theme is known"                             | `/worlds/ashen`, empty cache, OS light                                                 | `{ theme: null, lock: null, pending: true, dark: false }`          |
| "shows the page once the document is parsed even if no theme arrived"              | as above, then `document.dispatchEvent(new Event("DOMContentLoaded"))`                 | `pending: false`                                                   |
| "leaves the projects list on Loreum"                                               | `/projects`, `{"projects":"console"}`                                                  | `{ theme: null, lock: null, pending: false, dark: <OS> }`          |
| "finds the remembered theme of a world whose address is in another script"         | `/worlds/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0`, `{"фортуна":"console"}`          | `theme: "console"`                                                 |
| "treats an unknown remembered value as not remembered"                             | `{"ashen":"neon"}`                                                                     | `pending: true, theme: null`                                       |
| "survives storage that throws"                                                     | `localStorage.getItem` stubbed to throw                                                | `pending: true`, no exception                                      |
| "ignores an OS switch to dark inside a Fantasy world, and keeps the stored choice" | Fantasy applied, no stored choice, `setDark(true)`                                     | `dark: false`, `localStorage.getItem("loreum-theme") === null`     |
| "keeps a person's stored choice when they toggle inside Console"                   | Console applied, stored `light`, call `setUserMode("dark")` then `clearProjectTheme()` | after clear `dark: true`, stored `"dark"`                          |

`project-theme-scope.test.tsx` installs the runtime through the boot script on path `/`, then renders `ProjectThemeScope`:

- "applies the world's theme and remembers it for the next visit": render `{ slug: "ashen", theme: "console" }`. The snapshot shows console, dark, and locked, and `JSON.parse(localStorage["loreum-project-themes"])` equals `{ ashen: "console" }`.
- "returns to Loreum in the person's own mode when the workspace is left": stored `light`, render Fantasy, then unmount. The snapshot is `{ theme: null, lock: null, pending: false, dark: false }`.
- "switches straight from one world's theme to another's": rerender with `{ slug: "brine", theme: "flat" }`. The snapshot shows flat and no lock.
- "uses the remembered theme while the project is still loading": cache `{ashen:"fantasy"}`, then render `{ slug: "ashen", theme: null }`. The snapshot shows fantasy.
- "hides the page while an unremembered project loads": render `{ slug: "new", theme: null }`. `pending` is true.
- "escapes markup in the server-rendered script": `renderToStaticMarkup(<ProjectThemeScript slug="a</script><b>" theme="flat" />)` doesn't contain `</script><b>`, and does contain `</script>`.
- "remembers the theme in a cookie scoped to the project's workspace": set the path to `/projects/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0`, then render `{ slug: "фортуна", theme: "fantasy" }` with `document.cookie` spied through a setter stub. The single write equals `loreum-project-theme=fantasy; Path=/projects/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0; Max-Age=31536000; SameSite=Lax`.
- "remembers a wiki visit's theme without writing a workspace cookie": set the path to `/worlds/ashen`, then render `{ slug: "ashen", theme: "console" }` with the same setter stub. The stub records no write, and the cache equals `{ ashen: "console" }`.
- `theme-cookie.test.ts`, "reads only the four themes from the cookie": `[undefined, "", "neon", "console"].map(projectThemeFromCookie)` equals `[null, null, null, "console"]`.

- [ ] **Step 2: Run them and confirm they fail**

Run: `pnpm --filter web test -- lib/themes`
Expected: FAIL. The modules don't exist yet.

- [ ] **Step 3: Implement** the modules from the Interfaces block. In `layout.tsx`, swap the old inline script for `THEME_BOOT_SCRIPT`, keeping it in `<head>`. Rewrite the header comment in `use-theme.tsx` to say that the runtime in `lib/themes/boot-script.ts` owns mode, and that the hook only observes it.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `pnpm --filter web test -- lib/themes components lib/auth-context.test.tsx lib/drafts.test.ts`
Expected: PASS. The auth and drafts tests must still see only the `loreum-theme` key after sign-out flows that never enter a project.

- [ ] **Step 5: Commit**: "Apply the project theme and its mode lock before first paint"

---

### Task 5: Theme the workspace and the wiki

**Files:**

- Move today's client `apps/web/app/projects/[slug]/layout.tsx` to `apps/web/app/projects/[slug]/project-workspace-layout.tsx` with `git mv` (export `ProjectWorkspaceLayout`). In it, render `<ProjectThemeScope slug={params.slug} theme={project?.theme ?? null} />` as the first child of both the loading branch and the loaded branch. On a failed fetch, the `catch` redirect unmounts the scope, which clears pending.
- Create a server `apps/web/app/projects/[slug]/layout.tsx`. It takes the slug from `decodeRouteParams(await params)` (`lib/route-params.ts`), as `app/worlds/[slug]/layout.tsx` does, because Next passes route params percent-encoded and the runtime caches decoded slugs. It reads `(await cookies()).get(PROJECT_THEME_COOKIE)?.value`, passes it through `projectThemeFromCookie`, and when that gives a theme, renders `<ProjectThemeScript slug={slug} theme={theme} />` before `<ProjectWorkspaceLayout>{children}</ProjectWorkspaceLayout>`. A repeat visit therefore gets the theme in the server HTML. A first visit on a device has no cookie and keeps the pending behavior: no Loreum flash, and a blank page in the visitor's own mode until the project loads. Reading cookies makes only this already-authenticated segment dynamic; the marketing pages and the wiki are unaffected.
- Modify: `apps/web/app/worlds/[slug]/layout.tsx`. Render `<ProjectThemeScript slug={world.slug} theme={world.theme} />`, then `<ProjectThemeScope …>`, then `WikiShell`. The theme comes from the same cached `wikiGet("/worlds/<slug>")` call, so a theme change reaches the wiki when that cache refreshes (`WIKI_REVALIDATE_SECONDS`), the same way other world settings do. No new invalidation is needed.
- Modify: `apps/web/app/projects/page.tsx`. Once the list loads, call `rememberProjectThemes(projects.map(({ slug, theme }) => ({ slug, theme })))`, so the first open from the list paints in the right theme.
- Modify: `apps/web/components/app-bar.tsx`. `ThemeToggle` returns `null` when `modeLocked`.
- Test: `apps/web/components/app-bar.test.tsx` (create it if missing), `apps/web/app/projects/[slug]/layout.test.tsx`

**Interfaces:**

- Consumes: `ProjectThemeScope`, `ProjectThemeScript`, `rememberProjectThemes`, `PROJECT_THEME_COOKIE`, `projectThemeFromCookie`, and `useTheme().modeLocked` (Task 4); `WikiOverview.theme` and `Project.theme` (Task 1, which must land first).

- [ ] **Step 1: Write the failing tests**

- "hides the light/dark switch inside a world whose theme fixes the mode": install the runtime, apply `console`, and render `AppBar` with `usePathname` mocked to `/projects/ashen`. Expect `screen.queryByRole("button", { name: /Switch to (light|dark) theme/ })` to be `null`.
- "offers the light/dark switch inside a Flat world": apply `flat`. Expect the button `Switch to light theme` to be present, with dark from the stored choice.
- "removes the light/dark switch when a Fantasy world opens after the bar has rendered": stored `light`, render `AppBar` with no theme applied, and confirm the switch is present. Then apply `fantasy` inside `act`. The switch is gone. Fantasy in light mode changes no class, so this fails unless `useTheme` watches `data-mode-lock`.
- In `layout.test.tsx`, "renders the remembered theme script with the decoded slug of a world in another script": mock `next/headers` so the cookie reads `console`, and mock `./project-workspace-layout` to render its children. Render `await ProjectLayout({ params: Promise.resolve({ slug: "%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0" }), children: null })` with `renderToStaticMarkup`. The markup contains `applyProjectTheme("console","фортуна")`.

- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --filter web test -- components/app-bar.test.tsx "app/projects/[slug]/layout.test.tsx"`. Expected: the first and third tests FAIL because the switch is still rendered, and the layout test FAILS because the server layout doesn't exist yet.

- [ ] **Step 3: Implement** the wiring from the Files list.

- [ ] **Step 4: Run the tests and confirm they pass**, then check in a real browser

- Run `pnpm --filter web test`. Expected: PASS.
- Start the API and web (`pnpm dev`, with the API on 3021 and web on 3020) against the dev database. Then use the Playwright MCP tools (`browser_navigate`, `browser_evaluate`, `browser_network_requests`, and `browser_emulate_media` with `colorScheme: "dark"`):
  1. Set a public world to `fantasy` through the API. With the OS in dark mode and an empty cache, load `/worlds/<slug>`. Then run `browser_evaluate(() => performance.getEntriesByType("paint"))`. Inject a `requestAnimationFrame` probe at page start with `addInitScript`, recording `documentElement.dataset.projectTheme` and `classList.contains("dark")` on the first frame. Expected: `fantasy` and `false` on the first frame.
  2. Load `/projects/<slug>` for a Console project with an empty cache and no cookie. The first frame reports `pending` (hidden), and the next visible frame reports console and dark. Reload: the first frame reports console and dark. Then clear `localStorage` but keep cookies, and reload: the server HTML contains the `applyProjectTheme("console", …)` script, and the first frame reports console and dark.
  3. Click the logo to go to `/`. Expected: no `data-project-theme`, and the mode equals the stored choice.
  4. Check network requests on `/` and on the Fantasy world. Font files for Cinzel and EB Garamond appear only on the Fantasy world, and no Sora, Onest, or Chakra Petch files appear there (JetBrains Mono doesn't appear either, because Fantasy uses Garamond for mono).

  Record the observed values in the task report.

- [ ] **Step 5: Commit**: "Theme the workspace and the public wiki"

---

### Task 6: Theme picker in the create dialog and in settings

**Files:**

- Create: `apps/web/components/theme-picker.tsx`, `apps/web/components/project-theme-panel.tsx`, `apps/web/lib/use-plain-project-setting.ts`
- Modify: `apps/web/components/dialogs/create-project-dialog.tsx`, `apps/web/app/projects/[slug]/settings/page.tsx` (render `<ProjectThemePanel />` after `ProjectDetailsPanel`)
- Modify: `apps/web/components/project-details-panel.tsx`. Replace `handleUsePronouns` and its `pronounsSaving`/`pronounsError` state with `usePlainProjectSetting("usePronouns")`.
- Test: `apps/web/components/theme-picker.test.tsx`, `create-project-dialog.test.tsx`, `settings-panels.test.tsx`, and the existing `project-details-panel.test.tsx` (unchanged, must still pass)

**Interfaces:**

- Consumes: `ProjectTheme` and `Project.theme` (Task 1, which must land first), `PROJECT_THEME_OPTIONS` (Task 3), `rememberProjectThemes` (Task 4), and `useProject()` with `setProject` (`lib/project-context`).
- Produces `usePlainProjectSetting<K extends "usePronouns" | "theme">(key: K): { save(value: Project[K]): Promise<boolean>; saving: boolean; error: string | null }`, extracted from `handleUsePronouns`:
  - `save` ignores a call while one is in flight and returns `false`. Otherwise it clears `error`, sends `PATCH /projects/:slug` with `{ [key]: value }`, calls `setProject(updated)`, and returns `true`.
  - On failure it sets `error` to the `ApiError` message, or "Couldn't save the setting.", and returns `false`.
  - The Use pronouns switch and `ProjectThemePanel` both use it, so there's one save-on-change implementation for plain settings.
- Produces `ThemePicker({ value, onChange, disabled, "aria-labelledby" }: { value: ProjectTheme; onChange(theme: ProjectTheme): void; disabled?: boolean; "aria-labelledby"?: string })`:
  - It's a `role="radiogroup"` of four `role="radio"` buttons with `aria-checked`. Arrow keys move the selection, and only the checked radio is tabbable.
  - Each option shows a preview: a small box with `data-project-theme={value}` that uses only token classes (`bg-background`, `bg-card`, `bg-primary`, `bg-muted`, `text-foreground`, and `font-display`), plus the label and description.
  - A preview renders text in its theme's display font, so opening the picker downloads those four display faces. This is the one place more than the active theme's fonts load.
- Produces `ProjectThemePanel()`. It's a settings section headed "Theme", with the description "How this world looks in the workspace and on its public wiki. Changing it is not recorded in history." It saves on selection, with no Save button:
  - It shows the chosen theme at once and calls `usePlainProjectSetting("theme").save(theme)`.
  - The picker is disabled while `saving`.
  - When `save` returns `false`, it reverts the selection to `project.theme` and shows `error`.

- [ ] **Step 1: Write the failing tests**

- `theme-picker.test.tsx`:
  - "marks the chosen theme as checked": render `value="flat"`. Then `["Loreum", "Flat", "Fantasy", "Console"].map(label => screen.getByRole("radio", { name: new RegExp(`^${label}`) }).getAttribute("aria-checked"))` equals `["false", "true", "false", "false"]`, and `getAllByRole("radio")` has exactly those four radios.
  - "moves the choice with the arrow keys": press ArrowRight on Flat, and `onChange` is called with `"fantasy"`.
- `create-project-dialog.test.tsx`:
  - Extend the success test. The body now includes `theme: "loreum"`.
  - Add "sends the chosen theme with the new project": click the `Console` radio, then submit. The POST body equals `JSON.stringify({ name: "Second World", description: undefined, visibility: "PRIVATE", theme: "console" })`.
  - Add "treats a changed theme as unsaved input": choose `Fantasy`, then close. The unsaved-changes guard asks first. Follow the existing guard tests' pattern.
- `settings-panels.test.tsx`:
  - "saves a new theme as soon as it is chosen": click `Fantasy`. `api` is called with `("/projects/ashen", { method: "PATCH", body: JSON.stringify({ theme: "fantasy" }) })`, and `setProject` receives the returned project.
  - "puts the previous theme back when saving fails": `api` rejects with `new ApiError(500, {}, "Server error")`. `Loreum` is checked again, and "Server error" is shown.

- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --filter web test -- components/theme-picker.test.tsx components/dialogs/create-project-dialog.test.tsx components/settings-panels.test.tsx components/project-details-panel.test.tsx`. Expected: the new tests FAIL, and `project-details-panel.test.tsx` passes.

- [ ] **Step 3: Implement**

- Extract `usePlainProjectSetting` from `handleUsePronouns` first, switch the Use pronouns switch to it, and confirm `project-details-panel.test.tsx` still passes before building `ProjectThemePanel` on it.
- The dialog adds a `theme` state with default `"loreum"`. `reset()` restores it, `dirty` includes `theme !== "loreum"`, and the POST body sends `theme`.
- Label the dialog's picker "Theme", with the help line "You can change this later in settings."
- Before calling `onCreated`, the dialog calls `rememberProjectThemes([{ slug: project.slug, theme: project.theme }])`.

- [ ] **Step 4: Run the tests and confirm they pass.** Expected: PASS.

- [ ] **Step 5: Commit**: "Choose a world's theme when creating it and in settings"

---

### Task 7: Theme-only touches and components that drew their own colors

**Files:**

- Modify: `apps/web/components/signal-panel.tsx`:
  - Add `data-slot="signal-frame"` on the frame, `data-slot="signal-corner"` on each corner, `data-slot="signal-dot"` on the dot, and `data-slot="signal-panel-header"` on the header bar.
  - The frame's shadow becomes `shadow-[var(--panel-shadow)]`, and the dot's becomes `shadow-[var(--dot-glow)]`.
- Modify: `apps/web/components/gallery/gallery-lightbox.tsx`:
  - `bg-neutral-950` becomes `bg-scrim`, and `text-neutral-100`, `-300`, and `-400` become `text-scrim-foreground`, `/85`, and `/70`.
  - The header buttons' `hover:bg-white/10 hover:text-white dark:hover:bg-white/10` becomes `hover:bg-scrim-foreground/10 hover:text-scrim-foreground dark:hover:bg-scrim-foreground/10`.
  - The nav buttons' `bg-black/55 text-white hover:bg-black/75 focus-visible:ring-white/60` becomes `bg-scrim/55 text-scrim-foreground hover:bg-scrim/75 focus-visible:ring-scrim-foreground/60`.
- Modify: `apps/web/components/workspace/status-section.tsx:181,329` and `api-keys-panel.tsx:90,97,134`. `text-amber-600 dark:text-amber-400` becomes `text-warning`, `border-amber-500/30 bg-amber-500/5` becomes `border-warning/30 bg-warning/5`, and `border-amber-500/20` becomes `border-warning/20`.
- Modify: `apps/web/app/globals.css`. Add `--color-warning: var(--warning)`, `--color-scrim: var(--scrim)`, and `--color-scrim-foreground: var(--scrim-foreground)` to `@theme inline`.
- Modify: `apps/web/app/themes.css`. Add a "Theme touches" section. All of it is keyed on the attribute, so components don't branch:
  - **Flat:**
    - `[data-slot="signal-corner"]` gets `display: none`.
    - `.eyebrow` gets `text-transform: none; letter-spacing: .02em; font: 600 0.75rem var(--font-sans)`.
  - **Fantasy:**
    - Signal corners are hidden.
    - Drop caps: `.wiki-prose > p:first-of-type::first-letter` gets `float: left; font: 700 2.6em/0.8 var(--font-heading); margin: 4px 6px 0 0; color: var(--primary)`.
    - Ink rules: `hr` and `.wiki-article h2` get `border-bottom: 3px double var(--input)`, with `hr` using `border-top` instead.
    - `.eyebrow` gets `font-family: var(--font-heading); text-transform: none; letter-spacing: .1em; color: var(--primary)`.
    - Headings get `letter-spacing: .02em`.
  - **Console:**
    - `[data-slot="signal-corner"]` gets `width: 18px; height: 18px; border-width` 3px on its two sides, with `border-color: var(--primary)`.
    - Striped headers: `[data-slot="signal-panel-header"]` and `[data-slot="card-header"]` get `background: repeating-linear-gradient(90deg, rgb(89 240 200 / 7%) 0 2px, transparent 2px 8px)`.
    - `.eyebrow` gets `color: var(--primary)`.
    - `h1` and `h2` get `text-transform: uppercase; letter-spacing: .06em`.
  - **Loreum:** nothing. Today's brackets and glow come from its token values.
- Review only, changing only what a grep finds: `components/timeline-chart/**`, `components/rich-text/**` and `rich-text.css`, and `components/wiki/wiki-prose.css`.
- Test: the verification grep in Step 2 and the browser check in Step 4.

**Interfaces:**

- Consumes: the Task 3 tokens.
- Produces: `data-slot` names `signal-frame`, `signal-corner`, `signal-dot`, and `signal-panel-header`, which the galaxy plan may target. Produces the Tailwind colors `warning`, `scrim`, and `scrim-foreground`.

- [ ] **Step 1: Run the guard grep and record the baseline**

Run, from `apps/web`:
`grep -rnE "\b(neutral|zinc|slate|gray|stone|amber)-[0-9]|bg-(black|white)|text-(black|white)|ring-(black|white)|#[0-9a-fA-F]{6}\b|rgba?\(" components/gallery components/timeline-chart components/rich-text components/workspace components/wiki components/signal-panel.tsx components/api-keys-panel.tsx --include=*.tsx --include=*.css | grep -v "\.test\."`
The `\b` keeps `-translate-1/2` (`timeline-chart/chart-event.tsx`) from matching `slate-1`.
Expected now: exactly 11 lines, `gallery-lightbox.tsx` lines 126, 140, 149, 162, 188, and 213, `status-section.tsx` lines 181 and 329, and `api-keys-panel.tsx` lines 90, 97, and 134.

- [ ] **Step 2: Implement the files above, then rerun the grep.** Expected: no output. If the timeline chart or rich-text editor show up, convert them to tokens and list them in the task report, because the spec asks the builder to name every component they changed. User-chosen colors aren't theme colors and stay as they are: era colors (`era-form.tsx`), tag colors, and entity-type colors.

- [ ] **Step 3: Run the web suite.** Run `pnpm --filter web test`. Expected: PASS. The gallery and status tests query by role and text, not by color class.

- [ ] **Step 4: Check in a real browser.** With the dev servers from Task 5, open an entity page, its gallery lightbox, the timeline, a wiki article, and settings in each theme and mode, and take a `browser_take_screenshot` of each. Check that:
  - Focus rings are visible when tabbing through settings.
  - The Fantasy drop cap appears on the first paragraph of a wiki article.
  - The Console panel headers are striped.

  Keep the screenshots out of the repo.

- [ ] **Step 5: Commit**: "Give each theme its own touches and drop fixed colors from themed pages"

---

### Task 8: Scene theme values for the galaxy

**Files:**

- Create: `apps/web/lib/themes/scene.ts`
- Test: `apps/web/lib/themes/scene.test.ts`, `apps/web/app/themes.test.ts`

**Interfaces:**

- Consumes: `ProjectTheme` (Task 1, which must land first), and the `themes.css` tokens and the token parser in `themes.test.ts` (Task 3).

**Interfaces (published to the galaxy plan):**

```ts
export type SceneExtraKind =
  "stars" | "dust" | "grid" | "flatgrid" | "rhumb" | "polar" | "sweep";
export interface SceneExtra {
  kind: SceneExtraKind;
  color: string;
  minorColor?: string;
  opacity: number;
}
export interface SceneTheme {
  /** Canvas clear color; null leaves the canvas transparent over the page background (Fantasy's parchment). */
  background: string | null;
  fog: { color: string; density: number };
  node: { card: string; ink: string };
  typeColors: {
    CHARACTER: string;
    LOCATION: string;
    ORGANIZATION: string;
    ITEM: string;
  };
  /** mixTypeColors: background edges blend their two ends' type colors into the edge color (Flat, prototype line 1294). */
  edge: {
    color: string;
    width: number;
    focusWidth: number;
    baseOpacity: number;
    blending: "additive" | "normal";
    mixTypeColors: boolean;
  };
  signal: string;
  /** CSS color with alpha behind or around DOM labels over the canvas (the prototype's --halo). */
  labelHalo: string;
  /** UnrealBloom strength; 0 means no bloom pass. */
  bloom: number;
  extras: SceneExtra[];
  /** Node and edge label weight; the family is the theme's display font (readThemeFont("display")). */
  labelWeight: 600 | 700;
  /** Which node artwork set to draw: "heraldic" uses seal/star/shield/diamond (prototype FANTASY_SHAPE). */
  nodeArtwork: "standard" | "heraldic";
}
export function sceneTheme(
  theme: ProjectTheme,
  mode: "light" | "dark",
): SceneTheme;
/** Resolved font-family list for a role, read from getComputedStyle(document.documentElement), for canvas text. */
export function readThemeFont(role: "display" | "body" | "mono"): string;
```

Values come from prototype lines 614-642 and 816-823, with colors written as `#rrggbb` strings:

|                                                    | Loreum dark                         | Loreum light                    | Flat light                      | Flat dark                       | Fantasy                         | Console                               |
| -------------------------------------------------- | ----------------------------------- | ------------------------------- | ------------------------------- | ------------------------------- | ------------------------------- | ------------------------------------- |
| background                                         | #0f0f0f                             | #f8f8f8                         | #eef0f3                         | #1a1d23                         | null                            | #060b10                               |
| fog color / density                                | #0f0f0f / 0.0012                    | #f8f8f8 / 0.0012                | #eef0f3 / 0.0007                | #1a1d23 / 0.0007                | #e6d6b2 / 0.0011                | #060b10 / 0.0013                      |
| node card / ink                                    | #1c1c1c / #e4e4e4                   | #ffffff / #1b1b1b               | #ffffff / #14181f               | #1a1d23 / #eef0f3               | #f3e8cc / #2e2216               | #071015 / #d8f6ee                     |
| types C/L/O/I                                      | #43c2cf #6fc082 #a486d7 #ef656b     | #00828d #33854a #664893 #b6303e | #2f62f0 #0f9d76 #ef7d1a #d63e6c | #6f95ff #2fc79a #ff9a40 #ff6b95 | #8e1b1b #3f6b3a #2b4a7d #a9781f | #59f0c8 #7aa7ff #ffc94a #ff6f86       |
| edge color, width/focus/base, blending             | #8a8a8a, 1.1/2.2/0.34, additive     | #9b9b9b, 1.1/2.2/0.34, normal   | #a9b1bd, 1.6/3/0.55, normal     | #56606e, 1.6/3/0.55, additive   | #5b4631, 1.3/2.6/0.5, normal    | #3f9e88, 1/2/0.4, additive            |
| edge mixTypeColors                                 | false                               | false                           | true                            | true                            | false                           | false                                 |
| signal                                             | #f79643                             | #db7213                         | #14181f                         | #eef0f3                         | #8e1b1b                         | #59f0c8                               |
| labelHalo (prototype lines 17, 23, 31, 35, 41, 46) | rgb(15 15 15 / 90%)                 | rgb(248 248 248 / 95%)          | rgb(238 240 243 / 95%)          | rgb(26 29 35 / 95%)             | rgb(241 230 203 / 90%)          | rgb(6 11 16 / 90%)                    |
| bloom                                              | 0.32                                | 0                               | 0                               | 0                               | 0                               | 0.55                                  |
| extras                                             | stars #b0b0b0 .55, dust #8a8a8a .35 | grid #cfcfcf/minor #e2e2e2 .7   | flatgrid #14181f .07            | flatgrid #eef0f3 .06            | rhumb #5b4631 .1                | polar #2f8f78 .07, sweep #59f0c8 .012 |
| labelWeight, nodeArtwork                           | 600, standard                       | 600, standard                   | 700, standard                   | 700, standard                   | 700, heraldic                   | 600, standard                         |

`sceneTheme("fantasy", "dark")` returns the Fantasy values, and `sceneTheme("console", "light")` returns the Console values. Locked themes ignore the mode argument, so a caller that passes the wrong mode still gets the right scene.

`edge.mixTypeColors` and `labelHalo` were added while reconciling with the galaxy plan, which needs them for Flat's edges and for its DOM label layer. The galaxy plan reads every scene value from `sceneTheme()` and `readThemeFont()`; there are no `--scene-*` CSS variables.

- [ ] **Step 1: Write the failing tests**
  - "gives Console its dark scene with bloom and the polar sweep": `sceneTheme("console", "dark")` `toEqual` the full Console column as an object literal.
  - "gives Fantasy a transparent canvas over the parchment whatever mode is asked for": `sceneTheme("fantasy", "dark")` `toEqual` `sceneTheme("fantasy", "light")`, and its `background` is `null`.
  - "uses bloom only in Loreum dark and Console": map every theme and supported mode to `bloom > 0`, which equals `{ "loreum/light": false, "loreum/dark": true, "flat/light": false, "flat/dark": false, "fantasy/light": false, "console/dark": true }`. That matches spec line 339.
  - In `themes.test.ts`, "keeps the galaxy's scene colors in step with the theme tokens": for Flat light, Flat dark, Fantasy, and Console, the scene's colors equal the CSS tokens of the same theme and mode, compared as `culori` `formatHex` values. The scene `background` (or `fog.color` for Fantasy, whose background is `null`) equals `--background`, `signal` equals `--primary` (the prototype's scene accent), `node.ink` equals `--foreground`, and `typeColors` CHARACTER, LOCATION, ORGANIZATION, and ITEM equal `--chart-1` to `--chart-4`. Loreum is left out because its tokens are oklch values that the scene approximates in hex. Changing a palette in one file then fails this test until the other file matches.
  - "reads the theme's display font for canvas labels": set `document.documentElement.style.setProperty("--font-heading", "'Cinzel', Georgia, serif")`. Then `readThemeFont("display")` returns `"'Cinzel', Georgia, serif"`.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --filter web test -- lib/themes/scene.test.ts app/themes.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `scene.ts` as a `Record<ProjectTheme, { light?: SceneTheme; dark?: SceneTheme }>` lookup plus the two functions.
- [ ] **Step 4: Run the tests and confirm they pass.** Expected: PASS.
- [ ] **Step 5: Commit**: "Add per-theme scene values for the relationship galaxy"

---

### Task 9: Docs, changelog, and the full check

**Files:**

- Modify: `CHANGELOG.md`. Under `## Unreleased`, add a `### Themes` heading (or reuse the existing one) with the bullet `- Worlds can use one of four themes, Loreum, Flat, Fantasy, or Console, in the workspace and on the public wiki.`
- Modify: `docs/API_REFERENCE.md`:
  - Under `POST /projects`, add the `visibility` row if it's missing and a `theme` row: `enum`, `no`, `` `loreum` (default), `flat`, `fantasy`, `console` ``.
  - Under `PATCH /projects/:slug`, add a `theme` row with the note "Not recorded in history."
  - In the public `GET /worlds/:slug` response, add `theme`.
- Modify: `docs/ERD.md`. Add `theme ProjectTheme` to `Project`.
- Modify: `docs/DEPLOYMENT.md`, "Upgrade notes by release". The model plan already wrote the 0.9.0 entry; extend it and don't duplicate it:
  - Change its opening ("This note covers the relationship migrations so far, ... It will be extended when the themes and galaxy migrations land.") so it covers the relationship and theme migrations, and says the galaxy plan's `20261215000600_drop_graph_layout` still follows. The list's lead-in ("The relationship migrations run in this order") names both kinds.
  - Add a sixth bullet after `20261215000400_drop_org_members`: "`20261215000500_project_theme` adds `theme` to `projects`, with every world on Loreum. It does not rewrite the table."
- Modify: `apps/web/app/docs/worlds/page.tsx`, under the `projects` H2. Add the paragraph: "Each world has a theme: Loreum, Flat, Fantasy, or Console. It sets the look of the workspace and the public wiki. Loreum and Flat follow your light or dark setting; Fantasy is always light and Console is always dark. Choose it when you create the world, or change it under <Ui>Settings</Ui>. Theme changes are not recorded in history."

Steps:

- [ ] **Step 1: Write the docs and changelog edits above.**
- [ ] **Step 2: Run the full checks** from the repo root: `pnpm check-types`, `pnpm lint`, `pnpm --filter api test`, `pnpm --filter web test`, and `pnpm build`. Expected: all pass, with lint at or under the 25-warning budget and no new warnings from these files.
- [ ] **Step 3: Review the diff as a maintainer.** Run `git diff main...HEAD -- apps/web/app/themes.css apps/web/lib/themes apps/api/src/projects`. Look for stale comments, such as the old `globals.css` header that described only Loreum: move it to `themes.css` and extend it per theme. Check that no unrelated files changed.
- [ ] **Step 4: Commit**: "Document project themes"

---

## Spec gaps found while planning

1. **UI boundaries at 3:1.** The spec requires 3:1 for UI boundaries, but its automated pair list leaves out `--input`. Today's Loreum `--input` (1.40:1) and Flat's prototype `--input` (#c4cad3 on #eef0f3, 1.44:1) fall short. Decision: the tokens are fixed so input borders meet 3:1 in every theme and mode, Loreum included, and the contrast test checks them (Task 3). Loreum's field borders become visibly darker in light mode and lighter in dark mode.
2. **First visit to a workspace on a new device.** The workspace data is fetched in the browser with the person's credentials, so on the first visit the server can't know the theme. On a miss in both caches, the page stays hidden (a blank page in the visitor's own mode) until the project loads. It never flashes Loreum. Every later visit sends the path-scoped theme cookie, and the workspace's server layout renders the theme into the HTML (Task 5). The wiki is server-rendered and doesn't have this gap.
3. **Picker previews load fonts.** Previews render each theme's display face, so the picker downloads them while it's open.
4. **Fantasy's mono font is EB Garamond, as in the prototype**, so code blocks in Fantasy worlds render in a serif face.
5. **A small Loreum change.** Loreum's light `--ring` and `--warning` are slightly darker, to pass the focus and text checks, and its `--input` changes in both modes to pass the input-border check.
