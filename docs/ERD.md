# Entity-Relationship Diagram

Complete data model for the Loreum platform. Models are grouped into six domains. Each model lists its fields, relationships, indexes, and design rationale.

**Status key:** Built = in current Prisma schema | Planned = defined in product spec, not yet in schema.

> Excalidraw diagrams go below each section header once created.

---

## 1. Overview

Six model groups and their cross-group connections:

| Group                | Models                                                                                                                                                  | Purpose                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Auth & Users**     | User, Account, Session, UserProfile, UserPreferences, Subscription*, ApiKey*                                                                            | Identity, authentication, billing                           |
| **World & Entities** | Project, Entity, Character, Location, Organization, Item, EntitySchema, Relationship, Tag, EntityTag                                                    | The core world objects and how they connect                 |
| **Content**          | LoreArticle, LoreArticleEntity, LoreArticleTag, UnlinkedNameDismissal, StyleGuide, TimelineEvent, TimelineEventEntity, Era, Timeline*, Map, MediaFile\* | Wiki articles, style guide, temporal structure, maps, media |
| **Storyboard**       | Plotline, PlotPoint, PlotStructure, Work, Chapter, Scene, SceneEntity                                                                                   | Narrative planning and story structure                      |
| **Collaboration**    | ProjectMember*, EntityVersion*, Comment*, PendingSuggestion*, ActivityEvent\*                                                                           | Teams, history, review, audit                               |
| **Platform**         | Notification                                                                                                                                            | System events and alerts                                    |

_\* = Planned model (not yet in schema)_

### Cross-Group Foreign Keys

| From            | To                           | Via                                                |
| --------------- | ---------------------------- | -------------------------------------------------- |
| Project         | User                         | `ownerId`                                          |
| Entity          | Project                      | `projectId`                                        |
| TimelineEvent   | Entity                       | `TimelineEventEntity` join                         |
| LoreArticle     | Entity                       | `LoreArticleEntity` join                           |
| Scene           | Entity                       | `SceneEntity` join (includes `isPov` flag, `role`) |
| PlotPoint       | Entity                       | `entityId`, `locationId`                           |
| PlotPoint       | Scene                        | `sceneId`                                          |
| PlotPoint       | TimelineEvent                | `timelineEventId`                                  |
| Scene           | TimelineEvent                | `timelineEventId`                                  |
| Scene           | Plotline                     | `plotlineId`                                       |
| Location        | Map                          | `mapId`                                            |
| StyleGuide      | Project                      | `projectId` (unique - one per project)             |
| Tag             | Entity / LoreArticle         | `EntityTag`, `LoreArticleTag` joins                |
| ProjectMember\* | User + Project               | `userId`, `projectId`                              |
| EntityVersion\* | Entity + User                | `entityId`, `changedById`                          |
| Comment\*       | Entity/LoreArticle + User    | polymorphic `targetId` + `authorId`                |
| MediaFile\*     | Project + Entity/LoreArticle | `projectId` + optional `entityId`                  |

<!-- EXCALIDRAW: ERD Overview diagram here -->

---

## 2. Auth & Users

### User `users` - Built

The person using Loreum. One user owns many projects.

| Field           | Type          | Notes                              |
| --------------- | ------------- | ---------------------------------- |
| `id`            | String (cuid) | PK                                 |
| `email`         | String        | Not unique                         |
| `emailVerified` | Boolean       | The account proved the address     |
| `name`          | String?       | Display name                       |
| `username`      | String        | Unique, used in URLs               |
| `avatarUrl`     | String?       | Profile image                      |
| `roles`         | Role[]        | `[USER]` default, supports `ADMIN` |
| `lastActiveAt`  | DateTime?     | Tracks engagement                  |
| `createdAt`     | DateTime      |                                    |
| `updatedAt`     | DateTime      |                                    |

**Relations:** Account (one), Session[], EmailVerification?, UserProfile?, UserPreferences?, Project[]
**Indexes:** `email`, `lastActiveAt`

**Design rationale:** Each provider account is its own Loreum account, and nothing is linked or joined by email, so `email` is not unique: accounts that never verified an address can share it. Only one account can verify an address from 0.13.0 on; a second is refused and told which provider the first one uses. Matching accounts by email would let whoever first claims an address through a provider that does not check it take over or block the real owner. `emailVerified` is set when Google verified the address at sign-up, or when the user enters the code emailed to the address (Discord's `verified` flag has been abused to claim addresses). Until it is set the API refuses the account everything but verifying, so mail, Stripe, and operator alerts only ever see verified addresses.

---

### Account `accounts` - Built

The provider account a user signs in with. Each user has one; the schema still allows one per provider from when linking was planned.

| Field               | Type          | Notes                    |
| ------------------- | ------------- | ------------------------ |
| `id`                | String (cuid) | PK                       |
| `userId`            | String        | FK -> User               |
| `provider`          | String        | e.g. "google", "discord" |
| `providerAccountId` | String        | Provider's user ID       |
| `createdAt`         | DateTime      |                          |
| `updatedAt`         | DateTime      |                          |

**Unique:** `[provider, providerAccountId]`, `[userId, provider]`
**Indexes:** `userId`

---

### EmailVerification `email_verifications` - Built

The code an account enters to prove its address. One row per account, replaced by each new code.

| Field             | Type     | Notes                                            |
| ----------------- | -------- | ------------------------------------------------ |
| `userId`          | String   | PK, FK -> User                                   |
| `email`           | String   | Address the code went to; a new address voids it |
| `codeHash`        | String   | HMAC-SHA256 of the code with the server secret   |
| `expiresAt`       | DateTime | 10 minutes after sending                         |
| `attempts`        | Int      | Wrong codes; the code stops working at 5         |
| `sentAt`          | DateTime | For the minute between codes                     |
| `sendsInWindow`   | Int      | Codes sent since `windowStartedAt` (5 an hour)   |
| `windowStartedAt` | DateTime |                                                  |

---

### InviteCode `invite_codes` - Built

A code emailed to an invite's address, which lets the account that asked accept the invite with another address. One row per invite and account, replaced by each new code and deleted when used.

| Field             | Type     | Notes                                             |
| ----------------- | -------- | ------------------------------------------------- |
| `inviteId`        | String   | FK -> WorldInvite, deleted with it                |
| `userId`          | String   | FK -> User, deleted with it                       |
| `codeHash`        | String   | HMAC-SHA256 of the code, for this invite and user |
| `expiresAt`       | DateTime | 10 minutes after sending                          |
| `attempts`        | Int      | Codes entered; the code stops working at 5        |
| `sentAt`          | DateTime | For the minute between codes                      |
| `sendsInWindow`   | Int      | Codes sent since `windowStartedAt` (5 an hour)    |
| `windowStartedAt` | DateTime |                                                   |

**Primary key:** `[inviteId, userId]`
**Indexes:** `userId`

---

### EmailCodeLimit `email_code_limits` - Built

Counts of emailed codes for the daily limits, which both kinds of codes have. An address is part of a key only as a hash. Counts whose day is over are deleted daily.

| Field             | Type     | Notes                                                   |
| ----------------- | -------- | ------------------------------------------------------- |
| `key`             | String   | PK. The kind of code with the account, address, or both |
| `count`           | Int      | Codes sent since `windowStartedAt`                      |
| `windowStartedAt` | DateTime | The first code of the day being counted                 |

**Indexes:** `windowStartedAt`

---

### RemovedSignInMethod `removed_sign_in_methods` - Unused

Created for removing sign-in methods, which 0.12.0 dropped before release. Nothing reads or writes it; a later release drops it.

| Field               | Type          | Notes                      |
| ------------------- | ------------- | -------------------------- |
| `id`                | String (cuid) | PK                         |
| `userId`            | String        | FK -> User, who removed it |
| `provider`          | String        |                            |
| `providerAccountId` | String        |                            |
| `removedAt`         | DateTime      |                            |

**Unique:** `[provider, providerAccountId]`
**Indexes:** `userId`

---

### Session `sessions` - Built

JWT session with rotating refresh tokens. Token family enables refresh token reuse detection.

| Field              | Type           | Notes                                             |
| ------------------ | -------------- | ------------------------------------------------- |
| `id`               | String (cuid)  | PK                                                |
| `userId`           | String         | FK -> User                                        |
| `tokenFamily`      | String (uuid)  | Groups refresh chain                              |
| `lastTokenIat`     | Int?           | Issued-at of the newest token (reuse check)       |
| `previousTokenIat` | Int?           | Issued-at of the token the last rotation replaced |
| `ipAddress`        | String?        | Client IP                                         |
| `userAgent`        | String? (Text) | Browser/device                                    |
| `lastActiveAt`     | DateTime       | Rolling activity                                  |
| `expiresAt`        | DateTime       | Hard expiration                                   |
| `isValid`          | Boolean        | `true` default, set `false` on logout/revoke      |
| `createdAt`        | DateTime       |                                                   |

**Indexes:** `userId`, `tokenFamily`, `expiresAt`

**Design rationale:** Every sign-in creates its own session, so two browsers never share one and one's rotation never ends the other's. Each rotation issues a newer token, and the rotation is a compare-and-swap on `lastTokenIat`: of parallel requests that find the token aged, only the one that moves it forward sends a new cookie. For 60 seconds after a rotation, the token it replaced (`previousTokenIat`, recorded by the compare-and-swap) is answered with the session's newest token (re-signed with the same issued-at), which covers requests in flight during the rotation and a browser whose rotation response was lost. Any older token, even within those 60 seconds, ends the session, so a cookie stolen earlier is not upgraded by waiting for the next rotation. After the 60 seconds, presenting the replaced token ends the session too, so a copied cookie stops working once either holder rotates and its use signs both out. `tokenFamily` is still written to tokens but no longer checked.

---

### UserProfile `user_profiles` - Built

Public-facing profile info. 1:1 with User.

| Field       | Type           | Notes          |
| ----------- | -------------- | -------------- |
| `userId`    | String         | PK, FK -> User |
| `bio`       | String? (Text) |                |
| `location`  | String?        |                |
| `website`   | String?        |                |
| `twitter`   | String?        |                |
| `isPublic`  | Boolean        | `true` default |
| `createdAt` | DateTime       |                |
| `updatedAt` | DateTime       |                |

---

### UserPreferences `user_preferences` - Built

Per-user settings. 1:1 with User.

| Field                | Type     | Notes                          |
| -------------------- | -------- | ------------------------------ |
| `userId`             | String   | PK, FK -> User                 |
| `emailNotifications` | Json     | `{}` default, per-type toggles |
| `inAppNotifications` | Json     | `{}` default                   |
| `editorTheme`        | String   | `"system"` default             |
| `createdAt`          | DateTime |                                |
| `updatedAt`          | DateTime |                                |

---

### Subscription - Planned

Stripe subscription state. 1:1 with User.

| Field                     | Type          | Notes                                        |
| ------------------------- | ------------- | -------------------------------------------- |
| `id`                      | String (cuid) | PK                                           |
| `userId`                  | String        | FK -> User, unique                           |
| `stripeCustomerId`        | String        | Stripe customer ref                          |
| `stripeSubscriptionId`    | String?       | Active subscription ref                      |
| `tier`                    | String        | `"free"` or `"pro"`                          |
| `status`                  | String        | `"active"`, `"canceled"`, `"past_due"`, etc. |
| `currentPeriodEnd`        | DateTime?     | When current billing period expires          |
| `cancelAtPeriodEnd`       | Boolean       | If user chose to cancel at renewal           |
| `changePayBy`             | DateTime?     | Until when a waiting change can be paid      |
| `stripeCheckedAt`         | DateTime?     | When the row was last compared with Stripe   |
| `overLimitEndedAt`        | DateTime?     | When the last notice about worlds ended      |
| `membersOverLimitEndedAt` | DateTime?     | When the last notice about members ended     |
| `keptWorldChangedAt`      | DateTime?     | When the owner last moved their kept world   |
| `pastDueSince`            | DateTime?     | When the unpaid renewal was first seen       |
| `pendingChange`           | Json?         | The plan change that waits for its payment   |
| `createdAt`               | DateTime      |                                              |
| `updatedAt`               | DateTime      |                                              |

**Design rationale:** Stripe is the source of truth for billing state. This table caches the status locally so the API can gate features without calling Stripe on every request. Webhooks keep it in sync.

---

### HistoryRetention - Built

Keeps an account's change history as its earlier plan did for 30 days after the plan drops or billing starts. 1:1 with User; an account without a row keeps what its plan does.

| Field            | Type      | Notes                                          |
| ---------------- | --------- | ---------------------------------------------- |
| `userId`         | String    | PK, FK -> User                                 |
| `plan`           | Plan      | The plan whose history is kept                 |
| `nextPlan`       | Plan?     | The lower plan that applies after `until`      |
| `until`          | DateTime? | When older history can be deleted              |
| `announcedUntil` | DateTime? | The `until` the owner was told of              |
| `lastUntil`      | DateTime? | The `until` of the last period that ended      |
| `endedAt`        | DateTime? | When that period ended, or the plan covered it |

---

### FirstVatSale - Built

The first paid sale to a customer in the EU and the first in the UK, one row each. Each starts the time to register for VAT there, and the operators are emailed once.

| Field        | Type     | Notes                             |
| ------------ | -------- | --------------------------------- |
| `region`     | String   | PK, `"EU"` or `"UK"`              |
| `country`    | String   | The customer's two-letter country |
| `invoiceId`  | String   | Stripe invoice ref                |
| `soldAt`     | DateTime | When the invoice was paid         |
| `registerBy` | DateTime | The last day to register          |
| `createdAt`  | DateTime |                                   |

---

### ApiKey - Planned

Project-scoped API tokens for third-party access.

| Field         | Type          | Notes                                       |
| ------------- | ------------- | ------------------------------------------- |
| `id`          | String (cuid) | PK                                          |
| `userId`      | String        | FK -> User (who created it)                 |
| `projectId`   | String        | FK -> Project                               |
| `name`        | String        | Human label ("Claude Desktop", "My Script") |
| `keyHash`     | String        | Hashed key (never store plaintext)          |
| `keyPrefix`   | String        | First 8 chars for identification in UI      |
| `permissions` | String[]      | `["read"]`, `["read", "write"]`, etc.       |
| `lastUsedAt`  | DateTime?     |                                             |
| `expiresAt`   | DateTime?     | Optional expiry                             |
| `createdAt`   | DateTime      |                                             |

**Design rationale:** Keys are shown once on creation, stored as a hash. The prefix lets users identify which key is which without exposing the secret.

<!-- EXCALIDRAW: Auth & Users detail diagram here -->

---

## 3. World & Entities

### Project `projects` - Built

A worldbuilding project. The top-level container for all world data.

| Field                      | Type            | Notes                                                                                           |
| -------------------------- | --------------- | ----------------------------------------------------------------------------------------------- |
| `id`                       | String (cuid)   | PK                                                                                              |
| `name`                     | String          |                                                                                                 |
| `slug`                     | String          | Unique, used in URLs                                                                            |
| `description`              | String? (Text)  |                                                                                                 |
| `visibility`               | Visibility enum | `PRIVATE`, `PUBLIC`, `UNLISTED`                                                                 |
| `ownerId`                  | String          | FK -> User                                                                                      |
| `timelineMode`             | String          | `"standard"` (calendar) or `"custom"` (numeric)                                                 |
| `timelineStart`            | Float?          | Viewport/range start                                                                            |
| `timelineEnd`              | Float?          | Viewport/range end                                                                              |
| `timelineLabelPrefix`      | String?         | e.g. "" for standard, "Year " for custom                                                        |
| `timelineLabelSuffix`      | String?         | e.g. " ABY", " AR"                                                                              |
| `timelineBeforeZeroPrefix` | String?         | Custom calendars: prefix for values below zero                                                  |
| `timelineBeforeZeroSuffix` | String?         | Custom calendars: suffix for values below zero, e.g. " BBY"                                     |
| `timelineZeroSide`         | String          | Custom calendars: `"before"` labels 0 as "0 BBY", `"after"` (default) as "0 ABY"                |
| `timelineCalendar`         | Json?           | Custom calendars: months, leap rules, week, seasons, and moons; null counts in plain numbers    |
| `publicUntilWritten`       | String?         | The story cutoff as its author wrote it; see TimelineEvent                                      |
| `playersNowWritten`        | String?         | The players' present as its author wrote it                                                     |
| `usePronouns`              | Boolean         | `false` default. The "Use pronouns" setting; while false, pronouns are hidden                   |
| `kind`                     | WorldKind       | `STORY` default, `TABLETOP`, or `VIDEO_GAME`; what members are called                           |
| `playersSeePartySheets`    | Boolean         | `true` default. Tabletop games: players see the whole sheet of each other's characters          |
| `playersSeeNpcSheets`      | Boolean         | `false` default. Tabletop games: players see the whole sheet of characters no player has        |
| `playersSeeStoryboard`     | Boolean         | `false` default. Players or readers can open the storyboard, as far as the public wiki shows it |
| `theme`                    | ProjectTheme    | `loreum` (default), `flat`, `fantasy`, `console`; the world's look                              |
| `createdAt`                | DateTime        |                                                                                                 |
| `updatedAt`                | DateTime        |                                                                                                 |

**Relations:** Entity[], EntitySchema[], Relationship[], TimelineEvent[], LoreArticle[], Tag[], Era[], Map[], Plotline[], Work[]
**Indexes:** `ownerId`

**Design rationale:** Timeline config lives on Project (not a separate table) because each project has exactly one timeline configuration.

---

### Entity `entities` - Built

Base model for all world objects. Uses single-table inheritance with a `type` discriminator and 1:1 extension tables for type-specific fields.

| Field          | Type            | Notes                                                                           |
| -------------- | --------------- | ------------------------------------------------------------------------------- |
| `id`           | String (cuid)   | PK                                                                              |
| `projectId`    | String          | FK -> Project                                                                   |
| `type`         | EntityType enum | `CHARACTER`, `LOCATION`, `ORGANIZATION`, `ITEM`                                 |
| `name`         | String          |                                                                                 |
| `slug`         | String          | Unique within project                                                           |
| `summary`      | String? (Text)  | Short description                                                               |
| `description`  | String? (Text)  | Full description (will become rich text)                                        |
| `backstory`    | String? (Text)  | History/origin                                                                  |
| `secrets`      | String? (Text)  | Never shown in public wiki                                                      |
| `notes`        | String? (Text)  | Author's private notes                                                          |
| `imageUrl`     | String?         | Shown image: the profile image's URL, or an external URL (see EntityImage)      |
| `icon`         | String?         | The record's own icon, shown when it has no image; null shows its type's        |
| `attributes`   | Json            | `{}` default. Custom attributes, validated against EntitySchema.attributeSchema |
| `searchVector` | tsvector?       | Unused; see SearchEntry                                                         |
| `createdAt`    | DateTime        |                                                                                 |
| `updatedAt`    | DateTime        |                                                                                 |

**Relations:** Character?, Location?, Organization?, Item?, sourceRelationships[], targetRelationships[], TimelineEventEntity[], LoreArticleEntity[], EntityTag[], SceneEntity[], PlotPoint[] (as entity), PlotPoint[] (as location)
**Unique:** `[projectId, slug]`
**Indexes:** `[projectId, type]`

**Design rationale:** Single base table enables polymorphic queries ("give me all entities matching X") while extension tables keep type-specific fields normalized. The `attributes` JSON column stores custom attribute values (stats, custom fields) validated against the entity's `EntitySchema.attributeSchema` at the app level. Hoisted here from the extension tables so all entity types share one storage mechanism. The `secrets` field is a first-class concept because public wikis need a reliable way to hide spoilers.

---

### Character `characters` - Built

Extension fields for CHARACTER entities. 1:1 with Entity.

| Field        | Type           | Notes                                                                                                         |
| ------------ | -------------- | ------------------------------------------------------------------------------------------------------------- |
| `entityId`   | String         | PK, FK -> Entity                                                                                              |
| `status`     | String?        | alive, deceased, unknown, dormant, distributed                                                                |
| `species`    | String?        | human, synth, ai, hybrid (or custom)                                                                          |
| `age`        | String?        | String to support "~200 years", "ageless", etc.                                                               |
| `gender`     | String?        | Free text. The app reads it as male, female, or neutral to suggest gendered relationship labels               |
| `pronouns`   | String?        | Free text, e.g. "she/her". Hidden while the project's `usePronouns` is false                                  |
| `role`       | String?        | protagonist, antagonist, deuteragonist, supporting, minor                                                     |
| `voiceNotes` | String? (Text) | Speech patterns, verbal tics, vocabulary, dialect. Used by AI to write consistent dialogue for this character |

---

### Location `locations` - Built

Extension fields for LOCATION entities. 1:1 with Entity. Optionally pinned on a Map.

| Field       | Type    | Notes                                                                  |
| ----------- | ------- | ---------------------------------------------------------------------- |
| `entityId`  | String  | PK, FK -> Entity                                                       |
| `mapId`     | String? | FK -> Map (nullable, SetNull on delete)                                |
| `x`         | Float?  | Map X coordinate                                                       |
| `y`         | Float?  | Map Y coordinate                                                       |
| `region`    | String? |                                                                        |
| `condition` | String? | ruins, partially_restored, functional, fortified, overgrown, contested |
| `waypoint`  | Boolean | Default false. A minor place: a dot on maps, left out of place lists   |

---

### Organization `organizations` - Built

Extension fields for ORGANIZATION entities. Supports hierarchy (parent/child orgs). Members are membership relationships (see Relationship).

| Field         | Type           | Notes                                                    |
| ------------- | -------------- | -------------------------------------------------------- |
| `entityId`    | String         | PK, FK -> Entity                                         |
| `parentOrgId` | String?        | FK -> Organization (self-referential, SetNull on delete) |
| `ideology`    | String? (Text) |                                                          |
| `territory`   | String?        |                                                          |
| `status`      | String?        | active, dissolved, underground, emerging                 |

**Relations:** parentOrg?, childOrgs[]

---

### Item `items` - Built

Extension for ITEM entities. Links to an EntitySchema that defines its subtype (Weapons, Vehicles, etc.).

| Field            | Type    | Notes                                            |
| ---------------- | ------- | ------------------------------------------------ |
| `entityId`       | String  | PK, FK -> Entity                                 |
| `entitySchemaId` | String? | FK -> EntitySchema (nullable, SetNull on delete) |

**Design rationale:** Items have subtypes (Weapons, Vehicles, Spells) each with different attribute schemas. The `entitySchemaId` links to the specific subtype's schema. Attribute values are stored on `Entity.attributes`, not here - hoisted to avoid duplication across extension tables.

---

### EntitySchema `entity_schemas` - Built

Defines the attribute schema, display icon, and color for an entity type within a project. For CHARACTER/LOCATION/ORGANIZATION, there's at most one row per project (optional - no row means no custom attributes). For ITEM, there can be many rows (one per subtype: Weapons, Vehicles, Spells, etc.).

| Field             | Type            | Notes                                                  |
| ----------------- | --------------- | ------------------------------------------------------ |
| `id`              | String (cuid)   | PK                                                     |
| `projectId`       | String          | FK -> Project                                          |
| `entityType`      | EntityType enum | Which entity type this schema applies to               |
| `name`            | String          | e.g. "Weapons", "Character Stats", "Location Details"  |
| `slug`            | String          |                                                        |
| `icon`            | String?         | Emoji or icon identifier                               |
| `color`           | String?         | Hex color for UI (enables custom colors for all types) |
| `attributeSchema` | Json            | `[]` default. Array of `{key, label, type, options?}`  |
| `createdAt`       | DateTime        |                                                        |
| `updatedAt`       | DateTime        |                                                        |

**Unique:** `[projectId, slug]`
**Relations:** Item[] (for ITEM type schemas)

**attributeSchema example:**

```json
[
  {
    "key": "str",
    "label": "Strength",
    "type": "number"
  },
  {
    "key": "class",
    "label": "Class",
    "type": "select",
    "options": ["Fighter", "Mage", "Rogue", "Cleric"]
  },
  { "key": "alignment", "label": "Alignment", "type": "text" }
]
```

`item_types.readyMade` names the ready-made type (such as `species` or `spell`) that a custom type was added as, and stays after a rename. A project has at most one of each.

**Design rationale:** Generalizes the former `ItemType` to cover all entity types. For built-in types (CHARACTER, LOCATION, ORGANIZATION), it enables custom attributes and custom display colors per project. For ITEM, it continues to define subtypes as before. The schema is validated at the application level - `Entity.attributes` values must match the corresponding EntitySchema's `attributeSchema`.

---

### Relationship `relationships` - Built

A labeled, directed connection between two entities, with a label for each side and an optional period. The edges in the knowledge graph.

| Field                  | Type                  | Notes                                                                               |
| ---------------------- | --------------------- | ----------------------------------------------------------------------------------- |
| `id`                   | String (cuid)         | PK                                                                                  |
| `projectId`            | String                | FK -> Project                                                                       |
| `sourceEntityId`       | String                | FK -> Entity                                                                        |
| `targetEntityId`       | String                | FK -> Entity                                                                        |
| `label`                | String                | Read from the source side, e.g. "Father of"                                         |
| `targetLabel`          | String?               | Read from the target side, e.g. "Son of"; null on older one-label relationships     |
| `kind`                 | RelationshipKind enum | `general` (default) or `membership`, which runs from a character to an organization |
| `meaning`              | RelationshipMeaning?  | `needs` or `strong_against`, source to target; null when only the labels say it     |
| `family`               | RelationshipFamily?   | What the source is to the target in a family; null leaves it to the built-in labels |
| `description`          | String? (Text)        |                                                                                     |
| `metadata`             | Json?                 | Arbitrary extra data                                                                |
| `startEventId`         | String?               | FK -> TimelineEvent (SetNull on delete). The period's start, when it is an event    |
| `startDate`            | String?               | The start as a date: ISO in a standard calendar, a label in a custom one            |
| `startDateValue`       | Float?                | The start's position in a custom calendar                                           |
| `startDetachedEventId` | String?               | The event the start lost to a delete, so undoing the delete links it again          |
| `endEventId`           | String?               | FK -> TimelineEvent (SetNull on delete). The period's end, when it is an event      |
| `endDate`              | String?               | As `startDate`, for the end                                                         |
| `endDateValue`         | Float?                | As `startDateValue`, for the end                                                    |
| `endDetachedEventId`   | String?               | As `startDetachedEventId`, for the end                                              |
| `createdAt`            | DateTime              |                                                                                     |

**Indexes:** `[projectId, sourceEntityId]`, `[projectId, targetEntityId]`, `startEventId`, `endEventId`, `[projectId, kind, sourceEntityId, targetEntityId]`

**Design rationale:** Relationships are their own model (not embedded in entities) so they can carry metadata and periods and be independently queried for graph rendering. Organization membership is a relationship of kind `membership` with the role as its label, which gives memberships periods, history, and undo; it replaced the `org_members` join table in 0.9.0. The period columns follow the same rules as an other name's period (`entity_names`). A relationship with neither end holds throughout the story.

---

### TreeLayout `tree_layouts` - Built

How a skill tree or tech tree is laid out. There is one row for each tree that an author has changed; the web app arranges the others.

| Field          | Type           | Notes                                                                       |
| -------------- | -------------- | --------------------------------------------------------------------------- |
| `id`           | String (cuid)  | PK                                                                          |
| `projectId`    | String         | FK -> Project                                                               |
| `itemTypeId`   | String?        | FK -> ItemType, deleted with it; null for the tree of everything            |
| `linkField`    | String?        | The type's link field that the tree is narrowed by                          |
| `linkEntityId` | String?        | FK -> Entity, deleted with it. The record in that field                     |
| `direction`    | TreeDirection? | `down`, `up`, or `across`; null for the type's own choice, or the usual one |
| `createdAt`    | DateTime       |                                                                             |
| `updatedAt`    | DateTime       |                                                                             |

**Constraints:** `[projectId, itemTypeId, linkField, linkEntityId]` is unique with nulls counted as equal, so each tree has one row. `linkField` and `linkEntityId` are both set or both null, and a link needs a type.

### TreePlace `tree_places` - Built

Where an author put a card, whichever way the tree reads.

| Field       | Type   | Notes                                                    |
| ----------- | ------ | -------------------------------------------------------- |
| `layoutId`  | String | FK -> TreeLayout, deleted with it                        |
| `entityId`  | String | FK -> Entity, deleted with it                            |
| `projectId` | String | Part of both foreign keys                                |
| `forward`   | Int    | Pixels from what is needed first to what comes later     |
| `side`      | Int    | Pixels to the right, or down in a tree that reads across |

**Primary key:** `[layoutId, entityId]`. Places are rows, so two authors who move different cards at once both keep their moves.

### TreeLevel `tree_levels` - Built

A line across a tree. Every card whose middle is past it needs its level or name.

| Field       | Type          | Notes                                              |
| ----------- | ------------- | -------------------------------------------------- |
| `id`        | String (cuid) | PK                                                 |
| `layoutId`  | String        | FK -> TreeLayout, deleted with it                  |
| `projectId` | String        | Part of the foreign key                            |
| `forward`   | Int           | Where the line is, like a place's `forward`        |
| `level`     | Int?          | The level that cards past the line need            |
| `name`      | String?       | What they need in place of a level, such as an era |

**Constraints:** exactly one of `level` and `name` is set. The API keeps the levels of a tree rising in the direction it reads.

---

### Tag `tags` - Built

Reusable labels within a project. Applied to entities and lore articles via join tables.

| Field       | Type          | Notes         |
| ----------- | ------------- | ------------- |
| `id`        | String (cuid) | PK            |
| `projectId` | String        | FK -> Project |
| `name`      | String        |               |
| `color`     | String?       | Hex color     |

**Unique:** `[projectId, name]`

---

### EntityTag `entity_tags` - Built

Join table: Tag <-> Entity (many-to-many).

| Field      | Type   | Notes                        |
| ---------- | ------ | ---------------------------- |
| `entityId` | String | PK (composite), FK -> Entity |
| `tagId`    | String | PK (composite), FK -> Tag    |

<!-- EXCALIDRAW: World & Entities detail diagram here -->

---

## 4. Content

### LoreArticle `lore_articles` - Built

Wiki-style article. Linked to entities and tagged independently.

| Field               | Type          | Notes                                                              |
| ------------------- | ------------- | ------------------------------------------------------------------ |
| `id`                | String (cuid) | PK                                                                 |
| `projectId`         | String        | FK -> Project                                                      |
| `title`             | String        |                                                                    |
| `slug`              | String        |                                                                    |
| `content`           | String (Text) | Markdown now, rich text (TipTap JSON) later                        |
| `category`          | String?       | Grouping label                                                     |
| `parentArticleId`\* | String?       | _Planned._ FK -> LoreArticle (self-ref, for article hierarchy/TOC) |
| `searchVector`      | tsvector?     | Unused; see SearchEntry                                            |
| `createdAt`         | DateTime      |                                                                    |
| `updatedAt`         | DateTime      |                                                                    |

**Unique:** `[projectId, slug]`
**Indexes:** `[projectId, category]`

**Planned - Article hierarchy:** `parentArticleId` enables tree structure with auto-generated table of contents. Example: "The Secession" > "Causes" > "The War" > "Battle of Calgary".

---

### LoreArticleEntity `lore_article_entities` - Built

Join table: LoreArticle <-> Entity (many-to-many). Tracks which entities are mentioned/relevant to an article.

| Field           | Type   | Notes                             |
| --------------- | ------ | --------------------------------- |
| `loreArticleId` | String | PK (composite), FK -> LoreArticle |
| `entityId`      | String | PK (composite), FK -> Entity      |

---

### LoreArticleTag `lore_article_tags` - Built

Join table: LoreArticle <-> Tag (many-to-many).

| Field           | Type   | Notes                             |
| --------------- | ------ | --------------------------------- |
| `loreArticleId` | String | PK (composite), FK -> LoreArticle |
| `tagId`         | String | PK (composite), FK -> Tag         |

---

### StyleGuide `style_guides` - Planned

Project-level writing style guide. One per project. Defines the canonical voice, tone, POV conventions, and prose rules that the AI follows when generating content. Individual scenes can override specific aspects via `Scene.styleNotes`.

| Field        | Type           | Notes                                                     |
| ------------ | -------------- | --------------------------------------------------------- |
| `id`         | String (cuid)  | PK                                                        |
| `projectId`  | String         | FK -> Project, unique (one style guide per project)       |
| `overview`   | String? (Text) | High-level style description                              |
| `voice`      | String? (Text) | Narrative voice (sparse, ornate, lyrical, clinical, etc.) |
| `tone`       | String? (Text) | Emotional register and mood                               |
| `pov`        | String? (Text) | POV conventions and rotation rules                        |
| `tense`      | String? (Text) | Past/present tense conventions                            |
| `pacing`     | String? (Text) | Pacing guidelines                                         |
| `dialogue`   | String? (Text) | Dialogue style conventions                                |
| `vocabulary` | String? (Text) | Word choice, dialect, register                            |
| `proseRules` | String? (Text) | Do's and don'ts                                           |
| `examples`   | String? (Text) | Example passages that capture the desired style           |
| `notes`      | String? (Text) | Anything that doesn't fit above                           |
| `createdAt`  | DateTime       |                                                           |
| `updatedAt`  | DateTime       |                                                           |

**Unique:** `projectId`

**Design rationale:** Structured fields rather than freeform so the MCP/AI can query specific aspects (e.g. "what are the dialogue rules?") without parsing a document. All fields are nullable - writers fill in what matters to them. Character-specific voice lives on `Character.voiceNotes`, and scene-specific overrides live on `Scene.styleNotes`. The AI composes these three layers: base guide → scene overrides → character voice.

---

### Era `eras` - Built

A named time period within a project's timeline. Renders as a colored background band on the Gantt chart.

| Field         | Type           | Notes                                    |
| ------------- | -------------- | ---------------------------------------- |
| `id`          | String (cuid)  | PK                                       |
| `projectId`   | String         | FK -> Project                            |
| `name`        | String         | e.g. "Galactic Civil War"                |
| `slug`        | String         |                                          |
| `description` | String? (Text) |                                          |
| `color`       | String?        | Background color on Gantt                |
| `startDate`   | Float          | Numeric boundary (maps to grid position) |
| `endDate`     | Float          | Numeric boundary                         |
| `sortOrder`   | Int            | `0` default                              |
| `createdAt`   | DateTime       |                                          |
| `updatedAt`   | DateTime       |                                          |

**Unique:** `[projectId, slug]`
**Indexes:** `[projectId, sortOrder]`

---

### TimelineEvent `timeline_events` - Built

A point or span on the timeline. Can be linked to entities with roles.

| Field             | Type           | Notes                                                                                                   |
| ----------------- | -------------- | ------------------------------------------------------------------------------------------------------- |
| `id`              | String (cuid)  | PK                                                                                                      |
| `projectId`       | String         | FK -> Project                                                                                           |
| `name`            | String         |                                                                                                         |
| `description`     | String? (Text) |                                                                                                         |
| `date`            | String         | Human-readable label ("19 BBY", "March 1945")                                                           |
| `dateValue`       | Float?         | Numeric value for positioning on Gantt                                                                  |
| `endDate`         | String?        | End label (for duration events)                                                                         |
| `endDateValue`    | Float?         | End numeric value                                                                                       |
| `dateWritten`     | String?        | The date as its author wrote it, "1182/m11/14" or "2040-03"; null for a plain number or a full ISO date |
| `endDateWritten`  | String?        | The end as its author wrote it                                                                          |
| `sortOrder`       | Int            | Orders events that start at the same place                                                              |
| `periodStart`     | String?        |                                                                                                         |
| `periodEnd`       | String?        |                                                                                                         |
| `significance`    | String         | `"moderate"` default. minor, moderate, major, critical                                                  |
| `eraId`           | String?        | FK -> Era (nullable, SetNull on delete)                                                                 |
| `locationId`      | String?        | FK -> Entity (SetNull on delete): where the event is set; for a journey, where it arrives               |
| `travelledFromId` | String?        | FK -> Entity (SetNull on delete): makes the event a journey that leaves from there                      |
| `createdAt`       | DateTime       |                                                                                                         |

**Indexes:** `[projectId, sortOrder]`, `[projectId, dateValue]`, `[locationId]`, `[travelledFromId]`
**Relations:** Era?, TimelineEventEntity[], Scene[], PlotPoint[]

**Design rationale:** `date`/`endDate` are human-readable strings; `dateValue`/`endDateValue` are numeric floats for Gantt positioning. This dual representation supports both display ("19 BBY") and computation (grid column placement). `dateWritten` counts only while its first day is at the stored `dateValue` (or ISO `date`), so a release that moves a date without knowing the column can't leave a wrong one. Eras, other names, status changes, relationships, region shapes, and knowledge grants have the same nullable columns next to their dates.

---

### TimelineEventEntity `timeline_event_entities` - Built

Join table: TimelineEvent <-> Entity with a narrative role.

| Field             | Type    | Notes                                                |
| ----------------- | ------- | ---------------------------------------------------- |
| `timelineEventId` | String  | PK (composite), FK -> TimelineEvent                  |
| `entityId`        | String  | PK (composite), FK -> Entity                         |
| `role`            | String? | hero, instigator, victim, witness, participant, etc. |

---

### Timeline - Planned

Support for multiple timelines per project (parallel dimensions, alternate histories).

| Field         | Type          | Notes                                   |
| ------------- | ------------- | --------------------------------------- |
| `id`          | String (cuid) | PK                                      |
| `projectId`   | String        | FK -> Project                           |
| `name`        | String        | e.g. "Main Timeline", "Mirror Universe" |
| `slug`        | String        |                                         |
| `mode`        | String        | `"standard"` or `"custom"`              |
| `start`       | Float?        | Range start                             |
| `end`         | Float?        | Range end                               |
| `labelPrefix` | String?       |                                         |
| `labelSuffix` | String?       |                                         |
| `sortOrder`   | Int           |                                         |
| `createdAt`   | DateTime      |                                         |
| `updatedAt`   | DateTime      |                                         |

**Design rationale:** Currently timeline config lives directly on Project (single timeline). This model extracts it so a project can have many timelines. TimelineEvent and Era would gain a `timelineId` FK. Migration path: create a "Main Timeline" row for each existing project and move the config fields over.

---

### Map `maps` - Built

A map image with location entities pinned on it (`map_placements`). A map can show a place (`locationId`): a city map shows its city, and every pin of that city on other maps opens it.

| Field            | Type          | Notes                                                                 |
| ---------------- | ------------- | --------------------------------------------------------------------- |
| `id`             | String (cuid) | PK                                                                    |
| `projectId`      | String        | FK -> Project                                                         |
| `name`           | String        |                                                                       |
| `slug`           | String        |                                                                       |
| `imageId`        | String?       | FK -> Image of the same world (composite with `projectId`, no action) |
| `width`          | Int           | Image width in pixels, copied from the image                          |
| `height`         | Int           | Image height in pixels, copied from the image                         |
| `locationId`     | String?       | FK -> Entity (set null): the place the map shows                      |
| `distanceAcross` | Float?        | The scale: distance across the image's width, in `distanceUnit`       |
| `distanceUnit`   | String?       | Such as "miles"; a CHECK sets both or neither, the distance positive  |
| `imageUrl`       | String?       | Deprecated, never written; dropped in a later release                 |
| `gridSize`       | Int           | Deprecated, never used; dropped in a later release                    |
| `createdAt`      | DateTime      |                                                                       |
| `updatedAt`      | DateTime      |                                                                       |

**Unique:** `[projectId, slug]`, `[projectId, id]`
**Relations:** MapPlacement[], MapRoute[], MapLayer[], MapRegion[]

### MapPlacement `map_placements` - Built

A location pinned on a map. Pins are part of their map in the history: placing, moving, or removing one is an update of the map.

| Field       | Type    | Notes                                                           |
| ----------- | ------- | --------------------------------------------------------------- |
| `projectId` | String  | Part of both composite foreign keys                             |
| `mapId`     | String  | FK -> Map (cascade)                                             |
| `entityId`  | String  | FK -> Entity (cascade), a location                              |
| `x`         | Float   | 0 (left edge) to 1 (right edge) of the image; a CHECK keeps it  |
| `y`         | Float   | 0 (top edge) to 1 (bottom edge) of the image                    |
| `layerId`   | String? | With `mapId`, FK -> MapLayer (set null); null is the base layer |

**Primary key:** `[mapId, entityId]`

**Design rationale:** A join table rather than `locations.mapId/x/y`, so one location can be pinned on several maps. Positions are fractions of the image, so a replaced image of the same area keeps its pins. `locations.mapId`, `x`, and `y` were never written and are dropped in a later release.

### MapRoute `map_routes` - Built

A route drawn on a map between two pinned locations, such as a road or a sea lane. Travel paths between the two places follow it in either direction. Routes are part of their map in the history, like pins.

| Field          | Type          | Notes                                                                   |
| -------------- | ------------- | ----------------------------------------------------------------------- |
| `id`           | String (cuid) | PK                                                                      |
| `mapId`        | String        | FK -> Map (cascade)                                                     |
| `fromEntityId` | String        | With `mapId`, FK -> MapPlacement (cascade): the pin at one end          |
| `toEntityId`   | String        | With `mapId`, FK -> MapPlacement (cascade); a CHECK keeps `from` < `to` |
| `name`         | String?       | Such as "The Ember Road"                                                |
| `waypoints`    | Json          | `[{ x, y }]` between the two pins, in order from the `from` pin; 0 to 1 |
| `eventId`      | String?       | FK -> TimelineEvent (cascade): the journey; null for a road             |
| `layerId`      | String?       | With `mapId`, FK -> MapLayer (set null); null is the base layer         |
| `createdAt`    | DateTime      |                                                                         |
| `updatedAt`    | DateTime      |                                                                         |

**Unique:** `[eventId, mapId]`; `map_routes_road_key` on `[mapId, fromEntityId, toEntityId]` where `eventId` is null (partial, in SQL)
**Indexes:** `[mapId, fromEntityId]`, `[mapId, toEntityId]`

**Design rationale:** The ends refer to pins, so removing a pin, or deleting its location or its map, removes the routes that end there. The ends are stored in id order, so the road key allows one road per pair of places whichever way it was drawn; a route drawn the other way has its waypoints reversed when it is stored. Journeys' routes are left out of that key, so two journeys between the same places can take different ways. The pins themselves are the ends, so moving a pin moves the end of its routes.

### MapLayer `map_layers` - Built

A named group of a map's pins, routes, and regions that readers can show or hide. Players and the public wiki receive nothing of a secret layer. Layers and regions are part of their map in the history.

| Field          | Type          | Notes                                                 |
| -------------- | ------------- | ----------------------------------------------------- |
| `id`           | String (cuid) | PK                                                    |
| `projectId`    | String        | With `mapId`, FK -> Map (cascade)                     |
| `mapId`        | String        |                                                       |
| `name`         | String        | Unique on the map ignoring case, checked by the API   |
| `sortOrder`    | Int           |                                                       |
| `shownAtFirst` | Boolean       | Shown when a reader first opens the map; default true |
| `secret`       | Boolean       | Default false                                         |
| `createdAt`    | DateTime      |                                                       |
| `updatedAt`    | DateTime      |                                                       |

**Unique:** `[mapId, id]`
**Indexes:** `[projectId, mapId]`

**Design rationale:** The keys that refer to a layer include `mapId`, so an item can only be on a layer of its own map. Deleting a layer clears `layerId` alone (`ON DELETE SET NULL ("layerId")`, written in SQL), which moves its contents to the base layer.

### MapRegion `map_regions` - Built

An area drawn on a map, such as a kingdom's borders. Its borders are its shapes, which change over the story; its name, color, layer, and record don't.

| Field       | Type          | Notes                                                           |
| ----------- | ------------- | --------------------------------------------------------------- |
| `id`        | String (cuid) | PK                                                              |
| `projectId` | String        | With `mapId`, FK -> Map (cascade)                               |
| `mapId`     | String        |                                                                 |
| `layerId`   | String?       | With `mapId`, FK -> MapLayer (set null); null is the base layer |
| `name`      | String        |                                                                 |
| `color`     | String        | A name from the API's palette                                   |
| `entityId`  | String?       | FK -> Entity (set null), a location or an organization          |
| `createdAt` | DateTime      |                                                                 |
| `updatedAt` | DateTime      |                                                                 |

**Unique:** `[projectId, mapId, id]`
**Indexes:** `[mapId, layerId]`, `[projectId, entityId]`
**Relations:** MapRegionShape[]

### MapRegionShape `map_region_shapes` - Built

A region's borders from one point in the story until its next shape.

| Field                         | Type            | Notes                                                                             |
| ----------------------------- | --------------- | --------------------------------------------------------------------------------- |
| `id`                          | String (cuid)   | PK                                                                                |
| `projectId`                   | String          | With `mapId` and `regionId`, FK -> MapRegion (cascade)                            |
| `mapId`                       | String          |                                                                                   |
| `regionId`                    | String          |                                                                                   |
| `position`                    | Int             | The author's order; breaks ties between shapes at one date                        |
| `points`                      | Json            | `[{ x, y }]`, 3 to 500 corners, each 0 to 1; empty when the region is off the map |
| `fromTimelineStart`           | Boolean         | Whether it applies from the start of the timeline                                 |
| `startEventId`                | String?         | FK -> TimelineEvent (set null)                                                    |
| `startDate`, `startDateValue` | String?, Float? | The date it starts on, when it has no event                                       |
| `startDetachedEventId`        | String?         | The deleted event it started at; the date columns then hold the event's date      |

**Indexes:** `[projectId, mapId, regionId]`, `[projectId, startEventId]`

---

### Image `images` - Built

One uploaded image file. The bytes are stored in a private Cloudflare R2 bucket under `storageKey` and served only through the API (`GET /v1/images/:id`).

| Field          | Type          | Notes                                                                   |
| -------------- | ------------- | ----------------------------------------------------------------------- |
| `id`           | String (cuid) | PK. Markdown refers to an image as `image:<id>`                         |
| `projectId`    | String        | FK -> Project (cascade)                                                 |
| `storageKey`   | String        | Unique R2 object key, `<prefix>projects/<projectId>/images/<uuid>`      |
| `contentType`  | String        | Detected from the bytes: PNG, JPEG, WebP, or GIF (SVG is stored as PNG) |
| `byteSize`     | Int           | At most 8 MB                                                            |
| `width`        | Int           | Pixels, after EXIF rotation                                             |
| `height`       | Int           | Pixels, after EXIF rotation                                             |
| `uploadedById` | String?       | FK -> User (set null)                                                   |
| `createdAt`    | DateTime      |                                                                         |

**Indexes:** `[projectId, createdAt]`, `[uploadedById]`

**Design rationale:** One row per file, independent of where it is used, so the same upload can appear in a gallery and in Markdown. A key is never reused or overwritten, so an image id always names the same bytes and its ETag stays valid. Rows are deleted only by the image sweep (`ImageSweepService`, daily at 03:30 UTC) once no gallery row, ledger entry, or text of the project mentions the id and the upload is more than a day old; the sweep then deletes the R2 object. Keeping files that ledger entries mention is what lets undo restore a removed gallery image or a deleted entity with its gallery. Deleting a project deletes its files.

**Storage quota:** the bytes of an account's images (all projects it owns) are limited by plan; see "Image storage quota" in API_REFERENCE.md. `Subscription.seats` (default 1) and `Subscription.addonStorageBytes` feed the plan limit; `User.imageStorageOverrideBytes`, set by an admin script, applies where it is larger.

### EntityImage `entity_images` - Built

An image in an entity's gallery. Part of the entity's state: gallery changes are recorded as UPDATE ledger entries of the entity, and undo restores the earlier gallery.

| Field       | Type           | Notes                                                   |
| ----------- | -------------- | ------------------------------------------------------- |
| `entityId`  | String         | PK part, FK -> Entity (cascade)                         |
| `imageId`   | String         | PK part, FK -> Image (no action: an image in use stays) |
| `label`     | String?        | Tab label, e.g. "Clone Wars"                            |
| `caption`   | String? (Text) |                                                         |
| `position`  | Int            | Display order, 0 first                                  |
| `isProfile` | Boolean        | The image lists, search, and avatars show               |
| `cropX`     | Float          | Default 50. Horizontal object-position, 0 to 100        |
| `cropY`     | Float          | Default 50. Vertical object-position, 0 to 100          |
| `createdAt` | DateTime       |                                                         |

**Indexes:** `[imageId]`; partial unique `entity_images_one_profile_per_entity` on `[entityId] WHERE isProfile` (created in SQL), so an entity has at most one profile image. A check constraint `entity_images_crop_range` keeps `cropX` and `cropY` between 0 and 100.

**Crop:** one `cropX`/`cropY` pair positions the image in every frame that crops it (square avatars, the 3:4 gallery frame); a frame that crops only one axis uses only that value. Responses report it as the entry's `crop` and, for the profile image, as the entity's `imageCrop`.

**Entity.imageUrl:** the stored column holds only an external URL set directly through the API or MCP. The image an entity shows is computed when a response is written, by one helper (`effectiveImageUrl` and `EntityImageUrls` in `apps/api/src/images/entity-image-urls.ts`) that every read path uses: entity lists and records, the public wiki, reference previews, and MCP. The profile image wins, and its URL is built from the current `PUBLIC_API_URL`; without one, the stored external URL is shown. Setting an external URL clears the profile flag, so the latest choice is what shows. Nothing URL-shaped about uploads is stored, and ledger snapshots hold image ids, so changing the API's public URL changes every returned URL without touching data.

<!-- EXCALIDRAW: Content detail diagram here -->

---

## 5. Storyboard

### Plotline `plotlines` - Built

A narrative arc or thread. Supports hierarchy (main plot, subplot).

| Field               | Type           | Notes                                  |
| ------------------- | -------------- | -------------------------------------- |
| `id`                | String (cuid)  | PK                                     |
| `projectId`         | String         | FK -> Project                          |
| `name`              | String         | e.g. "Luke's Journey"                  |
| `slug`              | String         |                                        |
| `description`       | String? (Text) |                                        |
| `thematicStatement` | String? (Text) | The theme this plotline explores       |
| `parentPlotlineId`  | String?        | FK -> Plotline (self-ref, SetNull)     |
| `structureName`     | String?        | The structure it started from, by name |
| `sortOrder`         | Int            | `0` default                            |
| `createdAt`         | DateTime       |                                        |
| `updatedAt`         | DateTime       |                                        |

**Unique:** `[projectId, slug]`
**Relations:** parentPlotline?, childPlotlines[], PlotPoint[], Scene[]

---

### PlotPoint `plot_points` - Built

A numbered beat within a plotline. Optionally linked to a scene, timeline event, entity, and location.

| Field             | Type           | Notes                                         |
| ----------------- | -------------- | --------------------------------------------- |
| `id`              | String (cuid)  | PK                                            |
| `plotlineId`      | String         | FK -> Plotline                                |
| `sequenceNumber`  | Int            | Order within plotline                         |
| `title`           | String         | e.g. "The Call to Adventure"                  |
| `description`     | String? (Text) |                                               |
| `label`           | String?        | Narrative label (e.g. "Inciting Incident")    |
| `guidance`        | String?        | What the beat is for, copied from a structure |
| `targetPosition`  | Float?         | Where the beat usually falls, 0 to 1          |
| `sceneId`         | String?        | FK -> Scene (SetNull)                         |
| `timelineEventId` | String?        | FK -> TimelineEvent (SetNull)                 |
| `entityId`        | String?        | FK -> Entity (SetNull)                        |
| `locationId`      | String?        | FK -> Entity (SetNull, location entity)       |
| `createdAt`       | DateTime       |                                               |
| `updatedAt`       | DateTime       |                                               |

**Indexes:** `[plotlineId, sequenceNumber]`

---

### PlotStructure `plot_structures` - Built

A world's own list of beats for new plotlines to start from. Plotlines copy the beats and keep no link to the structure. The built-in structures are in `packages/types`.

| Field         | Type          | Notes                                                     |
| ------------- | ------------- | --------------------------------------------------------- |
| `id`          | String (cuid) | PK                                                        |
| `projectId`   | String        | FK -> Project                                             |
| `name`        | String        |                                                           |
| `description` | String?       |                                                           |
| `beats`       | Json          | 1 to 60 of `{ name, guidance, targetPosition }`, in order |
| `createdAt`   | DateTime      |                                                           |
| `updatedAt`   | DateTime      |                                                           |

**Unique:** `[projectId, name]`

---

### StoryFact `story_facts` - Built

Something that quests and conversations check or change, such as "Has the key" or "Gold".

| Field              | Type          | Notes                                                               |
| ------------------ | ------------- | ------------------------------------------------------------------- |
| `id`               | String (cuid) | PK                                                                  |
| `projectId`        | String        | FK -> Project, deleted with it                                      |
| `name`             | String        |                                                                     |
| `nameKey`          | String        | The name as names are compared                                      |
| `description`      | String?       | Authors only                                                        |
| `type`             | StoryFactType | `BOOLEAN`, `NUMBER`, or `TEXT`. Fixed after creation                |
| `startValue`       | String        | Default `"false"`                                                   |
| `exportKey`        | String        | Source of the id in game data, unchanged by a rename                |
| `mergedExportKeys` | String[]      | Export keys of facts merged into this one                           |
| `formerNameKeys`   | String[]      | Earlier names, for history entries and the previous release's words |
| `saidNo`           | Boolean       | Whether a condition or outcome ever said that the fact is no        |
| `createdAt`        | DateTime      |                                                                     |
| `updatedAt`        | DateTime      |                                                                     |

**Unique:** `[projectId, nameKey]`, `[projectId, exportKey]`, `[projectId, id]`

---

### StoryFactUse `story_fact_uses` - Built

One condition or outcome of a quest card, a quest path, or a conversation line.

| Field       | Type              | Notes                                           |
| ----------- | ----------------- | ----------------------------------------------- |
| `id`        | String (cuid)     | PK                                              |
| `projectId` | String            | FK -> Project, deleted with it                  |
| `factId`    | String            | FK -> StoryFact. A fact in use can't be deleted |
| `operator`  | StoryFactOperator |                                                 |
| `value`     | String            |                                                 |
| `sortOrder` | Int               | Among the owner's conditions, or its outcomes   |
| `nodeId`    | String?           | FK -> QuestNode, deleted with it                |
| `pathId`    | String?           | FK -> QuestPath, deleted with it                |
| `lineId`    | String?           | FK -> ConversationLine, deleted with it         |

**Check:** exactly one of `nodeId`, `pathId`, and `lineId` is set
**Indexes:** `[projectId, factId]`, `nodeId`, `pathId`, `lineId`

---

### ScriptTrack `script_tracks` - Built

What was last recorded, or sent to translators in one language, from one quest or conversation, and its translations. Authors only.

| Field       | Type          | Notes                                                                         |
| ----------- | ------------- | ----------------------------------------------------------------------------- |
| `id`        | String (cuid) | PK                                                                            |
| `projectId` | String        | FK -> Project, deleted with it                                                |
| `source`    | ScriptSource  | `QUEST` or `CONVERSATION`                                                     |
| `sourceId`  | String        | The quest's or conversation's id. No FK, so an undone deletion connects again |
| `name`      | String        | Its name when the track was last written                                      |
| `language`  | String        | A code such as `pt-BR`, or empty for the voice recordings                     |
| `createdAt` | DateTime      |                                                                               |
| `updatedAt` | DateTime      |                                                                               |

**Unique:** `[projectId, language, sourceId]`

---

### ScriptText `script_texts` - Built

One text of a track. A row whose text is gone stays until the next mark that covers it.

| Field            | Type      | Notes                                           |
| ---------------- | --------- | ----------------------------------------------- |
| `trackId`        | String    | FK -> ScriptTrack, deleted with it              |
| `textId`         | String    | As the game data export names it                |
| `speakerKey`     | String    | A record's id, `narrator`, `player`, or empty   |
| `speaker`        | String    | The speaker's name when it was last sent        |
| `direction`      | String    |                                                 |
| `sentText`       | String    | The original as it was last recorded or sent    |
| `sentAt`         | DateTime  |                                                 |
| `translation`    | String?   |                                                 |
| `translatedFrom` | String?   | The original that the translation was made from |
| `translatedAt`   | DateTime? |                                                 |

**Primary key:** `[trackId, textId]`

---

### DismissedProblem `dismissed_problems` - Built

A problem on the Consistency page that the authors chose to leave as it is. It is a preference, so it has no history entry and is not in a backup.

| Field         | Type     | Notes                                       |
| ------------- | -------- | ------------------------------------------- |
| `projectId`   | String   | FK -> Project, deleted with it              |
| `key`         | String   | Hash of the facts that the problem rests on |
| `dismissedAt` | DateTime |                                             |

**Primary key:** `[projectId, key]`

---

### SearchEntry `search_entries` - Built

A piece of searchable text. Database triggers write the rows.

| Field         | Type     | Notes                                             |
| ------------- | -------- | ------------------------------------------------- |
| `source`      | String   | Table that the text comes from                    |
| `partId`      | String   | Row that the text comes from                      |
| `field`       | String   |                                                   |
| `chunk`       | Int      | Long text is split into overlapping pieces        |
| `projectId`   | String   | No FK. A trigger removes a deleted world's rows   |
| `kind`        | String   |                                                   |
| `recordId`    | String   | Record that a result opens                        |
| `gates`       | String[] | Records that hide this text while they are hidden |
| `secret`      | Boolean  | The source row's own marker                       |
| `authorsOnly` | Boolean  |                                                   |
| `isName`      | Boolean  |                                                   |
| `nameKey`     | String?  | A name as names are compared                      |
| `text`        | String   |                                                   |
| `words`       | tsvector | Empty for a name                                  |

**Primary key:** `[source, partId, field, chunk]`

---

### UnlinkedNameDismissal `unlinked_name_dismissals` - Built

A place where a record's name is written and the authors want no link, or a name they never want offered for the record. It is in neither the history nor the project export.

| Field         | Type     | Notes                                                                                             |
| ------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `projectId`   | String   | FK -> Project                                                                                     |
| `targetModel` | String   | `Entity`, `LoreArticle`, `TimelineEvent`, or `Quest`                                              |
| `targetId`    | String   | No foreign key, so the rows of a deleted record count again when an undo brings the record back   |
| `hash`        | String   | Of the place (its text's address and the words around it) or of the name; the words aren't stored |
| `createdAt`   | DateTime |                                                                                                   |

**Primary key:** `[projectId, targetModel, targetId, hash]`

---

### Work `works` - Built

A discrete narrative work (novel, film, game chapter). Contains chapters.

| Field                | Type           | Notes                                                            |
| -------------------- | -------------- | ---------------------------------------------------------------- |
| `id`                 | String (cuid)  | PK                                                               |
| `projectId`          | String         | FK -> Project                                                    |
| `title`              | String         | e.g. "A New Hope"                                                |
| `slug`               | String         |                                                                  |
| `chronologicalOrder` | Int            | In-world order                                                   |
| `releaseOrder`       | Int            | Publication/release order                                        |
| `synopsis`           | String? (Text) |                                                                  |
| `status`             | String         | `"concept"` default. concept, outline, draft, revision, complete |
| `createdAt`          | DateTime       |                                                                  |
| `updatedAt`          | DateTime       |                                                                  |

**Unique:** `[projectId, slug]`

---

### Chapter `chapters` - Built

A numbered section within a Work.

| Field            | Type           | Notes             |
| ---------------- | -------------- | ----------------- |
| `id`             | String (cuid)  | PK                |
| `workId`         | String         | FK -> Work        |
| `title`          | String         |                   |
| `sequenceNumber` | Int            | Order within work |
| `notes`          | String? (Text) | Author notes      |
| `createdAt`      | DateTime       |                   |
| `updatedAt`      | DateTime       |                   |

**Indexes:** `[workId, sequenceNumber]`

---

### Scene `scenes` - Built

A granular narrative moment within a chapter. The atomic unit of story.

| Field             | Type           | Notes                                                                                                                      |
| ----------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `id`              | String (cuid)  | PK                                                                                                                         |
| `chapterId`       | String         | FK -> Chapter                                                                                                              |
| `title`           | String?        |                                                                                                                            |
| `sequenceNumber`  | Int            | Order within chapter                                                                                                       |
| `description`     | String? (Text) | What happens                                                                                                               |
| `content`         | String? (Text) | Actual prose (will become rich text)                                                                                       |
| `styleNotes`      | String? (Text) | Scene-level style overrides (e.g. "dream sequence: present tense, fragmented"). Layered on top of the project's StyleGuide |
| `plotlineId`      | String?        | FK -> Plotline (which arc this scene belongs to)                                                                           |
| `timelineEventId` | String?        | FK -> TimelineEvent (when it happens)                                                                                      |
| `createdAt`       | DateTime       |                                                                                                                            |
| `updatedAt`       | DateTime       |                                                                                                                            |

**Indexes:** `[chapterId, sequenceNumber]`
**Relations:** Chapter, Plotline?, TimelineEvent?, SceneEntity[], PlotPoint[]

**Design rationale:** `styleNotes` captures scene-specific deviations from the project's base StyleGuide - dream sequences, flashbacks, epistolary sections, etc. The AI reads the base guide then applies these overrides. `locationId` was removed - locations are now linked via SceneEntity like any other entity type. This unifies all entity-to-scene connections into one join table.

---

### SceneEntity `scene_entities` - Built

Join table: which entities appear in a scene, their role, and (for characters) whether they're the POV. A single table replaces the former `SceneCharacter` join and `Scene.locationId` FK - the frontend groups by `entity.type` for display.

| Field      | Type    | Notes                                                            |
| ---------- | ------- | ---------------------------------------------------------------- |
| `sceneId`  | String  | PK (composite), FK -> Scene                                      |
| `entityId` | String  | PK (composite), FK -> Entity                                     |
| `role`     | String? | e.g. "protagonist", "antagonist", "setting", "faction", "weapon" |
| `isPov`    | Boolean | `false` default. Only meaningful for characters                  |

**Design rationale:** One join table for all entity types in a scene. The frontend filters by `entity.type` to display characters, locations, organizations, and items in their own sections. This avoids separate join tables per type and makes it trivial to add new entity types to scenes. `isPov` is validated at the app level (only characters can be POV).

<!-- EXCALIDRAW: Storyboard detail diagram here -->

---

## 6. Collaboration & Platform

### ProjectMember - Planned

Team membership. Who has access to a project and at what permission level.

| Field        | Type          | Notes                                            |
| ------------ | ------------- | ------------------------------------------------ |
| `id`         | String (cuid) | PK                                               |
| `projectId`  | String        | FK -> Project                                    |
| `userId`     | String        | FK -> User                                       |
| `role`       | String        | `"owner"`, `"editor"`, `"viewer"`, `"commenter"` |
| `invitedAt`  | DateTime      |                                                  |
| `acceptedAt` | DateTime?     | Null if pending                                  |
| `createdAt`  | DateTime      |                                                  |

**Unique:** `[projectId, userId]`

**Design rationale:** Currently Project has a simple `ownerId`. This model enables multi-user collaboration with granular permissions. The owner is just `role: "owner"`. Pending invitations have `acceptedAt: null`.

---

### EntityVersion - Planned

Version history for entities. Stores snapshots of entity state for diffing and rollback.

| Field         | Type          | Notes                             |
| ------------- | ------------- | --------------------------------- |
| `id`          | String (cuid) | PK                                |
| `entityId`    | String        | FK -> Entity                      |
| `changedById` | String        | FK -> User                        |
| `version`     | Int           | Auto-incrementing per entity      |
| `snapshot`    | Json          | Full entity state at this version |
| `diff`        | Json?         | Delta from previous version       |
| `message`     | String?       | Optional change description       |
| `createdAt`   | DateTime      |                                   |

**Indexes:** `[entityId, version]`

**Design rationale:** Stores full snapshots (not just diffs) so any version can be restored without replaying history. The `diff` field is optional and computed for display purposes. This model covers the wiki fork's edit history needs as well.

---

### Comment - Planned

Threaded comments on entities, lore articles, or scenes. Polymorphic target.

| Field             | Type          | Notes                                           |
| ----------------- | ------------- | ----------------------------------------------- |
| `id`              | String (cuid) | PK                                              |
| `projectId`       | String        | FK -> Project                                   |
| `authorId`        | String        | FK -> User                                      |
| `targetType`      | String        | `"entity"`, `"lore_article"`, `"scene"`         |
| `targetId`        | String        | FK to target (not enforced at DB level)         |
| `parentCommentId` | String?       | FK -> Comment (self-ref, for threading)         |
| `content`         | String (Text) |                                                 |
| `resolved`        | Boolean       | `false` default (for annotation-style comments) |
| `createdAt`       | DateTime      |                                                 |
| `updatedAt`       | DateTime      |                                                 |

**Indexes:** `[targetType, targetId]`, `[authorId]`

**Design rationale:** Polymorphic rather than separate comment tables per target type. Keeps the model simple and the comment UI reusable. Thread depth via `parentCommentId`.

---

### PendingSuggestion - Planned

Changes proposed via MCP/AI or by collaborators in "suggest" mode. Queued for review.

| Field          | Type          | Notes                                                |
| -------------- | ------------- | ---------------------------------------------------- |
| `id`           | String (cuid) | PK                                                   |
| `projectId`    | String        | FK -> Project                                        |
| `proposedById` | String?       | FK -> User (null if from AI/MCP)                     |
| `source`       | String        | `"mcp"`, `"collaborator"`, `"ai"`                    |
| `action`       | String        | `"create"`, `"update"`, `"delete"`                   |
| `targetType`   | String        | `"entity"`, `"relationship"`, `"lore_article"`, etc. |
| `targetId`     | String?       | Existing record ID (null for creates)                |
| `payload`      | Json          | The proposed data                                    |
| `status`       | String        | `"pending"`, `"accepted"`, `"rejected"`, `"edited"`  |
| `reviewedById` | String?       | FK -> User                                           |
| `reviewedAt`   | DateTime?     |                                                      |
| `createdAt`    | DateTime      |                                                      |

**Design rationale:** When an AI writes via MCP, changes go here instead of directly into the live data. The author reviews and accepts/rejects. Same mechanism for collaborator "suggest changes" mode.

---

### ActivityEvent - Planned

Audit log / activity feed. Records who did what and when.

| Field        | Type          | Notes                                                             |
| ------------ | ------------- | ----------------------------------------------------------------- |
| `id`         | String (cuid) | PK                                                                |
| `projectId`  | String        | FK -> Project                                                     |
| `userId`     | String        | FK -> User                                                        |
| `action`     | String        | `"created"`, `"updated"`, `"deleted"`, `"commented"`, `"invited"` |
| `targetType` | String        | `"entity"`, `"lore_article"`, `"relationship"`, etc.              |
| `targetId`   | String        |                                                                   |
| `targetName` | String?       | Denormalized for display without joins                            |
| `metadata`   | Json?         | Extra context (e.g. which fields changed)                         |
| `createdAt`  | DateTime      |                                                                   |

**Indexes:** `[projectId, createdAt]`, `[userId]`

**Design rationale:** Append-only log. `targetName` is denormalized so the feed is readable even if the target is later deleted.

---

### NotificationSetting `notification_settings` - Built

One person's emails about one world. A row exists once the person chose a level or was emailed.

| Field           | Type                      | Notes                                                                              |
| --------------- | ------------------------- | ---------------------------------------------------------------------------------- |
| `userId`        | String                    | FK -> User, deleted with it                                                        |
| `projectId`     | String                    | FK -> Project, deleted with it                                                     |
| `level`         | Enum `NotificationLevel`? | `ALL`, `REPLIES`, or `NONE`. Null until chosen; the person's role decides then     |
| `lastEmailedAt` | DateTime?                 | Last try to email them about the world, set before sending to claim the hour's one |

**Primary key:** `[userId, projectId]`
**Indexes:** `projectId`

---

### WorldVisit `world_visits` - Built

When a person last had a world open in the app, signed in. Written in batches every 30 seconds.

| Field       | Type     | Notes                          |
| ----------- | -------- | ------------------------------ |
| `userId`    | String   | FK -> User, deleted with it    |
| `projectId` | String   | FK -> Project, deleted with it |
| `openedAt`  | DateTime | Never moves back               |

**Primary key:** `[userId, projectId]`
**Indexes:** `projectId`

---

### Notification `notifications` - Built

In-app notification for a user. Rows of type `record_revealed` hold the ids of records shared with the user until they are counted in an email, and are deleted after 30 days.

| Field       | Type          | Notes                                                                                    |
| ----------- | ------------- | ---------------------------------------------------------------------------------------- |
| `id`        | String (cuid) | PK                                                                                       |
| `userId`    | String        | Not a FK (no relation defined, intentional - notifications survive user-related cascade) |
| `type`      | String        | e.g. "entity_updated", "comment_added", "invitation"                                     |
| `title`     | String        |                                                                                          |
| `message`   | String (Text) |                                                                                          |
| `data`      | Json          | `{}` default. Structured payload (links, entity IDs, etc.)                               |
| `read`      | Boolean       | `false` default                                                                          |
| `createdAt` | DateTime      |                                                                                          |

**Indexes:** `[userId, read]`, `[createdAt]`

<!-- EXCALIDRAW: Collaboration & Platform detail diagram here -->

### WorldImport `imports` - Built

Files that a person brings into a world, from the upload to the saved records. The files, the pictures in them, and what Loreum read are in object storage until the import is saved, cancelled, or expired.

| Column                          | Type           | Constraints                                                     |
| ------------------------------- | -------------- | --------------------------------------------------------------- |
| `id`                            | String         | PK, cuid                                                        |
| `userId`                        | String?        | FK -> User (set null; an hourly job then deletes it)            |
| `projectId`                     | String?        | FK -> Project (set null); null until a new world is made        |
| `newWorldName`                  | String?        | Name of the world to make                                       |
| `state`                         | ImportState    | `READING`, `READY`, `SAVING`, `DONE`, `UNDOING`, or `FAILED`    |
| `source`                        | String?        | `SPREADSHEET`, `MARKDOWN`, or `WORLD_ANVIL`                     |
| `files`, `tables`               | Json           | Uploaded files, and the sheets with their columns               |
| `pictureCount`                  | Int            | The most pictures that can be in object storage                 |
| `choices`, `confirmed`          | Json           | What the author changed, and every record as they confirmed it  |
| `readyChoices`                  | Json?          | The choices to go back to when reading the files again fails    |
| `saved`, `result`               | Json           | Records saved so far, and the counts with their history entries |
| `progressDone`, `progressTotal` | Int            | Records saved, or parts undone, of how many                     |
| `savingRun`                     | String?        | The run of the save or undo job that may write                  |
| `savingSince`, `savingFrom`     | DateTime?, Int | When that run started, and how much was done then               |
| `savingAfter`                   | BigInt?        | The world's last history entry when saving started              |
| `error`                         | String?        | Why the last read, save, or undo stopped                        |
| `createdAt`, `updatedAt`        | DateTime       |                                                                 |
| `expiresAt`                     | DateTime       | 7 days after the upload                                         |

**Indexes:** `[userId, createdAt]`, `[projectId]`, `[expiresAt]`

---

## 7. Migration Path

How the current schema evolves to the full schema.

### Phase 1 - Schema Refinement (Next migration)

- Rename `ItemType` → `EntitySchema`, add `entityType` column, rename `fieldSchema` → `attributeSchema`
- Add `attributes Json` to Entity, migrate data from `Item.fields`
- Remove `Item.fields`, rename `Item.itemTypeId` → `Item.entitySchemaId`
- Remove `Scene.povCharacterId` (already done in schema)
- Replace `SceneCharacter` with `SceneEntity` (references Entity, not just characters), add `isPov` flag
- Remove `Scene.locationId` (locations linked via SceneEntity)

### Phase 2 - Content Enrichment

- Add `parentArticleId` to LoreArticle (article hierarchy)
- Add `MediaFile` model (R2 uploads)
- Migrate content fields from markdown strings to TipTap JSON

### Phase 3 - Multiple Timelines

- Add a `Timeline` model
- Add `timelineId` FK to TimelineEvent and Era
- Create "Main Timeline" for each existing project, migrate config fields from Project to Timeline
- Remove timeline fields from Project

### Phase 4 - Collaboration

- Add `ProjectMember` model
- Migrate `Project.ownerId` to a ProjectMember with `role: "owner"`
- Add `EntityVersion`, `Comment`, `PendingSuggestion`, `ActivityEvent`

### Phase 5 - Billing & API

- Add `Subscription` model (Stripe integration)
- Add `ApiKey` model (project-scoped tokens)
- Add tier checks to API guards

---

## 8. Conventions

| Convention           | Rule                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Primary keys**     | `cuid()` strings everywhere                                                                                    |
| **Timestamps**       | `createdAt` + `updatedAt` on all models (except join tables and append-only logs)                              |
| **Slugs**            | Unique within project scope: `@@unique([projectId, slug])`                                                     |
| **Soft deletes**     | Not used. Hard deletes with `onDelete: Cascade` for owned data, `onDelete: SetNull` for optional references    |
| **Enums**            | Used sparingly (EntityType, Visibility, Role). Most categorical fields are strings for flexibility             |
| **JSON fields**      | Used for flexible/user-defined data (fieldSchema, fields, notification data). Not for data that needs querying |
| **Join tables**      | Composite PK `@@id([fkA, fkB])`, no separate `id` column                                                       |
| **Table names**      | Snake_case via `@@map()` - Prisma models are PascalCase, DB tables are snake_case                              |
| **Text fields**      | `@db.Text` for any field likely to exceed 255 chars                                                            |
| **Full-text search** | `search_entries` (SearchEntry): a row per piece of text, written by triggers                                   |
