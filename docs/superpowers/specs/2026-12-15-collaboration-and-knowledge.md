# World members and "who knows what"

Status: design approved in part. Sections marked **Proposed** are the lead's recommendations and need the owner's sign-off; everything else restates decisions the owner has already made.

## Why

A Loreum world has one person in it: the owner. Writers want co-authors who edit with them, and game masters want co-GMs and their players in the world. Players should edit their own characters and keep notes, and they must not see the GM's secrets. Today a secret is a yes/no flag that hides something from the public wiki. A table of players needs more than that: the GM decides which player, or which character, knows each fact, and from which point in the story.

## Owner decisions (fixed)

Decided on 2026-12-15 and 2026-12-17.

- A world has three roles. The **owner** is the world's admin and, in a game, its GM. An **Author/GM** is one role, shown as "Author" or "GM" depending on the world; it covers a writer's co-author and a game's co-GM. A **player** is always a player.
- Each Author/GM either has admin rights or doesn't. Admin rights are one switch per person, on by default for a new Author/GM, and the owner can turn them off. They cover inviting and managing players and changing the world's visibility and address; billing, seats, and deleting or transferring the world stay with the owner. **Admin rights** below lists them in full.
- Players and Authors/GMs join through the same invite links and appear in the same member list. From that list the owner can upgrade a player to Author/GM, which needs a free paid seat.
- Authors/GMs need the Team plan and take one paid seat each, priced at $12 a month or $120 a year. The world owner pays for the seats.
- Pro allows players only, up to 10 per world, and no Authors/GMs. Free allows up to 3 players per world and no Authors/GMs. Team allows 10 players per seat, at the same rate as Pro.
- A character can have more than one player, for example two players who alternate sessions. The owner and Authors/GMs with admin rights assign characters, take a character from a player, and give it to someone else, such as when a player leaves the table and another picks the character up.
- Players edit only the characters assigned to them, keep private notes, and comment on wiki pages and records. They cannot change lore, the timeline, or other characters. They may also help write session notes about events that happened.
- On their own character sheet a player edits the text fields, other names, stats and custom fields, and pictures. Status changes and relationships stay with the authors.
- The GM hides things from players. The product models who can know what, beyond one public/secret flag.
- In any world, private or published, players see everything not marked secret, by the same rules as the public wiki.
- The GM moves a "players' present" that limits how far into the timeline players see. A timed reveal ("Kael learns this at the Feast") appears to the player when the players' present reaches that event; a reveal with no event appears at once.
- Each work in the storyboard gets a "players have got here" marker, and players see that work up to the marker. GM-only material in a work is kept in the existing `secrets` field.
- The GM cannot read a player's private notes.
- When a player leaves, their characters stay in the world, unassigned. Their shared notes and comments stay, credited to them. Their private notes are kept with the world indefinitely and are never deleted, in case they come back.
- The world has an admin dashboard where the owner, and Authors/GMs with admin rights, invite and manage members.

## How access works today

| Concern              | Where                                                                                                                                                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| World access in REST | `ProjectsService.findBySlug(slug, userId)` in `apps/api/src/projects/projects.service.ts`                                                                  | Loads the world and throws `NotFoundException` unless the caller is `Project.ownerId`, so another account's world looks the same as a slug that doesn't exist. About 30 controllers and services call it (api-keys, audit, built-in-types, entities, status-labels, entity-field-schemas, entity-types, galaxy, gallery, images, lore, lore-categories, references, relationships, memberships, storyboard, style-guide, tags, eras, timeline, oauth consent, and MCP tools). |
| REST API keys        | `ApiKeyAuthGuard` in `apps/api/src/auth/guards/api-key-auth.guard.ts`                                                                                      | Pins the key to the route's world and enforces `READ_ONLY`. It then sets `request.user.id` to `project.ownerId`, so a key always acts as the owner even though `ApiKey.userId` records who created it.                                                                                                                                                                                                                                                                        |
| MCP credentials      | `McpCredentials` in `apps/api/src/mcp/mcp-auth.guard.ts`, `McpAuthContext` in `apps/api/src/oauth/oauth.types.ts`, `ConnectionsService.resolveAccessToken` | Resolves an API key or OAuth connection to one world. The context carries `ownerId`, and tools pass `ctx.ownerId` to services (`project.tools.ts`, `timeline.tools.ts`, `image.tools.ts`), so every MCP call also acts as the owner. `McpService.createServer(ctx)` builds a server per request, which allows a per-role tool list.                                                                                                                                           |
| Images               | `ImageReadGuard` in `apps/api/src/images/image-read.guard.ts`, `isPubliclyReadable` in `images.service.ts`                                                 | Any image of a public or unlisted world is readable by anyone who has its id, including images used only by secret material. Images of private worlds need the owner's session or a key of that world.                                                                                                                                                                                                                                                                        |
| History              | `LedgerEntry` in `schema.prisma`; `AuditContext` in `apps/api/src/audit/audit.types.ts`; `audit.controller.ts`                                             | The actor is `user`, `api_key`, or `oauth_connection` with the credential's id. No column records the person behind a key or connection. REST history returns full `beforeData` and `afterData` snapshots (only `restoreData` is omitted).                                                                                                                                                                                                                                    |

### What is secret today

- `Entity.secrets`, a whole text field that the public wiki never serves.
- `EntityName.secret` (secret other names) and `EntityStatus.secret` (secret status changes).
- Fields left out of `PUBLIC_REFERENCE_FIELDS` in `apps/api/src/references/public-fields.ts`, such as character voice notes, scene prose, and chapter notes. `ContentReference.isPrivate` marks references found in them.
- The story cutoff in `apps/api/src/projects/story-cutoff.ts`. `loadStoryCutoff` computes sets of hidden ids per kind (events, eras, lore, scenes, plot points, names, statuses, relationships, entities), and `hides(cutoff, kind, id)` checks them. `StoryCutoffInterceptor` applies `showAsOf` to every `/worlds/:slug` response.
- `public-wiki.service.ts`, which uses an explicit allow-list `select` for every public read. `GalaxyService.build` takes a `"workspace" | "public"` audience, and `ReferencesService` drops secret names and private fields for public callers.

No record as a whole can be secret, and no secret is shared with some readers but not others.

### Read paths that must be filtered

Every path below returns world content and needs the viewer's filter:

- **REST workspace reads**: all controllers listed above.
- **MCP read tools**: `apps/api/src/mcp/tools/*.ts`, including `search_project`, `fetch`, `get_*`, `list_*`, `list_history`, and the ChatGPT `search` and `fetch` tools.
- **Public wiki**: `public-wiki.service.ts`, `public-worlds.service.ts`, and `public-galaxy.controller.ts`. These keep their current behavior; the public viewer is one case of the new model.
- **Search**: `SearchService.search` matches with `contains` on name, other names (secret ones included), summary, description, and backstory. A filter applied after the query would still reveal which records match a hidden word, so the filter must be part of the query.
- **References and backlinks**: `ReferencesService.resolve`, `backlinks`, `unresolved`, and `reportForSource`.
- **Relationship galaxy**: `GalaxyService.build`.
- **Export**: `ProjectExportService`, which exports everything, secrets included.
- **History and undo**: `AuditLedgerService.findByProject`, `findById`, `undo`, and `describe-entry.ts`.
- **Images and galleries**: `ImageReadGuard`, `GalleryService.list`, and `entity-image-urls.ts`.
- **Notifications and email**: `Notification` rows and `OutboundEmail`. Today these carry only operator alerts and plan-limit notices.
- **Web caching**: `apps/web/lib/wiki-api.ts` caches public wiki reads with `unstable_cache`. Workspace reads are not cached and must stay uncached per user.

## Roles and permissions

Roles describe the people. Credentials (API keys and MCP connections) always act **as the member who created them**, with the lesser of the credential's permission and the member's current role. The API looks up membership on every request, so removing a member or lowering their role takes effect at once for all of their keys and connections.

| Action                                                                     | Owner       | Author/GM with admin rights | Author/GM                      | Player                        | Public (published world) |
| -------------------------------------------------------------------------- | ----------- | --------------------------- | ------------------------------ | ----------------------------- | ------------------------ |
| Read everything, including secrets                                         | yes         | yes                         | yes                            | no                            | no                       |
| Read the player layer (below)                                              | yes         | yes                         | yes                            | yes                           | no                       |
| Read the public wiki                                                       | yes         | yes                         | yes                            | yes                           | yes                      |
| Create and edit lore, timeline, relationships, storyboard, tags, and types | yes         | yes                         | yes                            | no                            | no                       |
| Edit an assigned character                                                 | yes         | yes                         | yes                            | yes, see **Player edits**     | no                       |
| Mark records and parts of them secret                                      | yes         | yes                         | yes                            | no                            | no                       |
| Reveal secrets to characters or players                                    | yes         | yes                         | yes                            | no                            | no                       |
| Comment on records and wiki pages                                          | yes         | yes                         | yes                            | yes (ability, on by default)  | no                       |
| Private notes                                                              | yes         | yes                         | yes                            | yes                           | no                       |
| Party and session notes                                                    | yes         | yes                         | yes                            | yes (ability, on by default)  | no                       |
| Invite and manage players; assign characters                               | yes         | yes                         | no                             | no                            | no                       |
| Upgrade a player to Author/GM; remove an Author/GM; switch admin rights    | yes         | no                          | no                             | no                            | no                       |
| World settings: visibility, story cutoff, theme, address, credit           | yes         | yes                         | story cutoff and calendar only | no                            | no                       |
| Export everything                                                          | yes         | yes                         | no                             | their notes and characters    | no                       |
| Billing and seats; delete or transfer the world                            | yes         | no                          | no                             | no                            | no                       |
| World history                                                              | all entries | all entries                 | all entries                    | their own entries, redacted   | no                       |
| Undo                                                                       | any entry   | any entry                   | any entry                      | their own entries             | no                       |
| API keys and AI connections                                                | yes         | yes                         | yes                            | yes (ability, off by default) | no                       |
| "View as" preview                                                          | yes         | yes                         | yes                            | no                            | no                       |

**Admin rights.** An Author/GM with admin rights can invite players, remove them, and assign their characters; change the world's visibility and address; and export everything. Every Author/GM, with or without admin rights, can mark things secret, reveal secrets to characters and players, and change the story cutoff and the calendar. Only the owner manages billing and seats, upgrades a player to Author/GM, removes an Author/GM or switches their admin rights, and deletes or transfers the world.

**Player edits.** On an assigned character a player can edit the name, summary, description, backstory, the character's `secrets` field, other names, custom fields and stats, and the gallery. Status changes, relationships, timeline participation, and deleting the character stay with the authors; a player asks for those in a comment.

**The player layer.** A player sees the union of:

1. The **open layer**: everything not marked secret, up to the players' present. It uses the same rules as the public wiki, applied whether the world is published or private.
2. Anything the GM shares with all players.
3. Anything shared with that player.
4. Anything known by a character assigned to that player.
5. Their assigned characters' records, including the `secrets` field, minus the parts the GM restricted.
6. Their own notes, party notes, and comments they can see.

The storyboard (plotlines, works, chapters, scenes) is GM preparation in most campaigns. Each work has a "players have got here" marker, and players see a work up to its marker and nothing past it. GM-only material inside a work goes in the existing `secrets` field, which players never see.

## In-story knowledge and real-person visibility (Proposed)

Two questions are kept apart:

- **In-story knowledge**: which characters know a fact, and from when. Example: "Kael learns that the duke poisoned the king at the Feast." Writers use this to keep a story consistent even when the world has no players.
- **Real-person visibility**: which people can read the fact in Loreum.

They connect in one direction: **revealing a fact to a character reveals it to that character's player.** Visibility for a person is derived from knowledge and is never stored twice, so the two can't drift apart. A GM can also share something with a player directly (a handout), or with all players, without saying that any character knows it.

### What can be restricted and revealed

| Granularity     | Examples                                                | Secret marker                                                 |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| Whole record    | entity, lore article, timeline event, relationship, era | new `secret` column on each                                   |
| Entity field    | `backstory`, a custom field such as "True parentage"    | `Entity.secrets` as today, plus new `Entity.restrictedFields` |
| Other name      | "Darth Vader" on Anakin                                 | `EntityName.secret` (exists)                                  |
| Status change   | "Deceased" at the Feast                                 | `EntityStatus.secret` (exists)                                |
| Section of text | a paragraph of a lore article or backstory              | restricted section (below)                                    |
| Infobox row     | "Allegiance: the Duke"                                  | optional `secret: true` in the row's JSON                     |

A secret era hides only the era (decided 2026-12-18): its events stay visible without the era's name, and a GM who wants them hidden marks them secret.

A player may not give their character a name another record can be linked by, visible or hidden (decided 2026-12-18, replacing an earlier decision that let a player take a hidden record's name). A plain `[[link]]` resolves by name across entities' names and other names, lore titles, and event names (`targetsByKeys` in `apps/api/src/references/reference-index.ts`), and the check asks that same resolver, ignoring case and spacing as links do. Renaming rewrites the links to the character, so a shared name would send authors' links to the wrong record. Names of eras, works, maps, and tags can't be linked, so a player may reuse them. A player's rename keeps the character's address, since a new address could collide with a hidden record's.

This makes a known, bounded oracle: a refusal tells the player that some record has the exact name they guessed, though not which record or what kind. We accept it because link integrity matters more and the player has to guess an exact name. Every refusal answers "Choose a different name.", and `PlayerRenames` (`apps/api/src/world-access/player-renames.ts`) bounds the guessing. Every name a player's write would test counts, accepted or refused, since an accepted name also says no record has it: the new main name and each other name that differs from the names the player sees on the character (secret and hidden names are left out of that comparison, so the cost can't reveal them). Ownership of the character is checked before anything is counted. The write's whole count is reserved in one atomic step in the rate limiter's Redis storage before the check runs, so parallel writes can't pass the limit together; a write that would pass 30 names in an hour in one world is refused with the same answer, without looking at the names. Thirty leaves room to set up a character with a name, a handful of other names, and a few retries, and to rename during play. Each refused name is written as a note for the Authors/GMs (audience GM, no writer, so the player can't read or delete it) naming the player and the names they tried. Like the request limits, the count allows everything while Redis is unavailable.

A restricted thing with no grants is visible to authors only. Grants widen who can see it; they never affect the public wiki, which shows only what is not secret.

Relationships stay hidden while either end is hidden, and references to a hidden record read as plain text, the way the story cutoff already handles them (`ReferencesService.withoutHidden`). Both rules stop a visible record from revealing that a hidden one exists.

### Restricted sections of text

A restricted section is one or more whole blocks (paragraphs, lists, quotes) of a Markdown field. Its text is stored in its own row, and the field keeps only a marker line where the section goes:

```markdown
The king died in his sleep, the heralds said.

<!-- loreum:section s_7f2k -->

The court mourned for a month.
```

```text
TextSection s_7f2k
  record  LoreArticle "The Feast at Saltmere", field content
  body    "The duke had poisoned the king's wine. [[Kael]] saw the vial."
```

Storing section text separately means a read path that skips the filter shows an HTML comment, which Markdown renderers drop, and it never shows the secret. Search over the base field cannot match the hidden words. The reference index records `[[links]]` in a section with the section's id, so backlinks follow the same visibility.

- **Readers.** For each marker the API inserts the section's Markdown if the viewer may see it and removes the marker otherwise. Restricted viewers receive plain Markdown, so the wiki and workspace renderers need no change to read it.
- **Editor.** Authors receive the field with its markers and a `sections` map. `apps/web/components/rich-text/markdown.ts` already swaps `[[references]]` for placeholders before parsing; it does the same for marker lines and turns each one into a `restrictedSection` TipTap node (block content, tinted, with a "Known by Kael, Mira · from the Feast" chip). The section body is parsed by the same pipeline, so `[[links]]` behave the same inside it. On save the editor sends the base text and the sections together, and the API writes both in one transaction.
- **Player saves.** A player editing their character never receives markers for sections hidden from them. When the player saves, the API puts each hidden marker back after the visible block that preceded it, matched with a block-level diff of the old and new visible text. If that block was deleted, the marker goes after the nearest surviving earlier block, or at the start. Only the marker's position is at stake: the hidden text is never sent to the player, so a poor match can move the GM's paragraph, but it can't lose it or reveal it. Sections visible to the player, but restricted, are read-only for them.
- **Inline spans** in the middle of a sentence are left out of this design. They would need a mark that crosses ProseMirror inline structure and a much harder merge, and a one-sentence section covers the same need.

HTML comments were chosen for the marker because other Markdown tools hide them in exports. A container directive (`:::secret`) and inline HTML comments around the secret text were considered and rejected: both keep the secret inside the field, so any path that forgets to filter leaks it.

### Knowledge from an event onward

A grant may name the timeline event from which it holds ("from the Feast"). Two things use it:

- **The players' present.** The world gets an optional "players' present" event or date. A grant dated after it is prepared but not yet active, so the GM can set up reveals before a session and make them active by moving the players' present past the Feast. With no players' present set, every grant is active.
- **As-of views.** The galaxy's time slider and "view as Kael at the Feast" show what a character knew at that point.

Deleting the event copies its date onto the grant and keeps the detached event id, the same rule `EntityName` and `EntityStatus` follow, so undoing the delete links it again.

## Data model

`Project.kind` (`STORY` or `GAME`, a plain setting) decides the role names: Author and Reader in a story, GM and Player in a game. Templates set it; a blank world is a story. Readers read and comment, and have no characters.

All changes are additive. New tables, and new columns with defaults that keep today's meaning.

```prisma
enum MemberRole { AUTHOR PLAYER }
enum MemberStatus { ACTIVE READ_ONLY REMOVED }

/// A person in a world other than its owner. Project.ownerId stays the one
/// source of truth for ownership; the owner never has a row here.
model WorldMember {
  id          String       @id @default(cuid())
  projectId   String
  userId      String
  role        MemberRole
  status      MemberStatus @default(ACTIVE)
  /// Why status is READ_ONLY: "plan_limit" (see Billing) or null.
  statusReason String?
  /// Authors/GMs only: the admin rights switch (see Admin rights).
  isAdmin           Boolean @default(true)
  // Player abilities. Explicit columns so each is typed and validated.
  canComment        Boolean @default(true)
  canPartyNotes     Boolean @default(true)
  canConnectAi      Boolean @default(false)
  invitedById String?
  inviteId    String?
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
  removedAt   DateTime?

  @@unique([projectId, userId])
  @@unique([projectId, id])
  @@index([userId, status])
  @@map("world_members")
}

/// An invite for one email address and one use. Only the hash of the
/// link's token is stored. Loreum emails the link to `email`, and only the
/// account whose verified address is `email` can accept it. Resending or
/// copying an invite replaces its token.
model WorldInvite {
  id          String     @id @default(cuid())
  projectId   String
  role        MemberRole
  tokenHash   String     @unique
  /// Player invites may assign a character on acceptance.
  characterId String?
  /// Lowercased. Null only on invites made before every invite named an
  /// address; acceptance refuses those.
  email       String?
  /// Always 1.
  maxUses     Int        @default(1)
  uses        Int        @default(0)
  expiresAt   DateTime
  revokedAt   DateTime?
  createdById String
  createdAt   DateTime   @default(now())

  @@index([projectId, revokedAt])
  @@map("world_invites")
}

/// A character played by a player. A character may have several players and
/// a player several characters. Composite keys keep both in the same world.
model CharacterAssignment {
  projectId String
  entityId  String
  memberId  String
  createdAt DateTime @default(now())
  // entity: (projectId, entityId) -> Entity(projectId, id), CHARACTER only (checked in the service)
  // member: (projectId, memberId) -> WorldMember(projectId, id), PLAYER only
  @@id([entityId, memberId])
  @@index([memberId])
  @@map("character_assignments")
}

enum KnowledgeAudience { CHARACTER PLAYER ALL_PLAYERS }

/// Who knows a restricted thing. Part of the world: written through the
/// ledger, so reveals show in history and can be undone.
model KnowledgeGrant {
  id          String            @id @default(cuid())
  projectId   String
  // What: a record, or a part of one.
  targetModel String            // Entity, LoreArticle, TimelineEvent, Relationship, Era, EntityName, EntityStatus, TextSection
  targetId    String
  /// A field ("backstory", "secrets", "custom:True parentage", "infobox:3"); null for the whole target.
  field       String?
  // Who: exactly one of these, by audience (CHECK constraint).
  audience    KnowledgeAudience
  characterId String?
  memberId    String?
  // From when, with the same detach rule as EntityName bounds.
  fromEventId         String?
  fromDate            String?
  fromDateValue       Float?
  fromDetachedEventId String?
  /// How the character learned it, for the GM.
  note        String?
  createdAt   DateTime @default(now())

  @@index([projectId, targetModel, targetId])
  @@index([projectId, characterId])
  @@index([projectId, memberId])
  @@map("knowledge_grants")
}

/// The text of a restricted section; the field holds its marker.
model TextSection {
  id          String   @id   // the key in the marker, e.g. s_7f2k
  projectId   String
  sourceModel String
  sourceId    String
  field       String
  body        String   @db.Text
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  @@index([sourceModel, sourceId])
  @@map("text_sections")
}

enum NoteAudience { PRIVATE GM PARTY }

/// A member's note. Kept out of the world's history: the ledger is the
/// world's record, and authors can read all of it.
model MemberNote {
  id              String       @id @default(cuid())
  projectId       String
  authorUserId    String?      // null after the author's account is deleted
  audience        NoteAudience @default(PRIVATE)
  title           String
  body            String       @db.Text
  /// Session notes: the event the session covered, and when it was played.
  timelineEventId String?
  sessionDate     DateTime?
  /// Set when an author copied the note into the world (see UI).
  promotedToModel String?
  promotedToId    String?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt
  deletedAt       DateTime?
  @@index([projectId, audience])
  @@index([projectId, authorUserId])
  @@map("member_notes")
}

enum CommentAudience { TABLE AUTHORS }

model Comment {
  id           String          @id @default(cuid())
  projectId    String
  authorUserId String?
  targetModel  String
  targetId     String
  sectionId    String?
  parentId     String?
  audience     CommentAudience @default(TABLE)
  body         String          @db.Text
  resolvedAt   DateTime?
  editedAt     DateTime?
  deletedAt    DateTime?
  createdAt    DateTime        @default(now())
  @@index([projectId, targetModel, targetId])
  @@map("comments")
}
```

Changes to existing models:

| Model                                                           | Column                                                   | Default | Purpose                                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------- | ------- | ------------------------------------------------------------------------- |
| `Entity`, `LoreArticle`, `TimelineEvent`, `Relationship`, `Era` | `secret Boolean`                                         | `false` | Record-level secret                                                       |
| `Entity`                                                        | `restrictedFields String[]`                              | `[]`    | Field-level secret beyond `secrets`                                       |
| `Project`                                                       | `playersNowEventId`, `playersNowDate`, `playersNowValue` | null    | Players' present                                                          |
| `Work`                                                          | `playersReachedSceneId String?`                          | null    | The "players have got here" marker; players see the work up to this scene |
| `ContentReference`                                              | `sectionId String?`                                      | null    | References inside a restricted section                                    |
| `LedgerEntry`                                                   | `actorUserId String?`                                    | null    | The person behind every entry                                             |
| `Subscription`                                                  | `seats` (exists)                                         | 1       | Author/GM seats; already "1 until collaboration exists"                   |

### Migration plan (expand, migrate, contract)

1. **Expand (0.13.0).** Create `world_members`, `world_invites`, `character_assignments`, `member_notes`, `comments`; add `LedgerEntry.actorUserId` and the `secret` columns. Old code ignores all of them. Collaboration ships behind `COLLABORATION_ENABLED`, the way billing ships behind `BILLING_ENABLED`. The flag is turned on only after the previous color is drained, because the previous color's public wiki does not read the new `secret` columns and would serve a record marked secret during the switchover.
2. **Migrate.** A batched, idempotent script (`pnpm --filter api db:backfill-actor-users`) sets `actorUserId` on existing entries: `user` entries from `actorId`, `api_key` entries from `ApiKey.userId`, `oauth_connection` entries from `McpConnection.userId`. Entries whose credential row was deleted keep null and display as before.
3. **Expand (knowledge and sections).** Add `knowledge_grants`, `text_sections`, `ContentReference.sectionId`, `Entity.restrictedFields`, and the players' present columns. The section-aware readers (marker stripping in every read path and in the public wiki) ship one release **before** the editor can create sections, so no running color can serve a section body as ordinary text.
4. **Contract.** No columns are dropped. `ProjectsService.findBySlug(slug, userId)` is removed from code once every caller uses the viewer context.

### Invariants

- A world has exactly one owner, `Project.ownerId`, and the owner has no member row.
- A person has at most one membership per world (`@@unique([projectId, userId])`).
- Assignments only join a member and a CHARACTER entity of the same world, and new assignments go to players only. A character may have several players. A player made Author/GM keeps their characters (the approved members prototype shows this).
- Active Authors/GMs across all of an owner's worlds, counted as distinct people, are at most the owner's paid seats minus one. Active players in a world are at most the plan's per-world limit. Both are checked inside the transaction that accepts an invite or changes a role, under the existing `lockAccount` lock on the owner's subscription.
- A grant's target and character belong to the grant's world.
- Restricted content never reaches a viewer who lacks a grant for it, through any path, including the existence of a match in search.

## Enforcement

### One viewer per request

A new `WorldAccessService.resolve(slug, principal)` replaces `findBySlug(slug, userId)`. The principal is the signed-in user, or the user behind an API key or MCP connection. It returns a `WorldViewer`:

```ts
type WorldViewer = {
  project: Project;
  principal: {
    userId: string;
    credential?: {
      kind: "api_key" | "oauth";
      id: string;
      permissions: ApiKeyPermission;
    };
  };
  role: "OWNER" | "AUTHOR" | "PLAYER";
  /** Owner, or an Author/GM with admin rights. */
  isAdmin: boolean;
  member: WorldMember | null;
  /** Set when an author previews as a player; every write is refused. */
  viewingAs: {
    memberId?: string;
    characterId?: string;
    atEventId?: string;
  } | null;
  can(action: WorldAction, target?: TargetRef): boolean;
  visibility(): Promise<Visibility>; // loaded once per request, then memoized
};
```

People who are not members get `404 Project not found`, so a private world's existence isn't revealed. `findBySlug` already behaves this way, and the viewer context keeps it.

- A Nest guard resolves the viewer for every route with `:slug` or `:projectSlug` and attaches it to the request; controllers receive it through a `@Viewer()` decorator and never a bare user id. Each route declares its access with `@WorldAccess("read" | "write" | "author" | "admin" | "owner")`: `admin` is the owner plus Authors/GMs with admin rights, and `owner` is the owner alone. Routes that serve the public wiki declare `"public"`, and the MCP endpoint declares `"mcp"`. At startup the app walks the route table with Nest's `DiscoveryService` and refuses to start if a world route lacks the declaration.
- `ApiKeyAuthGuard` acts as `ApiKey.userId` instead of `project.ownerId`. `McpAuthContext` gains `userId` and the resolved role, and tools stop passing `ctx.ownerId`.
- Only the access module can construct a `WorldViewer`, so services cannot make one up. Read methods in domain services take a `WorldViewer` where they take a `projectId` today.

### One filtering layer

`Visibility` generalizes `StoryCutoff`, which already holds per-kind sets of hidden ids and a `hides()` check. It has three parts:

1. **Record filters.** `visibility.where.entity()`, `.lore()`, `.event()`, `.relationship()`, and so on return Prisma `where` fragments that every query adds. Counts, pagination, and search stay correct, and search cannot reveal that a hidden record matches.
2. **Part redaction.** `visibility.redact(kind, row)` removes restricted fields, names, statuses, and infobox rows, and composes text sections. One response projector applies it to REST responses and MCP tool results.
3. **Write checks.** `viewer.assertCanWrite(kind, id, fields)` runs before the ledger transaction, and the player-save merge restores hidden section markers.

For authors, `Visibility` is `all`, which costs nothing. For the public it is the story cutoff plus the secret markers, so the public wiki, the galaxy's public audience, and public references use the same code as players do. The public wiki keeps its explicit `select` allow-lists as a second line of defense. For a player, the API loads the player's grants and assigned characters with two indexed queries and computes the sets once per request. Worlds hold thousands of records, so the sets fit in memory; this needs measurement on the Star Wars world before release.

**Search** for restricted viewers runs the record filter in the query. Text matching uses the base fields, which never contain section bodies, plus the section bodies the viewer may see.

**Images.** For a player or the public, the API serves an image of a private world, or an image used only by secret material in a public world, only if a record the viewer can see uses it (entity image, gallery, or an inline image in visible text). This also closes the gap where images of secret records in public worlds are readable by anyone with the id.

**Export.** Full export is for the owner and Authors/GMs with admin rights. Players can export their own notes and their characters, through the same projector.

**Notifications and email.** Notification rows store ids and a type; the text is rendered when the notification is read, through the reader's visibility, so a notification never quotes what the reader can't see. Emails carry only the world name and a link.

### History and undo

- Authors see the full history, as today.
- Players see only entries they made themselves (`actorUserId` is theirs), and the snapshots pass through `visibility.redact` with today's grants. A section that no longer exists counts as hidden. The rule is narrow on purpose: an author's old snapshot may hold text that was visible when it was written and has since been made secret, and redacting by current rules can't recognize it.
- `describe-entry.ts` computes the `changes` list after redaction, so a diff cannot reveal a hidden field by naming it.
- Players can undo an operation only when every entry in it is theirs and targets a record they can still edit. Undo runs on the server; `restoreData` is never returned (already true).
- Knowledge grants, secret flags, and section edits are world data and go through the ledger, so a GM can undo a reveal. Memberships, invites, notes, and comments are not world data and are kept out of the ledger.

### MCP connections owned by a member

- A member connects an AI tool through the existing OAuth consent; the consent screen's world list includes worlds the person is a member of (`OAuthService` calls `findBySlug` at line 251 today).
- `McpService.createServer(ctx)` registers tools by role. Players get the read tools, each filtered by their viewer, plus character edits, notes, and comments. Write tools for lore, timeline, relationships, storyboard, tags, types, and the world are not registered, so tool descriptions don't advertise actions the player can't take.
- The server's instructions text names the role ("You are connected as a player in …").
- Membership is checked on every request, so removing a member disables their connections at the next call.

### Leak test

A "canary world" test seeds a unique string in every restricted place: a secret entity, lore article, event, relationship, and era; a secret other name and status change; the `secrets` field and a restricted custom field; a restricted section and an infobox row; a gallery image; and the history entries about them. It then calls every GET route found in the route table, and every MCP read tool, as a player and as the public, and asserts that the string appears in no response body or header. Because the test discovers routes and tools, new paths are covered without editing the test. It extends the existing `mcp-parity.spec.ts` and `references-safety.spec.ts` approach.

## Billing

- `PlanLimits` gains `playersPerWorldPerSeat` and `includesAuthors`. Free allows 3 players per world and no Authors/GMs. Pro allows 10 players per world and no Authors/GMs; a writer or GM who wants a co-author or co-GM needs Team. Team allows 10 players per seat and Authors/GMs up to its seats. While billing is off no member limit applies, as with every other limit except image storage.
- An Author/GM invite link holds no seat, because a seat is a person and the link can't know who will open it. Accepting one needs a free seat unless the person is already an Author/GM in another of the owner's worlds. A player link holds one place per unused use.
- A seat is a person. The owner is the first seat, and each Author/GM across all of the owner's worlds takes one more. The owner pays for every seat; an Author/GM needs no plan of their own. Players never take a seat.
- Accepting an Author/GM invite, or upgrading a player to Author/GM, with no free seat is refused, and the owner is asked to add a seat on the billing page. Removing an Author/GM frees the seat but doesn't change the subscription's quantity; the owner lowers it on the billing page.
- Image uploads by any member count against the owner's storage, as `ImagesService` already charges `project.ownerId`. Team storage is 25 GB per seat, shared.
- **Over the limit.** This follows the existing pattern in `PlanLimitsService`. When a plan change leaves an owner with more Authors/GMs or players than the new plan allows, the account gets the notice (`overLimitSince`, `readOnlyAfter`, `OVER_LIMIT_NOTICE_DAYS = 30`) by email and on the account page. The notice has its own columns (`membersOverLimitSince`, `membersReadOnlyAfter`), so it runs apart from the world notice. During the notice the owner chooses which members stay active on each world's Members page (`WorldMember.keptOverLimit`; keeping an Author/GM keeps the person in every world, since their seat is one). Without a choice, the people who joined most recently become read-only first: the order is the same every time, the owner sees it during the notice, and the people who have been in a world longest keep their place. After the deadline the members not chosen become `READ_ONLY` with `statusReason = "plan_limit"`, and a later choice applies at once. Removing a member or changing a role frees a seat or place that a read-only member takes in the same transaction. While billing is off a `plan_limit` member counts as active. Members who joined while billing was off are grandfathered (`WorldMember.grandfathered`, set by `recordBillingStart` like grandfathered worlds) and never count; a role change makes them count. Each notice records the limits it announced; a later cut below them starts a new notice period and email, while the limits whose deadline passed stay in force. They can still read what their role allows, but they can't edit, comment, or write notes. Nothing is deleted, and everyone becomes active again once the account is within its limits. `reconcile()` stays the one place where these transitions happen.

## UI

### World settings → Members (the world-admin dashboard)

```text
┌ Members ───────────────────────────────────────────────── 2 of 3 seats · 4 of 10 players ┐
│ [ Invite Author/GM ]  [ Invite players ]                                                  │
│                                                                                           │
│ Name            Role         Characters          Rights                        Status     │
│ Dana (you)      Owner        —                   —                             —          │
│ Ravi            GM           —                   Admin ✓                       Active  ⋯  │
│ Mira            Player       Kael, Orrin         Comment ✓ Party notes ✓ AI ✗  Active  ⋯  │
│ Tom             Player       [ Assign… ]         Comment ✓ Party notes ✓ AI ✗  Active  ⋯  │
│                                                                                           │
│ Invite links                                                                              │
│ Table link · Player · 3 of 6 uses · expires 22 Dec   [ Copy ] [ Revoke ]                  │
│                                                                                           │
│ ⋯ menu: View as Mira · Make GM (uses a seat) · Remove from world                          │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

The invite dialog asks for role, the person's email address, expiry, and, for a player, an optional character. Loreum emails the link (the `WORLD_INVITE` email, sent through the `send-email` job once the invite is saved), and the dialog also shows it to copy. Inviting an address that already has a pending invite replaces it; an address already in the world is refused. Each account can send 30 invite emails a day and each address can receive 3, counted in the rate limiter's Redis storage. The invite page (`/invite/<token>`) shows the world's name, the role, and the invited address masked, and asks the person to sign in or create a free account, then accept; an account with another address accepts with a 6-digit code that Loreum emails to the invited address. Pending invites on the Members page show the address and offer Resend, Copy link, and Revoke. The link stays the same: it is worked out from the invite's id and the server's secret, and only its hash is stored. Other Authors/GMs wait for the Team plan (`TEAM_PLAN_AVAILABLE`).

### "Who knows this?" control

The control appears on records, on each field of an entity, on other names, on status changes, on infobox rows, and on a restricted section's chip.

```text
┌ Who knows this? ─────────────────────────────┐
│ ( ) Everyone            (not secret)          │
│ (•) Secret                                    │
│                                               │
│ Known by                                      │
│   Kael (Mira)          from [ The Feast ▾ ] ✕ │
│   Orrin (Mira)         from the start       ✕ │
│   + Add a character                           │
│ Shared with                                   │
│   All players                               ☐ │
│   Tom (handout)                             ✕ │
│   + Add a player                              │
└───────────────────────────────────────────────┘
```

In the editor the toolbar gets a "Make secret section" button that wraps the selected blocks in a restricted section.

### View as a player

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ Viewing as Mira (Kael, Orrin) · at [ players' present ▾ ]   [ Stop ]       │
└───────────────────────────────────────────────────────────────────────────┘
```

The whole workspace renders through that player's viewer. It shows the player's own controls and forms, and the API refuses every write while the preview header is set. "View as Kael at the Feast" uses the same bar with a character and an event.

### What a player sees

The world opens on a home page with "My characters", "Session notes", "My notes", and "Recent comments". The sidebar shows only sections the player can read. Each record has a comment panel with "To the table" and "To the GM only". From a session note, an author can choose "Add to the world", which copies the note into the event's description or into a new lore article. The copy is an ordinary author edit, recorded in history, and the note links to it.

## Phasing

Release rules make each feature release a minor version, so the slices are 0.13.0, 0.14.0, and 0.15.0. The lead's sketch put knowledge grants in 0.13.x.

| Release                    | Ships                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Main risks                                                                                                                                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0.13.0 Members**         | Members, roles, admin rights, player abilities; link invites; the members dashboard; the viewer context, route access declarations, and the one filtering layer, applied to every path listed above; record-level `secret`; the player layer using today's secret markers; player character editing; comments; private, party, and session notes; seat and player limits with the over-limit notice; `actorUserId`; per-member API keys and MCP; "view as player"; the canary leak test; `COLLABORATION_ENABLED`. | Moving about 30 callers off `findBySlug` in one release; the canary test is the guard. Search performance with filters in the query. "View as" is included here because the GM needs it to check what players see once record secrets exist. |
| **0.14.0 Who knows what**  | Knowledge grants for records, fields, names, status changes, and infobox rows; the "Who knows this?" control; from-event grants; the players' present; "view as character at event"; the galaxy filtered by knowledge; MCP tools to read and set grants for authors.                                                                                                                                                                                                                                              | Per-request visibility cost on large worlds; clear wording for the players' present.                                                                                                                                                         |
| **0.15.0 Secret sections** | `TextSection`, section markers, readers first (stripping in every path including the public wiki), then the editor node, the player-save merge, section grants, and `ContentReference.sectionId`.                                                                                                                                                                                                                                                                                                                 | Editor round-trip and the marker merge; ordering readers before writers across blue/green deploys.                                                                                                                                           |
| Later                      | Email notifications for comment replies; inline secret spans if writers ask for them.                                                                                                                                                                                                                                                                                                                                                                                                                             | —                                                                                                                                                                                                                                            |

Each slice updates the Roadmap page, the CHANGELOG, and the pricing page (Team leaves "Arrives with collaboration" in 0.13.0).

## Open questions for the owner

None at present.
