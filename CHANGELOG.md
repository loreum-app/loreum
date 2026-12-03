# Changelog

## Unreleased

- The timeline's event card saves with Save and Cancel, like the rest of the app.
- Leaving unsaved edits asks before discarding them.
- The timeline's Gantt view is rebuilt. You can zoom around the pointer with Ctrl or ⌘ and the wheel or a pinch, move through time with Shift and the wheel, and drag empty space to move through time and scroll the rows at once. An overview strip shows the whole timeline with a window you can drag and resize, era sections collapse and have "Zoom to era", events pack into shared rows or get one row each, and search steps through matches with Enter. To add an event, double-click an era's section or choose New event, then name it in the card that opens. The card edits the name, era, significance, dates, and description and saves as you type. In a calendar with labels before zero, the date fields take a number of years and a side, such as 22 and BBY. You can drag an event to move it, drag a span's ends to change its dates, and drag a selected point's handle to make it a span; moves snap to whole years, or finer steps with Alt, and eras grow to fit while you drag. Ctrl+Z and Ctrl+Shift+Z undo and redo moves, edits, and deletes through the project history. A single-point event no longer shows a two-year length.
- Custom calendars can label years before zero differently, so -19 reads as "19 BBY" and 4 as "4 ABY". Set a prefix or suffix before zero in the timeline settings, `timelineBeforeZeroPrefix` and `timelineBeforeZeroSuffix` in the API, or `beforeZeroPrefix` and `beforeZeroSuffix` in the MCP `update_timeline_config` tool. Fractional custom dates are labeled to one decimal place instead of rounded.
- API: timeline event create, update, and delete responses name the history entry they recorded in a `Loreum-History-Entry` header, so a client can undo the change.

- Gallery images can be repositioned. In gallery edit mode, Reposition lets you drag the picture to choose which part stays in view: a tall image moves up and down, a wide one left and right. A square preview shows how list and search avatars crop it, and you can drag it there too. The workspace gallery, wiki infoboxes, thumbnails, and avatars all use the saved position, and history records each change, which undo reverses.
- API: gallery entries have a `crop` (`{ x, y }`, CSS object-position percentages from 0 to 100, 50 centered), which `PATCH .../entities/:slug/images/:imageId` accepts. Entity responses, reference targets, and wiki search entries have an `imageCrop` next to `imageUrl`, null when the entity shows no gallery image.
- The gallery's Done button is shown beneath its controls, where other sections show Cancel and Save, so it stays in view while you edit a tall image.
- The worlds directory can be sorted by recently updated, most active this week, newest, most records, or name, and shows 24 worlds at a time with a Load more button. Search and sort are saved in the page URL. Each card shows its record count and when it last changed, and descriptions are shown as plain text without Markdown symbols.
- Tile grids no longer stretch their last tile across a row. The empty slots at the end of the row show as blank tiles in the card colour, so every tile is the same size.
- API: `GET /worlds` returns a page, `{ worlds, nextOffset }`, where it returned an array, and accepts `sort`, `limit`, and `offset`. Each world has `recordCount` and `updatedAt`, and search also matches credited names.
- Addresses keep the script of a name. A world, entity, lore article, era, plotline, work, or entity type named in Cyrillic, Greek, Arabic, Hebrew, Devanagari, Thai, Chinese, Japanese, or Korean gets a slug in that script ("Фортуна" becomes `фортуна`), where it used to get an empty slug or "-1" and an address that did not open. Accented Latin letters keep their base letter ("Padmé Amidala" becomes `padme-amidala`), dashes of every kind, slashes, and other punctuation separate words ("Light/Dark" becomes `light-dark`), and a name with no letters or digits gets `untitled`.
- The app and the public wiki open pages at addresses with non-Latin slugs: custom type pages, breadcrumbs, and highlighted navigation now match the record. MCP URLs and OAuth resource URLs for such a world use the percent-encoded slug, and the OAuth server accepts either form.
- Operators can run `pnpm --filter api db:backfill-slugs` to list records with broken slugs and `--apply` to fix them (see docs/DEPLOYMENT.md).
- MCP: AI clients can upload images, manage entity galleries, and set the timeline calendar. `upload_image` stores an image sent as base64 or fetched from a public https URL; the API refuses URLs that lead to private or local network addresses, checks every redirect, and stops past 8 MB. `add_gallery_image`, `update_gallery_image`, `reorder_gallery`, and `remove_gallery_image` change a gallery the way the web app does, with history and undo. `update_timeline_config` sets the calendar mode, start and end, and the label prefix and suffix. MCP requests with a valid credential can now be up to 12 MB so that a base64 image of up to 8 MB fits; requests without one keep the 100 kB limit.
- After you create an API key, the panel that shows it has an "I've copied the key" button that closes it. Copy buttons on code blocks sit beside the block, so a long command scrolled sideways no longer shows through the button.

## [0.3.0] - 2026-12-01

A redesign of the whole site and workspace, plus images, a rich text editor, manuscripts, links between records, and real undo.

### Workspace redesign

- Entity records (characters, locations, organizations, and custom types) share one layout: a header with the type, name, summary, and tags; ruled sections for the text, relationships, timeline, lore, "Linked from", and history; and a side panel with the image gallery and the record's facts. Voice notes and secrets are marked as private.
- Records are edited one section at a time: each section has its own Edit button, with Cancel and Save beneath it, so several can be open at once and each saves only its own fields. Ctrl+S or Ctrl+Enter saves the section you are in, the app warns before you leave with unsaved changes, and an unsaved section is restored from a draft when you come back. Entity records, lore articles, plotlines, and works work this way; tags are now editable on records and articles.
- Entity lists are rows with a thumbnail, summary, key facts, and an instant filter. A failed load now shows an error with a retry instead of an empty list.
- Built-in choices such as status, species, and condition show their labels (Alive, AI, Partially restored) everywhere, including the dropdown after you pick one. These fields store any text, so their pickers suggest the usual choices and also accept a typed value; a value set through MCP, the API, or an older version (such as a "Mentor" role) stays selected in the editor.
- Delete asks for confirmation in a dialog that shows any error, instead of the browser's prompt.
- Every dropdown can clear its selection and, where it makes sense, create a new entity, location, character, timeline event, or plotline from the search text, which is then selected. Optional selects have a None option, and menus are wide enough to read long names.
- Sidebar sections animate open and closed.

### Rich text editor

- Long text fields use a WYSIWYG editor that saves Markdown: headings, lists, quotes, code, tables, links, and images, with Markdown shortcuts and a source view.
- Wikipedia-style linking: type `[[` to search the world, or select text and press Ctrl+K to link it to a record or a URL. The link menu has a search field, type filters (including custom types), and results grouped by type with a one-line summary; a record picked under a type filter is linked with its type prefix, such as `[[Character:Sera Mournwood]]`. Links whose target is missing or shared by several records are marked.
- Text you open and save without changing is stored exactly as before; editing rewrites only the paragraph or list you changed.

### Images

- Characters, locations, organizations, and custom type entries have an image gallery: upload by button, drag and drop, or paste; label, caption, and reorder images; and choose the profile image, which lists, search, the wiki, and MCP show. Galleries in the workspace and on the wiki have previous and next arrows, keyboard and swipe navigation, a thumbnail strip, and a full-screen viewer with zoom; in edit mode, thumbnails can be dragged to reorder.
- Images can be placed inside any text, written as `![caption](image:<id>)`.
- Images are stored privately in Cloudflare R2 and served by the API: anyone can view images of public and unlisted worlds, and only the owner can view a private world's images. Gallery changes are in the change history and can be undone. Images nothing uses any more are deleted by a daily sweep.
- Image storage per account: 250 MB while billing is off, with an admin override (`pnpm --filter api admin:storage <email> <size>`). The account page shows usage.
- Each upload is also stored as WebP copies 160, 640, and 1600 pixels wide (never wider than the original, and upright for rotated phone photos). `GET /v1/images/:id?w=160|640|1600` returns the narrowest copy at least that wide, or the original when it is narrower. The app loads the 160 copy for thumbnails and avatars, the 640 copy for the gallery and the wiki infobox, and the 1600 copy for images in text, with a srcset so 2x screens get sharper copies. Animated GIFs and WebPs keep their animation and get only a still 160 thumbnail. The copies do not count toward storage. Uploads larger than 50 megapixels are refused, and the wiki no longer resizes images through Next.js.

### Storyboard and manuscript

- Each scene has a manuscript written in Loreum, with a focused writing view, live word count, draft status (outline, drafting, revising, or final), the scene outline beside it, and previous and next scene navigation. Saving is explicit (button or Ctrl+S); unsaved text survives a reload, and a save based on outdated text is refused.
- Works and chapters can be read as one continuous manuscript with word counts per scene, chapter, and work.
- Drag and drop (or keyboard) reorders chapters, scenes (including between chapters), and plot points. Each reorder is one history entry that a single undo reverts.
- Manuscripts stay private on the public wiki unless a work is published.
- MCP: `get_scene_manuscript`, `write_scene_manuscript`, `reorder_chapters`, `reorder_scenes`, and `reorder_plot_points`. `list_scenes` returns word counts and draft status instead of the prose.

### Timeline

- Eras can be created, edited, and deleted in the app. Dragging an era moves it and its events in one undoable change, on calendar and custom timelines.
- Dragging or resizing an event past its era's edge stretches the era to contain it, in the same change.
- Event edges can be dragged to change dates, and drags keep the day of the month. Clicking empty chart space or the "Add event" row creates an event at that date.
- The list view groups events by era and sorts them by date.
- MCP: `shift_era`.

### Lore

- Lore is organized as Wikipedia-style articles: categories you can rename and reorder, sub-articles, a lead paragraph, a contents list from the article's headings, an infobox whose values can link to records, related entities, "Linked from", and history.
- Existing category names become categories during the migration.
- MCP: `list_lore_categories`, `update_lore_category`, and `reorder_lore_categories`; articles accept `category` and `infobox`.

### Public profiles and world credits

- Each account can publish a public profile (display name, @handle, bio, and links) with a page at `/creators/<handle>` listing the public worlds credited to it. Google account details are never shown publicly.
- Each world can credit your profile, a custom name such as a pen name or studio, or no one. Worlds stay anonymous until their owner chooses a credit.

### Public wiki

- `[[references]]` in public text link to the entries they name, with hover previews for entities.
- Preview cards stay open while the pointer is on them, so their text can be selected and their links followed.
- The infobox column starts at the top of an entry, beside its title.
- Rebuilt wiki shell: sidebar navigation, "On this page" contents, instant search, and pages for plotlines and works.

### Change history

- Each entry says what changed, such as "Changed Status from Alive to Deceased" or "Edited Description", with a word-level comparison for long text. The project history page and each record's history panel show the same descriptions, and the undo dialog lists what it will reverse.
- **Undo now reverses changes.** Before this release, undo only marked an entry as undone and did not restore the data. Entries recorded before 0.3.0 cannot be undone.
- Each write and its history entry are saved in one transaction, so neither can be saved without the other.
- History is kept by time with a floor and a cap: Free keeps 7 days, Pro 30 days, and Team 60 days; every project always keeps its newest 100, 1,000, or 5,000 changes however old; and a safety cap of 2,000, 25,000, or 100,000 entries per project bounds bulk writes. A nightly job prunes projects nobody writes to. While billing is off, every account gets Team history.

### Site

- A sci-fi redesign of the landing page, docs, features, pricing, and auth pages, in light and dark themes that follow the system until you choose.
- Pricing: Free (1 project, 250 MB of images), Pro at $3 a month (unlimited projects, 10 GB, storage add-ons), and Team at $6 per seat (collaborators, 25 GB per seat). AI comes from your own tools through MCP. Paid plans are not on sale yet.
- After signing in you land on your projects.

### References between records

Body text can link to other records MediaWiki style: `[[Ilsa Vane]]`, `[[Ilsa Vane|her apprentice]]`, or `[[Location:Saltmere]]` with a type prefix (Character, Location, Organization, Item, a custom type name, Lore, or Event) when a name is shared. `\[[` keeps brackets literal.

- Renaming an entity, lore article, timeline event, or custom type rewrites every reference that pointed at it, in the same transaction, with one history entry per rewritten record. Undoing the rename puts all of them back, or is refused with a message naming the record that changed since.
- "Linked from" on entity, lore, and timeline event views; references render as links, and ones that match nothing or more than one record are marked.
- Typing `[[` in text fields suggests records to link.
- MCP: write tools that save text report resolved, unresolved, and ambiguous references; `get_entity`, `get_lore_article`, and `get_timeline_event` include `linkedFrom`.
- New shared package `@loreum/references` (the parser).
- Names of entities, custom types, timeline events, and lore article titles can no longer contain `[[`, `]]`, `|`, or line breaks (REST and MCP return 400). Existing records with such names keep working.
- Public backlinks only come from fields the public wiki serves (`PUBLIC_REFERENCE_FIELDS`); secrets, voice notes, scene text, and chapter notes never appear.
- References inside inline code and fenced code blocks are literal text.
- API: `GET /projects/:slug/search` accepts `entityType` (a built-in entity type) and `itemType` (a custom type slug, or `none`) to narrow entity results, returns each entity's custom type, and lists records in name order when `q` is empty. `itemType` with a non-item `entityType`, an entity filter without `entity` in `types`, or `limit=0` returns 400.
- API: history entries from `GET /projects/:slug/history` and `GET /projects/:slug/history/:id` include `record`, `summary`, and `changes`, a structured description of what changed. `beforeData` and `afterData` are unchanged.

**Operator:** run the migration, then `pnpm --filter api db:backfill-references` once to index existing content. See `docs/DEPLOYMENT.md`.

### Typed fields for custom types

Custom types can define fields such as game stats, and items store typed values.

- A field editor for custom types, opened with **Fields** on the type's list page or **Edit fields** in the edit type dialog. Built-in types use the same editor under **Custom fields**.
- Number fields take an optional unit, minimum, maximum, and step. With both bounds set, the value is also shown as a bar. Any field can belong to a named section, such as Offense or Defense, and sections are shown as groups on entity pages and in the public wiki infobox.
- Item pages edit fields with typed inputs (number, checkbox, select, multi-select, date, URL, and an entity picker for entity references) and save typed JSON values. Values stored as strings before this change still load, are shown typed where they convert without loss, and are rewritten only when edited. Values of fields removed from the schema stay visible.
- The create dialog for a custom type asks for its required fields and offers the rest under **More details**.
- A searchable icon picker with 274 icons replaces the free-text icon name. The chosen icon and color are shown in the sidebar, the entities overview, the type's list page and rows, item portraits, and the public wiki. Unknown icon names, including emoji from older data, show the default box.
- Characters, Locations, and Organizations can each have an icon color per world, chosen with **Edit type** on the type's list page. The color is shown wherever custom type colors are, changes are in the change history and can be undone, and MCP has `get_built_in_types` and `update_built_in_type_color`. The API and MCP now accept type colors only as six-digit hex colors such as `#3b82f6`.
- API: `item.fields` on entity create and update is now checked against the item's type like built-in custom fields: only the keys sent change, `null` removes a key, numbers must be within the field's range, and entity references must name an entity in the same world. Field definitions accept `unit`, `min`, `max`, `step`, and `section`.
- Entity reference fields name the entities their picker offers with `entityTypeId`, a built-in type or a custom type's id, so renaming the type keeps the filter. `entityTypeSlug` is still accepted and converted on save. Pickers can clear the value and create an entity of the target type from the search text.
- **Operator:** migration `20261202000000_entity_ref_target_ids` converts stored `entityTypeSlug` targets to ids.
- MCP: `create_entity_type` and `update_entity_type` accept `fieldSchema`; `get_entity` returns `fieldValues` with labels, sections, units, and resolved entity references.

### Upgrading

Run the migrations, then the three one-off backfills (all safe to re-run):

```bash
pnpm --filter api exec prisma migrate deploy
pnpm --filter api db:backfill-references
pnpm --filter api db:backfill-word-counts
pnpm --filter api images:backfill-variants
```

`images:backfill-variants` generates the resized copies of images uploaded before this release; until it has run, those images are served at their original size. The API now depends on `sharp`, whose prebuilt binary `pnpm install` fetches for the platform it runs on (see `docs/DEPLOYMENT.md`).

The API now needs `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET` (see `apps/api/.env.example`) and refuses to start without them.

## [0.2.4] - 2026-11-27

### Audit ledger

Every write operation — from the UI, MCP tools, and the REST API — now produces an append-only ledger entry recording the actor, operation, target, and before/after snapshots. The ledger is per-project and immutable: undo writes a compensating entry rather than deleting the original.

- `AuditLedger` model with `operation` (CREATE, UPDATE, DELETE, UNDO), `targetModel`, `targetId`, actor tracking (`actorType` USER or MCP, `userId`, `mcpClientId`), and JSON `beforeData`/`afterData` snapshots.
- All existing write paths (entities, entity types, relationships, lore, timeline events, eras, storyboard items, projects) updated to record ledger entries.
- Undo endpoint `POST /projects/:slug/audit/:id/undo` applies the inverse operation and appends an UNDO entry pointing to the original.
- History page at `/projects/[slug]/history` with operation and model filters, human-readable descriptions, and undo buttons.
- Plan-gated retention: 30 days / 500 entries minimum on Free; unlimited on Pro.
- MCP tools updated to pass audit context through `auditContextFromMcp(ctx)`.

### Style guide

A per-project style guide that AI tools and collaborators reference when writing prose.

- `StyleGuide` model as a 1:1 extension on `Project` (POV, tense, voice, tone, pacing, dialogue rules, prose style, vocabulary, custom rules). `voiceNotes` added to Character; `styleNotes` added to Scene.
- Service with upsert and audit ledger integration; controller at `GET/PUT /projects/:slug/style-guide` with validated DTO.
- MCP tools: `get_style_guide` (read) and `update_style_guide` (write, idempotent) with zod validation and 5 000-character field limits.
- Shared types: `UpdateStyleGuideRequest` in `@loreum/types`.
- Editor page at `/projects/[slug]/style-guide` with POV and tense dropdowns (human-readable labels via `SelectValue` render function), seven freeform text fields, dirty tracking, and delta-only saves.
- Sidebar link (BookOpen icon) between History and Settings.

### Roadmap: change history replaces the review queue

- The MCP review queue is dropped. Staging every AI write for approval made each agent session wait on a person. Writes keep applying directly, and **change history** logs every write so any single change can be reverted, or the whole world rolled back to a point in time after a preview.
- Roadmap, product spec, TODO, MCP plan, user journeys, and site copy updated to match.

### Fixes

- **Creating a custom entity type, or saving its name or description, failed with "Invalid request data".** The API build never regenerated the Prisma client, so a deploy that kept the previous client could not write the `description` column added in 0.2.2. `build` in `apps/api` now runs `prisma generate` first, and Turborepo caches the generated client with the build output. A query the client rejects is a server fault, so it now answers `500` instead of a `400` that blamed the caller's input.
- **Entity relationship editing from an entity page** now opens in a dialog on the visible edge, and public wiki pages show items on public worlds.
- **App shell**: the project workspace uses a proper layout shell, keeping the sidebar stable while content scrolls.

### Deployment

- Migration `20261127120000_audit_ledger` adds the `audit_ledger` table. Additive and safe to apply online.
- Migration `20261127182429_add_style_guide_and_voice_notes` adds the `style_guides` table and `voiceNotes`/`styleNotes` columns. Additive.
- Rebuild the API (or run `pnpm --filter api db:generate`) and restart it after applying migrations.

## [0.2.3] - 2026-09-18

### Items can be filed, moved, and untyped

- The item page has a type selector while editing: file an item that belongs to no custom type, move it between types, or clear its type back to none. Saving follows the item to its new page. Until now the untyped-items page showed such items but gave no way to act on them, so they stayed there.
- Changing an item's type can collide with a name in the destination exactly as a rename can. The uniqueness check now runs whenever the name **or** the type changes; previously a move into a type that already held that name succeeded, creating the duplicate the rule exists to prevent.
- `PATCH /projects/:slug/entities/:slug` accepts `item.itemTypeId: null` to clear a type.

Moving an entity between the built-in kinds (character, location, organization, item) is not supported: each keeps its own fields and references, so a conversion would discard data.

## [0.2.2] - 2026-09-18

### Custom entity types can be edited and deleted

- Rename a type, give it a description, or change its icon and colour from a menu beside it in the sidebar. The description replaces the generated "{name} in your world" subtitle on the type's page.
- Deleting a type now says what happens to its entities. It used to detach them silently, and because every item list is scoped to a type, those entities then appeared nowhere in the app: they could not be opened, renamed, re-typed, or deleted, though MCP clients could still read and change them. A type that still holds entities must be deleted with a disposition — move them to another type, or delete them along with it — and the API answers `409` otherwise, so no caller can strand them.
- Deleting an item cascades to its relationships, timeline links, lore mentions, scene appearances, and tags, so the confirmation reports those counts before anything is destroyed and asks for the type's name to be typed.

### Projects can be renamed, described, and deleted

- A Project panel in settings for the name, description, and visibility, plus a delete confirmed by typing the project name. Renaming updates the URL, breadcrumb, and sidebar in place.
- Visibility is chosen when a project is created, not only afterwards from the overview page where people could not find it. Private is still the default.

### Fixes

- **Entities created on a custom type's page were not filed under it.** The create dialog never sent the type, so every item was stored untyped and vanished from the page that had just created it. Items with no type now also have a page of their own, reachable from the sidebar whenever any exist, so nothing is stranded.
- **Entity names are unique within a type.** Two characters called "Guard" are refused; a "Guard" character and a "Guard" location are fine, as are an "Excalibur" in Weapons and one in Relics. Comparison ignores case and surrounding space.
- Entity pickers name the real type — "Sting (Weapons)", "John (Character)" — instead of the built-in `ITEM`. Public wiki pages do the same.
- Failed project and entity creation shows the server's own message instead of a generic one.
- Clearing a description stores it as empty rather than keeping the old text.

### Free plan

- Plan limits are not enforced while billing is disabled: there is no way to pay yet, so blocking a second project would be a dead end. Free users instead see a warning on the projects page that creating several private projects is temporary, and what the Free plan will include when paid plans launch. `GET /billing/me` gained `planLimits` to support it.

### MCP

- `create_entity_type`, `update_entity_type`, `delete_entity_type`, `get_entity_type_deletion_impact`, and `update_project` (name, description, visibility). Write tools stay hidden from read-only credentials, and `delete_entity_type` refuses to strand entities exactly as the REST endpoint does.

### Deployment

- Migration `20260916120000_item_type_description` adds a nullable `description` column to `item_types`. Additive and safe to apply online.
- `BILLING_ENABLED` is declared in `turbo.json`; default behaviour is unchanged.

## [0.2.1] - 2026-09-18

### ChatGPT

- `search` and `fetch` tools implementing ChatGPT's connector contract (`structuredContent` mirrored as text; citation URLs to the wiki for public/unlisted worlds, to the app for private ones). ChatGPT's regular connectors and deep research work; developer mode exposes every tool.

### MCP OAuth

- **Client ID Metadata Documents** (the registration method MCP recommends and claude.ai prefers): `https` client ids are resolved to their metadata document with an SSRF-hardened fetch (public addresses only, socket pinned to the validated address, no redirects, 5 s / 64 KiB limits), cached for an hour. Advertised via `client_id_metadata_document_supported`. Dynamic registration remains available.
- Bearer scheme accepted case-insensitively; every OAuth and MCP request outcome is logged.

### Tests no longer destroy development data

- The API integration suite truncates every table between tests and, locally, inherited `DATABASE_URL` from `apps/api/.env` — the development database. Running the suite emptied the worlds and sessions being worked on. Global setup now creates `<name>_test`, applies the committed migrations to it with `prisma migrate deploy`, points the suite there, and drops it when the run ends.
- A guard in `cleanDatabase` and `createTestApp` refuses to touch any database whose name does not end in `_test`, so a misconfigured environment fails loudly instead of deleting data.

### Web test harness

- Vitest with jsdom and Testing Library in `apps/web`, a `test` script, and a CI step in the unit-tests job. Covers the `api()` client: success, 204, the server's own error message, status on `ApiError`, joined validation lists, non-JSON bodies.

### Documentation

- Real-time features are marked planned rather than shipped: there is no WebSocket gateway, no SSE handler, and no notifications module. Records the transport decision — **SSE** for one-directional server-to-client events, **WebSockets** reserved for bidirectional collaboration (Yjs sync, presence).
- Cloudflare's "Block AI training bots" setting returns 403 to hosted MCP clients at the edge; the deployment guide and MCP docs now give the WAF skip rule.
- `CONTRIBUTING.md` matched an older layout (Node 20 / pnpm 9, an `apps/mcp` package that does not exist, primitives under `components/ui`). It now reflects the engines in `package.json`, the real structure, the four CI jobs and the commands they run, and asks for red-green tests.

## [0.2.0] - 2026-09-05

### Toolchain

- pnpm 12, Node >= 22.12 (CommonJS API now `require()`s NestJS 12's ESM packages).
- NestJS 12, TypeScript 6.0, ESLint 10, Vitest 5, bullmq 6 (+ `ioredis`), lucide-react 1.x, react-day-picker 10, Next 16.3, React 19.2.8, Prisma 7.10 (Prisma 8 is still a release candidate).
- `eslint-plugin-react` removed from the shared config (no ESLint 10 release); Next and react-hooks plugins remain. TypeScript 7 is held back until typescript-eslint supports it.

### MCP: OAuth connectors, SDK v2, full tool surface

- **Per-project MCP URL** `/v1/mcp/:projectSlug`; the URL is the OAuth resource so tokens for one world are rejected by every other world. Legacy `/v1/mcp` kept for API keys.
- **OAuth 2.1 authorization server** in the API: RFC 8414/9728 discovery, RFC 7591 dynamic client registration, PKCE S256, single-use codes consumed atomically, opaque hashed access/refresh tokens, rotating refresh with reuse detection (revokes the connection), RFC 7009 revocation, RFC 9207 `iss`, loopback redirect matching for Claude Code. 401s advertise `WWW-Authenticate: Bearer resource_metadata=…` so claude.ai, Claude Code, and Cursor connect from the URL alone.
- **Consent page** (`/authorize`) in the web app with world and permission choice; Google sign-in honours `return_to`.
- **Connected apps** list + disconnect in project settings; new "Connect AI" panel with per-client instructions. API keys repositioned as the fallback for scripts/header-only clients.
- **MCP SDK v2** (`@modelcontextprotocol/server` + `node`): stateless `createMcpHandler`, serves protocol 2026-07-28 and 2025-era clients.
- **Tools**: 16 read + 20 write tools with titles, read-only/destructive annotations, deterministic ordering, slimmed responses, error shaping; read-only credentials never see write tools. New: eras, plotlines, works, chapters, scenes (with prose), tags on entities (auto-created), cross-content `search_project` (entities, lore, timeline, scenes) also backing `GET /projects/:slug/search`.
- **Security**: cross-project reference checks on raw-id fields (timeline events, scenes, item types, maps, parent organizations); rate limiting per credential instead of per IP for bearer traffic; CORS opened only for OAuth/MCP paths.
- **Billing switch**: `Subscription` model, `EntitlementsService` with plan feature/limit table, `BILLING_ENABLED=false` by default (no payment provider).
- **Schema**: `OAuthClient`, `OAuthAuthorizationCode`, `McpConnection`, `OAuthAccessToken`, `OAuthRefreshToken`, `Subscription` (+ `Plan`, `SubscriptionStatus`). Migration `20260905120000_mcp_oauth_connections`.
- **Config**: `PUBLIC_API_URL`, `WEB_URL`, `OAUTH_*`, `BILLING_ENABLED`.
- **Tests**: 50 new integration tests covering the OAuth flow, audience binding, refresh rotation, revocation, tool visibility, and a full world-building round trip.

### MCP Authentication & Review Queue

- **API key model**: `ApiKey` table with project scoping, bcrypt-hashed keys, read-only/read-write permissions, expiration, revocation, last-used tracking
- **Review queue model**: `PendingChange` table with operation type (CREATE/UPDATE/DELETE), target model, proposed data, previous data snapshot for diffs, batch grouping by AI session, accept/reject status
- **Prisma schema**: Added `ApiKeyPermission`, `ChangeOperation`, `ChangeStatus` enums; `ApiKey` and `PendingChange` models with relations on `Project`

### Product Spec Updates

- **Section 12 (AI Features)**: Full MCP tool surface documented (11 read tools, 16 write tools), API key authentication flow, resource table
- **Section 16 (Review Queue)**: Complete staging area spec with PendingChange model, write flow, diff UX for updates/creates/deletes, batch operations, collaborator suggestion mode
- **Section 21 (API & Integrations)**: API key management added to feature table

### Landing Page & Marketing

- **Homepage**: New hero ("Every character, faction, and timeline in one searchable place"), "What AI can do" section (6 use cases), expanded audiences (6 types: novelists, screenwriters, game designers, TTRPG GMs, comic book writers, collaborative teams), "How it works" 3-step flow
- **About page**: Reframed as "structured creative backend for AI-assisted writing", added Style Guide, Review Queue, and API Key Authentication feature sections
- **Pricing**: Free tier now lists style guide, MCP read+write, API keys, review queue; new FAQ about review queue; added comparison rows for style guide, API keys, review queue
- **MCP docs**: Full rewrite with API key auth, separate read/write tool tables, review queue section
- **Roadmap**: New v0.2 phase "AI Integration" (style guide, API keys, review queue, expanded tools), phases renumbered
- **What's New**: Added v0.2.0 "AI Integration" entry (coming soon)
- **Blog**: MCP post rewritten with review queue, style guide, expanded tools
- **Compare**: Added AI review queue and style guide rows, updated competitor differentiators
- **Navigation**: Pricing pulled to top-level nav link, Compare moved into Product dropdown, Resources cleaned up
- **Site-wide**: Meta description and footer tagline updated to "Structured worldbuilding for AI-assisted writing"

### TODO

- Added MCP Authentication & Review Queue section with API keys, staging area backend, review queue UX, and all planned MCP tools as individual tasks

## [0.1.0] - 2026-04-02

Initial open source release.

### Core Platform

- **Monorepo**: Turborepo + pnpm workspaces with apps (api, web, mcp) and packages (types, ui, typescript-config, eslint-config)
- **NestJS API**: Global validation pipe, Swagger docs (dev), helmet, CORS, cookie-parser, health check endpoint
- **Prisma 7.6**: PostgreSQL with full schema — users, projects, entities (characters, locations, organizations, custom items), relationships, timeline events, eras, lore articles, tags, plotlines, works, chapters, scenes, maps, notifications
- **Next.js 16 frontend**: Project dashboard, entity CRUD for all types, relationship graph (React Flow), timeline with Gantt chart, lore articles, storyboard with plotlines/works/chapters/scenes
- **Docker Compose**: PostgreSQL 18 + Redis 7 + OpenSearch 2.14 with health checks

### Auth

- Google OAuth2 with Passport
- Database sessions with token family rotation and replay detection
- JWT with rolling refresh (configurable TTL)
- CSRF protection (HMAC-signed tokens)
- Dual transport: httpOnly cookies for web, bearer tokens for MCP/mobile
- Session management UI (list, invalidate, logout)

### Worldbuilding

- Entity system with polymorphic extensions (Character, Location, Organization, Item)
- Custom entity types with configurable field schemas
- Bidirectional relationships with visual knowledge graph editor
- Timeline with eras, Gantt visualization, drag-to-edit, custom calendar support
- Lore wiki with categories, tags, and entity mentions
- Tags system with per-entity and per-article tagging

### Storyboard

- Plotlines with hierarchical sub-plotlines and thematic statements
- Plot points linked to entities, scenes, and timeline events
- Works with chronological/release ordering and status tracking
- Chapters and scenes with POV character, location, and plotline linking
- Inline edit/delete for all storyboard items

### AI Integration

- MCP server with stdio transport
- Query tools: search, get entity, entity hub, list entities, storyboard, entity types
- Mutation tools: create/update entities, relationships, lore articles
- Project overview resource

### Infrastructure

- BullMQ queue system with event-driven architecture (notifications, search indexing, maintenance)
- 3-tier rate limiting via @nestjs/throttler
- Prisma exception filter (P2002/P2025/P2003/P2018 → proper HTTP status codes)
- Shared types package (`@loreum/types`) covering all domain modules

### Testing & CI

- Vitest + Supertest test suite (unit + integration)
- GitHub Actions CI: lint, type-check, unit tests, integration tests (ephemeral Postgres/Redis), build
- Pre-commit hooks via Husky + lint-staged (Prettier + ESLint)

### Documentation

- Product specification with feature tiers (free/pro)
- System architecture diagrams (context, component, data flow, deployment)
- API reference (REST, WebSocket, MCP)
- User journeys
- Deployment guide
- Contributing guide, code of conduct, security policy
- Star Wars demo seed data
