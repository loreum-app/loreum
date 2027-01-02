# API Reference

Complete reference for the Loreum REST API and MCP tools, and the co-editing socket.

**Status key:** Built = implemented and functional | Planned = defined in spec, not yet built

---

## Overview

| Property      | Value                                                                               |
| ------------- | ----------------------------------------------------------------------------------- |
| Base URL      | `http://localhost:3021/v1`                                                          |
| Auth          | Cookie-based JWT (`auth_token`) or Bearer token                                     |
| Content-Type  | `application/json`                                                                  |
| CSRF          | Required for state-changing requests when using cookie auth (`x-csrf-token` header) |
| Rate Limiting | Per person or IP; see [Rate limits and fair use](#rate-limits-and-fair-use)         |
| Docs (local)  | `http://localhost:3021/docs` (Swagger, dev only)                                    |

### Slugs

Worlds, entities, entity types, lore articles, eras, plotlines, works, and maps get a slug from their name or title when they are created or renamed. A slug keeps the letters and digits of every script, lowercased where the script has case, and joins words with hyphens:

| Name            | Slug            |
| --------------- | --------------- |
| `Padmé Amidala` | `padme-amidala` |
| `Фортуна`       | `фортуна`       |
| `일련번호`      | `일련번호`      |
| `استاد جونز`    | `استاد-جونز`    |
| `Light/Dark`    | `light-dark`    |
| `Padmé's Naboo` | `padmes-naboo`  |
| `🐉`            | `untitled`      |

Accented Latin letters lose their accent; ß, æ, œ, ø, đ, ð, ł, þ, and ı are spelled out. Apostrophes are removed, and other punctuation (including every kind of dash), symbols, and emoji separate words. A name with no letters or digits gets `untitled`. When the slug is taken, the API adds `-1`, `-2`, and so on. World slugs are unique across the site; other slugs are unique within their world.

Send a slug percent-encoded in a URL path, as HTTP clients do with non-ASCII characters: `GET /v1/projects/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0`. The API decodes it before looking it up, and a project's MCP URL (`/v1/mcp/<slug>`) and OAuth resource URL use the encoded form.

### Updating a record that someone else may have changed

The `PATCH` of an entity, lore article, relationship, timeline event, era, plotline, plot point, work, chapter, scene, map, or style guide can carry `expected`: values of the record as the API last returned them, by their name in the response.

```json
{ "summary": "A retired sailor.", "expected": { "summary": "A sailor." } }
```

When one of them is different now, the API saves nothing and answers 409 with their names:

```json
{
  "statusCode": 409,
  "error": "changed_meanwhile",
  "message": "Someone else changed this since you opened it, so nothing was saved. Load it again and check your changes.",
  "fields": ["summary"]
}
```

An object such as `character` or `customFields` can hold only the keys to compare, and a key without a stored value counts as `null`. An empty text and `null` are equal. A name that the response doesn't have is refused with 400. Without `expected`, the update replaces what is stored.

---

## Authentication

### Methods

| Method | Usage                | Notes                                                                  |
| ------ | -------------------- | ---------------------------------------------------------------------- |
| Cookie | Browser sessions     | JWT in `auth_token` httpOnly cookie, CSRF token in `csrf_token` cookie |
| Bearer | MCP server, API keys | `Authorization: Bearer <token>` header, no CSRF required               |
| OAuth  | Login flow           | Google OAuth2 (Discord, GitHub, LinkedIn planned)                      |

### JWT Payload

```typescript
{
  sub: string        // userId
  email: string
  roles: Role[]      // ["USER"] or ["USER", "ADMIN"]
  sessionId: string
  tokenFamily: string
  iat: number
  exp: number
}
```

### Token Lifecycle

- Access token TTL: 2 hours (configurable via `JWT_ACCESS_TTL`)
- Token rotation: every 100 minutes (configurable via `TOKEN_ROTATION_MINUTES`)
- Session TTL: 60 days without use (configurable via `SESSION_TTL_DAYS`), and at most 180 days after signing in
- Token family tracking for refresh token reuse detection

### CSRF Protection

State-changing requests (POST/PUT/PATCH/DELETE) using cookie auth must include:

```
x-csrf-token: <url-encoded csrf_token cookie value>
```

Skipped for Bearer auth and OAuth callback routes.

---

## Error Handling

An error body has `statusCode` and `message`. Refusals a client may need to act on also carry a stable `error` code, so the client does not have to match the message, which may change: `email_unverified`, `rate_limited` (see [Rate limits and fair use](#rate-limits-and-fair-use)), and the [export refusals](#export-refusals).

### Prisma Exception Mapping

| Prisma Code         | HTTP Status               | Meaning                                                                                                                                                                          |
| ------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2002               | 409 Conflict              | Unique constraint violation                                                                                                                                                      |
| P2025               | 404 Not Found             | Record not found                                                                                                                                                                 |
| P2003               | 400 Bad Request           | Foreign key constraint failure                                                                                                                                                   |
| P2018               | 400 Bad Request           | Required relation not found                                                                                                                                                      |
| P2034, lock timeout | 409 Conflict              | Deadlock with concurrent work, or a lock wait over `DATABASE_LOCK_TIMEOUT_MS`; nothing was saved, and the body has `"code": "WORLD_BUSY"`, so the same request can be sent again |
| Other               | 500 Internal Server Error | Unexpected database error                                                                                                                                                        |

### Validation

Global `ValidationPipe` with:

- `whitelist: true` - strips unknown properties
- `transform: true` - transforms payloads to DTO instances
- `enableImplicitConversion: true` - type coercion from query strings

---

## REST Endpoints

All authenticated endpoints require `JwtAuthGuard`. Routes under `/projects/:slug` check the caller's role in that world, as described in [World access](#world-access).

### World access

A world has one owner and, while `COLLABORATION_ENABLED` is on, members who joined through an [invite link](#members-and-invites). A member is an Author/GM, with or without admin rights, or a Player (called a Reader in a story world). An API key or AI connection acts as the person who created it, with that person's role. While `COLLABORATION_ENABLED` is off, the owner is a world's only role.

Each world route requires one of these levels:

| Level      | Who reaches it                                                                          | Examples                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `member`   | Anyone with a role in the world                                                         | Comments, notes, `GET .../members/me`                                                                                                       |
| `read`     | Anyone with a role; players read through the [player view](#what-players-see)           | Entity, relationship, timeline, lore, map, tag, and quest reads; [the storyboard for players](#the-storyboard-for-players); search; history |
| `read-all` | The owner and Authors/GMs, including read-only ones                                     | Storyboard, style guide, conversations, status labels, unresolved references, a type's or an event's deletion impact                        |
| `write`    | The owner, active Authors/GMs, and active players, who change only their own characters | `PATCH .../entities/:slug`, gallery routes, image uploads, undo                                                                             |
| `author`   | The owner and active Authors/GMs                                                        | Creating, editing, and deleting records; types and fields; the calendar and story cutoff; marking secrets                                   |
| `admin`    | The owner and active Authors/GMs with admin rights                                      | `PATCH /projects/:slug` (name, visibility, address, kind), the world credit, full export, managing players                                  |
| `owner`    | The owner alone                                                                         | Deleting the world, inviting or removing Authors/GMs, changing a member's role                                                              |

A role below the route's level gets 403. A caller with no role in the world gets 404, as if the world did not exist, and so does an API key or AI connection whose creator may no longer connect AI tools to the world. A read-only member (see [plan limits](#members-and-invites)) keeps the read levels of their role and reaches none of the write levels. Undoing a change to the world's settings needs admin rights.

#### What players see

A player reads the world by the rules of the public wiki: records marked `secret`, secret other names and status changes, the `secrets` field, an entity's `notes`, and what the [story cutoff](#story-cutoff) hides are left out, and so is every relationship with a hidden end. A player also sees the characters assigned to them, including their `secrets` field, even when a character is secret. An entity's `notes` are for the owner and Authors/GMs: no player's or public response has the field, on the player's own character either, and links and pictures that only notes mention don't count for them. The storyboard, the style guide, and conversations are the GM's preparation, so their routes answer 403 to players. While the world's `playersSeeStoryboard` is on, players read the story through [routes of their own](#the-storyboard-for-players), and search, backlinks, and maps include its scenes. A player gets a quest only once it is shown, and then only [its open part](#quests-and-conversations). A hidden record answers 404 with the same message as one that doesn't exist, and references to it resolve to nothing. [Who knows what](#who-knows-what) shows a player some of what is marked secret.

A player changes only their assigned characters, and on them only `name`, `summary`, `description`, `backstory`, `secrets`, other names (`names` or `namesPatch`), custom field and sheet values (`character.customFields`), and the gallery. Any other field is refused with 403 naming it. A full `names` list from a player changes only the names they can see. Each player may test at most 30 new names an hour in a world, counting names refused because another record has them; past that, a rename is refused with the same message as a taken name.

#### Secret records

Entities, relationships, timeline events, eras, and lore articles take a `secret` boolean on create and update (REST and the MCP write tools), and their responses carry it. A secret record is left out for players and on the public wiki, together with the relationships of a secret entity and the other names, status changes, and relationships whose period starts or ends at a secret event. Any Author/GM can mark a record secret or reveal it. While `COLLABORATION_ENABLED` is off, `secret: true` is refused with 400 and `false` is accepted. Players' responses leave the `secret` flag out.

#### Secret sections

Part of a text can be a secret section, which only Authors/GMs read, and the players it is granted to. A section in an entity's `notes` is read by Authors/GMs only, whatever its grants. These fields can hold sections:

| Record         | Fields                              |
| -------------- | ----------------------------------- |
| Entity         | `description`, `backstory`, `notes` |
| Lore article   | `content`                           |
| Timeline event | `description`                       |

An Author/GM reads and writes the text with a marker where each section belongs, on a line of its own, and the words in the record's `sections`:

```json
{
  "description": "A sailor.\n\n<!-- loreum:section k3v9x2m1q8w7e6r5t4y3 -->\n\nFears storms.",
  "sections": [
    {
      "id": "k3v9x2m1q8w7e6r5t4y3",
      "field": "description",
      "body": "Kael is the lost heir."
    }
  ]
}
```

- The client makes the `id` of a new section: 20 to 32 lowercase letters and digits. An id another section has is refused with 409.
- Responses add `grantCount` to each section: how many grants show it to someone.
- To delete a section, list it in `sections` and send the text of its field without its marker.
- A section left out of `sections` is kept with its words and grants. When the text sent for its field lacks its marker, the API puts the marker back, because the client may not know about the section.
- A section listed with its marker in another field moves there and keeps its grants.
- A copied marker never moves or shares a section. When a text is saved with the marker of another record's section, of no section, or of a section that is still in another place of the record, the API removes that marker from the text. To move a section to another field, list it with its new `field`, or remove its marker from the old one.
- A new section without a marker and a section that contains a marker are refused with 400. A record holds up to 100 sections of up to 100,000 characters each, and a request lists up to 200, the ones it deletes included. The API refuses a request body over 2 MB with 413.
- The text and its sections are saved as one history entry, and undo restores both. A section that gets its earlier words back is then [shared with nobody](#post-projectsprojectslughistoryidundo---built).
- While `SECRET_SECTIONS_ENABLED` is off, creating a section is refused with 400.

Everyone else gets plain Markdown without markers or a `sections` field. A section granted to a player is in its place in the text, unless the record is hidden from them. The public wiki never shows a section. A marker with no section, or with the section of another record, shows nothing.

When a player saves a text of their character, the API keeps the sections they can't see in place. The API refuses with 403 a text from a player that contains `loreum:section`, and a change to a section that was granted to them. It stores a player's text with one blank line between paragraphs, and an empty text as `null`.

A player's `PATCH` of their character can carry `shownTexts`: for each of `summary`, `description`, `backstory`, and `secrets` that it sends, the text the API returned when the form opened, with `""` for an empty one.

```json
{
  "description": "A sailor.\n\nFears fire.",
  "shownTexts": { "description": "A sailor.\n\nFears storms." }
}
```

When the player would read another text now, whatever changed it, the API saves nothing and answers 409. Send it with every edit of these texts: without it, a player who saves a text they opened before a section was taken back from them writes the section's words into the open text. Another field in `shownTexts` is refused with 400. The API ignores `shownTexts` from an Author/GM.

#### Viewing as a player

The owner and Authors/GMs can see the world as one of its players by sending the `Loreum-View-As` header with the player's member id. Every read then answers as that player would get it, and every request other than `GET` and `HEAD` is refused with 403. The header must name a player of this world, or the request answers 404; a player who sends it gets 403. `GET /images/:imageId` reads the preview from a cookie set by [`PUT .../members/:memberId/preview`](#members-and-invites), since a browser sends no custom header with an image.

The header `x-loreum-view-as-at` beside it takes the id of an event of this world, which stands in for [the players' present](#who-knows-what) for that request, so the author sees what the player will know then. Another world's event answers 404, and the header without `Loreum-View-As` answers 400.

### System

#### `GET /health` - Built

Health check. No authentication required.

**Response:**

```json
{
  "status": "healthy",
  "checks": { "database": "ok" },
  "queueWorkers": "running"
}
```

While `CO_EDITING_ENABLED` is on, the response also has `coEditing`: `{ state, rooms, sockets }` (see DEPLOYMENT.md).

#### `GET /ready` - Built

Readiness for an uptime checker. No authentication required. `200 {"status":"ready"}` when Postgres, Redis, and the queue workers answer; `503 {"status":"unavailable"}` otherwise, without naming the failed check. Sent with `Cache-Control: no-store`.

#### `GET /admin/operator-alerts`, `PUT /admin/operator-alerts` - Built

The signed-in admin's operator alert setting. Session auth and the ADMIN role (401 anonymous, 403 for other accounts).

```json
{ "enabled": true, "email": null, "signInEmail": "ada@example.com" }
```

`PUT` takes `{ "enabled": boolean, "email": string | null }`; a null or empty `email` sends alerts to the sign-in email, and an invalid address is refused with 400.

#### Complimentary plans - Built

Session auth and the ADMIN role (401 anonymous, 403 for other accounts). No MCP tool: these change another account's plan, and an MCP connection belongs to one world.

- `GET /admin/accounts?q=` finds up to 20 accounts whose username or email contains `q` (2 or more characters), with each account's `plan` and `planSource` (`complimentary`, `paid`, or `free`).
- `GET /admin/accounts/:userId/plan` returns the account, its active complimentary plan, its paid Stripe subscription if any, and its admin history, newest first.
- `PUT /admin/accounts/:userId/complimentary-plan` grants a complimentary plan or changes the open one: `{ "plan": "PRO" | "TEAM", "seats"?: number, "endsAt"?: ISO date | null, "note"?: string | null }`. Seats above 1 need Team; `endsAt` must be in the future; `note` is up to 500 characters. Sending the same terms again changes nothing. Returns the account's plan as `GET` does.
- `DELETE /admin/accounts/:userId/complimentary-plan` ends the plan now; 404 when the account has none.
- `GET /admin/complimentary-plans` lists active complimentary plans, soonest to end first, with `alsoPaying` set when the account also pays in Stripe.

`GET /billing/me` reports `planSource` and, while a complimentary plan applies, `complimentary: { plan, seats, endsAt }`. It also reports `worldAllowance: { limit, used }`, the new worlds the plan allows and those made since billing started, or null while billing is off and on a plan without a world limit. `POST /billing/checkout` answers 409 while the account has an active complimentary plan that is as high as the one it asks for.

`GET /billing/availability` returns `{ checkout, team }`: whether Pro and Team can be bought on this server. `teamSeats: { used, total }` in `GET /billing/me` counts the owner's own seat, and is null on a plan without seats; `teamAvailable` says whether Team is on sale. These routes change what an account pays for, and answer 404 while billing is off:

- `POST /billing/checkout` takes `{ interval, plan?, seats?, returnTo?, embedded?, replace? }`. `plan` is `PRO` (the default) or `TEAM`, and Team needs `seats`, from 1 to 100. `returnTo` is a path on this site that the web app's checkout page leads back to after paying (400 for any other value). 409 when Team isn't on sale or the account already pays for a plan.

  It returns `{ sessionId, url, clientSecret, publishableKey }`. Without `embedded`, `url` is Stripe's own page. With `embedded: true`, `clientSecret` and `publishableKey` open Stripe's payment form in the web app, and `url` is null. An open checkout for the same plan, interval, seats, and `returnTo` is returned again; one for another choice is expired. When the same purchase is already open on Stripe's page, an embedded request returns that page's `url`, unless `replace: true` says to expire it. A server without `STRIPE_PUBLISHABLE_KEY` always returns a `url`.

- `POST /billing/checkout/confirm` takes `{ sessionId }`, reads that checkout from Stripe, and saves its plan if it is paid, as the webhook does. It returns `{ status, plan, seats }` with the account's plan now. `status` is `open` (not paid), `expired` (not paid, and closed), `pending` (finished, but the payment isn't through), `active` (the plan has started), `ended` (the plan was paid for and is over), or `refunded` (it was a second payment; the account keeps the plan it had). 404 for a checkout another account started. Limited to 2 requests a second, 10 in 10 seconds, and 40 a minute.
- `POST /billing/change/preview` takes a change and the plan the owner was shown, changes nothing, and returns what the change costs now, in cents: `{ prorationDate, dueNow, tax, creditUsed, credit, renewsAt }`. `dueNow` includes `tax`, `credit` is unused time that pays for coming invoices, and `renewsAt` is null on a plan set to end.
- `PUT /billing/change` takes the same body with the preview's `prorationDate`, `dueNow`, and `credit`, and makes the change at that price. It answers 409 with `error: "quote_outdated"` and charges nothing when the price is another by now or the preview is older than 15 minutes.

- `POST /billing/payment` returns `{ url }`, Stripe's page for the payment the account still owes: a failed renewal, or the payment a change waits for. 409 with `error: "plan_changed"` when nothing is owed.

- `PUT /billing/kept-world` takes `{ projectId }`, the world that stays editable while the account has more worlds than its plan covers. Once the others are read-only, the owner can change it once in 30 days; `overLimit.nextChoiceAt` in `GET /billing/me` is the next time, and an earlier request answers 409.

These routes, except the last, have a stricter rate limit than the default. The preview has its own.

`historyCut` in `GET /billing/me` is set while the account has change history that its plan doesn't keep: `{ deleteAfter, keepsDays, keepsChanges }`. A read-only world still takes `PATCH /projects/:projectSlug` with only `visibility`, when it shows the world to fewer people.

A change that isn't paid at once, because the card was declined or the bank asks the customer to confirm, answers 402 with `error: "payment_unfinished"`. It takes effect when the customer pays, and in `GET /billing/me`, `subscription.changePayBy` says until when they can and `subscription.pendingChange` what the plan becomes and the `amountDue`. While a renewal is unpaid, and for a new billing period on a plan set to end, changes answer 409.

A change is one of these:

| `change`   | Field                    | What it does                                               |
| ---------- | ------------------------ | ---------------------------------------------------------- |
| `seats`    | `seats`, the new total   | Changes the seats of a Team plan                           |
| `storage`  | `blocks`, the new number | Changes the extra storage of a Pro or Team plan            |
| `team`     | `seats`                  | Moves a Pro plan to Team                                   |
| `pro`      |                          | Moves a Team plan to Pro; co-authors get the member notice |
| `interval` | `interval`               | Bills the plan by `month` or by `year`                     |

Changes that cost more are charged at once and work once paid. Fewer seats, less storage, and the move to Pro apply now, and bring credit unless the plan is set to end. They are refused with 409 below the seats in use or the storage the account's images use.

The `current` fields say what the owner was shown: `currentPlan` is `PRO` or `TEAM`, `currentInterval` is `month` or `year`, and `currentSeats` and `currentBlocks` are numbers. When the subscription differs from them, nothing changes and the answer is 409 with `error: "plan_changed"`. A repeat of a request that already took effect succeeds without a charge.

---

### Auth

#### `GET /auth/providers` - Built

Sign-in providers this server has configured, in display order.

**Response:** `{ "providers": ["google", "discord", "linkedin"] }`

#### `GET /auth/:provider` - Built

Starts a sign-in with `google`, `discord`, or `linkedin` (404 when that provider is not configured). Optional `?return_to=/path` is where the browser goes after signing in.

#### `GET /auth/:provider/callback` - Built

The provider's redirect back to the API. The state must match the signed `oauth_state_<provider>` cookie set when the flow started, and the flow must have started at most 10 minutes earlier.

Each provider account is its own Loreum account; nothing is linked or joined by email. A provider account seen before signs in its account with a new session. A new one creates an account and signs in to it, unless an account with a verified address already gives the same address (in any case): then the API creates nothing and refuses with `account_exists`. Accounts that never verified the address do not block a new account. Signing in sets `auth_token` and `csrf_token` and redirects to `return_to` or `/projects`. A refusal redirects to `/auth/signin?error=<code>&provider=<provider>`, keeping `return_to`, where the code is `email_missing`, `account_exists`, or `oauth_failed`. For `account_exists`, `existing` lists the providers the existing accounts sign in with, comma-separated, but only when the provider signing in says it verified the address; otherwise it is left out.

A new account's address is verified when Google verified it. Any other new account is emailed a 6-digit code and must enter it (see the email verification routes below).

#### Email verification - Built

Until an account verifies its address, every route answers it `403` with `error: "email_unverified"`, except `GET /auth/me`, these routes, and `POST /auth/logout`. Routes where signing in is optional treat it as signed out. API keys and MCP credentials of a world whose owner has not verified get `403`.

- `GET /auth/email-verification`: `{ "email": string, "verified": boolean, "codeSentAt": ISO date | null }`.
- `POST /auth/email-verification/code`: emails a new code to the account's address (204). `429` with `error: "code_rate_limited"` and `retryAfterSeconds` within a minute of the last code to that address or after 5 codes in an hour; `409` once verified.
- `POST /auth/email-verification/verify` with `{ "code": "042917" }`: 204 when the code is right. `400` with `error: "code_wrong"`, or `"code_expired"` when the code is older than 10 minutes, was sent to another address, or had 5 wrong tries. `409` with `error: "account_exists"` when the code is right but another account has already verified the address; the message names its providers.
- `PUT /auth/email-verification/email` with `{ "email": string }`: changes the address of an unverified account and emails a code to it (204); `409` once verified.

#### `GET /auth/me` - Built

The signed-in user: `id`, `email`, `emailVerified`, `signInProvider`, `username`, `displayName`, `avatarUrl`, `roles`, and `plan`, the plan to show beside the account's name. `plan` is `FREE` while billing is off, unless the account has a complimentary plan.

#### `GET /auth/sessions` - Built

List active sessions for the current user.

**Response:** Array of session objects (id, ipAddress, userAgent, lastActiveAt, createdAt).

#### `DELETE /auth/sessions/:sessionId` - Built

Invalidate a specific session.

**Response:** 204 No Content

#### `DELETE /auth/sessions` - Built

Invalidate all sessions except the current one.

**Response:** `{ "invalidated": number }`

#### `POST /auth/logout` - Built

Logout. Clears `auth_token` and `csrf_token` cookies.

**Response:** 204 No Content

---

### Projects

**Prefix:** `/projects`

#### `POST /projects` - Built

Create a new project.

| Field         | Type   | Required | Validation                                       |
| ------------- | ------ | -------- | ------------------------------------------------ |
| `name`        | string | yes      | 1-100 chars                                      |
| `description` | string | no       | max 2000 chars                                   |
| `visibility`  | enum   | no       | `PRIVATE` (default), `PUBLIC`, `UNLISTED`        |
| `theme`       | enum   | no       | `loreum` (default), `flat`, `fantasy`, `console` |
| `kind`        | enum   | no       | `STORY` (default), `TABLETOP`, or `VIDEO_GAME`   |

**Response:** 201, project object (slug auto-generated from name).

`kind` is the world's type, which decides what members are called: Authors and Readers in a story, GMs and Players in a tabletop game, Designers and Readers in a video game. A world made from a template takes the template's kind unless the request sends one.

#### `GET /projects` - Built

List all projects owned by the current user. Worlds the user belongs to without owning them are listed by [`GET /memberships`](#members-and-invites).

**Response:** Array of project objects.

#### `GET /projects/:slug` - Built

Get a project by slug. Anyone with a role in the world can read it. The response includes `kind` and `theme`, one of `loreum` (the default), `flat`, `fantasy`, or `console`, which sets the look of the workspace and the public wiki. Changing it is saved without a history entry, so it can't be undone from History. For an Author/GM, this response and that of `PATCH` include `secretSectionsEnabled`, whether the server creates [secret sections](#secret-sections), `coEditingEnabled`, whether authors [write texts together](#writing-together), and `secretMapLayersEnabled`, whether it lets a [map layer](#map-layers-and-regions) be made secret. For every member, the two responses hold `liveUpdates: true` while an open page can [hear of changes](#post-projectsprojectslugcollabpage-tickets---built).

#### `GET /projects/:slug/summary` - Built

The world's name, settings, and calendar, with counts of what the caller may see. Anyone with a role in the world can read it.

| Field                 | Description                                                                                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `counts.entities`     | Records by built-in type, such as `{ "CHARACTER": 12 }`. A type without records is absent. `ITEM` holds the records of every custom type, and the items without one                                            |
| `counts.entityTypes`  | Each custom type, by name, as `{ id, slug, name, icon, color, count }`. Authors get every type; anyone else gets the types that `GET /projects/:projectSlug/entity-types` lists for them                       |
| `counts.untypedItems` | Items without a custom type                                                                                                                                                                                    |
| Other `counts`        | `relationships`, `loreArticles`, `timelineEvents`, `eras`, `plotlines`, `works`, `tags`, `quests`, and `maps`. `plotlines` and `works` are 0 for a caller who can't open the storyboard                        |
| `writing`             | `{ words, scenes, scenesByDraftStatus }`. `words` adds up the scenes' manuscript text, without summaries and notes. `scenesByDraftStatus` always has `outline`, `drafting`, `revising`, and `final`            |
| `attention`           | For authors only: `{ charactersWithoutDescription, questsWithoutGiver }`. The first counts characters whose `description` is empty, whatever their other texts hold; the second is 0 in a world without quests |

`writing` is absent for a player or reader who can't open the storyboard. One who can gets no `scenesByDraftStatus`, only the scenes that [the player routes](#the-storyboard-for-players) show, and only the words of works that publish their manuscript. An author viewing the world as a player gets that player's answer.

#### `GET /projects/:projectSlug/world-bible` - Built

One part of the world as a document to print. Anyone with a role in the world can read it. Query:

- `audience`, for authors only: `players` (the default), what someone who has just joined can read; `public`, what the public wiki shows; or `authors`, everything with every secret. The API applies the audience's own rules. A player, or an author viewing the world as one, gets what that player can read, and `403` when they send `audience`.
- `without`: what to leave out, separated by commas. It takes the keys in `available`, and `facts`, `backstory`, `notes`, and `relationships`. Only the authors' copy has notes.
- `pictures`: `none`, `main` (the default, one for each record), or `all`.
- `part`: from 1. A part holds 250 records, or 60 with `pictures=all`. A number past the last gives the last.

The answer has `available` (what the audience's bible could hold, with counts), `total`, `part`, `parts`, `outline` (every chapter and the parts it is in), `chapters` with this part's records, and `references`, which resolves the `[[...]]` references in the texts to records in the same part. The copy for players has the story only while the world's `playersSeeStoryboard` is on, and then as [the player routes](#the-storyboard-for-players) show it. Quests are left out for the public. Scene prose, quest flowcharts, and conversations are not included. Limited to 30 requests a minute per client.

#### `GET /projects/:slug/export` - Built

Everything in the project as one JSON document, for backups. The owner and Authors/GMs with admin rights can call it, and so can their API keys for the project, including read-only keys. Secrets are included.

The response has `format` (`loreum-export`), `version` (`1`), `containsSecrets` (always `true`), `exportedAt`, `since`, `cursor`, `project`, and an array for each kind of record: `entities` (each with its type record, other names, status changes, gallery, tag links, and former slugs), `itemTypes`, `entityFieldSchemas`, `fieldExportNames` (the permanent names of custom fields in the [game data export](GAME_DATA_EXPORT.md#names)), `builtInTypeAppearances`, `relationships`, `treeLayouts` (each with its `places`), `eras`, `timelineEvents`, `loreCategories`, `loreArticles`, `tags`, `plotlines`, `plotStructures`, `plotPoints`, `works`, `chapters`, `scenes`, `storyFacts`, `storyFactUses` (each condition and outcome with its `factId` and the card, path, or line it belongs to), `quests` (each with its cards in `nodes` and its `paths`), `conversations` (each with its `lines`), `scriptTracks` (what was last [recorded or sent to translators](#voice-scripts-and-translations), and translations, each with its `texts`), `maps`, `knowledgeGrants`, `comments`, `memberNotes`, `unsavedTexts`, and `images`. `comments` holds every comment, deleted ones without their text; `memberNotes` holds shared notes and the exporter's own private notes, never another member's. `unsavedTexts` holds each text written together whose latest words are kept but not saved, such as one over the length limit: its `model`, `recordId` and `field`, the `reason` and `message` its authors got, all its words as plain `text`, and its Yjs document as `state` in base64. Every export sends all of them. Secret sections that were removed are not in the export. Records in each array are in id order, which has no meaning in the story. All tables are read from one database snapshot, and the body is streamed as it is read.

Records are exported as stored, so the owner's export also holds values the workspace hides: a character's `pronouns` while the world's `usePronouns` is off, and custom field values (`customFields`, and an item's `fields`) whose field was removed from `entityFieldSchemas` or `itemTypes` or belongs to a kind the entity no longer has. Such a value has no definition in the export.

- **Order.** `position` orders an entity's `names`, `statuses`, and `gallery`, and a scene's `settings` and `arcs`. `sortOrder` orders `eras`, `timelineEvents`, `loreCategories`, and `plotlines`. `sequenceNumber` orders the chapters of a work, the scenes of a chapter, and the plot points of a plotline. A work has `chronologicalOrder` and `releaseOrder`.
- **Text.** Text fields are exported as written, with `[[...]]` references in the words the author used (a rename rewrites them in the stored text). The export does not say which record a reference names; Loreum resolves it each time the text is read, by the rules in [Other names](#other-names), so another resolver may pick a different record for an ambiguous reference.
- **Maps.** `maps` are exported as stored, each with its pins in `placements` (`x` and `y` are fractions of the image), and its `routes`, `layers`, and `regions`. A location's deprecated `mapId`, `x`, and `y` are exported as stored too; no route writes them. The relationship map's layout is computed when it is drawn and is not stored; the project's `mapRangeStart` and `mapRangeEnd` (the range it opens at) are in `project`.

Images are listed, not embedded: no file's bytes are in the export. Each entry in `images` has `id`, `contentType`, `byteSize`, `width`, `height`, `createdAt`, `url` (the image's API address), and `files`, which describes the stored files: the original (`variant: "original"`) and each resized WebP copy (`variant: "w640"` and so on), each with `contentType`, `byteSize`, `width`, an `etag`, a `sha256`, and a `downloadUrl` that fetches the file straight from storage without authentication until `imageLinksExpireAt` (1 hour by default). The original is the file as Loreum stores it, so an uploaded SVG is a PNG (see [uploads](#post-projectsprojectslugimages---built)). Resized copies are listed only once they exist: none is as wide as the original, an animated image has only `w160`, and an image uploaded before resizing existed has none until the operator's backfill makes them. Each upload is its own image with its own id, even when two uploads are the same file. An image's files never change, so a backup job downloads only files whose `etag` it does not have yet. `sha256` is the SHA-256 of the file's bytes in lowercase hex, so a backup job can also skip a file of another image whose bytes it already holds, such as a second upload of the same picture; Loreum still stores each upload's files separately. A file stored before Loreum recorded fingerprints has `sha256: null` until the operator's backfill reaches it; that fills in the field without changing the file, and changes the export's `ETag`.

The response carries an `ETag`: a fingerprint of the project as the export's snapshot sees it, made from every history entry it can see (with the latest save of an entry that automatic saves extended) and each table's row count and latest update (including stored resized image copies, and only the notes this export holds, so two exporters get different ETags). It is the same for a full and an incremental export of the same state, so a backup sends the `ETag` of the last export it applied as `If-None-Match`, with or without `since`, and gets `304` with no body when nothing has changed since; the API answers that before reading any records. A `304` carries a new cursor in the `Loreum-Export-Cursor` header; use it in place of the one sent, so a backup of a world that does not change never reaches the cursor's one-week limit. Keep the stored `ETag`, which a `304` repeats. History, API keys, and connected apps are not included.

**Incremental exports.** Pass the previous export's `cursor` as `?since=<cursor>` to get only what changed after it. The cursor is opaque and signed by the server for one project; an edited cursor, or another project's, gets `400`, and one issued more than a week ago gets `410`. `entities`, `relationships`, `eras`, `timelineEvents`, `loreCategories`, `loreArticles`, `tags`, `plotlines`, `plotStructures`, `plotPoints`, `works`, `chapters`, `scenes`, `quests`, and `conversations` then hold the records created or changed since, and `deleted` lists the ones removed as `{ type, id }`, where `type` is the array's name. Records deleted along with another (an entity's relationships, a work's chapters and scenes) are listed too, and records whose links or references a change removed (an event's entity list after an entity is deleted, a relationship that started at a deleted event) are sent again. When the world's calendar changed, every dated event, era, relationship, entity, and map is sent again, because its position may have moved. Applying an incremental export to the previous one gives the same records as a new full export. The other arrays and `project` are always complete. A change is found however long the transaction that made it ran; records that changed around the time of the previous export may be sent again, so save records by id. The changes come from the project's history; a cursor older than the history the project keeps gets `410 Gone`, and the client runs a full export instead. A malformed `since` gets `400`.

A project can have one completed full export (without `since`) in any 24 hours: once the API has sent a full export's whole body, another full export gets `429`. A full export that stops before then, because the client disconnected, the connection timed out, or the server failed, does not count against that, so the client can retry it. To bound retries, a project can start at most 3 full exports in any 24 hours, completed or not; another gets `429`. Each `429` says which limit it hit and sets `Retry-After` to the seconds until the next full export is allowed. A `304` counts against neither limit, and incremental exports are not limited this way. Exports are limited to 10 a minute per client. Each user and each project has one JSON export running at a time across all API processes (another request gets `429` with `Retry-After`); if an API process stops mid-export, other processes count its export as running for up to its time limit plus 90 seconds. Each API process streams at most 2 at a time (`503` with `Retry-After`). An export that runs for 10 minutes, or whose client reads nothing for a minute, is closed. See [Rate limits and fair use](#rate-limits-and-fair-use).

##### Export refusals

Each refusal's body is `{ statusCode, error, message }`, and `error` is one of these codes:

| Status | `error`                   | Meaning                                                                                                                        | `Retry-After`                          |
| ------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| 429    | `export_running`          | Another export of the same kind (JSON or archive), by the same user or of the same project, is running; the message says which | 30                                     |
| 429    | `full_export_used`        | The project had a completed full export in the last 24 hours                                                                   | Seconds until a full export is allowed |
| 429    | `full_export_starts_used` | The project started 3 full exports in the last 24 hours                                                                        | Seconds until a full export is allowed |
| 429    | `rate_limited`            | The client went over the export rate limit, as for any route                                                                   | Seconds until the window resets        |
| 429    | `download_limit_used`     | The project used the day's Markdown, game data, or manuscript exports                                                          | Seconds until another is allowed       |
| 422    | `too_many_files`          | The world has more records than one ZIP archive can hold (Markdown only)                                                       | -                                      |
| 422    | `manuscript_empty`        | The chosen chapters have no text                                                                                               | -                                      |
| 422    | `manuscript_too_large`    | The chosen chapters have too much text or too many pictures for one file, or took too long to write                            | -                                      |
| 503    | `server_busy`             | The API process is already streaming as many exports as it allows                                                              | 30                                     |
| 410    | `cursor_too_old`          | `since` was issued more than a week ago, or reaches past the history the project keeps; run a full export instead              | -                                      |
| 400    | `cursor_invalid`          | `since` is not a cursor this server issued for this project                                                                    | -                                      |

##### Export format and compatibility

`format` is always `loreum-export`, and `version` is the version of the document's shape, now `1`. Within a version, new fields and new collections may be added to any record or to the document. A client should keep fields it does not know when it stores or restores an export, and should not fail on them. Removing a field or collection, or changing what a field means, raises `version`. Every export's `ETag` depends on the version, so the first export after a change of version is a `200`.

#### `POST /projects/:slug/export/image-links` - Built

Fresh `downloadUrl`s for a long backup whose links expired, without another full export. The body is `{ "imageIds": [...] }` (1 to 500 ids from an export). The answer is `{ imageLinksExpireAt, images, missing }`: `images` has one entry per image of the project in the same shape as the export's, and `missing` lists ids that are not images of this project. The same people and keys as the export can call it, with the export's rate limit. Download links are never logged. Renewing links reads the image list and signs new links; it changes nothing in the project, so the project's `ETag`, the cursors already issued, and the full export allowance stay as they were. Only the request counts against the export rate limit. An ETag or cursor that does change between two exports changed because of edits or image processing in between, such as an upload or the operator's backfill of resized copies.

#### `GET /projects/:slug/export/markdown` - Built

The project as Markdown files in a ZIP archive, to read or to open in a notes app. The same people and keys as the JSON export can call it, and secrets are always included and marked. There is one file for each entity (`characters/`, `locations/`, `organizations/`, `types/<type>/`), lore article, plotline, chapter (`works/<work>/`), quest, conversation, and note, and one each for the `README`, `style-guide`, `timeline`, `relationships`, and `story-facts`. Notes are the shared ones and the exporter's own private notes. Maps, images, comments, and knowledge grants are only in the JSON export. File names are made from slugs and titles and hold only letters, digits, and hyphens.

#### `GET /projects/:slug/export/game-data` - Built

The project's quests, conversations, and sheets as JSON tables for a game engine, in a ZIP archive described in [GAME_DATA_EXPORT.md](GAME_DATA_EXPORT.md). The same people and keys as the JSON export can call it. `?secrets=omit` leaves out secret records, secret sections, secrets, and notes; the default is `include`, and any other value gets `400`.

Both archives are streamed from one database snapshot, have the JSON export's rate limit, and are closed after 10 minutes. Each user and each project has one archive running at a time, and each API process streams at most 2. These limits, and the rate limit, are counted apart from the JSON export's, so an archive never blocks a backup, and archives don't count against the full export allowance. A project can start 10 Markdown and 50 game data exports in any 24 hours; another gets `429` with `Retry-After`. An archive that fails while it is sent is cut off, so a ZIP file that doesn't open is incomplete.

#### `POST /projects/:slug/export/manuscript` - Built

A work's text as a Word document or an EPUB 3 file. The owner and active Authors/GMs can call it, and so can their API keys for the project, including read-only keys. It changes nothing.

| Field        | Type     | Required | Validation                                                                                                      |
| ------------ | -------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `work`       | string   | yes      | The work's slug                                                                                                 |
| `format`     | enum     | yes      | `docx`, `epub`                                                                                                  |
| `layout`     | enum     | yes      | `standard`, `plain`. An EPUB has one layout, so it ignores this.                                                |
| `headings`   | enum     | yes      | `numbered` ("Episode 3: Low Water", with the name of the part from the work's format) or `titles`               |
| `chapterIds` | string[] | no       | 1 to 1,000 ids of the work's chapters, in any order; the whole work when left out                               |
| `author`     | string   | yes      | Max 200 chars. Written in the file as given; empty for none. No name from the account is ever added.            |
| `language`   | string   | yes      | A BCP 47 tag such as `en-GB`. It sets the file's language, reading direction, and paper size (US Letter or A4). |

The file has each scene's text in reading order, and leaves out chapters without text. `[[Links]]` are written as their words, and HTML comments are removed. Titles and summaries of scenes, style notes, chapter notes, and comments are not in it; scene text can't hold secret sections. Pictures are the project's own images, re-encoded without their metadata; a picture at any other address is written as its caption and never fetched.

One file holds up to 3 million characters, 200 pictures, and 60 MB of pictures. The file is made before the response begins, in at most 75 seconds, and is sent with its `Content-Length`, so a shorter body is incomplete. It uses the archives' slots and rate limit (see above), and a project can start 50 in any 24 hours.

#### `GET /projects/:slug/export/allowance` - Built

Whether the project may have a full export now, without starting one. The same people and keys as the export can call it, with the default rate limit, and reading it uses nothing. It reads the same counters as the export's refusals, so `reason` is the `error` a full export would be refused with now.

```json
{
  "state": "refused",
  "reason": "full_export_used",
  "nextAllowedAt": "2026-12-22T09:14:03.120Z",
  "startsUsed": 1,
  "startsRemaining": 2
}
```

- `state` is `allowed`, `refused`, or `unknown`. A full export can still be refused with `export_running`, `rate_limited`, or `server_busy` while the state is `allowed`.
- `reason` is `full_export_used` or `full_export_starts_used` while refused, and otherwise `null`. It describes an unconditional full export: a conditional one (with `If-None-Match`) can still get a `304` while the state is `refused`, because a `304` counts against neither limit.
- `nextAllowedAt` is when a full export is next allowed while refused, and otherwise `null`.
- `startsUsed` and `startsRemaining` count the full exports started in the last 24 hours, completed or not, out of 3. A project that had a completed full export is refused even with starts remaining.
- `unknown` means the API cannot read the counters (Redis is unavailable), and every other field is `null`. While that lasts, full exports are allowed, as rate limits are, but the API does not know whether they will still be allowed once the counters are back.

#### `PATCH /projects/:slug` - Built

Update a project. Needs [admin rights](#world-access).

| Field                   | Type    | Required | Validation                                                                                                                       |
| ----------------------- | ------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `name`                  | string  | no       | 1-100 chars                                                                                                                      |
| `description`           | string  | no       | max 2000 chars                                                                                                                   |
| `visibility`            | enum    | no       | `PRIVATE`, `PUBLIC`, `UNLISTED`                                                                                                  |
| `usePronouns`           | boolean | no       | The "Use pronouns" setting                                                                                                       |
| `theme`                 | enum    | no       | `loreum`, `flat`, `fantasy`, `console`. Not recorded in history.                                                                 |
| `kind`                  | enum    | no       | `STORY`, `TABLETOP`, or `VIDEO_GAME`. Not recorded in history.                                                                   |
| `playersSeePartySheets` | boolean | no       | Tabletop games only: whether players see the whole sheet of each other's characters. True by default. Not recorded in history.   |
| `playersSeeNpcSheets`   | boolean | no       | Tabletop games only: whether players see the whole sheet of characters no player has. False by default. Not recorded in history. |
| `playersSeeStoryboard`  | boolean | no       | Whether players or readers can open [the storyboard](#the-storyboard-for-players). False by default. Not recorded in history.    |

Project responses include `usePronouns`, which is false by default. While it is off, characters' `pronouns` read as null everywhere (REST, the public wiki, and MCP, which leaves the key out), and a create or update that sends `pronouns`, even null, is refused with 400. Turning it off keeps saved pronouns, and turning it on shows them again. The setting is saved without a history entry, so it can't be undone from History.

#### `DELETE /projects/:slug` - Built

Delete a project and all nested resources. Deletion cannot be undone, so it needs the owner's signed-in session; an API key gets 403, and so does every member.

**Response:** 204 No Content

#### `GET /projects/:slug/timeline-config` - Built

Get timeline configuration for a project.

**Response:** `{ timelineMode, timelineStart, timelineEnd, timelineLabelPrefix, timelineLabelSuffix, timelineBeforeZeroPrefix, timelineBeforeZeroSuffix, timelineZeroSide, publicUntilDate, publicUntilValue, publicUntilWritten, timelineCalendar, calendarVersion, mapRangeStart, mapRangeEnd }`

`calendarVersion` names the calendar that the world has now. Send it back with a calendar made from this one.

#### `PUT /projects/:slug/timeline-config` - Built

Save timeline configuration. Any Author/GM can change the calendar and the story cutoff.

**Body:** `{ timelineMode?, timelineStart?, timelineEnd?, timelineLabelPrefix?, timelineLabelSuffix?, timelineBeforeZeroPrefix?, timelineBeforeZeroSuffix?, timelineZeroSide?, timelineCalendar?, calendarVersion?, dateChanges?, acceptedPreview?, publicUntil?, mapRange? }`

`publicUntil` sets the [story cutoff](#story-cutoff): `{ date }` with an ISO date in a standard calendar, `{ dateValue }` in a custom one, `{ dateWritten }` with a [written date](#written-dates), or `null` to show everything. A cutoff that doesn't fit the calendar is refused with 400. The response gives it as `publicUntilDate` (the ISO date, or the value's label in a custom calendar) and `publicUntilValue`.

In a custom calendar, a value is labeled `prefix + value + suffix`, with whole values as they are and others to one decimal place. When `timelineBeforeZeroPrefix` or `timelineBeforeZeroSuffix` is set, a value below zero is labeled by its absolute value with those instead: with the suffix `" ABY"` and the before-zero suffix `" BBY"`, -19 is `19 BBY` and 4 is `4 ABY`. While both are null, -19 is `-19 ABY`. `timelineZeroSide` says which side of zero the value 0 is labeled on while before-zero labels are set: `"after"` (the default) writes `0 ABY`, and `"before"` writes `0 BBY`. Any other value is refused with 400. A value below 0 always takes the before-zero labels, even when it rounds to 0, and a value above 0 takes the regular ones, so year 0 has two sides: with the default zero side, `0` is `0 ABY` and `-0.01` is `0 BBY`; with `"before"`, `0` is `0 BBY` and `0.01` is `0 ABY`. Without before-zero labels, 0 always takes the regular labels. Events may lie outside `timelineStart` and `timelineEnd`; the chart widens to show them. The API writes these labels when it moves an era's events. Event `dateValue` and `endDateValue`, and the values an era move computes, are stored rounded to six decimal places, so floating-point noise such as `4.699999999999999` is stored as `4.7`.

`mapRange` is `{ start, end }`, the timeline positions the relationship map's time slider opens at, or null to open at the whole timeline. The start must come before the end, and both must be numbers, or the request is refused with 400. Leaving the field out keeps the stored range. The response gives it as `mapRangeStart` and `mapRangeEnd`, both null when none is set. A reader's own choice in their browser takes precedence over it.

`timelineCalendar` gives a custom calendar months, days outside months, leap rules, a week, seasons, and moons. Null, the default, means the world counts in plain numbers. Leaving the field out keeps the stored calendar, and sending `null` removes it: dates are then shown as numbers. While a calendar is set, changing `timelineMode` to `"standard"` answers 409. It also does while an era starts or ends too far from zero for the [standard calendar](#eras).

To replace or remove a calendar, send the `calendarVersion` that was read with it; without one the request is refused with 400. When someone else has changed the calendar since, the save and its preview answer 409 with `error: "calendar_changed"`, and nothing is saved. A world's first calendar needs no version, but one that is sent is checked.

```json
{
  "version": 1,
  "nextId": 5,
  "parts": [
    { "id": "m1", "kind": "month", "name": "Thaw", "days": 30, "inWeek": true },
    {
      "id": "x2",
      "kind": "outside",
      "name": "Lantern Night",
      "days": 1,
      "inWeek": false
    },
    {
      "id": "m3",
      "kind": "month",
      "name": "Frostfall",
      "days": 30,
      "inWeek": true
    }
  ],
  "leap": [
    {
      "partId": "x2",
      "days": 1,
      "every": 4,
      "except": null,
      "unless": null,
      "from": 0
    }
  ],
  "week": {
    "days": ["First", "Second", "Third"],
    "restarts": "never",
    "anchor": { "date": "1182/m1/1", "weekday": 0 }
  },
  "seasons": [
    { "id": "s4", "name": "Winter", "start": { "partId": "m3", "day": 1 } }
  ],
  "moons": []
}
```

- `parts` is the year in order. A part's id is `m` or `x` and a number, a season's `s` and a number, and a moon's `o` and a number. Every number is below `nextId`, which can only go up, and an id is never used again for something else. In a world that uses the standard calendar, `m1` to `m12` are January to December: a calendar saved with those ids keeps the days of the world's dates, and other ids start at 13. To use any ids, save `timelineMode: "custom"` first.
- A leap rule adds `days` to the end of a part every `every` years, except every `except`, unless every `unless`, counted from the year `from`.
- `week.restarts` is `never`, `month`, or `year`. `anchor` names a day and the index of its weekday for a week that never restarts, and is null for the others.
- A moon is `{ id, name, color, cycleDays, fullOn }`: `cycleDays` from one full moon to the next, and a day on which it was full.

Changing the months changes the positions of the world's dates; each date keeps what its author wrote. A date whose day no longer exists keeps only its month. `dateChanges` lists `{ from, to }` for the months that the change removes: their dates move to the month `to`, or keep only their year when `to` is null or the month isn't listed.

A save that shortens dates, moves them to another month, or changes what players or the public wiki see answers 409 with `error: "calendar_review_needed"` and the `review`. Send its `digest` as `acceptedPreview` to accept it. The digest no longer fits after an edit to the calendar or the dates. A save after which a period would end before it starts answers 409 with `error: "periods_end_before_start"`, and one after which two memberships of a character in the same organization would overlap answers 409 with `error: "memberships_overlap"`. Neither can be accepted. The whole change is one history entry, and undoing it restores the calendar and the dates.

#### `POST /projects/:slug/timeline-config/calendar-preview` - Built

`author`. Takes the body of `PUT /projects/:slug/timeline-config` and saves nothing. **Response:** 200, the review: `{ digest, dates, endsBeforeStart, overlaps, readers, plainDates }`. `digest` is null when there is nothing to accept. The others are `{ total, items }` with at most 100 items. `dates` lists the dates that lose their day, month, or season or move to another month, with `before` and `after`; `readers` lists what the `public` or the `players` would start (`shown`) or stop (`hidden`) seeing, where `part` is `record` for the whole record or `end` for the end of one they see already; and `plainDates` lists plain numbers when the world gets its first months, because each then counts as a year. Every item has `record: { kind, id, label }`, and those of `overlaps` have the `other` membership too.

#### Written dates

A date can be a day, a month, a season, or a year. Next to each date, responses have what its author wrote: `dateWritten` and `endDateWritten` for an event, `startWritten` and `endWritten` for an era, `dateWritten` and `eventDateWritten` for a period's end, `eventDateWritten` for a status change, `publicUntilWritten`, and `playersNowWritten`. They are null for a plain number and for a full ISO date. A short reference to an event, such as the event of a plot point or in search results, has no written form, and its `date` is as exact as the date was written: "2040-03" for March 2040.

| Calendar           | Stored forms                                                      | `date`                            | `dateValue`                   |
| ------------------ | ----------------------------------------------------------------- | --------------------------------- | ----------------------------- |
| Custom with months | `1182`, `1182/m3` (month), `1182/s4` (season), `1182/m3/14` (day) | Its label, "14 Frostfall 1182 AR" | The position of its first day |
| Standard           | `2040`, `2040-03`                                                 | Its first day, `2040-03-01`       | As before                     |

A position is the year plus the part of the year that has passed, to six decimal places. Requests give a date in one of these ways, and the first that is sent decides:

1. `dateWritten`: a stored form, or text such as "14 Frostfall 1182", "Frostfall 1182", or "March 2040".
2. `dateValue`, in a custom calendar: a plain number. Sending the stored number back keeps what was written.
3. `date`: an ISO date in a standard calendar, and text to read in a custom calendar with months.

Text that can't be read answers 400 with the names of the world's months. A written date that may be later than the [story cutoff](#story-cutoff) or the players' present is hidden: "1182" is, while the cutoff is 14 Frostfall 1182. A plain number is compared by its position alone, so a world without months shows what it did before.

---

### Entities

**Prefix:** `/projects/:projectSlug/entities`

#### `POST /projects/:projectSlug/entities` - Built

Create an entity.

| Field          | Type     | Required | Notes                                                                                                                                 |
| -------------- | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `type`         | enum     | yes      | `CHARACTER`, `LOCATION`, `ORGANIZATION`, `ITEM`                                                                                       |
| `name`         | string   | yes      | 1-100 chars. Slug auto-generated                                                                                                      |
| `summary`      | string   | no       | Short description                                                                                                                     |
| `description`  | string   | no       | Full description                                                                                                                      |
| `backstory`    | string   | no       | History/origin                                                                                                                        |
| `secrets`      | string   | no       | Never shown in public wiki                                                                                                            |
| `notes`        | string   | no       | For the owner and Authors/GMs only; left out for players and on the public wiki                                                       |
| `imageUrl`     | string   | no       | External image URL; replaces the profile image                                                                                        |
| `icon`         | string   | no       | The record's own icon, by its Lucide name, shown when it has no image; null shows its type's icon                                     |
| `tags`         | string[] | no       | Tag names; a tag that doesn't exist is created, with its own history entry                                                            |
| `names`        | object[] | no       | Other names in order; see [Other names](#other-names)                                                                                 |
| `statuses`     | object[] | no       | Status changes; see [Status changes](#status-changes)                                                                                 |
| `character`    | object   | no       | `{ status?, species?, age?, gender?, pronouns?, role? }`; `status` is deprecated                                                      |
| `location`     | object   | no       | `{ region?, condition?, mapId?, waypoint? }`. A waypoint is a minor place: maps draw it as a dot, and lists of places leave it out    |
| `organization` | object   | no       | `{ ideology?, territory?, status?, parentOrgId? }`; `parentOrgId` takes the parent's slug or id and is stored as its id; `status` too |
| `item`         | object   | no       | `{ itemTypeId?, fields? }`; `itemTypeId` takes the custom type's slug or id and is stored as its id                                   |
| `kind`         | string   | no       | One of the type's kinds (characters, locations, organizations); see [Kinds](#kinds)                                                   |
| `secret`       | boolean  | no       | Hides the whole entity from players and the public wiki; see [Secret records](#secret-records)                                        |
| `sections`     | object[] | no       | See [Secret sections](#secret-sections)                                                                                               |
| `knowledge`    | object   | no       | See [Who knows what](#who-knows-what)                                                                                                 |

**Response:** 201, entity object.

Only the block of the entity's own type is accepted: sending `character` fields for a location, for example, is refused with 400 ("A location can't have character fields."), on create and on update.

A character's `gender` and `pronouns` are free text of up to 60 characters, and `null` or an empty string clears them. `pronouns` follows the world's "Use pronouns" setting (see [`PATCH /projects/:slug`](#patch-projectsslug---built)).

#### `GET /projects/:projectSlug/entities` - Built

List entities with optional filters.

| Query Param | Type   | Notes                                                                          |
| ----------- | ------ | ------------------------------------------------------------------------------ |
| `type`      | string | Filter by entity type                                                          |
| `q`         | string | Case-insensitive text in the main name or any other name, secret ones included |
| `kind`      | string | Only entities of this kind, ignoring case; `none` for entities without a kind  |

An item's `item.itemType` has no `description` or `fieldSchema` here. The single entity and `GET /projects/:projectSlug/entity-types` return them.

#### `GET /projects/:projectSlug/entities/:slug` - Built

Get entity with all connected data: relationships, timeline events, lore articles, scene appearances, `names`, and `statuses`. `formerSlugs` lists, in slug order, the slugs the entity had before a rename that still lead to it, each as `{ slug, name, public }`: `name` is the name the entity had then (null for slugs recorded before names were kept), and `public` is true when the public wiki follows the slug too (see [Entity addresses](#entity-addresses)). The workspace notes the public ones on the entity's secret names. `PATCH` returns the same shape. Public responses never include this field.

`:slug` may also be another address of the entity; see [Entity addresses](#entity-addresses). The response's `slug` is always the current one.

`calculated` holds the values the API works out from the entity's [sheet formulas](#formulas), keyed by field key: a calculated field as `{ value, display, error? }`, a pool with a calculated maximum as `{ max: { value, display, error? } }`, and a table with calculated columns as `{ rows: { <rowId>: { <columnKey>: { value, display, error? } } } }`. `display` is the value as the sheet shows it, and is empty when the value is empty or can't be worked out; `error` then says why in a sentence, such as "Cooldown is 0, so DPS can't be divided by it." Formulas that read a linked record see it as the caller sees it, so a link to a record hidden from the caller reads as empty.

`sourceRelationships` lists the relationships where the entity is the source, each with `targetEntity`, and `targetRelationships` those where it is the target, each with `sourceEntity`. Both other entities are `{ id, name, slug, type }`. Each item has the [relationship](#relationships) fields except `sourceEntity` and `targetEntity` on its own side, and keeps `projectId`, `sourceEntityId`, `targetEntityId`, `metadata`, and `createdAt`. A character's memberships are among its `sourceRelationships`, and an organization's members among its `targetRelationships`, with `kind: "membership"`.

`speciesCharacters` lists the characters whose [species](#a-characters-species) links to this record, as `{ total, characters }` with the first 50 in name order, each with `id`, `name`, `slug`, `type`, `summary`, `imageUrl`, and `imageCrop`. It is null when there are none. A character the caller can't see, or whose species the caller doesn't see on its sheet, is neither listed nor counted.

#### `GET /projects/:projectSlug/entities/:slug/species-characters` - Built

The same list, 50 characters from `?offset=` (0 by default). `characters` is empty past the end.

#### `PATCH /projects/:projectSlug/entities/:slug` - Built

Update an entity. Same body shape as create, all fields optional. A player may update only their assigned characters, and only the fields listed in [What players see](#what-players-see), and can send [`shownTexts`](#secret-sections) with them. `names` and `statuses` each replace their whole list; `[]` removes every entry, and leaving the field out keeps them. `namesPatch` and `statusesPatch` change single entries instead: each takes `{ add?, update?, remove? }`, where `add` holds new entries, `update` holds entries with the `id` of an existing one and only the fields to change (`start` or `end` set to `null` opens that end of a name's period), and `remove` holds ids. Entries not mentioned stay as they are, with their stored period or event kept without re-checking, and new ones go after them; a name must still differ from every other name on the list. A field sent as `null` in `update` is rejected, except a name's `start` and `end`. A patch id the entity doesn't have, an id on an added entry, and sending a patch together with its full list are rejected with 400.

An author's update without relabels names its history entry in the `Loreum-History-Entry` header.

#### Relabels with a gender change

A character's `gender` falls into one of three groups: male, female, or neutral (no gender, or any other text). When an update moves a character to another group, it can also change the gendered labels on the character's side of its relationships, such as "Son of" to "Daughter of", saved with the gender as one history entry that one undo reverses. The workspace lists the labels and the author confirms which ones change.

| Field                | Type           | Notes                                                                                |
| -------------------- | -------------- | ------------------------------------------------------------------------------------ |
| `relabels`           | object[]       | Up to 100 `{ relationshipId, side, from, to }`; omitted or null means none           |
| `relabelsFromGender` | string or null | The stored gender the list was built from, null for none; ignored without `relabels` |

`side` is `source` or `target`, the side of the relationship the character is on. `from` is the label as the author saw it, and `to` is the new label, 1 to 100 characters. The whole update, gender included, is refused and nothing is saved when:

- `relabels` is sent without a `character.gender` that moves to another group (400).
- A `from` isn't a word for the old gender in the label table, or a side is listed twice (400).
- `relabelsFromGender` is sent and the stored gender differs, because the gender was changed elsewhere after the list was loaded (409).
- A relationship was deleted, no longer has the character on that side, or its label there is no longer `from` (409).

The messages say what changed and to reload the list. An empty `relabels` list is a plain update.

#### Other names

An entity keeps its main `name` and has an ordered list of other names: aliases, titles, or former names. Entity responses include `names`:

```json
{
  "id": "cm...",
  "name": "Darth Vader",
  "secret": false,
  "start": {
    "eventId": "cm...",
    "eventName": "Fall of the Jedi",
    "eventDate": "0019-05-01",
    "date": null,
    "dateValue": null
  },
  "end": {
    "eventId": null,
    "eventName": null,
    "eventDate": null,
    "date": "0023-12-31",
    "dateValue": null
  }
}
```

Requests send `{ name, secret?, start?, end? }` per name, at most 50. Each end is `{ eventId }` or a date in the world's calendar: `{ date: "YYYY-MM-DD" }` in a standard-calendar world, or `{ dateValue }` (with an optional `date` label; the API writes one from the label prefix and suffix otherwise) in a custom-calendar world. Either kind of world also takes `{ dateWritten }`, a [written date](#written-dates). `null` or a missing end leaves the period open on that side, and a name with neither end has no period. An event end uses the event's start for `start` and its end for `end`; `eventDate` is the date shown for it.

Rules, each rejected with 400 and a message naming the name:

- A name is 1 to 100 characters after trimming, with no `[[`, `]]`, `|`, or line break.
- Within one entity, names differ from each other and from the main name, ignoring case and repeated spaces. Renaming the main name to one of its other names is refused unless the same request sends `names` without it.
- A period's end is an event of the same world or a date that fits the world's calendar, not both, and a period can't end before it starts.
- Names may repeat across entities, including another entity's main name.

Other names count everywhere a name is looked up: `q` on the entity list, `GET /projects/:slug/search` (an entity result has `matchedName` when the query matched an other name and not the main name), and `[[...]]` references. `[[Darth Vader]]` resolves to the entity that has Darth Vader as a name. A name that two records share, as a main name or an other name, resolves as `ambiguous` with both candidates; a type prefix or a unique name settles it. Changing or removing an other name does not rewrite references that use it; they show up as unresolved.

A name that ends in a parenthesis can also be referenced by the words inside it: `[[Order 66]]` resolves to the event "The Jedi Purge (Order 66)" when no record is named "Order 66" exactly, and an exact name always wins. So creating a record named exactly "Order 66" later takes over the `[[Order 66]]` links that found "The Jedi Purge (Order 66)" until then. Backlinks include these references; renaming the record rewrites only references that use its whole name.

For a reference that resolves to nothing, `GET /projects/:slug/references/resolve`, `GET /projects/:slug/references/unresolved`, and the `references` report of MCP write tools list records with a similar name (`suggestions`, or `didYouMean` in MCP): names that contain the written name, or whole-word names the written name contains, at most five per reference, closest in length first, limited by a type prefix. Only the first 20 distinct written names of 3 to 200 characters in a request get suggestions. The public wiki's resolve endpoint gives none.

Secret names (`secret: true`) work the same way for the owner and Authors/GMs, their API keys, and MCP. Players and the public wiki never get them: they are left out of entity articles, the search index, reference resolution and backlinks, and timeline display names.

Requests may send a name's `id` (from the entity's `names`) to update that name in place and keep its id, even when it is renamed. A name sent without an `id` updates the stored name with the same text, ignoring case and spacing; an `id` the entity doesn't have is ignored.

When an event that bounds a period is deleted, the period keeps the event's date as a date end. Undoing the delete links the event again, unless the author has since moved that end to another date, opened it, or linked it to an event; sending the same date back (in any form that names the same day or value), also with a new name, keeps it linkable. Changes to other names are recorded in the entity's history and undo with it.

#### Names without a link

Only authors reach these routes; a player gets `403`. A request that reads every text of the world is limited to 20 a minute, and one that names its records to 60. One such request of a person, and of a world, runs at a time; others wait, and get `503` when too many do.

| Method | Path                                             | Description                                                                                                                                                                                                                                          |
| ------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/projects/:slug/references/unlinked`            | Records whose names are written without a link, most places first, names several records share, and the names authors said no to                                                                                                                     |
| GET    | `/projects/:slug/references/unlinked/places`     | The first 100 places for `targetModel` and `targetId` (one record's names), for `source=LoreArticle:<id>` (the names in that record's texts; up to 20), or for both; `name` keeps one name, and `dismissed=true` lists the places authors said no to |
| POST   | `/projects/:slug/references/unlinked/link`       | Links places and answers `{ linked, gone, remaining, left, changed, historyEntryId, places }`; `all` links up to 20 records, and `left` names the next ones                                                                                          |
| PUT    | `/projects/:slug/references/unlinked/dismissals` | `{ targets, place, dismissed }` says no to a place, `{ targets, name, dismissed }` to a name everywhere; `dismissed: false` takes it back; answers `{ places }`                                                                                      |

`link` takes `{ places: [{ id, target: { model, id } }], warningsSeen }`, at most 100 places in at most 20 records, or `{ all: { target, sources, sharedName, firstInEachText } }`. `all` links the sure places without a warning. It changes at most 20 records a request. `remaining` counts the places left, and `left` names the first 1,000 records they are in, for the next requests' `sources`. Every link of a request is in one operation of the history, so undoing `historyEntryId` takes them all back. `gone` counts chosen places whose sentence changed since they were read; they are left as they are. `changed` names the records whose texts changed.

A client that shows a list from `unlinked/places` can send it along with a change, as `shown`: `{ target, sharedName, name, dismissed }`, the same as the list was asked for with. For `dismissals`, `shown` also needs `sources`, the up to 20 records to answer for; `link` answers for the `changed` records. `places` in the answer is then what `GET unlinked/places` with those records as `source` would answer, so the list needs no other search. It is `null` without `shown`, and when the change was saved but the places couldn't be read.

`refused` in the answer for the whole world lists every name that authors said no to: `{ target, name, never, places }`. `never` is true when the name isn't suggested anywhere, and such a name is listed even when no text has it (`places` is 0). Otherwise `places` counts the refused places. A refusal of a name that its record no longer has, or of a sentence that has changed, applies to nothing and isn't listed.

Saying no to a place covers every place of the text that reads the same; the place's `alike` counts them. A name that many records share has the first 50 as `candidates`, the record that was asked about always among them, and `moreCandidates` counts the others. A dismissal takes up to 50 `targets`, so it can cover all that a place offers.

A place has a `warning` for a record when readers may be able to read the text and the record, or the name the link uses, is hidden from them. Linking such a place without `warningsSeen: true` gets `409`. A candidate without a `link` says why in `noLink`: `shared`, `brackets`, or `hidden` (a link would say whose secret name the words are).

#### Status changes

An entity of any type has a list of status changes. Each status takes effect at a timeline event and holds until the entity's next change. Entity responses include `statuses`, ordered by their event's start date in the world's calendar, with changes at the same date in the order they were sent:

```json
{
  "id": "cm...",
  "status": "Deceased",
  "secret": false,
  "eventId": "cm...",
  "eventName": "Battle of Endor",
  "eventDate": "4 ABY",
  "needsEvent": false
}
```

`eventDate` is the event's start date as the world writes dates: an ISO date in a standard-calendar world, or a label made from the value and the world's current prefix and suffix in a custom-calendar world. Moving an event moves its status changes with it.

Requests send `{ status, eventId, secret?, id? }` per change, at most 100. A change sent with the `id` of one of the entity's changes updates that change and keeps its id; one sent without an `id` updates the stored change with the same status at the same event, if there is one. Rules, each rejected with 400 and a message naming the status:

- A status is 1 to 60 characters after trimming, with repeated spaces collapsed. It is free text. A status that matches one the world already uses, or one of the defaults (Alive, Deceased, Missing, Imprisoned, Founded, and Dissolved), ignoring case and repeated spaces, is stored with that spelling.
- `eventId` is an event of the same world with a date on its timeline. There are no free dates.
- One entity can't take the same status twice at the same event.

When an event with status changes is deleted, each change keeps the event's date as `eventDate`, gets `eventId: null`, `eventName: null`, and `needsEvent: true`, and stays in place. To keep such a change in an update, send it as `{ id, status, secret? }` without `eventId`; to fix it, send it with a new `eventId`. A change sent by `id` without `eventId` always stays where it is, at its event or its kept date. An `id` that no longer exists is rejected unless the change has an `eventId`. Undoing the delete links the event again, also after the entity was saved in between. Changes to the status list are recorded in the entity's history and undo with it.

Secret changes (`secret: true`) are returned to the owner and Authors/GMs, their API keys, and MCP. Players and the public wiki never get them.

`GET /projects/:projectSlug/status-labels` returns the labels to suggest: the world's own labels alphabetically, then the defaults it hasn't used.

The `status` field of `character` and `organization` is deprecated. It is still stored, returned, and accepted here and over MCP, so existing callers keep working, but the public wiki no longer shows it and the web app no longer writes it. It will be removed in a later release; send `statuses` instead.

#### Entity addresses

Renaming an entity can change its slug. Reads by slug accept these addresses, and the first match wins:

1. The slug an entity has now.
2. A slug an entity had before a rename. Each old slug leads to the entity that gave it up most recently; undoing a rename that took over another entity's old slug gives it back to that entity. History starts with release 0.5.2; renames before it left no record.
3. An other name's address, when exactly one entity in the world has an other name with that address. A shared other name matches nothing.

An other name's address is its slug form, with a counter (`old-ben-1`, `old-ben-2`) when another entity already has that address as its slug or an old slug. A name keeps its address when its entity is saved again with the same name, and a new or renamed entity skips the addresses of other entities' public other names, so a name's address doesn't move.

Otherwise the read returns 404. Deleting an entity removes its old slugs, and undoing the delete puts back those that no other entity has taken since. `GET /projects/:projectSlug/entities/:slug`, `GET /worlds/:slug/entities/:entitySlug`, and MCP `get_entity` use these rules, and their responses carry the current `slug`; the web app redirects to it with a temporary redirect, because an address can later lead elsewhere. Writes (`PATCH`, `DELETE`, members, gallery) take the current slug only; for another address of an entity they return 404 with a message naming the current slug.

The public wiki leaves secret names out of step 3. It does not follow an old slug while the name the entity had with that slug is one of its secret other names (ignoring case and spacing), or while the old slug is the slug form of a secret other name. An old slug whose name is not kept as an other name, or is kept as a public one, still leads to the entity. Old slugs recorded before release 0.7.1 take their name from the entity's history where it still shows it.

#### `DELETE /projects/:projectSlug/entities/:slug` - Built

**Response:** 204 No Content

#### `POST /projects/:projectSlug/entities/:slug/members` - Built

Make a character a member of the organization `:slug`. This creates a membership [relationship](#relationships) from the character to the organization: its `label` is the role as typed, or "Member of" without one, and its `targetLabel` is "Has member".

| Field           | Type           | Required | Notes                                            |
| --------------- | -------------- | -------- | ------------------------------------------------ |
| `characterSlug` | string         | yes      |                                                  |
| `role`          | string         | no       | Up to 100 characters after trimming              |
| `start`         | object or null | no       | Where the membership starts, as on relationships |
| `end`           | object or null | no       | Where it ends                                    |

**Response:** 201, the membership relationship. A character can have several memberships in one organization, as long as their periods don't overlap; an overlapping one is refused with 409 (see [Relationship rules](#relationship-rules)).

#### `DELETE /projects/:projectSlug/entities/:slug/members/:characterSlug` - Built

Delete the character's membership in the organization `:slug`. Both entities stay. When the pair has more than one membership, the request is refused with 400 and a message listing their relationship ids; delete one with `DELETE /projects/:projectSlug/relationships/:id` instead.

**Response:** 204 No Content

---

### Images and galleries

#### `POST /projects/:projectSlug/images` - Built

Upload an image as multipart field `file`. PNG, JPEG, WebP, GIF, or SVG, at most 8 MB. The type is detected from the file's bytes; the declared content type is ignored.

An SVG is stored and served as a PNG picture 2048 pixels on its longer side, so script in it never runs. It must be UTF-8 with no document type, and may link only to its own elements (`#id`) and to embedded PNG, JPEG, GIF, or WebP data; other links, `@import`, `<marker>`, `<feImage>`, `<feMorphology>`, `<feConvolveMatrix>`, `<feTurbulence>`, `href` on elements other than `<use>`, `<textPath>`, gradients, and `<image>`, CSS transform properties (the `transform` attribute is fine), a root `preserveAspectRatio` other than the default, blurs wider than 100 rendered pixels or in a document that enlarges content, and SVGs too complex to render get 415. These checks catch obvious abuse early; the time limit on rendering is the bound. Rendering runs in a separate process with a 10-second limit, two at a time per API process, with up to six more waiting; past that, or after 20 seconds of waiting, the upload gets `503` with `Retry-After`, as it does if the renderer fails.

Metadata in the file, such as where a photo was taken and the camera's details, is removed before it is stored, so `byteSize` can be smaller than the upload. The picture keeps its orientation and color profile.

**Response:** 201, `{ id, url, width, height, contentType, byteSize }`. Markdown refers to the image as `![caption](image:<id>)`.

**Errors:** 400 no file, 413 over 8 MB, 415 not an accepted image, 404 no such project or no role in it. Players can upload, for their characters' galleries; the storage counts against the world owner's plan.

#### Image storage quota

Every image in a project counts against the storage of the project's owner, including images waiting for the sweep. An upload that would pass the limit is refused with 413 before anything is written to storage, and the message states the usage, the limit, and how to get more. The check, the storage write, and the row insert run in one transaction holding a per-account lock, so concurrent uploads cannot pass the limit together.

| Plan | Storage        | Add-on blocks |
| ---- | -------------- | ------------- |
| Free | 250 MB         | Not available |
| Pro  | 10 GB          | 10 GB each    |
| Team | 25 GB per seat | 10 GB each    |

The limits are `maxImageStorageBytes` and `addonBlockBytes` in `PLAN_LIMITS` (`apps/api/src/billing/entitlements.service.ts`). Add-on storage (`Subscription.addonStorageBytes`) counts on paid plans only. Unlike other limits, storage is enforced while `BILLING_ENABLED` is false: every account then gets the Free allowance. An admin can set a larger limit for an account (`User.imageStorageOverrideBytes`), which applies where the plan, its seats, and its add-ons give less:

```sh
pnpm --filter api admin:storage <email> 5GB     # set
pnpm --filter api admin:storage <email> clear   # back to the plan
```

`GET /billing/me` includes `imageStorage: { usedBytes, limitBytes, source }`, where `source` is `"plan"` or `"override"`.

#### `GET /images/:imageId` - Built

The image's bytes, streamed from private storage. An image of a `PUBLIC` or `UNLISTED` project that a record the public may see uses (as a gallery or profile picture, a map's picture, or an `image:<id>` mention in text) needs no auth and is served with `Cache-Control: public, max-age=300, s-maxage=86400, must-revalidate`; a shared cache such as Cloudflare's may keep them for a day, and the API purges an image from Cloudflare's cache when it stops being public, including when a change makes the only records that use it secret. Any other image of a world needs the session of someone with a role in it, or an API key of the world whose creator still has one: the owner and Authors/GMs open every image, and a player only an image that a record they may see uses. While an author [views the world as a player](#viewing-as-a-player), the preview cookie makes this route answer as that player. These are served with `Cache-Control: private, max-age=300, must-revalidate` and `Vary: Cookie, Authorization`. Any refusal is a 404. The ETag is made from the image id, and `If-None-Match` is answered with 304 only after access is checked, so revalidating an image whose project has become private gets a 404.

An image has one address, exactly as `url` gives it. Another spelling of the path, such as one with escaped characters or a trailing slash, gets 400 with `Cache-Control: no-store`.

An image's bytes never change, but its project can go from public to private, so caches keep images for five minutes and then revalidate rather than keeping them as immutable. The cost is one small conditional request per image every five minutes; the limit is that a copy a browser or CDN already holds can be shown for up to five minutes after the project goes private. Responses carry `Cross-Origin-Resource-Policy: cross-origin` so the web app can display them.

The API streams images rather than redirecting to presigned R2 URLs: that keeps the bucket and its address private, and presigned URLs expire while the public wiki caches rendered HTML.

#### Entity gallery: `/projects/:projectSlug/entities/:slug/images` - Built

Every route answers with the whole gallery in display order: `[{ imageId, url, label, caption, position, isProfile, crop, width, height, contentType, byteSize }]`. Changes are recorded in the project history as updates of the entity and can be undone.

`crop` is `{ x, y }`: which part of the image a cropping frame (a square avatar, the 3:4 gallery frame) keeps in view, as CSS `object-position` percentages from 0 to 100. `x` 0 shows the left edge and 100 the right edge, `y` 0 the top edge and 100 the bottom edge, and 50 centers. New entries are centered. Values are stored to a tenth of a percent.

| Route              | Body                                               | Effect                                                                                                                                   |
| ------------------ | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`            |                                                    | List the gallery                                                                                                                         |
| `POST /`           | `{ imageId, label?, caption?, isProfile?, crop? }` | Add an image uploaded to the same project at the end. It becomes the profile image when the entity has none, unless `isProfile` is false |
| `PUT /order`       | `{ imageIds }`                                     | Reorder; the list must name every image once                                                                                             |
| `PATCH /:imageId`  | `{ label?, caption?, isProfile?, crop? }`          | Relabel, recaption, reposition, or set (`true`) or clear (`false`) the profile image                                                     |
| `DELETE /:imageId` |                                                    | Remove from the gallery. If it was the profile image, the first remaining image becomes it. The file is kept for undo                    |

`GET /projects/:projectSlug/entities/:slug` includes the same `gallery` array. The public wiki's entity article includes `gallery` with `imageId`, `url`, `label`, `caption`, `isProfile`, `crop`, `width`, and `height`.

Wherever a response includes an entity's `imageUrl` (entity lists and records, relationship ends, reference targets, wiki search entries), it also includes `imageCrop`: the profile image's `crop`, or null when the entity shows an external URL or no image.

---

### Imports

**Prefix:** `/me/imports`

Signed-in sessions only. Every route is a 404 unless members and secret sections are turned on. An import belongs to the person who uploaded it, and is a 404 to everyone else. The world it goes to needs that person as its owner or an author, which is checked at the upload, in the review, and while saving. The types are in `packages/types/src/imports`.

| Route                         | Effect                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /`                      | Upload `files` (`multipart/form-data`, at most 200 files and 50 MB together) with either `projectSlug` or `worldName`. A job reads them: `state` is `READING`, then `READY` or `FAILED`                                                                                                                                                                                                                              |
| `GET /`                       | Your imports, newest first, without their reviews                                                                                                                                                                                                                                                                                                                                                                    |
| `GET /template`               | A blank spreadsheet to fill in and import (`.xlsx`): instructions, and a sheet for each built-in type. `?projectSlug=` adds the types and custom fields of that world, and is refused where an upload into it would be                                                                                                                                                                                               |
| `GET /:importId`              | The import. While `READY`, `review` has every record, the counts, the warnings, why it can't be saved now (`refusal`), what saving does to the world's history (`history`), who can read the world (`audience`), and how many of the records to save won't be hidden from them (`open`). `result` has what was saved and the history entries. While `SAVING` or `UNDOING`, `progress.secondsLeft` estimates the rest |
| `GET /:importId/records/:key` | What one record will hold                                                                                                                                                                                                                                                                                                                                                                                            |
| `PUT /:importId/choices`      | Replace the choices: kinds, column uses, names, `skip`, `update`, or `another` for a clash, what is secret, and `allSecret` to hide every record. Another way to read the columns sends the import back to `READING`; when that fails, the earlier choices are back. 409 if that needs the files while another import of yours is `READING`                                                                          |
| `POST /:importId/save`        | Save what the review shows. `state` is `SAVING`, then `DONE`, or `READY` with `error` when saving stopped. 202, or 409 while another import of yours is being saved or undone                                                                                                                                                                                                                                        |
| `POST /:importId/undo`        | Take a `DONE` import back, its newest part first. `state` is `UNDOING`, with `progress` in parts, then `DONE` again, with `error` when it stopped partway. 202, or 409 while another import of yours is being saved or undone, or when nothing can be undone                                                                                                                                                         |
| `DELETE /:importId`           | Cancel, and delete the files. Records that were saved stay in the world. 409 while it is being saved or undone                                                                                                                                                                                                                                                                                                       |

A person can have three unfinished imports; a fourth upload is a 409, and so is an upload while another import of theirs is `READING`. An unfinished one is deleted after 7 days. A save that makes no progress for ten minutes goes back to `READY`, and an undo to `DONE`.

`undo` of a part in `result` is `possible`, `done`, `expired` when the history no longer holds it, or `beyond` when undoing the newer parts first pushes it out of the history.

---

### Entity Types (Custom Item Types)

**Prefix:** `/projects/:projectSlug/entity-types`

#### `POST /projects/:projectSlug/entity-types` - Built

Create a custom entity type (e.g. "Weapons", "Spells").

| Field             | Type    | Required | Notes                                                                                               |
| ----------------- | ------- | -------- | --------------------------------------------------------------------------------------------------- |
| `name`            | string  | yes      | 1-50 chars                                                                                          |
| `icon`            | string  | no       | Lucide icon name, e.g. `rocket`; names outside the web app's icon set show a box                    |
| `color`           | string  | no       | Hex color code                                                                                      |
| `fieldSchema`     | array   | no       | Field definitions (see below)                                                                       |
| `showSheetOnWiki` | boolean | no       | See [The sheet on the public wiki](#the-sheet-on-the-public-wiki)                                   |
| `actsAsCharacter` | boolean | no       | Its records are characters, such as droids; see [quests](#quests-and-conversations). Off by default |

**Field definition shape:**

```json
{
  "key": "shield_strength",
  "label": "Shields",
  "type": "number",
  "required": false,
  "description": "Deflector output",
  "unit": "MJ",
  "min": 0,
  "max": 100,
  "step": 5,
  "section": "Defense"
}
```

Field types: `text`, `textarea`, `number`, `boolean`, `select`, `multi_select`, `date`, `url`, `entity_ref`, `dice`, `pool`, `table`, and `calculated`. Each option below applies only to the types named, and is refused with 400 on any other.

- `options` is required for `select` and `multi_select`.
- `unit` (1 to 24 characters) applies to `number` and `calculated` fields. `min`, `max`, and `step` apply to `number` fields only, and `min` may not exceed `max`. Values outside `min` and `max` are rejected; `step` is an input hint and values are not rounded to it.
- `format` applies to `number` and `calculated` fields: `plain` (the default), `signed` (shown with its sign, `+3`, `−1`), `percent` (stored as a fraction, `0.253`, and shown as `25.3%`), or `target` (a roll to beat, stored as `3` and shown as `3+`).
- `decimals` (0 to 6) applies to `number`, `calculated`, and `pool` fields. It sets the digits shown after the point; stored values are not rounded.
- `display` applies to `number` and `calculated` fields on the sheet: `cell` (the default) or `box`, a large score box. `boxNote` names a `calculated` field of the same kind shown inside the box, such as `strength_modifier` under Strength; it needs `display: "box"`, and the named field is not shown again as its own cell.
- `poolStyle` applies to `pool` fields: `bar` (the default), `pips` (tick boxes, for a maximum of 30 at most), or `count` (`31 / 45`). `maxFormula` makes the pool's maximum a [formula](#formulas); values then store only `current`.
- `formula` is required on `calculated` fields: see [Formulas](#formulas). A calculated field stores nothing; the API works its value out on every read.
- `columns` is required on `table` fields: 1 to 20 columns, each `{ key, label, type, options?, entityTypeId?, unit?, format?, decimals?, min?, max?, formula? }`. A column's `type` is `text`, `number`, `dice`, `select`, `multi_select`, `boolean`, `entity_ref`, or `calculated`, and its options follow the field rules for that type. Column keys follow the key format below, are unique in the table, and differ from every field key of the type. An `entity_ref` column links each row to a record; with `entityTypeId`, cells must link to records of that type, and formulas can read their fields, except those of a quest, which has none. A `calculated` column's `formula` reads the columns of its own row by key, and the record's fields.
- `abilityModifier` and `signed`, the display options of 0.12, are refused with 400 and a message naming their replacements: `display: "box"` with a `boxNote` naming a calculated modifier such as `floor((strength - 10) / 2)`, and `format: "signed"`.
- `section` groups fields under a heading such as "Offense". Sections are shown in the order their first field appears, after fields without one.
- `placement` is `summary` (the default when absent) or `sheet`. Summary fields are shown beside the article, in the workspace rail and the wiki infobox. Sheet fields are shown in the main column as a sheet, grouped by section. Tables are always on the sheet.
- `entityTypeId` (for `entity_ref`) narrows the web picker to a built-in type (`CHARACTER`, `LOCATION`, `ORGANIZATION`), quests (`QUEST`), or a custom type, by the type's id or current slug, and is stored as the id, so renaming the type keeps it. A new target must be a type in the project; a stored target whose type was deleted is kept, and the picker then offers any entity. A new `QUEST` target is refused with 400 in a story world and while `QUESTS_ENABLED` is off. The older `entityTypeSlug` (`characters`, `locations`, `organizations`, or a custom type slug) is still accepted and converted to `entityTypeId` on save; stored slugs were converted by migration `20261202000000_entity_ref_target_ids`.
- New keys must be lowercase letters, digits, and single underscores. Keys already stored keep their spelling.

Field values are stored as typed JSON keyed by field key: numbers as JSON numbers (a `percent` field as a fraction), booleans as `true`/`false`, `multi_select` as a list of options, `entity_ref` as the referenced entity's id (a write may give the entity's current slug instead, which is stored as its id; a field with the target `QUEST` takes and stores a quest in the same way, and reads as null to a reader the quest is hidden from), `dice` as a dice expression such as `2d6+1`, `D6`, or `3`, a `pool` as `{ "current": 31, "max": 45 }`, a `table` as a list of rows, and the rest as strings. A value for a `calculated` field or column is refused. `item.fields` on `POST`/`PATCH /entities`, and `character.customFields` and the like, are checked against the type's fields: on update only the keys sent change, `null` removes a key, and values stored before typed storage (for example `"240"` in a number field) stay as they are until replaced.

- **Pools.** A write merges over the stored pool, so `{ "current": 20 }` changes only the current value. `current` must be between 0 and the maximum. A pool with a `maxFormula` takes only `current`, checked against the maximum the formula gives.
- **Tables.** A list of rows replaces the table: `[{ "cells": { "hardpoint": "Nose", "weapon": "mass-driver-s3" } }]`, with each cell keyed by column key and checked like a field of the column's type (a link cell takes an entity's slug or id, of the column's type). A table holds at most 200 rows, and a text cell at most 1,000 characters. Rows keep their `id`, and a row sent without one gets a new id. To change some rows without sending the rest, send row changes instead: `{ "add": [{ "cells": { ... } }], "update": [{ "id": "r8k2x0qa", "cells": { "range": 30 } }], "remove": ["r9x1b7c2"] }`, where updated cells merge by column key and `null` clears a cell. An `id` the table doesn't have is refused with 400. The history names the rows a change added, removed, changed, or moved.

#### Formulas

A formula is an expression of at most 500 characters over the field keys of the same type: numbers, `"text"` in double quotes, `+ - * / ( )`, the comparisons `= != < <= > >=`, and the functions `floor`, `ceil`, `round(x, digits)`, `min`, `max`, `abs`, `if(condition, then, else)`, `and`, `or`, `not`, `has(multi_select, "Option")`, `ifempty(x, fallback)`, and `expected(dice)`, the average roll (`2d6+1` is 8).

- A pool reads as its current value, and `pool.max` as its maximum. A percentage reads as its fraction.
- A table column is read with `sum`, `count`, `average`, `min`, or `max`, such as `sum(attacks.dps)`.
- `link.field` reads a field of the record an `entity_ref` field or link column points at, such as `weapon.dps`, when the link has an `entityTypeId`. Formulas reach one link away. A link to a missing or hidden record reads as empty.
- Arithmetic with an empty value is empty. A formula reads fields of its own kind or of no kind.

Examples: `floor((strength - 10) / 2)` for an ability modifier, `damage * hits / cooldown` for damage per second, and `sum(hardpoints.dps)` for a ship's total. A schema whose formula names a field that doesn't exist, has a syntax error, or uses itself through other formulas is refused with 400, and so is removing a field that another type's formula reads through a link. A value that can't be worked out, such as a division by zero, is not an error to the write; it reads as empty, with the reason in `calculated` (see [`GET .../entities/:slug`](#get-projectsprojectslugentitiesslug---built)).

#### The sheet on the public wiki

Every type has `showSheetOnWiki`, true by default. While it is false, the public wiki shows only the type's summary fields that hold a value of their own: sheet fields, tables, and calculated fields are left out, and a formula on another record that reads this type through a link sees only those summary fields. The owner and Authors/GMs always see the whole sheet, and so does a player on their own characters. Players follow the same switch on every other record, except characters in a game, where `playersSeePartySheets` and `playersSeeNpcSheets` decide (see [the project settings](#patch-projectsslug---built)). A custom type takes it on `POST` and `PATCH /entity-types`; a built-in type takes it on `PUT /projects/:projectSlug/entity-schemas/:entityType`, and `GET /projects/:projectSlug/entity-schemas/:entityType/wiki` returns `{ showSheetOnWiki }`, and `PUT` on the same address with that body changes the switch alone.

#### `GET /projects/:projectSlug/entity-types` - Built

List all entity types for a project.

#### `GET /projects/:projectSlug/entity-types/:slug` - Built

#### `PATCH /projects/:projectSlug/entity-types/:slug` - Built

#### `DELETE /projects/:projectSlug/entity-types/:slug` - Built

**Response:** 204 No Content

### Ready-made types

**Prefix:** `/projects/:projectSlug/ready-made-types`

Loreum has six types ready to add to any world: `species`, `culture`, `language`, `magic_system`, `spell`, and `technology`. Once added, each is an ordinary custom type, and its `readyMade` field still names it after a rename. A world has at most one of each.

#### `GET /projects/:projectSlug/ready-made-types` - Built

For the owner and Authors/GMs. `types` has each type's `key`, `name`, `description`, `icon`, `color`, and the labels of its `fields`. `added` is the world's type that already is this one, and `uses` is a type of the world's own, such as "Spells", that adding this one would use. `speciesAsText` counts the characters whose species is text and gives up to 20 of the `names`. `skipped` counts the characters whose text can't name a record: over 100 characters, with `[[`, `]]`, or `|`, or on a character whose kind doesn't have the species field.

#### `POST /projects/:projectSlug/ready-made-types` - Built

| Field         | Type     | Required | Notes                                                                                    |
| ------------- | -------- | -------- | ---------------------------------------------------------------------------------------- |
| `types`       | string[] | yes      | The keys to add. One that the world has is left as it is                                 |
| `linkSpecies` | boolean  | no       | Makes a species record from each species written as text, and links the characters to it |

Adding `species` or `culture` also gives characters a link field with that key. A link between two ready-made types is added once the world has both. `linkSpecies` needs the world to have `species`, and links up to 200 characters in one request. A species that the public wiki shows on no character becomes a secret record.

**Response:** 201 with `types` (`key`, `id`, `name`, and `slug` of each one asked for), `linkedCharacters`, `remainingCharacters` (left for another request), `skippedCharacters` (see `skipped` above), and `historyEntryId`, whose undo reverses the whole request. The undo is refused with 409 when it would delete a species that other characters were linked to later, or remove the species field while a character uses it.

#### A character's species

While a character's `species` custom field links to a record, `character.species` in every response is that record's name, or null for a reader who can't see the record. Writing other text to it is refused with 400, and writing an empty text clears the link. The `species` field can't be removed or changed to another type while a character links to a species with it (400). Without the link, `character.species` is the text you write.

### Kinds

Characters, locations, and organizations can be grouped into kinds the world defines, such as Droid or Clone for characters and Superweapon for locations. An entity has at most one kind (`kind`, `null` for none), and keeps every built-in feature of its type. A custom field with a `kind` applies only to entities of that kind; a field without one applies to every entity of the type.

- `GET /projects/:projectSlug/entity-schemas/:entityType/kinds` returns the kinds in order.
- `PUT /projects/:projectSlug/entity-schemas/:entityType/kinds` with `{ "kinds": [...] }` replaces them: at most 50, each 1 to 60 characters, no two the same ignoring case, and not `none`, which the list filter uses. A kind that entities or fields still use can't be removed (400, naming them).
- `PUT /projects/:projectSlug/entity-schemas/:entityType` also takes `kinds`, saving kinds and fields as one change with one history entry; the result is checked as a whole, and nothing is saved when it fails.
- Undoing a kinds change is refused (409, naming them) while entities have a kind the undo would remove.
- A field's `kind` in `PUT /projects/:projectSlug/entity-schemas/:entityType` must be one of the type's kinds.
- An entity's `kind` must be one of its type's kinds (matched ignoring case, stored as the kind is spelled); items are refused, since they have custom types.
- Writing a custom field of another kind is refused. Values kept from an earlier kind stay stored but aren't returned with the entity's fields, in the workspace or on the public wiki, until the entity has that kind again.

MCP: the `entities` tool's `create` and `update` take `kind`, `list_entities` takes `kind`, `get_entity_field_schema` returns `{ kinds, fieldSchema, showSheetOnWiki }`, and the `entity_types` tool's `set_built_in_fields` takes `kinds` and `showSheetOnWiki`.

---

### Relationships

**Prefix:** `/projects/:projectSlug/relationships`

A relationship links a source entity to a target entity. It has a label for each side, read from that side: `label` from the source ("Father of") and `targetLabel` from the target ("Son of"). Both are required on a new relationship. Relationships saved before each side had a label can have a null `targetLabel`. Each relationship has a `kind`, `general` or `membership`, and an optional period. Its `meaning` is `needs` when the source needs the target (a spell that needs another spell), `strong_against` when the source beats the target, and otherwise null. The chart and the [game data export](GAME_DATA_EXPORT.md) read the meaning, and not the labels.

Every route returns relationships in this shape:

```json
{
  "id": "cm...",
  "kind": "general",
  "meaning": null,
  "label": "Father of",
  "targetLabel": "Son of",
  "bidirectional": false,
  "family": null,
  "description": null,
  "start": {
    "eventId": "cm...",
    "eventName": "Birth of Luke",
    "eventDate": "19 BBY",
    "date": null,
    "dateValue": null,
    "needsEvent": false
  },
  "end": null,
  "period": { "start": -19, "end": null },
  "sourceAge": {
    "kind": "character",
    "years": 22,
    "ended": false,
    "endDate": null
  },
  "targetAge": {
    "kind": "character",
    "years": 0,
    "ended": false,
    "endDate": null
  },
  "projectId": "cm...",
  "sourceEntityId": "cm...",
  "targetEntityId": "cm...",
  "metadata": null,
  "createdAt": "2026-12-07T12:00:00.000Z",
  "sourceEntity": {
    "id": "cm...",
    "name": "Anakin Skywalker",
    "slug": "anakin-skywalker",
    "type": "CHARACTER"
  },
  "targetEntity": {
    "id": "cm...",
    "name": "Luke Skywalker",
    "slug": "luke-skywalker",
    "type": "CHARACTER"
  }
}
```

- `start` and `end` have the shape of an [other name's](#other-names) period ends, plus `needsEvent`, which is true when the end's event was deleted and `date` or `dateValue` holds the date it kept. Null means open on that side, and a relationship with neither end holds throughout the story.
- `period` gives each end as a position on the world's timeline: era years in a standard calendar, the world's own values in a custom one. An open end, or one that can't be placed in the calendar, is null.
- `sourceAge` and `targetAge` are each entity's age at the start of the period, or null. An age needs the entity's life start (a status change such as Born or Founded; see [Status changes](#status-changes)) and a start at or after it, and only characters and organizations have one. `kind` is `character` or `organization`, `years` counts whole years, and `ended` is true when the start is after the entity's life end (Died, Dissolved, and similar), in which case `years` stops at that end and `endDate` is its date as the world writes dates. The public wiki counts only non-secret status changes.
- `bidirectional` is deprecated and derived: it is true when both labels match, ignoring case.
- `family` is what the source is to the target in the [family tree](#get-projectsprojectslugfamily-tree---built): `parent`, `adoptive_parent`, `step_parent`, `foster_parent`, `other_parent`, the same five for `child`, `partner`, `sibling`, or `none`, which keeps the relationship out of the tree. Null leaves it to the labels: a built-in pair such as "Father of" and "Son of" has a meaning, and any other pair has none. It only has an effect on a `general` relationship between two characters.

#### `POST /projects/:projectSlug/relationships` - Built

Create a relationship between two entities.

| Field              | Type           | Required | Notes                                                                                            |
| ------------------ | -------------- | -------- | ------------------------------------------------------------------------------------------------ |
| `sourceEntitySlug` | string         | yes      |                                                                                                  |
| `targetEntitySlug` | string         | yes      |                                                                                                  |
| `label`            | string         | yes      | The source side's label, 1-100 chars after trimming, e.g. "Mentor of"                            |
| `targetLabel`      | string         | yes      | The target side's label, 1-100 chars; the label again when it reads the same both ways           |
| `kind`             | enum           | no       | `general` (default) or `membership`                                                              |
| `meaning`          | enum or null   | no       | `needs` or `strong_against`; null (default) for none                                             |
| `family`           | enum or null   | no       | The meaning in the family tree, as above; null or omitted leaves it to the labels                |
| `description`      | string or null | no       |                                                                                                  |
| `metadata`         | object         | no       | Arbitrary JSON                                                                                   |
| `start`            | object or null | no       | `{ eventId }`, `{ date }`, `{ dateValue, date? }`, or `{ dateWritten }`; null or omitted is open |
| `end`              | object or null | no       | Same as `start`                                                                                  |
| `bidirectional`    | boolean        | no       | Deprecated; see below                                                                            |
| `secret`           | boolean        | no       | See [Secret records](#secret-records)                                                            |
| `knowledge`        | object         | no       | See [Who knows what](#who-knows-what)                                                            |

**Response:** 201, the relationship. The `Loreum-History-Entry` header names the history entry, which `POST /projects/:slug/history/:id/undo` reverts.

#### `GET /projects/:projectSlug/relationships` - Built

| Query Param | Type   | Notes                                                                |
| ----------- | ------ | -------------------------------------------------------------------- |
| `entity`    | string | Filter by entity slug                                                |
| `meaning`   | enum   | `needs`, `strong_against`, or `any` for every one that has a meaning |

#### `GET /projects/:projectSlug/relationships/:id` - Built

#### `PATCH /projects/:projectSlug/relationships/:id` - Built

Takes the create fields except the entity slugs, all optional. A field left out keeps its value, and `null` for `start` or `end` opens that side. `swapEnds: true` makes the source the target and the target the source, and keeps the labels, the meaning, and everything else.

**Response:** the relationship.

#### `PATCH /projects/:projectSlug/relationships/family` - Built

Set what several relationships mean in the family tree, all or nothing, as one history entry. The body is `{ changes: [{ id, family }] }` with 1 to 100 changes, and `family` takes the values above or null.

**Response:** the relationships, with the `Loreum-History-Entry` header.

#### `DELETE /projects/:projectSlug/relationships/:id` - Built

**Response:** 204 No Content. The delete is recorded in the world's history, and undoing it restores the relationship.

#### `POST /projects/:projectSlug/relationships/new-entity` - Built

Create an entity together with its relationship to an existing one, as one history entry. The body has `entity` (as for a new entity), `otherEntitySlug`, `newEntityIs` (`source` or `target`), and the relationship's `label`, `targetLabel`, and `meaning`. The optional `place` also puts the new card in a [tree](#skill-tree-layouts): `type`, `link`, `forward`, `side`, and `others`, as in `PUT tree/places`.

**Response:** 201, the entity.

#### Skill tree layouts

A tree is named by `type`, a custom type's slug or null for everything that has a meaning, and `link`, null or `{ field, entityId }` for the entries of the type whose link field holds that record. In a query these are `type`, `linkField`, and `linkEntityId`. Every route answers with the layout:

```json
{
  "direction": "down",
  "places": [{ "entityId": "cm...", "forward": 228, "side": -40 }],
  "levels": [{ "id": "cm...", "forward": 186, "level": 10, "name": null }],
  "requirements": [{ "entityId": "cm...", "level": 10, "name": null }]
}
```

`direction` is `down`, `up`, or `across`. A narrowed tree without one has its type's; null means that no author chose one. A tree has the same places whichever way it reads, in whole pixels up to 1,000,000 either way. `forward` grows from what is needed first to what comes later: down, up, or to the right. `side` grows to the right, or downwards in a tree that reads across. A card is 144 by 144. The web app arranges a tree without places. A reader gets only the places of records they can see.

`levels` are the level lines across the tree, each with a `level` from 1 to 1,000,000 or a `name` of up to 60 characters. A card whose middle, `forward` plus 72, is at or past a line needs what the line says; of several, the last level and the last name count. `requirements` lists what records need because of the lines of all the world's trees:

- A record in several trees needs the highest level. Of several names it needs the one furthest forward: a name comes after another when a tree has it further forward, and names that no tree puts in order go by the alphabet.
- A record needs at least what each record it needs does, also when its own card is before the line.
- A level that comes from a record the reader can't see is listed without naming that record. Lines in the tree of a link whose record they can't see don't count for them.

| Route                     | Permission | Body or query                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /tree`               | `read`     | The tree                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PUT /tree/places`        | `author`   | The tree, `moved` (1 to 5000 places), and `others`: where the remaining cards are shown. One of `others` is stored only if it has no place yet, so nothing shifts when a card is moved. The optional `seen` lists every stored place the change was worked out from; the answer is 409 when they have changed. `levels` moves level lines along (`id` and `forward`), and `seenLevels` is like `seen` for them |
| `POST /tree/levels`       | `author`   | The tree, `level` or `name`, `forward`, and `others` as above. The cards have to have places, or get them from `others`. At most 50 lines                                                                                                                                                                                                                                                                      |
| `PATCH /tree/levels/:id`  | `author`   | The tree, and any of `level` or `name`, `forward`, and `others`                                                                                                                                                                                                                                                                                                                                                |
| `DELETE /tree/levels/:id` | `author`   | The tree                                                                                                                                                                                                                                                                                                                                                                                                       |
| `DELETE /tree/places`     | `author`   | The tree. Removes its places, so the web app arranges it again. Refused with 400 in a tree with level lines                                                                                                                                                                                                                                                                                                    |
| `PUT /tree/direction`     | `author`   | The tree and `direction`                                                                                                                                                                                                                                                                                                                                                                                       |

The answer is 400 when the lines of a tree wouldn't rise in the direction it reads, when two would be in one place, or when two would ask for the same.

Each change is one history entry, whose id is in the `Loreum-History-Entry` header.

#### Relationship rules

A write that breaks one of these rules is rejected with 400 and a message, unless noted:

- A label the write changes is trimmed and must be 1 to 100 characters. A label sent exactly as stored is kept, even when it is longer: organization roles copied by the 0.9.0 migration keep their full length until they are changed.
- A new relationship needs both `label` and `targetLabel`, and a write that changes either label must leave both set. A write that leaves both labels as they are, such as a new period or description, is accepted on a relationship whose `targetLabel` is null. A [relabel with a gender change](#relabels-with-a-gender-change) can change the `label` of such a relationship and leave `targetLabel` null, so a gender change never fails on older data.
- `start` and `end` follow the period rules of [other names](#other-names): each is an event of the same world or a date that fits the world's calendar, not both, and the period can't end before it starts. When an event that bounds a period is deleted, the end keeps the event's date and `needsEvent` becomes true, and undoing the delete links the event again.
- A `membership` runs from a character to an organization, and can't have a `meaning`.
- A relationship of an entity with itself can't have a `meaning`.
- Two relationships with the same source and target can't have the same `meaning`. A write that would make a second one, and an undo that would bring one back, are refused with 409.
- Two memberships of the same character and organization can't overlap in time. Ends that touch don't overlap, so a character can leave and rejoin at the same event. An end that can't be placed on the timeline counts as open. A create or update that would overlap another membership, and an undo that would write one back, are refused with 409. Moving an event can still make two memberships overlap, and the workspace flags such pairs.
- A write with `bidirectional: true` and no `targetLabel` sets `targetLabel` to the label, which counts as sending it. `bidirectional: false` is ignored, so it never clears a stored `targetLabel`.

Every write is recorded in the world's history, and undo restores the labels, kind, meaning, and period. The response of a create names its history entry in the `Loreum-History-Entry` header.

#### `GET /projects/:projectSlug/family-tree` - Built

**Response:** `{ people, ties }`, as the viewer may see them.

- `ties` are the relationships with a family meaning: `id`, `sourceEntityId`, `targetEntityId`, `family` (the stored value, or the meaning of the labels), `label`, `targetLabel`, `start`, `end`, and `period`.
- `people` are the characters those ties connect, by name: `id`, `slug`, `name`, `imageUrl`, `imageCrop`, `gender`, `born`, `died`, and `bornAt`, the birth's position on the timeline.
- `unsettledLabels`, for authors only, counts the label pairs between characters that are left out until an author chooses a `family` for them: the author's own labels, and family labels that disagree.
- `secret` is present for authors only. For anyone else the answer is that of a world in which the hidden records don't exist.

#### `GET /projects/:projectSlug/galaxy` - Built

Everything the relationship map shows for a world, read in one snapshot: `{ world, calendar, range, entities, relationships, events, eras }`.

- `world` is `{ name, slug, description }`, and `calendar` holds the world's timeline settings as in the [timeline config](#get-projectsslugtimeline-config---built), with the map's opening range as `mapRange` (`{ start, end }` or null) in place of `mapRangeStart` and `mapRangeEnd`.
- `range` is `{ start, end }`, the smallest span holding the world's timeline bounds, eras, events, periods, lives, and status changes, widened by 1 each way when it is a single point. It is null when nothing can be placed on the timeline.
- `entities` are ordered by name. Each has `id`, `slug`, `name`, `type`, `itemType` (`{ slug, name, color }` for a custom type, else null), `summary`, `imageUrl`, `imageCrop`, `tags`, `otherNames`, `gender`, `pronouns` (null while the world doesn't use pronouns), `life` (`{ start, end, endDate }`), and `statuses` (`{ status, position }` for each status change that can be placed, in timeline order).
- `relationships` are newest first, each with the [relationship](#relationships) fields `id`, `kind`, `meaning`, `label`, `targetLabel`, `bidirectional`, `description`, `start`, `end`, `period`, `sourceAge`, and `targetAge`, plus `sourceEntityId` and `targetEntityId`.
- `events` holds the events that can be placed, in timeline order, each with `id`, `name`, `start`, `end`, `significance`, `eraId`, and `entityIds` (the entities linked to it or with a status change at it).
- `eras` are in their set order, each with `id`, `slug`, `name`, `color`, `start`, and `end`.

Positions are era years in a standard calendar and the world's own values in a custom one. The workspace payload includes secret other names and secret status changes.

---

### Tags

**Prefix:** `/projects/:projectSlug/tags`

#### `POST /projects/:projectSlug/tags` - Built

| Field   | Type   | Required | Validation                     |
| ------- | ------ | -------- | ------------------------------ |
| `name`  | string | yes      | 1-50 chars, unique per project |
| `color` | string | no       | Hex color, such as `#3b82f6`   |

#### `GET /projects/:projectSlug/tags` - Built

#### `GET /projects/:projectSlug/tags/:name` - Built

#### `PATCH /projects/:projectSlug/tags/:name` - Built

#### `DELETE /projects/:projectSlug/tags/:name` - Built

**Response:** 204 No Content

---

### Timeline Events

**Prefix:** `/projects/:projectSlug/timeline`

Create, update, and delete responses carry a `Loreum-History-Entry` header with the id of the history entry the change recorded. `POST /projects/:slug/history/:id/undo` with that id reverts the change, including any growth of the event's era that the change caused. The header is exposed to the web app's origin through CORS.

#### `POST /projects/:projectSlug/timeline` - Built

Create a timeline event.

| Field               | Type     | Required | Notes                                                                       |
| ------------------- | -------- | -------- | --------------------------------------------------------------------------- |
| `name`              | string   | yes      |                                                                             |
| `date`              | string   | yes      | An ISO date, or a label in a custom calendar; not needed with `dateWritten` |
| `sortOrder`         | number   | no       | Breaks date ties; defaults to after all events                              |
| `description`       | string   | no       |                                                                             |
| `dateValue`         | number   | no       | Numeric value for Gantt positioning                                         |
| `endDate`           | string   | no       | End date label (for duration events)                                        |
| `endDateValue`      | number   | no       | End numeric value                                                           |
| `dateWritten`       | string   | no       | See [Written dates](#written-dates)                                         |
| `endDateWritten`    | string   | no       | See [Written dates](#written-dates)                                         |
| `periodStart`       | string   | no       |                                                                             |
| `periodEnd`         | string   | no       |                                                                             |
| `significance`      | enum     | no       | `minor`, `moderate` (default), `major`, `critical`                          |
| `eraSlug`           | string   | no       | Assign to an era                                                            |
| `entitySlugs`       | string[] | no       | Link entities to this event                                                 |
| `locationSlug`      | string   | no       | The location entity where the event is set                                  |
| `travelledFromSlug` | string   | no       | Makes the event a journey that leaves from this location                    |
| `secret`            | boolean  | no       | See [Secret records](#secret-records)                                       |
| `sections`          | object[] | no       | See [Secret sections](#secret-sections)                                     |
| `knowledge`         | object   | no       | See [Who knows what](#who-knows-what)                                       |

#### `GET /projects/:projectSlug/timeline` - Built

| Query Param    | Type   | Notes                        |
| -------------- | ------ | ---------------------------- |
| `entity`       | string | Filter by entity slug        |
| `significance` | string | Filter by significance level |

Events are listed in timeline order: by where each starts (the ISO `date` in a standard calendar, `dateValue` in a custom one, or a span's earlier end), then by `sortOrder` among events that start at the same place. Events without a position on the timeline come last, by `sortOrder`.

Timeline event responses (list, single event, create, update, and an era shift's `events`) include `statusChanges`: the status changes that take effect at the event, as `{ id, status, secret, entity: { id, name, slug, type } }`, ordered by entity name. The entity need not be linked to the event.

Each linked entity in a timeline event response has `entity.displayName`: the entity's other name whose period contains the event's start, or null when the main name applies. Ends are inclusive. When several periods contain the date, the one that started last wins (an open start counts as the earliest), and ties go to the entity's order. Names without a period never become a display name, and an event without a position on the timeline (a standard-calendar date that is not ISO, or a custom-calendar event without `dateValue`) gets null.

A name with a period is the entity's headline name during it: to rename someone at an event ("Darth Vader" from the Fall onward), give the other name a `start` at that event, and to keep a late title ("Emperor Palpatine") from showing earlier, make the earlier name the main name and the title an other name that starts later. Each linked entity also has `entity.age`: its age at the event's start from its birth and death status changes, in the shape of relationship ages, or null when none applies.

Scenes give the same two facts for their cast: in single-scene reads, scene lists, and the `PATCH` response, each `characters[].entity` has `displayName` and `age` at the start of the scene's timeline event, both null for a scene without one. The public wiki's timeline and work pages work them out from non-secret names and status changes only.

#### `GET /projects/:projectSlug/timeline/:id` - Built

#### `PATCH /projects/:projectSlug/timeline/:id` - Built

Same fields as create, all optional. `locationSlug` and `travelledFromSlug` accept `null` to clear.

Responses include `locationId` and `location` (`{ id, name, slug }` or null), and `travelledFromId` and `travelledFrom` in the same shape.

A journey is an event with a travelled-from place: its participants leave from there at its start and arrive at its location at its end. It needs a location other than the travelled-from place and an end date (`endDate` or `endDateValue`); otherwise the write answers 400. Deleting a journey deletes its routes on maps, and undoing the delete restores them.

#### `GET /projects/:projectSlug/timeline/:id/deletion-impact` - Built

What players or the public would start to see if the event were deleted. Authors only, including read-only ones; players get 403.

- A secret event hides the map regions, relationships, other names, and status changes that start, end, or happen at it. They keep its date once it is deleted.
- An event after the [story cutoff](#story-cutoff) hides the lore articles and scenes linked to it, and the plot points linked to it or to those scenes. They have no date once it is deleted.

```json
{
  "mapRegions": [
    {
      "id": "...",
      "name": "The Marches",
      "map": { "name": "Coast", "slug": "coast" },
      "seenBy": "both"
    }
  ],
  "relationships": [
    {
      "id": "...",
      "label": "Sworn to",
      "source": { "name": "Kael", "slug": "kael" },
      "target": { "name": "Vela", "slug": "vela" },
      "seenBy": "both"
    }
  ],
  "names": [
    {
      "id": "...",
      "name": "The Gray Hand",
      "entity": { "name": "Kael", "slug": "kael" },
      "seenBy": "players"
    }
  ],
  "statuses": [
    {
      "id": "...",
      "status": "Exiled",
      "entity": { "name": "Kael", "slug": "kael" },
      "seenBy": "players"
    }
  ],
  "loreArticles": [
    {
      "id": "...",
      "title": "How it ended",
      "slug": "how-it-ended",
      "seenBy": "both"
    }
  ],
  "scenes": [
    {
      "id": "...",
      "title": "The duel",
      "work": { "title": "Book", "slug": "book" },
      "seenBy": "public"
    }
  ],
  "plotPoints": [
    {
      "id": "...",
      "title": "Betrayal",
      "plotline": { "name": "War", "slug": "war" },
      "seenBy": "public"
    }
  ]
}
```

A record is listed when at least one player, or the public unless the world is private, doesn't get it now and would after the delete. `seenBy` says who: `players`, `public`, or `both`. In a world without players, someone who joins as a player stands in for them. Records that stay hidden for another reason are left out, such as a secret relationship, a region on a secret layer, or a status change after the story cutoff.

#### `DELETE /projects/:projectSlug/timeline/:id` - Built

**Response:** 204 No Content

---

### Maps

**Prefix:** `/projects/:projectSlug/maps`

A map is an image uploaded to the world (`POST /projects/:projectSlug/images`) with location entities pinned on it, routes drawn between pins, and regions drawn as areas. Layers group them so readers can show or hide a group. A location can be pinned on several maps, at most once on each. Writes carry a `Loreum-History-Entry` header; pins, routes, regions, and layers are part of their map in the history, so undoing a change to one of them puts the map's previous ones back.

| Method and path                       | Body or result                                                                                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                               | The world's maps by name: `{ id, slug, name, imageId, width, height, location, pinCount, distanceAcross, distanceUnit }`                             |
| `POST /`                              | `{ name, imageId, locationSlug? }`. `imageId` must be an image of this world; `width` and `height` are copied from it                                |
| `GET /:mapSlug`                       | The map's view (below)                                                                                                                               |
| `PATCH /:mapSlug`                     | `{ name?, imageId?, locationSlug?, distanceAcross?, distanceUnit? }`. `locationSlug: null` clears the place the map shows. A rename changes the slug |
| `DELETE /:mapSlug`                    | 204. The pins, routes, regions, and layers go with the map; the locations stay                                                                       |
| `PUT /:mapSlug/pins/:locationSlug`    | `{ x, y, layerId? }`, fractions of the image from its top-left corner (0 to 1). Pins the location or moves its pin; returns the map's pins           |
| `DELETE /:mapSlug/pins/:locationSlug` | Removes the pin and the routes that end there; returns the map's pins                                                                                |
| `POST /:mapSlug/routes`               | `{ fromSlug, toSlug, waypoints, name?, layerId? }`. Draws a route between two pinned locations; returns the map's routes                             |
| `PATCH /:mapSlug/routes/:routeId`     | `{ waypoints?, name?, layerId? }`. Reshapes, renames, or moves a route to a layer; `name: null` or `""` clears the name. Returns the map's routes    |
| `DELETE /:mapSlug/routes/:routeId`    | Removes the route; its pins stay. Returns the map's routes                                                                                           |
| `POST /:mapSlug/journeys`             | Records a journey (below); returns `{ eventId, toSlug, routeId, arrivalEventId }`                                                                    |
| `POST /:mapSlug/layers`               | `{ name, shownAtFirst?, secret? }`. Adds a layer after the others; returns the map's layers                                                          |
| `PATCH /:mapSlug/layers/:layerId`     | `{ name?, shownAtFirst?, secret? }`. Returns the map's layers                                                                                        |
| `PUT /:mapSlug/layers/order`          | `{ layerIds }`, every layer of the map once, in the new order. Returns the map's layers                                                              |
| `DELETE /:mapSlug/layers/:layerId`    | Moves what is on the layer to the base layer. Returns `{ layers, pins, routes, regions }`                                                            |
| `PATCH /:mapSlug/regions`             | `{ regions: [{ id?, name?, color?, layerId?, entitySlug?, shapes? }] }`. Draws and changes regions (below); returns the map's regions                |
| `DELETE /:mapSlug/regions/:regionId`  | Returns the map's regions                                                                                                                            |

`location` is the place a map shows, such as the city on a city map. Each pin lists in `maps` the other maps that show its place, and has `waypoint`.

A map's scale is `distanceAcross`, the distance across the image's full width, in `distanceUnit` (free text up to 40 characters, such as `miles`). Send both to set it and both `null` to clear it; a positive distance without a unit, or the reverse, answers 400.

`POST /:mapSlug/journeys` takes `{ travelerSlugs, fromSlug, to, waypoints, name?, arrivalEvent?, date, endDate?, dateValue?, endDateValue?, dateWritten?, endDateWritten?, layerId? }`. `layerId` is the layer of the journey's route and of a pin it adds. `travelerSlugs` are 1 to 100 entities other than locations, and `fromSlug` a location pinned on the map. `to` is `{ slug }` for a location pinned on the map, `{ slug, pin: { x, y } }` for a location without a pin here, which is pinned there, or `{ newPlace: { name, x, y, waypoint } }` for a new location. `waypoints` run from the from pin. Dates follow the world's calendar as for a timeline event, and the journey arrives no earlier than it leaves. When it leaves, each traveler must be at the from place or have no place yet, and none may be dead or on another journey; otherwise the response is 400 with a message that names who is where. `name` defaults to "Journey to" and the destination's name. `arrivalEvent: { name? }` also creates an ordinary event for the arrival: set at the destination, at the arrival date, with the travelers as participants, and named "Arrival at" and the destination's name by default. In a custom calendar the API writes its date label from the world's calendar. `arrivalEventId` is null without it. The new place, its pin, the journey's event, its route, and the arrival event are saved as one history entry, so undoing it removes them all.

A route is `{ id, fromEntityId, toEntityId, name, waypoints, eventId, layerId }`. Its ends are the two pins, and `waypoints` are up to 500 points `{ x, y }` between them (fractions of the image, 0 to 1), in order from the `fromEntityId` pin. A road (`eventId` null) is unique to its pair of places on a map, whichever way it was drawn, so a second one answers 409. A journey's route has its event's id and doesn't count against that; a journey has one route per map. The API stores the ends in id order, so `fromEntityId` may be the place a route was drawn to; its waypoints are then reversed to match. `POST` takes waypoints in order from `fromSlug`, and `PATCH` takes them in order from the route's `fromEntityId`. Both ends must be pinned on the map, and a name is at most 100 characters; otherwise the request answers 400. A travel path between two places follows the journey's own route when the leg is a journey with one, else the road between them, reversed when the traveler starts at the `toEntityId` end; without either it is a straight line.

#### Map layers and regions

A layer is `{ id, name, shownAtFirst, secret }`. A map has at most 50, listed in the author's order, with names of up to 100 characters that are unique on the map ignoring case (409 otherwise). `shownAtFirst` says whether the layer is shown when a reader first opens the map. A pin, route, or region with `layerId` null is on the base layer, which can't be hidden or made secret. A write that leaves `layerId` out keeps the item on its layer, and a new item starts on the base layer. A layer of another map answers 400.

A region is `{ id, name, color, layerId, entity, shapes, shapesVersion }`. `color` is one of `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple`, `pink`, `brown`, and `gray`. `entity` is the location or organization the region belongs to, `{ id, name, slug, type }` or null; deleting that record keeps the region. A map has at most 200 regions.

`shapes` are the region's borders over the story, 1 to 30 of them, each `{ id, points, start, at }`. A shape applies from its start until the next shape's.

- `points` are its 3 to 500 corners as fractions of the image; the last joins the first. An empty list means the region is off the map while the shape holds, and at least one shape has corners. Coordinates are stored and returned exactly as sent, so two regions can share corners. The shapes of all a map's regions have at most 30,000 corners together.
- `start` is null for the shape that applies from the start of the timeline. Otherwise it is an event or a date, in the format of a relationship's `start`. Moving the event moves the shape. Deleting the event keeps the shape at the event's date with `needsEvent: true`, and undoing the delete links them again.
- `at` is the start's position on the map's time axis. It is null when `start` is, and when the timeline can't place the start, such as an event that has lost its date. Only authors receive a shape that can't be placed, and it is not drawn.
- They are listed in timeline order: the one from the start of the timeline first, and those that can't be placed last. When an event moves to the time of another shape's start, both have the same `at` and the later in the list applies.

`PATCH /:mapSlug/regions` takes 1 to 200 regions and saves all of them or none, as one history entry. An item with an `id` changes that region, and fields left out keep their value. An item without one draws a region and needs `name`, `color`, and `shapes`. Regions of the map that aren't listed stay as they are. If any `id` is no longer a region of this map, the response is 404 and nothing is saved.

`shapes` in a save lists all the region's shapes, and stored ones that are left out are removed. Send a stored shape's `id` to keep it: `points` or `start` left out then keep their value. A new shape needs `points`, and applies from the start of the timeline unless it has a `start` of `{ eventId }`, `{ date }`, `{ dateWritten }`, or, in a custom calendar, `{ dateValue, date? }`. Giving a shape the same start as another answers 400. When a corner that two regions share moves, send both regions in one save, with shapes that start at the same event or date.

`shapesVersion` changes whenever a region's shapes do, and only authors receive it. Send the one you loaded along with `shapes`: if the shapes have changed since, the response is 409 and nothing is saved. Without it, `shapes` replaces whatever is stored.

For players and the public wiki:

- A secret layer is left out, with every pin, route, and region on it. A pin is left out even when its location isn't secret, and `pinCount` doesn't count it. The other layers come without `secret`.
- A route or journey is left out when a pin at either end is, and a journey is left out when its own route is on a secret layer. The journey's event stays on the timeline.
- A region is left out when its location or organization is hidden from the reader. When that record goes by another name at the [story cutoff](#story-cutoff), the region is shown under that name.
- A shape is left out when it starts at an event hidden from the reader or after the story cutoff, and nothing in the response shows that it exists. Regions whose shapes start at the same event therefore change together or not at all. A region is left out when no shape the reader receives has corners.

Deleting a secret layer, the secret record a region belongs to, or the secret event a shape starts at shows readers what it kept back. While `MAP_LAYERS_ENABLED` is off, making a layer secret is refused with 400; layers that are secret stay hidden.

#### Map view

The view is `{ map, calendar, range, eras, layers, pins, routes, regions, events, scenes, visits, travelers, locations }`. `events` are the timeline events with a location and a position on the timeline, each with `locationId`, `fromLocationId` (a journey's travelled-from place, or null), `start`, `end`, and `entityIds` (participants that aren't locations). `scenes` are the scenes with a main location and a timeline event, placed at the event's start, with their cast in `entityIds`. Each participant and cast member makes a visit `{ entityId, locationId, at, source, journey }`. A journey's participant makes a departure visit at the travelled-from place at its start, with `journey: { toLocationId, arrives }`, and an arrival visit at its location at its end; between them the entity is on the way, part way along in proportion to the time passed. An entity is at the location of its latest visit at or before a time; visits after a death are ignored until a return. `travelers` carry their `deaths` (`{ at, until }`), read from life-start and life-end status changes even without a recorded birth. Positions are era years in standard calendars and values in custom ones.

---

### Quests and conversations

**Prefixes:** `/projects/:projectSlug/quests` and `/projects/:projectSlug/conversations`

These routes answer 404 while `QUESTS_ENABLED` is off, and search, links, and backlinks leave quests and conversations out. Quests belong to tabletop and video game worlds: in a world whose `kind` is `STORY` every write answers 400, and quests written before the world became a story can still be read. Shapes are in `packages/types/src/quests`. Writes carry a `Loreum-History-Entry` header, and a request that changes nothing writes no entry and has none; a flowchart is part of its quest in the history, and lines are part of their conversation, so one request is one entry. A flowchart change with `newOutcomes` also writes an entry for each conversation it adds to, and undoing the entry in the header undoes them all.

| Method and path                    | Level      | Body or result                                                                                                        |
| ---------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------- |
| `GET /quests`                      | `read`     | `QuestSummary[]` by name; `PlayerQuest[]` for a player                                                                |
| `POST /quests`                     | `author`   | `{ name, summary?, notes?, status?, giverId?, locationId?, reward?, recommendedLevel?, chapterId?, shownToPlayers? }` |
| `POST /quests/import`              | `author`   | `{ dryRun? }`; returns `QuestImportResult`. See below                                                                 |
| `GET /quests/phrases`              | `read-all` | Every condition and outcome in words, with where it is used. `GET /story-facts` lists the facts                       |
| `GET /quests/:questSlug`           | `read`     | `Quest` with its flowchart; `PlayerQuest` for a player                                                                |
| `PATCH /quests/:questSlug`         | `author`   | Any of the fields above. A rename changes the slug and rewrites links to the quest                                    |
| `PATCH /quests/:questSlug/flow`    | `author`   | `{ newOutcomes?, nodes?, paths?, deleteNodeIds?, deletePathIds? }`; returns the quest                                 |
| `DELETE /quests/:questSlug`        | `author`   | 204. Its conversations stay                                                                                           |
| `GET /conversations`               | `read-all` | `ConversationSummary[]` by name, each with the quests that use it                                                     |
| `POST /conversations`              | `author`   | `{ name, notes? }`                                                                                                    |
| `GET /conversations/:slug`         | `read-all` | `Conversation` with its lines, parents before children                                                                |
| `PATCH /conversations/:slug`       | `author`   | `{ name?, notes? }`. A rename changes the slug                                                                        |
| `PATCH /conversations/:slug/lines` | `author`   | `{ lines?, deleteLineIds? }`; returns the conversation                                                                |
| `DELETE /conversations/:slug`      | `author`   | 204, or 409 naming the quests that use it                                                                             |

A quest starts hidden. Once `shownToPlayers` is true, players get its `id`, `name`, `slug`, `summary`, `status`, `giver`, and `reward`; the giver is null when they can't see that character. They get nothing else about it, from any route, and nothing about conversations. A hidden quest answers 404 as a missing one does. The public wiki shows no quests.

`characterIds` and a line's `speakerId` name characters: records of type `CHARACTER`, or of a custom type whose `actsAsCharacter` is true. `giverId` names a character or an organization, `locationId` a location, `timelineEventId` an event, and `chapterId` a chapter, all of this world.

**Changing a flowchart.** A row in `nodes` or `paths` whose `id` is new is created; otherwise only the fields sent are changed. New ids come from the client: 20 to 32 lower-case letters and digits, and 409 when another record uses the id. The API checks the flowchart as it would be after the whole change, and saves all of it or nothing:

- A `STEP` has at most one path, without a label or conditions. A `CHOICE` has one path per option, each with a `label`. An `ENDING` has none.
- A `CONVERSATION` card needs `conversationId`. It has one path per `ENDING` line of the conversation, and a new path names its line in `endingLineId`. The path's label and conditions are read from the line. An ending that was never connected is returned with `id: null`. One path without an `endingLineId` is for a conversation that ends any other way; it is always returned while the conversation has no endings. Giving the card another conversation deletes the paths of the earlier one's endings.
- A row in `newOutcomes`, `{ id, nodeId, name, replyId, firstLineId }`, adds an ending to the conversation of a card: a `REPLY` with the name under the first line, and an `ENDING` with the id `id` under that. An empty conversation first gets a `LINE` without text, with the id `firstLineId`. A path in the same change can name the new ending. It answers 409 unless the card's `conversation.takesOutcomes` is true, which it is while the conversation is empty or is one line whose replies each lead straight to an ending. In any other conversation, `openLineId` names a line that nothing follows yet.
- A card's `kind`, a path's `fromNodeId`, and its `endingLineId` can't change.
- `points` are the places a path's line passes through on the flowchart, in order: up to 50 of `{ x, y }` in whole pixels, like a card's `x` and `y`. A list replaces the earlier one. A path keeps them when it leads to another card, and has none while it leads nowhere.
- `toNodeId: null` leads nowhere yet. Paths may lead back to an earlier card. Deleting a card deletes the paths that leave it, and paths that led to it lead nowhere. Deleting a row that is already gone is not an error.

**Changing lines.** Rows in `lines` work the same way. The first line is a `LINE` without a `parentId`; several are alternatives in order. A `LINE` is followed by any number of `REPLY` lines, or by one `LINE`, `ENDING`, `JUMP`, or `CHECK`. A `REPLY` is followed by one `LINE`, `ENDING`, `JUMP`, or `CHECK`. Nothing follows an `ENDING` or a `JUMP`. Only a `LINE` has a `speakerId`, and a `JUMP` needs `goesToId`, a `LINE` or `SECTION` of the same conversation.

A `CHECK` is a skill check: `text` says what it tests and `difficulty` what it has to reach. It is followed by at most one line with `outcome: "PASS"` and one with `outcome: "FAIL"`; no other line has an `outcome`. A `SECTION` names a part of the conversation. It has no `parentId`, speaker, or conditions, and only `LINE`s follow it. A conversation starts at its `LINE`s without a `parentId`, or at its first `SECTION` when it has none. Deleting a line deletes everything under it and every jump to it.

**Conditions and outcomes.** `conditions` (on a path or line) and `outcomes` (on a card, path, or line) are lists of `{ factId, operator, value }` about [story facts](#story-facts). A response has the whole `fact` (`id`, `name`, `type`, `startValue`) in place of `factId`. All conditions of a list must hold, and outcomes apply in order. The API drops a repeated condition, puts additions to one number together, and drops what an outcome did to a fact before setting it. A list holds 20.

| Fact type | `value`                                                  | Operators in `conditions`                                               | Operators in `outcomes`  |
| --------- | -------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------ |
| `BOOLEAN` | `true` or `false`                                        | `EQUALS`                                                                | `SET`                    |
| `NUMBER`  | A number of at most 1,000,000,000 either way, 3 decimals | `EQUALS`, `NOT_EQUALS`, `AT_LEAST`, `AT_MOST`, `MORE_THAN`, `LESS_THAN` | `SET`, `ADD`, `SUBTRACT` |
| `TEXT`    | 1 to 200 characters                                      | `EQUALS`, `NOT_EQUALS`                                                  | `SET`                    |

`onlyIf` and `makesTrue` are the same lists in words, for clients from before story facts: `Has the key` or `Has the key: no`, `Approval is at least 5`, `Approval goes up by 2`, `Faction is "Guild"`. A write takes either form of a list and answers 400 to both. Words that name no fact make a new yes/no fact, with a history entry of its own. The words of a condition or outcome have at most 200 characters with the fact's name and value, and two in a list can't differ only in capital letters; both answer 400.

A quest holds up to 300 cards and 1,000 paths, and a conversation up to 1,000 lines.

#### Story facts

**Prefix:** `/projects/:projectSlug`

A story fact is something the story remembers, such as whether the player has the vault key or how much a companion approves of them. Facts follow conversations: players, readers, and the public wiki get nothing about them, from any route, and the routes answer 404 while `QUESTS_ENABLED` is off.

| Method and path                   | Level      | Body or result                                                                                                                                                                                          |
| --------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /story-facts`                | `read-all` | `StoryFact[]` by name, each with every card, path, and line that checks it (`checkedBy`) and changes it (`changedBy`)                                                                                   |
| `POST /story-facts`               | `author`   | `{ name, type?, description?, startValue? }`. `type` is `BOOLEAN` when left out, and can't change later. 409 when a fact has the name, ignoring case, or when conditions on the two would read the same |
| `PATCH /story-facts/:factId`      | `author`   | `{ name?, description?, startValue? }`. A new name shows everywhere the fact is used, and the id stays                                                                                                  |
| `POST /story-facts/:factId/merge` | `author`   | `{ intoFactId }`, a fact of the same type. Every use moves to it and `:factId` is deleted, as one operation in the history. Returns the kept fact                                                       |
| `DELETE /story-facts/:factId`     | `author`   | 204, or 409 naming the places that use it                                                                                                                                                               |
| `GET /story-check`                | `author`   | `StoryCheckResult`. Limited to a few checks a minute, and 409 while a check of the world is running                                                                                                     |

`GET /story-check` reads the world's quests and conversations and changes nothing. Each of its `problems` has a `kind` (`unreachable`, `never-true`, `dead-end`, `stuck`, `loop`, `never-changed`, or `never-checked`), a `message`, and the `place` to fix it. `certain` is false for something that is a problem only in some stories or games. `cutShort` is `story` when the world is too large to check in full, `problems` when there are more than the list holds, and otherwise null.

#### Voice scripts and translations

**Prefix:** `/projects/:projectSlug/script-sheets`

Spreadsheets of the lines and quest texts for voice actors and translators. Every route needs the `author` level and answers 404 while `QUESTS_ENABLED` is off. The guide is at `/docs/voice-and-translation`.

A set of texts is named by these optional fields, in the query of a `GET` and the body of a `POST`: `language` (a code such as `pt-BR`; without it, the voice script), `speaker` (a record's id, `narrator`, or `player`), `quest`, and `conversation` (ids).

| Method and path               | Body or result                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                       | `ScriptSheetSummary`: the choices for each filter, the languages in use, how many texts of the set are new, changed, and removed since the last mark, and a `version` for marking the set                                                                                                                                                                              |
| `GET /file`                   | The `.xlsx` file. `rows=changes` leaves out what didn't change, and `secrets=omit` leaves out the names of secret speakers and the notes on how characters speak. The `Loreum-Sheet-Version` header is the version of the set, for marking what the file holds, and `Loreum-Sheet-Texts` is the summary's `textsVersion`: the texts alone, whatever was marked of them |
| `POST /marks`                 | The set, with the `version` of the summary or of a downloaded file. Marks it as recorded, or as sent to translators, and returns `{ saved }`. 409 when the set changed since                                                                                                                                                                                           |
| `POST /translations/review`   | Multipart `file`, a filled sheet. Returns a `TranslationReview` of what saving it would do, and changes nothing. A person's files are read one at a time (429), and 503 means that too many others are being read                                                                                                                                                      |
| `POST /translations`          | Multipart `file` with the review's `version`. `mismatched=include` also saves translations whose variables or marks differ from the original's. 409 when the story changed since the review                                                                                                                                                                            |
| `DELETE /recorded`            | 204. Forgets what was marked as recorded                                                                                                                                                                                                                                                                                                                               |
| `DELETE /languages/:language` | 204. Deletes a language with its translations                                                                                                                                                                                                                                                                                                                          |

Each change is one entry in the history, whatever number of quests and conversations it covers. A sheet holds 20,000 rows and an upload 10 MB. An upload is refused with 400 and the number of the row when a cell of the `Id`, `Original`, or `Translation` column holds a formula, a number, or an error in place of text, or when two rows have one id.

**Moving old quest records.** Worlds made from the 5e template before 0.14 keep quests as records of a custom type. `POST /quests/import` makes a quest of each record, points fields, table columns, and `[[links]]` that referred to the records at the quests, and deletes the type with its records. The type is recognised by its fields, so it can have been renamed. All of it is one history entry, and undoing that entry restores the world as it was.

- The record's summary, description, and backstory become the quest's `summary`, and its secrets and notes become `notes`. Rumored becomes `PLANNED`, Active `ACTIVE`, Completed `COMPLETED`, Failed `FAILED`, and Abandoned `ABANDONED`; any other status becomes `PLANNED`. A quest is shown to players unless its record was secret.
- `leftBehind` lists what a quest has no place for: images, tags, relationships, other names, status changes, comments, the events, articles, scenes, plot points, and maps that list the record, and values of fields the author added.
- `lostReferences` lists values of fields for any record that name a moved one, and `brokenFormulas` the calculated fields that read the old type's fields. Neither can follow a record to its quest.
- With `dryRun: true` it reports the same and changes nothing. In a world without that type a dry run answers `type: null`, and a move answers 409. When the type has no records left, `quests` is empty and `type` is set: a move points the `fields` at quests and deletes the type.

---

### Consistency

What may be wrong in a world, for its authors: problems can tell secrets, so a player gets 403, and so does an author viewing the world as one.

#### `GET /projects/:projectSlug/consistency` - Built

Checks the world's data and changes nothing: `{ problems, entityCount, eventCount, cutShort, unchecked }`. Each problem has a `key`, a `kind` (`before-birth`, `after-death`, `ends-before-start`, `outside-era`, `age`, `two-places`, `relationships`, `shared-name`, `names-hidden`, or `dead-link`), `likely` (false for what may be intended, such as two people with one name), a `message`, the `records` to open, and `dismissed`. A date that is missing or can't be placed on the timeline reports nothing. Appearances before birth or after death are never `likely` in a world whose names and summaries don't read as English, because the words that explain them, such as "funeral", are English. `names-hidden` is an event that readers see whose title or description names or links to a record they can't see; a name without a link counts only when it is surely that record's, and never for a quest. A private world without players has none, because only its authors read it. `cutShort` means there are more problems than the list holds. `unchecked` lists the kinds that this answer says nothing about: `names-hidden` while other searches for names are running, and otherwise nothing. One check of a world runs at a time: a request that comes while one runs waits for the next, which reads the world after the request came and answers everyone who waits. Limited to a few checks a minute.

#### `POST /projects/:projectSlug/consistency/dismissals` and `DELETE /projects/:projectSlug/consistency/dismissals/:key` - Built

`{ key }` dismisses a problem, and the second shows it again. A key changes with the facts behind it, so a dismissed problem comes back once one of them changes. **Response:** 204.

---

### Who knows what

A grant shows something marked secret to a character (and so to the players who have that character), to one player, or to all players. It can be about an entity, a lore article, a timeline event, an era, a relationship, another name, a status change, a quest, or a secret section. A grant changes only what players see and never the public wiki, the [story cutoff](#story-cutoff), or the `secrets` field. A relationship stays hidden while either of its ends is hidden from the reader. What a secret event hides with it is shown once the event is granted, unless it is marked secret itself. Making a record public keeps its grants for when it is secret again.

A grant can hold from an event or a date. The world's players' present says how far the players are; a grant from a later moment is not active yet. Without a players' present every grant is active. When the calendar can't compare the two, the grant is not active.

#### `GET /projects/:projectSlug/knowledge/:kind/:id` - Built

`read-all`. `kind` is `entity`, `lore`, `event`, `era`, `relationship`, `name`, `status`, `quest`, or `section`, and `id` is the record's id. **Response:** 200, `{ secret, grants }`; for a quest, `secret` means it is not shown to players.

```json
{
  "secret": true,
  "grants": [
    {
      "id": "cmb1",
      "audience": "CHARACTER",
      "character": { "id": "cma1", "name": "Kael", "slug": "kael" },
      "member": null,
      "from": { "eventId": "cmc1", "label": "Siege", "date": "1200-01-01" },
      "active": true,
      "note": "Overheard the duke."
    }
  ]
}
```

`audience` is `CHARACTER`, `MEMBER`, or `ALL_PLAYERS`. `from` is null for something known from the start. Its `date` is ISO in a standard calendar and the position as text in a custom one, and its `eventId` is null for a date that a deleted event left behind. When 0.14 deleted the event, no date is left: `from` is `{ "eventId": null, "label": "a deleted event", "date": null }`, and the grant is never active until an author chooses another start.

#### `PATCH /projects/:projectSlug/knowledge/:kind/:id` - Built

`author`. Changes only what it is sent, as one entry in the history of the record (for a name, a status change, or a section, of the record it belongs to). All fields are optional:

| Field    | Type     | Notes                                                                                                   |
| -------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `secret` | boolean  | For a quest, the opposite of shown to players                                                           |
| `set`    | object[] | Grants in the shape above. Each adds its recipient or replaces the grant they have                      |
| `remove` | object[] | Recipients who no longer know it, each with `audience` and the `character` or `member` it names by `id` |

In a grant, only the ids of the character, member, and event count, and leaving out `from` or `note` stores none. A `from` without an event or a date is accepted only for a grant whose event is lost, and keeps it so. A save that changes nothing records nothing. A new or changed `note` can have up to 500 characters. A recipient in `remove` without a grant is ignored. Refused with 400: a recipient listed twice, a recipient or event of another world in `set`, a date the calendar can't read, and `secret: false` for a section. **Response:** 200, as `GET`, with the `Loreum-History-Entry` header.

#### The `knowledge` field - Built

Entities, lore articles, timeline events, eras, and relationships take `{ set?, remove? }` in `knowledge` on create and update, and so do the entries of an entity's `names`, `namesPatch`, `statuses`, and `statusesPatch`. It is saved together with the record, in the same history entry, so nobody can read new text through a grant that the same save removes. When a grant is refused, nothing of the save is stored. A player who sends it gets 403.

#### `GET /projects/:projectSlug/knowledge/characters/:id` - Built

`read-all`. What was revealed to a character, in story order: from the start first, then by moment, and last what the calendar can't place. Grants to a player or to all players are not listed. **Response:** 200, an array of `{ kind, id, label, record, from, active, note }`. `record` names the page that shows it, and is null for an era or a relationship.

#### `PATCH /projects/:projectSlug/players-now` - Built

`author`. Moves the players' present with `{ "eventId": "..." }` `{ "date": "1200-01-01" }`, or `{ "dateWritten": "1200" }`, and clears it with `{ "eventId": null }`. When its event is deleted, the event's date takes its place. **Response:** 200, `{ playersNowSet, playersNowEventId, playersNowDate, playersNowValue, playersNowWritten }`. `GET /projects/:slug` returns the same five fields to authors only. `playersNowSet` true with the others null means that 0.14 deleted the event: no grant with a start is active until an author sets or clears the players' present.

### Eras

**Prefix:** `/projects/:projectSlug/timeline/eras`

#### `POST /projects/:projectSlug/timeline/eras` - Built

| Field          | Type    | Required | Notes                                                      |
| -------------- | ------- | -------- | ---------------------------------------------------------- |
| `name`         | string  | yes      | 1-100 chars                                                |
| `description`  | string  | no       |                                                            |
| `color`        | string  | no       | Hex color such as `#3b82f6`, used as Gantt band background |
| `startDate`    | number  | yes      | Not needed with `startWritten`                             |
| `endDate`      | number  | yes      | Not needed with `endWritten`                               |
| `startWritten` | string  | no       | See [Written dates](#written-dates)                        |
| `endWritten`   | string  | no       | See [Written dates](#written-dates)                        |
| `sortOrder`    | number  | no       |                                                            |
| `secret`       | boolean | no       | See [Secret records](#secret-records)                      |
| `knowledge`    | object  | no       | See [Who knows what](#who-knows-what)                      |

An era starts and ends between -200000 and 200000 in the standard calendar, and between -1000000000000 and 1000000000000 in a custom one. A bound outside that answers 400, in a move too, except when an edit leaves it as it was.

#### `GET /projects/:projectSlug/timeline/eras` - Built

#### `GET /projects/:projectSlug/timeline/eras/:slug` - Built

#### `PATCH /projects/:projectSlug/timeline/eras/:slug` - Built

#### `POST /projects/:projectSlug/timeline/eras/:slug/shift` - Built

Moves the era and every event in it by the same amount, as one change.

| Field    | Type   | Required | Notes                                                                                                          |
| -------- | ------ | -------- | -------------------------------------------------------------------------------------------------------------- |
| `amount` | number | yes      | Negative moves earlier. A whole number for `year`, `month`, and `day`                                          |
| `unit`   | enum   | yes      | `year`, `month`, or `day` in standard-calendar worlds and those with months; `value` in custom-calendar worlds |

In a standard calendar, event dates keep their day of the month, clamped to the last day of a shorter month, and era bounds move by the same calendar units. In a custom calendar with months, dates and bounds move the same way, and `value` counts years. A date is never moved by a unit smaller than it is known to. In a custom calendar without months, the amount is added to every value and the date labels are rewritten. Events with no position on the world's calendar keep their dates.

**Response:** 200, `{ era, events }` with the moved era and the events in it. The `Loreum-History-Entry` header names the era's history entry; `POST /projects/:slug/history/:id/undo` with that id moves the era and all its events back.

#### `DELETE /projects/:projectSlug/timeline/eras/:slug` - Built

**Response:** 204 No Content

---

### Search

#### `GET /projects/:projectSlug/search` - Built

Finds the records of a world by their names and texts, best match first. Members and API keys with read access may call it. Everything the caller may not see is left out before results are ranked, counted, and limited, so players and an author using "view as" get only what that person can open.

| Query Param  | Type   | Notes                                                                                                                                                                                                                                    |
| ------------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`          | string | Up to 200 chars; the first 8 words count. A record matches when it has all of them; the beginning of a word is enough. Case and accents don't matter. Empty lists records in order                                                       |
| `types`      | string | Comma-separated kinds: `entity`, `lore`, `quest`, `conversation`, `timeline`, `era`, `scene`, `chapter`, `work`, `plotline`, `plot_point`, `plot_structure`, `map`, `relationship`, `note`, `tag`, `style_guide`. None means all of them |
| `entityType` | string | Only entities of this built-in type                                                                                                                                                                                                      |
| `itemType`   | string | Only items of the custom type with this slug, or `none`                                                                                                                                                                                  |
| `limit`      | int    | 1 to 100, default 25                                                                                                                                                                                                                     |
| `offset`     | int    | Results to leave out first, for the next page                                                                                                                                                                                            |

```json
{
  "query": "ferr",
  "results": [
    {
      "kind": "scene",
      "id": "cuid",
      "name": "Fog on the ferry",
      "detail": "Act one › The crossing",
      "parentSlug": "act-one",
      "excerpt": "The ferry bell rang twice.",
      "marks": { "name": [[11, 15]], "excerpt": [[4, 8]] }
    }
  ],
  "total": 1,
  "counts": { "scene": 1 }
}
```

`counts` covers every kind, whatever the filters. `marks` are start and end offsets of the matched text. `preparing: true` means that records from before the search index are still being added to it. When no name matches, names with small typing mistakes are found. Refusals: 429 when the caller already has 8 searches running or waiting, or is over the [rate limit](#rate-limits-and-fair-use); 503 when a query takes longer than 3 seconds, or when many searches are running and this one waited 5 seconds or got no database connection. Closing the request cancels its search. A client can try again after either.

---

### Lore Articles

**Prefix:** `/projects/:projectSlug/lore`

#### `POST /projects/:projectSlug/lore` - Built

| Field             | Type     | Required | Notes                                                                                                             |
| ----------------- | -------- | -------- | ----------------------------------------------------------------------------------------------------------------- |
| `title`           | string   | yes      | Min 1 char                                                                                                        |
| `content`         | string   | yes      | Markdown, 1 to 100,000 chars. A body stored before the limit stays readable and can be saved again once shortened |
| `category`        | string   | no       | Grouping label                                                                                                    |
| `entitySlugs`     | string[] | no       | Link entities to this article                                                                                     |
| `tags`            | string[] | no       | Tag names; as for entities                                                                                        |
| `timelineEventId` | string   | no       | The event the article is about                                                                                    |
| `eraSlug`         | string   | no       | The era the article is about                                                                                      |
| `secret`          | boolean  | no       | See [Secret records](#secret-records)                                                                             |
| `sections`        | object[] | no       | See [Secret sections](#secret-sections)                                                                           |
| `knowledge`       | object   | no       | See [Who knows what](#who-knows-what)                                                                             |

An article about an event or era is listed with it: timeline events and eras (workspace and public wiki) carry `loreArticles` as `{ id, title, slug }`, and the article carries `timelineEvent` (`{ id, name, date }`) and `era` (`{ id, name, slug }`). An event or era from another world is refused with 400. Deleting the event or era clears the anchor, and undoing the delete restores it.

#### `GET /projects/:projectSlug/lore` - Built

| Query Param | Type   | Notes                   |
| ----------- | ------ | ----------------------- |
| `q`         | string | Full-text search        |
| `category`  | string | Filter by category      |
| `entity`    | string | Filter by linked entity |

#### `GET /projects/:projectSlug/lore/:slug` - Built

#### `PATCH /projects/:projectSlug/lore/:slug` - Built

Same fields, all optional. `timelineEventId` and `eraSlug` accept `null` to clear.

#### `DELETE /projects/:projectSlug/lore/:slug` - Built

**Response:** 204 No Content

---

### Style Guide

**Prefix:** `/projects/:projectSlug/style-guide`

#### `GET /projects/:projectSlug/style-guide` - Built

Get the project's style guide, or `{}` when none has been saved.

```json
{
  "projectId": "cuid",
  "pov": "third-limited",
  "tense": "past",
  "voice": "Terse, grounded",
  "tone": "Melancholic with moments of dark humor",
  "pacing": "Short sentences in action, longer in introspection",
  "dialogueRules": "Characters interrupt each other",
  "proseStyle": "Prefer specific verbs over adverbs",
  "vocabulary": "No modern slang",
  "customRules": "Never use 'suddenly'",
  "createdAt": "ISO date",
  "updatedAt": "ISO date"
}
```

#### `PUT /projects/:projectSlug/style-guide` - Built

Creates or updates the style guide. A field left out is unchanged, and `null` clears it. The change is recorded in the project's history.

| Field           | Type           | Required | Notes                                                     |
| --------------- | -------------- | -------- | --------------------------------------------------------- |
| `pov`           | string \| null | no       | `first`, `second`, `third-limited`, or `third-omniscient` |
| `tense`         | string \| null | no       | `past` or `present`                                       |
| `voice`         | string \| null | no       | Narrative voice                                           |
| `tone`          | string \| null | no       | Emotional register                                        |
| `pacing`        | string \| null | no       | Pacing guidelines                                         |
| `dialogueRules` | string \| null | no       | Dialogue conventions                                      |
| `proseStyle`    | string \| null | no       | Prose conventions                                         |
| `vocabulary`    | string \| null | no       | Word choice, dialect, register                            |
| `customRules`   | string \| null | no       | Anything else                                             |

---

### Storyboard

**Prefix:** `/projects/:projectSlug/storyboard`

#### The storyboard for players

##### `GET /projects/:projectSlug/storyboard/reader` - Built

##### `GET /projects/:projectSlug/storyboard/reader/plotlines/:slug` - Built

##### `GET /projects/:projectSlug/storyboard/reader/works/:slug` - Built

The storyboard as players and readers read it, for anyone with a role in the world. Each route returns what the public wiki's route of the same page returns (`/worlds/:slug/storyboard`, `/plotlines/:slug`, and `/works/:slug`), whatever the world's visibility: no secret record, nothing past the [story cutoff](#story-cutoff), and a scene's `content` and `wordCount` only when the work has `publishManuscript`. What has been [revealed to one player](#who-knows-what) doesn't change these answers. While `playersSeeStoryboard` is off, players get 404 on all three. The other routes of the storyboard answer 403 to players either way.

#### Plotlines

Plotline, plot point, and plot structure writes carry a `Loreum-History-Entry` header with the id of the history entry the change recorded. `POST /projects/:slug/history/:id/undo` with that id reverts it: undoing a create from a structure removes the plotline with its points, and undoing a structure's delete restores it.

##### `POST /projects/:projectSlug/storyboard/plotlines` - Built

| Field                | Type   | Required | Notes                                                      |
| -------------------- | ------ | -------- | ---------------------------------------------------------- |
| `name`               | string | yes      | Min 1 char                                                 |
| `description`        | string | no       |                                                            |
| `thematicStatement`  | string | no       | The theme this arc explores                                |
| `parentPlotlineSlug` | string | no       | For subplot hierarchy                                      |
| `builtInStructure`   | enum   | no       | `HEROS_JOURNEY`, `SAVE_THE_CAT`, or `SNOWFLAKE_METHOD`     |
| `structureId`        | string | no       | One of the world's own [plot structures](#plot-structures) |

With a structure, the plotline starts with one plot point for each beat, in order. A point takes the beat's name as its `title` and `label`, and the beat's `guidance` and `targetPosition`; the plotline's `structureName` keeps the structure's name. The plotline and its points are one change in the world's history. Sending both structure fields is a 400, and an id that names no structure of this world is a 404. **Response:** 201, the plotline with its `plotPoints`.

##### `GET /projects/:projectSlug/storyboard/plotlines` - Built

##### `GET /projects/:projectSlug/storyboard/plotlines/:slug` - Built

Returns the plotline with its `plotPoints`. Each point has `scenePlace`, which says where its scene falls in the scene's work, or `null` without a scene:

```json
{
  "position": 0.52,
  "countedIn": "words",
  "work": { "id": "string", "title": "Low Tide", "slug": "low-tide" }
}
```

`position` is the middle of the scene, from 0 to 1. It is counted in words, or in scenes (`"countedIn": "scenes"`) while the work has no words. A scene without words in a work that has some is placed where the writing before it ends.

##### `PATCH /projects/:projectSlug/storyboard/plotlines/:slug` - Built

| Field               | Type   | Notes       |
| ------------------- | ------ | ----------- |
| `name`              | string | 1-100 chars |
| `description`       | string |             |
| `thematicStatement` | string |             |

##### `DELETE /projects/:projectSlug/storyboard/plotlines/:slug` - Built

**Response:** 204 No Content

#### Plot Points

##### `POST /projects/:projectSlug/storyboard/plotlines/:plotlineSlug/points` - Built

| Field             | Type   | Required | Notes                                                      |
| ----------------- | ------ | -------- | ---------------------------------------------------------- |
| `title`           | string | yes      |                                                            |
| `sequenceNumber`  | number | yes      | Order within plotline                                      |
| `description`     | string | no       |                                                            |
| `label`           | string | no       | e.g. "Inciting Incident", "Climax"                         |
| `sceneId`         | string | no       | Link to a scene                                            |
| `timelineEventId` | string | no       | Link to a timeline event                                   |
| `entitySlug`      | string | no       | Main character/entity                                      |
| `guidance`        | string | no       | What the beat is for, as plain text; up to 2000 characters |
| `targetPosition`  | number | no       | Where the beat usually falls in the story, 0 to 1          |

##### `PATCH /projects/:projectSlug/storyboard/points/:id` - Built

Same fields, all optional. Nullable fields accept `null` to clear. This response and the one of `POST` include `scenePlace`.

`characterSlugs` (also accepted by the MCP `create_scene` and `update_scene` tools) sets the cast besides the POV; on update it replaces that cast, and `[]` clears it. `addCharacterSlugs` adds to the stored cast instead, keeping members another edit added since the client last read the scene; sending both is a 400. A single-scene `GET` and the `PATCH` response include `castSuggestions`: the characters and items linked with `[[...]]` in the scene's description or prose that are not in the cast yet, each as `{ id, name, slug, type }`.

##### `DELETE /projects/:projectSlug/storyboard/points/:id` - Built

**Response:** 204 No Content

#### Plot structures

A structure is a named list of beats that a new plotline can start from. Three are built in, and a world can have its own, made from its plotlines. A plotline copies the beats, so editing or deleting a structure changes no plotline.

```json
{
  "id": "string",
  "projectId": "string",
  "name": "Heist",
  "description": null,
  "beats": [
    {
      "name": "The Job",
      "guidance": "Say what is worth stealing.",
      "targetPosition": 0.1
    }
  ],
  "createdAt": "ISO date",
  "updatedAt": "ISO date"
}
```

##### `GET /projects/:projectSlug/storyboard/structures` - Built

`read-all`. Returns `{ builtIn, own }`. Built-in structures have `key`, `name`, `description`, and `beats`; the world's own are in name order.

##### `POST /projects/:projectSlug/storyboard/structures` - Built

Saves a plotline's plot points, in order, as a structure. A beat takes its name from the point's `label`, or from its `title` when it has no label, and keeps the point's `guidance` and `targetPosition`. Descriptions and links stay with the plotline.

| Field          | Type           | Required | Notes                                 |
| -------------- | -------------- | -------- | ------------------------------------- |
| `name`         | string         | yes      | 1-100 characters, unique in the world |
| `plotlineSlug` | string         | yes      | A plotline with 1 to 60 plot points   |
| `description`  | string \| null | no       | Up to 2000 characters                 |

**Response:** 201, the structure. A name another structure has is a 409.

##### `GET /projects/:projectSlug/storyboard/structures/:id` - Built

`read-all`. One of the world's own structures.

##### `PATCH /projects/:projectSlug/storyboard/structures/:id` - Built

Takes `name`, `description`, and `beats`, all optional. `beats` replaces the whole list with 1 to 60 beats, each with a `name` (up to 200 characters) and optionally `guidance` (up to 2000) and `targetPosition` (0 to 1).

##### `DELETE /projects/:projectSlug/storyboard/structures/:id` - Built

**Response:** 204 No Content

#### Works

##### `POST /projects/:projectSlug/storyboard/works` - Built

| Field                | Type   | Required | Notes                                                                |
| -------------------- | ------ | -------- | -------------------------------------------------------------------- |
| `title`              | string | yes      | Min 1 char                                                           |
| `chronologicalOrder` | number | yes      | In-world order                                                       |
| `releaseOrder`       | number | yes      | Publication order                                                    |
| `synopsis`           | string | no       |                                                                      |
| `status`             | enum   | no       | `concept` (default), `outlining`, `drafting`, `revision`, `complete` |
| `format`             | enum   | no       | `NOVEL` (default), `FILM`, `TV_SEASON`, `GAME`, `CAMPAIGN`           |

`format` says what the work is and names its parts in the app and on the wiki: a novel has chapters, a film acts, a TV season episodes, a game missions, and a campaign adventures. Routes and field names say `chapter` for every format. Work responses include `format`, and so do the storyboard, the manuscript, a scene's `chapter.work`, the public wiki, and the project export.

##### `GET /projects/:projectSlug/storyboard/works` - Built

##### `GET /projects/:projectSlug/storyboard/works/:slug` - Built

Returns work with chapters array.

##### `GET /projects/:projectSlug/storyboard/works/:slug/grid` - Built

Needs `read-all`. Returns a `StoryGrid`: the work's chapters in reading order with their scenes, and in a world with quests the quests of each chapter. Scenes and quests name their characters, plotlines, and places by id, main first, and each of those records is listed once. `plotlines` has every plotline of the world.

##### `PATCH /projects/:projectSlug/storyboard/works/:slug` - Built

| Field      | Type   | Notes                                                                              |
| ---------- | ------ | ---------------------------------------------------------------------------------- |
| `title`    | string | 1-200 chars                                                                        |
| `synopsis` | string |                                                                                    |
| `status`   | enum   | `concept`, `outlining`, `drafting`, `revision`, `complete`                         |
| `format`   | enum   | `NOVEL`, `FILM`, `TV_SEASON`, `GAME`, `CAMPAIGN`; the outline and writing are kept |

##### `DELETE /projects/:projectSlug/storyboard/works/:slug` - Built

**Response:** 204 No Content

#### Chapters

##### `POST /projects/:projectSlug/storyboard/works/:workSlug/chapters` - Built

| Field            | Type   | Required | Notes                              |
| ---------------- | ------ | -------- | ---------------------------------- |
| `title`          | string | yes      | 1 to 200 chars                     |
| `sequenceNumber` | number | yes      | Order within work; an integer >= 0 |
| `notes`          | string | no       | Author notes                       |

##### `PATCH /projects/:projectSlug/storyboard/chapters/:id` - Built

The same fields, all optional, with the same limits. `notes: null` clears the notes.

##### `DELETE /projects/:projectSlug/storyboard/chapters/:id` - Built

**Response:** 204 No Content

#### Scenes

##### `POST /projects/:projectSlug/storyboard/scenes` - Built

| Field               | Type     | Required | Notes                                      |
| ------------------- | -------- | -------- | ------------------------------------------ |
| `chapterId`         | string   | yes      |                                            |
| `sequenceNumber`    | number   | yes      | Order within chapter                       |
| `title`             | string   | no       |                                            |
| `description`       | string   | no       | What happens                               |
| `content`           | string   | no       | Manuscript Markdown, at most 100,000 chars |
| `plotlineSlug`      | string   | no       | Which arc this scene belongs to            |
| `povCharacterSlug`  | string   | no       | POV character                              |
| `locationSlug`      | string   | no       | Where it takes place                       |
| `timelineEventId`   | string   | no       | When it happens                            |
| `locationSlugs`     | string[] | no       | Every location, main first                 |
| `plotlineSlugs`     | string[] | no       | Every plotline, main first                 |
| `povCharacterSlugs` | string[] | no       | Every POV character                        |

A scene can take place in several locations, advance several plotlines, and have several POV characters. The list fields set them all in order, and the first location and plotline are the main ones, which `location`, `plotline`, `locationSlug`, and `plotlineSlug` keep meaning. Reads add `locations` and `plotlines`, main first. On update a list replaces the whole set and `[]` clears it; the single field sets only the main one and keeps the others (a record that becomes the main one leaves the others). Sending a list with its single field, or a list that names a record twice, is a 400. MCP `create_scene` and `update_scene` take the same fields. The public wiki work page lists every location and plotline, and a location's page lists every scene set there.

##### `GET /projects/:projectSlug/storyboard/scenes` - Built

| Query Param | Type   | Required | Notes             |
| ----------- | ------ | -------- | ----------------- |
| `chapterId` | string | yes      | Filter by chapter |

##### `PATCH /projects/:projectSlug/storyboard/scenes/:id` - Built

Same fields, all optional. Nullable fields accept `null` to clear.

`addCharacterSlugs`, `addPlotlineSlugs`, and `addLocationSlugs` add to a scene's lists, and `removeCharacterSlugs`, `removePlotlineSlugs`, and `removeLocationSlugs` take from them, so an edit made meanwhile is kept. An added plotline or location goes last, and removing the main one makes the next one the main one. Sending one with the field that replaces the same list is a 400, except an empty one, which counts as left out. A request that only adds what the scene has, or removes what it does not, records no history. The MCP `update_scenes` changes take the same fields. The `Loreum-History-Entry` header names the change, for undo.

##### `DELETE /projects/:projectSlug/storyboard/scenes/:id` - Built

**Response:** 204 No Content

---

### History

**Prefix:** `/projects/:projectSlug/history`

#### `GET /projects/:projectSlug/history` - Built

The world's history, newest first, as `{ entries, total }`. Optional `targetModel` and `targetId` filter to one record (such as `Entity` and an entity's id); `limit` (50 by default, at most 200) and `offset` page. Each entry has `id`, `createdAt`, `operation`, `targetModel`, `targetId`, `operationId`, `batch`, `undoes`, `undoneByEntryId`, `undoOfEntryId`, `reversible`, `actorType`, `actorId`, `actorLabel`, `person`, `contributors`, `lastChangedAt`, `restorableTexts`, `restore`, `canRestoreBefore`, `beforeData`, `afterData`, `record`, `summary`, `changes`, and `import`.

An import is one entry of the list, however many records it saved, and so is its undo. `import` is then `{ id, isUndo, records, undone, canUndo, left }`, and null on every other entry. `records` counts the entities and lore articles, `undone` is `none`, `partly`, or `all`, and `canUndo` says that the caller can undo what is left with [`POST /me/imports/:importId/undo`](#imports). For a partly undone import that the caller can't undo that way, `left` lists the entries whose undo, in that order, takes back the rest. Such an entry has no `changes` or undo of its own. `?import=<id>` lists the entries of the import's records instead, each of which can be undone as usual. With `targetId`, and for a player, the list has the single entries.

`undoes` is how many records one undo of the entry takes back. It is more than 1 for the first entry of an operation that changed several records, and null for a player.

`person` is `{ id, name }`, the person who made the change: the signed-in user, or the user who created the API key or AI connection that made it. It is null for an entry written before 0.13.0 whose user, key, or connection was deleted before the operator's backfill ran (see docs/DEPLOYMENT.md). For a change to a quest or conversation, `beforeData` and `afterData` list only the cards, paths, and lines that changed, with digests of their texts. Changes to a table name its rows in `summary` and `changes`: rows added, removed, changed, or moved, and where a moved row went.

A page holds at most 16 MB of `beforeData` and `afterData`. Entries past that have only the record's `name`, `title`, and `type` in them; `GET .../history/:id` has the whole.

Repeated automatic saves of one text extend one entry while the pauses between them stay under 5 minutes, for at most 15 minutes. A save that removes more than half of a text starts a new entry. `lastChangedAt` is the time of the last of those saves, and null for any other entry. `contributors` lists everyone whose changes the entry holds as `{ id, name }`; unless several people wrote in the text, that is only `person`. An extended entry keeps its place in the list, by `createdAt`.

`restorableTexts` lists the texts whose version the restore route below can bring back, each as `{ field, label }`. It is empty for a record's newest entry, for a record that was deleted, and for a player.

`restore` is `{ id, at, opens }` for an entry that [a restore of the world](#restoring-a-world) wrote, and null for any other. The world's list has only the entry that opens the restore (`opens: true`); `?restore=<id>` lists what the restore did to each record, and a record's own list has its entry too. These entries can't be undone one at a time. `canRestoreBefore` says whether the caller can restore the world to just before the entry, which also undoes a restore. For an import, or its undo, that is before all of it, and false once the history no longer holds its beginning. The entries inside an import say false.

A player sees only the entries they made themselves, without another contributor, on records they can still see, with only the fields a player may change.

#### `GET /projects/:projectSlug/history/:id` - Built

One entry, in the shape above. A player gets 404 for an entry that isn't theirs.

#### `POST /projects/:projectSlug/history/:id/undo` - Built

Undoes an entry and returns the new `UNDO` entry. Undoing the first entry of an operation undoes the whole operation. The undo is refused with 409 when a record it would change was changed again afterwards; the message names the change. A player can undo only their own changes to their characters (404 for another person's entry), and their 409 says only that something changed since, without naming a record they may not see. Undoing a change to the world's settings needs admin rights. Undoing an entry that automatic saves extended reverses all of its saves, whoever made them.

Something secret that a grant can be about (a record, or one of its other names, status changes, or secret sections) is shared with nobody after an undo gives it earlier words back, or brings it back after a delete, until an author shares it again. What it says includes names, texts, pictures, field values, dates, and links to other records; positions, order, colors, and `secrets` don't count. For a secret record it also includes a name, status change, or text that the undo makes no longer secret, and an open relationship of a secret entity. When the undo makes the entity at the other end of a relationship open again, the secret entity keeps its sharing. It keeps its sharing when an undo leaves its words the same; the old name that the undo of a rename puts back in a link doesn't count as other words. Undoing an older change of who knows it doesn't share it again either. A player's own undo leaves all sharing as it is. An undo can't be undone, so nothing but sharing it again brings its sharing back.

The response also has `notices`: sentences that name what the undo left shared with nobody, up to five records in each, and what the undo of a character's delete didn't share with that character again, because sharing it was undone since the delete or its words may have changed.

#### `GET /projects/:projectSlug/history/:id/undo` - Built

What undoing the entry would do now, as `{ notices }`: the sentences the undo would answer with, in the future tense, or an empty list. It changes nothing. An entry that is an undo or can't be undone gets 400, and one already undone 409. A player always gets an empty list.

#### `GET /projects/:projectSlug/history/:id/restore` - Built

What restoring the entry would do now, as `{ notices, sections: { removed, staying }, otherTexts, exposed }`. Authors/GMs only. An entry that can't be restored gets the same refusal as the `POST` below.

- `notices` says which secret sections the restore would leave shared with nobody, in the sentences of an undo.
- `sections` counts the record's secret sections that are removed because they were added since, and that stay in the text because the version had them in another one.
- `otherTexts` lists, as `{ field, label }`, the texts the entry didn't change that lose a section to one it did.
- `exposed` lists sentences of the restored open text that are in a secret section now. After the restore, everyone who can read the record can read them. Sentences of one or two words are left out.

#### `POST /projects/:projectSlug/history/:id/restore` - Built

Puts the texts an entry changed back to the version it left, and returns the new entry. Authors/GMs only; the route takes no body. The restore is a change like any other, so the text it replaces stays in the history and can be undone or restored in turn. Only the texts in `restorableTexts` change; the record's other fields keep their values.

[Secret sections](#secret-sections) in that version come back with the words they had then. A section whose words change, or that was deleted since, is then shared with nobody until an author shares it again, as after an undo. The response names those sections in `notices`. A section whose words stay the same stays shared as it is. A section added since is removed from the text, and one that the version had in another text stays. Undoing the restore brings back the replaced words by the rules of an undo.

| Status | When                                                                                                                                                                                           |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | The entry changed no text that can be restored, or a deleted secret section can't come back because the record has too many or the server doesn't allow new ones yet.                          |
| 404    | The history no longer has the entry, or it belongs to another world.                                                                                                                           |
| 409    | The version is the current text, the record no longer exists, another record uses the id of a deleted section, or the history can't tell which words one of the version's secret sections had. |

### Restoring a world

For the owner and admins in a signed-in session; API keys and AI connections can't use these routes. They answer 404 while `WORLD_RESTORE_ENABLED` is off.

A background job works out a preview, and another one restores the world after an admin confirms it. A restore puts back the records that history covers and keeps their ids. Members, sharing, comments, notes, and the world's visibility, address, story cutoff and plain settings stay as they are. What is secret now stays secret, and something secret that gets earlier words back or returns is shared with nobody. Writes to the world get 409 while it is restored.

#### `GET /projects/:projectSlug/restore/reach` - Built

`{ since, openRestoreId }`. `since` is the earliest time the world can be restored to, or null while there is none.

#### `POST /projects/:projectSlug/restores` - Built

Starts a preview and returns the restore with 201. The body is `{ "at": "<ISO time>" }`, or `{ "beforeEntryId": "<history entry>" }` for the time just before that change. An entry of an import stands for all of the import, and one of its undo for all of the undo. Refusals: 400 for a time before `since` or after which nothing was changed, 409 while another restore of the world is open, 429 after 10 previews in 24 hours, and 503 while nothing runs that could restore a world.

With an entry of a restore as `beforeEntryId`, the preview is for undoing that restore. Undoing has limits of its own, also 10 previews and 5 times in 24 hours, and undoing an undo counts as one of them. The first undo of a restore is always possible: after 10 previews another one can be started every 10 minutes.

#### `GET /projects/:projectSlug/restores/:id` - Built

`{ id, status, at, before, person, startedAt, expiresAt, message, preview }`. `status` is `planning`, `ready`, `applying`, `done`, `failed`, or `canceled`; ask again while it is `planning` or `applying`. `message` says why a restore failed, or why it has to be confirmed again. A failed restore changed nothing. A preview expires after 24 hours.

`preview` is set while the status is `ready`:

- `seen` names this version of the preview and of the choices made in it, by any admin; send it to confirm.
- `counts` has the number of records by `heading` (`back`, `away`, `changed`, or `moved`) and `kind`. `flagged` counts those that readers can find again (`readable`), whose secrets are then shared with nobody (`unshared`), or that lose a picture (`lostPictures`). `readers` is `public`, `players`, or null.
- `exposures` lists records whose earlier texts show words that only authors can read now, or that are in a secret, each with a `choice` to make: `restore` or `keep`. `passages` has the first 20 and `more` counts the others. With `comesBack` the record was deleted, and `keep` brings it back without showing the words: secret, or without the section.
- `sittings` lists texts that were being written at that time, with the `choice` of the version from `after` (the default) or `before` it.
- `losesPlayer`, `unsavedTexts`, `people`, `writing`, `becomesPrivate`, and `alsoReadable` are what else the restore brings with it.
- `unexplained` lists records that history doesn't explain, and `taken` lists records with a part whose id is in use elsewhere. While there are any, the restore can't be confirmed.

#### `GET /projects/:projectSlug/restores/:id/records` - Built

The preview's records as `{ records, total }`, 50 at a time from `offset`. `heading`, `kind`, `flag`, and `q` (part of a name) filter them.

#### `PATCH /projects/:projectSlug/restores/:id` - Built

Stores choices: `{ "sittings": { "<id>": "after" }, "texts": { "<key>": "keep" } }`. Another version of a text that was being written makes the status `planning` again. So does the last missing choice in `texts` when a text is kept, because the preview then no longer lists that change; ask for the preview again before confirming.

#### `POST /projects/:projectSlug/restores/:id/apply` - Built

Confirms the preview named by `{ "seen": "..." }`. When the world was changed since the preview, or readers could read something that the preview didn't say, nothing is restored: the restore becomes `ready` again with a `message`, and has to be confirmed again. Refusals: 400 while a text in `exposures` has no choice, 409 when `seen` is out of date, the preview has expired, the history no longer goes back to that time, or records are `unexplained` or `taken`, 429 after 5 restores in 24 hours (undos have [their own limit](#post-projectsprojectslugrestores---built)), and 503 while nothing runs that could restore a world.

A restore that takes too long, or can't get the world to itself because others keep changing it, ends as `failed` with a `message` that says so. It isn't tried again by itself.

#### `DELETE /projects/:projectSlug/restores/:id` - Built

Cancels a preview (204). A restore that is being made gets 409.

---

### Members and invites

These routes answer 404 while `COLLABORATION_ENABLED` is off. They need a signed-in session: API keys and AI connections can't manage who belongs to a world, so none of these routes has an MCP tool. The levels are those of [World access](#world-access). Role names in messages follow the world's `kind`: Authors and Readers in a story, GMs and Players in a tabletop game, Designers and Readers in a video game.

#### `GET /projects/:projectSlug/members` - Built

Anyone with a role in the world. Returns `{ world, viewer, members, invites, allowance, playerPlaces, limitNotice }`.

- `world` is `{ slug, name, kind }`, and `viewer` is `{ userId, role, isAdmin }`.
- `members` lists the owner first, then Authors/GMs, then players. Each has `id` (null for the owner), `userId`, `name`, `username`, `email`, `avatarUrl`, `role` (`OWNER`, `AUTHOR`, or `PLAYER`), `isAdmin`, `status` (`ACTIVE` or `READ_ONLY`), `characters` (`{ id, slug, name }`), `abilities` (`{ comment, partyNotes }`, both true for the owner and Authors/GMs), `joinedAt`, `overLimit`, and `usesSeat`, which says whether they count toward the seats of the owner's plan. `email` is null unless the caller has admin rights, and `usesSeat` unless the caller is the owner.
- `invites` lists the pending invites, each with `id`, `role`, `isAdmin`, `email`, `character`, `url`, `sendFailed`, `expiresAt`, `createdAt`, and `createdBy`. `url` is the invite link, or null when only the owner can manage the invite or when the server's `JWT_SECRET` changed after it was made; resending the invite then gives it a link again. `sendFailed` is true when the latest email with the invite's link could not be sent. It is empty unless the caller has admin rights.
- `allowance` is the owner's plan and its limits, or null unless the caller is the owner: `{ billingEnabled, plan, planSource, paidPlan, teamPlanAvailable, includesAuthors, authorSeats: { used, total }, players: { used, held, limit } }`. `includesAuthors` says whether the plan has seats for other Authors/GMs, and `teamPlanAvailable` whether the owner has the Team plan or could buy it. `authorSeats` leaves out the owner's own seat. `paidPlan` is `{ plan, interval, seats, blocks }` for an owner who pays through Stripe, otherwise null; its `seats` count the owner. `held` counts the places pending player invites hold. A null `limit` means no limit, as while billing is off.
- `playerPlaces` is the `players` of `allowance`, or null unless the caller has admin rights.
- `limitNotice` and each member's `overLimit` are described in [Plan limits](#plan-limits-for-members).

#### `GET /projects/:projectSlug/members/me` - Built

The caller's own membership: `{ world, role, isAdmin, status, characters, viewingAs, abilities }`. `world` adds `description`, `theme`, and `ownerName`. `abilities` are false while the membership is read-only. While the caller [views the world as a player](#viewing-as-a-player), it describes that player, and `viewingAs` is `{ memberId, name }`.

#### `POST /projects/:projectSlug/members/invites` - Built

Admin rights. Invites one email address, for one use.

| Field           | Type    | Required | Notes                                                                 |
| --------------- | ------- | -------- | --------------------------------------------------------------------- |
| `role`          | enum    | yes      | `AUTHOR` or `PLAYER`                                                  |
| `email`         | string  | yes      | The address the invite is for, stored lowercased                      |
| `expiresInDays` | number  | yes      | `1`, `7`, or `30`                                                     |
| `isAdmin`       | boolean | no       | Author/GM invites: join with admin rights. True by default            |
| `characterId`   | string  | no       | Player invites: a character of this world, by id, assigned on joining |

**Response:** `{ invite, url, emailSent }`. `url` is the link, which the members list also returns. When `USER_EMAIL_ENABLED` is on, Loreum emails the link to `email` after the invite is saved, and `emailSent` is true. Accepting it takes an account whose verified address is `email`, or a code emailed there (`POST /invites/:token/code`).

A pending invite to the same address is revoked. An address that belongs to the owner or a member of the world is refused with 409. An Author/GM invite is refused with 403 when it comes from anyone but the owner, when the owner's plan has no seats (while billing is off, only a complimentary Team plan has them), and when every seat is taken, unless the address belongs to someone who already uses one. It doesn't hold a seat. A player invite holds a place from when it is made, so it is refused with 403 when no place is free. Each account can have 30 invite emails sent a day, and each address can receive 3 a day, counting `sam+1@` and `sam+2@` as `sam@`; past either, the invite is refused with 429. An email still queued when its invite is revoked or replaced is not sent.

#### `POST /projects/:projectSlug/members/invites/:inviteId/resend` - Built

Admin rights; only the owner changes an Author/GM invite. Emails the invite's link again, as above. The link stays the same. **Response:** `{ invite, url, emailSent }`. 404 for an invite that is no longer pending; 429 past the daily limits.

#### `DELETE /projects/:projectSlug/members/invites/:inviteId` - Built

Admin rights; only the owner revokes an Author/GM invite. An invite that was already accepted is refused with 409; remove the member instead. **Response:** 204.

#### `GET /invites/:token` - Built

No authentication needed. What the invite page shows: `{ world: { name, kind }, role, isAdmin, invitedBy, character, state, emailLock, yourWorldSlug }`, where `state` is `open`, `expired`, `revoked`, `used_up`, or `outdated` (made before invites named an address). `emailLock` is `{ hint, matchesYou, canEmailCode, codeSent }`: `hint` is the invited address masked, such as `s•••@gmail.com`, and `matchesYou` says whether the signed-in, verified caller has that address, or is null for a caller who is signed out. `canEmailCode` is false on a server without `USER_EMAIL_ENABLED`, and `codeSent` says whether the caller has an invite code that still works. `yourWorldSlug` is the world's slug when the signed-in caller already belongs to it, otherwise null. For an invite that isn't `open`, the answer is only `{ state }`, unless the signed-in caller already belongs to the world. 404 for a token that doesn't exist.

#### `POST /invites/:token/code` - Built

Signed-in session. Emails a 6-digit code to the invited address, for a caller whose own verified address is another one (204). The code works for 10 minutes and 5 tries, only for this invite and this caller, and replaces the caller's earlier code. `429` with `error: "code_rate_limited"` and `retryAfterSeconds` within a minute of the last code or past 5 an hour, and `429` past 10 codes a day to one address, 10 for one caller, or 5 for one caller to one address. 410 for an invite that no longer works; 409 when the caller owns the world, belongs to it, or has the invited address; 503 on a server without `USER_EMAIL_ENABLED`.

#### `POST /invites/:token/accept` - Built

Signed-in session. Joins the caller to the world and returns `{ projectSlug, role }`. A caller whose address isn't the invited one sends `{ "code": "042917" }` from the route above; 400 with `error: "code_wrong"`, or `"code_expired"` when the code expired, ran out of tries, was replaced, or was never sent. A member who was removed comes back with the invite's role. Refused, without using up the invite, with 410 when it has expired, was revoked, was used, or is outdated; 403 when the caller's address isn't verified, or isn't the invited one, compared without regard to case, and no code is given; 409 when the caller owns the world or already belongs to it; and 403 when the owner's plan has no free Author/GM seat or player place, or, for an Author/GM invite, no longer has seats at all. Someone who already uses a seat in another of the owner's worlds needs no new one.

#### `GET /memberships` - Built

Signed-in session. The worlds the caller belongs to without owning them: `[{ id, slug, name, description, kind, theme, ownerName, role, isAdmin, status, worldReadOnly }]`. `worldReadOnly` is true while the owner's plan makes the whole world read-only.

#### `PATCH /projects/:projectSlug/members/:memberId` - Built

The owner only. `{ role?, isAdmin? }` changes a member's role or admin rights and returns the member. Making a player an Author/GM needs a free seat on the owner's Team plan, and making an Author/GM a player needs a free player place (403 otherwise). A new Author/GM gets admin rights unless `isAdmin` says otherwise; `isAdmin` on a player is refused with 400. Characters stay assigned either way.

#### `PUT /projects/:projectSlug/members/:memberId/characters` - Built

Admin rights. `{ entityIds }` sets every character a player plays, replacing the current set: up to 50 ids of characters in this world. A character may have several players. Assigning characters to an Author/GM, or an id that isn't a character of the world, is refused with 400. Returns the member.

#### `PATCH /projects/:projectSlug/members/:memberId/abilities` - Built

Admin rights. `{ comment?, partyNotes? }` turns a player's commenting, and their party and session notes, on or off; what they already wrote stays. 400 for an Author/GM. Returns the member.

#### `DELETE /projects/:projectSlug/members/:memberId` - Built

Admin rights; only the owner removes an Author/GM. The member's characters stay in the world with no player, their history entries keep their name, and what was [revealed to them](#who-knows-what) rather than to a character is deleted for good. Their API keys and AI connections for the world end for good. An invite can bring them back, with the default abilities, and they then make new keys and connections. **Response:** 204.

#### `DELETE /projects/:projectSlug/members/me` - Built

Any member except the owner, who gets 403. The caller leaves the world, with the same effects as being removed from it. **Response:** 204.

#### `PUT /projects/:projectSlug/members/:memberId/preview` and `DELETE /projects/:projectSlug/members/preview` - Built

`PUT` (the owner and Authors/GMs) sets a cookie that makes `GET /images/:imageId` answer as the player `memberId` would, while the workspace [views the world as that player](#viewing-as-a-player); it answers 404 for anyone but a player of this world. `?at=<eventId>` previews at that event, as `x-loreum-view-as-at` does. `DELETE` clears the cookie. **Response:** 204.

#### Plan limits for members

While `BILLING_ENABLED` is on, the owner's plan limits a world's members. While it is off, players have no limit, and only an active complimentary Team plan has seats for Authors/GMs:

| Plan | Players in each world | Authors/GMs                                              |
| ---- | --------------------- | -------------------------------------------------------- |
| Free | 3                     | None                                                     |
| Pro  | 10                    | None                                                     |
| Team | 10 per seat           | One per seat beyond the owner's, across all their worlds |

The limits are in `PLAN_LIMITS` (`apps/api/src/billing/entitlements.service.ts`). An Author/GM in several of the owner's worlds takes one seat. Players who joined while billing was off, and those who were players when billing started, are grandfathered: they never count toward a limit and never become read-only, until the owner changes their role. So are Authors/GMs who joined before they needed a seat; later ones always count. When a complimentary Team plan ends while billing is off, its Authors/GMs keep editing.

When a plan stops covering everyone, such as after a downgrade, the owner is emailed, and everyone stays active for 30 days, or for the days left of the last notice when the plan covered everyone for less than 90 days since. `limitNotice` on the Members page is then `{ readOnlyAfter, passed, authors, players }`, where `authors` and `players` are `{ limit, count }` for the group that is over, or null. After `readOnlyAfter`, the members over the limit become read-only: those the owner didn't choose to keep, the most recently joined first. Each member's `overLimit` is `{ kept, staysActive }` while their group is over; both are shown only to callers with admin rights. When a seat or place frees up, a read-only member takes it.

`PUT /projects/:projectSlug/members/:memberId/kept` (the owner only) takes `{ kept }` and returns the Members page. Keeping an Author/GM keeps them in every world of the owner. It answers 404 while billing is off, and 409 when the member's group is within its limit or the owner already keeps as many as the limit. `GET /billing/me` reports the same notice as `membersOverLimit`, naming each world that is over.

---

### Comments and notes

These routes answer 404 while `COLLABORATION_ENABLED` is off. Any member of the world can call them, with a session or an API key; each call checks the caller's own access. Comments and notes are kept out of the world's history. A read-only member can read them and write nothing.

#### `GET /projects/:projectSlug/comments?targetModel=&targetId=` - Built

The comments on an entity, lore article, or timeline event (`targetModel` is `Entity`, `LoreArticle`, or `TimelineEvent`), as `{ target, threads, canComment }`. Each thread is a top-level comment with its `replies`. A comment's `audience` is `TABLE` (everyone who can read the record) or `AUTHORS` (the owner and Authors/GMs, its writer, and the writer of the comment it answers). A record the caller can't read gets 404, the same as one that doesn't exist. A deleted comment is listed, without its text, only while it has replies.

#### `GET /projects/:projectSlug/comments/recent?limit=` - Built

The newest comments the caller can read across the world (`limit` 1 to 50, default 20), each with its `target`.

#### `POST /projects/:projectSlug/comments` - Built

`{ targetModel, targetId, body, audience?, parentId? }`. `body` is Markdown with `[[links]]`, up to 10,000 characters, and `audience` is `TABLE` by default. A reply takes the audience of the comment it answers; replying to a reply answers its top-level comment. Refused with 403 for a player whose commenting is off and for a read-only member.

#### `PATCH /projects/:projectSlug/comments/:commentId` - Built

`{ body?, resolved? }`. Only the writer edits the text. The writer and the owner and Authors/GMs resolve a top-level comment; resolving a reply is refused with 400.

#### `DELETE /projects/:projectSlug/comments/:commentId` - Built

The writer, or the owner and Authors/GMs with admin rights, delete a comment. Its replies stay. **Response:** 204.

#### `GET /projects/:projectSlug/notes` - Built

The notes the caller can read, as `{ notes, total, canWrite, canWriteParty }`, filtered by `audience`, `mine`, `session` (`true` or `false`), and `eventId`. `limit` (50 by default, at most 100) and `offset` page. A list leaves out each note's `body`, which `GET .../notes/:noteId` has. A member can have 1,000 notes in one world. A note's `audience` is `PRIVATE` (its writer only; the owner and Authors/GMs can't read it), `GM` (its writer and the owner and Authors/GMs), or `PARTY` (everyone in the world). A session note names a timeline event in `timelineEventId`; `event` is null when the caller can't read the event.

#### `GET /projects/:projectSlug/notes/:noteId`, `POST /projects/:projectSlug/notes`, `PATCH /projects/:projectSlug/notes/:noteId`, `DELETE /projects/:projectSlug/notes/:noteId` - Built

A note has `title`, `body`, `audience`, `timelineEventId`, and `sessionDate` (`YYYY-MM-DD`). `POST` needs `title` and `body`, and `audience` is `PRIVATE` by default. Writing a `PARTY` note needs the party notes ability. Only the writer edits a note, except a `PARTY` session note, whose title and text anyone who may write party notes edits; only the writer changes the audience. Only the writer and the owner and Authors/GMs change `timelineEventId` and `sessionDate`, and nobody clears or changes an event they can't read. Send `baseUpdatedAt`, the `updatedAt` you loaded, to get 409 instead of overwriting a change saved since. The writer deletes a note, and the owner and Authors/GMs with admin rights delete shared notes. Deleting an account deletes its private notes; its shared notes and comments stay, from a deleted account.

#### `POST /projects/:projectSlug/notes/:noteId/add-to-world` - Built

Authors/GMs only. `{ to: "event" }` appends a session note, under its title as a heading, to its event's description; `{ to: "lore" }` makes a lore article about the event from the note's title and body. A note without an event is refused with 400. The change is recorded in history like any edit, and the note's `addedToWorld` names the record. `isAddedToWorld` is true while that history entry isn't undone; another attempt then gets 409. Undoing the copy in the history makes the note addable again.

#### `GET /projects/:projectSlug/notes/export` - Built

The caller's own notes as a JSON download (`format: "loreum-notes"`, `version: 1`).

### Email notifications

What the API emails people about in their worlds: at most one email per person and world in an hour, about what happened since they last opened the world. It holds the world's name, counts, and links. The settings routes answer 404 while `COLLABORATION_ENABLED` is off, and no such email is sent unless `USER_EMAIL_ENABLED` is on too.

#### `GET /notification-settings` - Built

Signed-in session. `{ emailsAvailable, worlds: [{ projectId, slug, name, level }] }`, for every world the caller owns or belongs to. `level` is `ALL`, `REPLIES` (replies in comment threads they wrote in, and records shared with them), or `NONE`. Until the caller chooses, it is `ALL` for an owner or Author/GM and `REPLIES` for a player or reader. `emailsAvailable` is false on a server without `USER_EMAIL_ENABLED`.

#### `PUT /notification-settings/:projectId` - Built

Signed-in session. `{ level }` sets the caller's own level for one world and returns its entry. 404 for a world the caller isn't in.

#### `GET /unsubscribe/:token`, `GET /unsubscribe/:token/details`, `POST /unsubscribe/:token` - Built

No authentication; the signed token in an email's link names the person and the world. `POST` sets that person's level for that world to `NONE`, whatever its body, and is also the target of the email's `List-Unsubscribe` header (RFC 8058 one-click). The `GET` routes change nothing: the first redirects to the web app's unsubscribe page, and `details` returns `{ worldName, off }`, as `POST` does. `worldName` is null once the person has left the world. 404 for a token this server didn't sign, which includes every earlier link after `JWT_SECRET` changes.

---

### Public Wiki

**Prefix:** `/worlds`

No authentication required. Only returns data from projects with `PUBLIC` or `UNLISTED` visibility. [Secret records](#secret-records), the `secrets` and `notes` fields, secret other names, secret status changes, and the deprecated `status` field are never exposed: a secret record's page answers 404, and lists, links, backlinks, search, maps, and the relationship map leave it out. A type whose `showSheetOnWiki` is false shows only its summary fields (see [The sheet on the public wiki](#the-sheet-on-the-public-wiki)). Entity articles carry `calculated` as the workspace does, worked out from what the wiki shows, and empty while the type's sheet is hidden.

#### Story cutoff

A world can show its story on the wiki up to a date (`publicUntil` in the [timeline config](#put-projectsslugtimeline-config---built)). Every route under `/worlds/:slug` then leaves out what is dated after it: timeline events and eras that start later, status changes and other names that start later, relationships that start later, and lore articles, scenes, and plot points tied to a hidden event, era, or scene. An event, era, name, or relationship that starts before the cutoff and ends after it is shown as still running, with its end left out (null; the relationship map draws it up to the cutoff). Entities whose life starts after the cutoff (by their public status changes) are left out everywhere, like a secret: their page answers 404, and lists, links, backlinks, search, and the map leave them out. Every other entity is shown by the name it goes by at the cutoff when an other name applies then, and its address is that name's slug; its main name, which may be a later one, isn't shown, and its stored slug still leads to the page. Chapters whose scenes are all hidden are left out, and `sequenceNumber` and `sortOrder` count only what is shown. A custom calendar's cutoff is labelled with the world's current labels. Records without a date are shown. The world overview gives the cutoff as `publicUntil` and counts only what is shown; an entity article adds `asOf: { date, displayName, age }`, the name that applies at the cutoff and the age then. Search, the search index, reference resolution (a reference to a hidden record or through a later name resolves to nothing), backlinks, and the relationship map follow it too. Lore articles and addresses made from a hidden name answer 404. Players read with the cutoff applied, as the wiki does; the owner and Authors/GMs see everything in the workspace, the REST routes under `/projects`, and MCP.

Text is shown as written: a description written before the cutoff that names a later event or name still shows those words, unlinked. A scene published later but set before the cutoff (a flashback) is shown, because only its event's date counts.

#### `GET /worlds` - Built

List public worlds a page at a time. Unlisted and private worlds are never listed.

| Query    | Default   | Meaning                                                                                                                                                |
| -------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `q`      | none      | Case-insensitive text found in the name, description, or credited name.                                                                                |
| `sort`   | `updated` | `updated` (latest change first), `active` (most changes in the last 7 days), `newest` (latest created), `records` (most entities), or `name` (A to Z). |
| `limit`  | 24        | Worlds per page, 1 to 60.                                                                                                                              |
| `offset` | 0         | Worlds to skip; pass the previous page's `nextOffset`.                                                                                                 |

Response: `{ worlds, nextOffset }`. Each world has `id`, `name`, `slug`, `description`, `credit`, `recordCount` (entities), and `updatedAt` (ISO time of its latest history entry or of the last save that extended one, or of its own settings if later). `nextOffset` is null on the last page. The `active` window is 7 days because the Free plan keeps 7 days of history.

#### `GET /worlds/:slug` - Built

Get the public world overview: `{ id, name, slug, description, visibility, theme, updatedAt, credit, types, counts, publicUntil, publicUntilAt, calendar }`. `publicUntilAt` is the cutoff's position on the timeline, or null without a cutoff. `calendar` says how the world writes dates: `mode`, `prefix`, `suffix`, `beforeZeroPrefix`, `beforeZeroSuffix`, `zeroSide`, and `timelineCalendar`, as in the [timeline config](#get-projectsslugtimeline-config---built), plus `start` and `end`, the world's timeline range as positions (era years in a standard calendar, the world's own values in a custom one), each null when the author hasn't set it.

#### `GET /worlds/:slug/entities` - Built

List public entities. Optional `?type=` filter. Each entity has `names`: its non-secret other names in order, as `{ name }`.

#### `GET /worlds/:slug/entities/:entitySlug` - Built

Get a public entity with relationships, timeline events, lore articles, `names` (its non-secret other names in order), and `statuses` (its non-secret status changes in timeline order). Both use the shapes above without `secret`. `:entitySlug` may be another address of the entity, as in [Entity addresses](#entity-addresses), and `slug` in the response is the current one.

`sourceRelationships` (each with `targetEntity`) and `targetRelationships` (each with `sourceEntity`) carry the [relationship](#relationships) fields `id`, `kind`, `meaning`, `label`, `targetLabel`, `bidirectional`, `description`, `start`, `end`, `period`, `sourceAge`, and `targetAge`. Ages count only non-secret status changes. Memberships are relationships with `kind: "membership"`; the article has no separate member lists. A character's `gender` is always returned, and its `pronouns` are null while the world doesn't use pronouns.

`speciesCharacters` is as in the [workspace](#get-projectsprojectslugentitiesslug---built), with the characters the public can see.

#### `GET /worlds/:slug/entities/:entitySlug/species-characters` - Built

The same list, 50 characters from `?offset=`.

#### `GET /worlds/:slug/relationships` - Built

Every relationship of the world, each with the fields above and with `sourceEntity` and `targetEntity`.

#### `GET /worlds/:slug/family-tree` - Built

The family tree of a public world, in the shape of [`GET /projects/:projectSlug/family-tree`](#get-projectsprojectslugfamily-tree---built), without secrets and up to the story cutoff.

#### `GET /worlds/:slug/galaxy` - Built

The relationship map of a public world, in the shape of [`GET /projects/:projectSlug/galaxy`](#get-projectsprojectsluggalaxy---built). Secret other names and secret status changes are left out, so lives, ages, and statuses come only from non-secret status changes, and an event's `entityIds` don't count secret ones.

#### `GET /worlds/:slug/maps` - Built

The world's maps as in [`GET /projects/:projectSlug/maps`](#maps), without maps of a place the story cutoff hides.

#### `GET /worlds/:slug/maps/:mapSlug` - Built

A map's view as in the workspace, within the story cutoff: events, eras, scenes, and entities the cutoff hides are left out, and so are routes to a place it hides and journeys (with their routes) that leave from one. [Secret layers](#map-layers-and-regions) and regions of hidden records are left out too. Deaths come only from non-secret status changes. The slider's range ends at the cutoff.

#### `GET /worlds/:slug/timeline` - Built

Timeline events with era and entity info, in the workspace list's order. Each entity has `displayName` and `age`, worked out as in the workspace from non-secret names and status changes only. `statusChanges` lists the non-secret status changes at each event, without `secret`.

#### `GET /worlds/:slug/search-index` - Built

Everything a reader can open, for in-browser search. Entity entries carry `otherNames`, their non-secret other names in order.

#### `GET /worlds/:slug/eras` - Built

#### `GET /worlds/:slug/lore` - Built

#### `GET /worlds/:slug/lore/:loreSlug` - Built

#### `GET /worlds/:slug/storyboard` - Built

Returns `{ plotlines: [...], works: [...] }`. A plotline leaves out the plot points nothing has been written in: those whose `title` equals their `label` (ignoring case and outer spaces), with no description and no link to a shown scene, event, place, or entity. The points that are shown are numbered from 1 without gaps. `guidance`, `targetPosition`, and `structureName` are never included.

---

## Writing together

While `CO_EDITING_ENABLED` is off, the routes answer 404 and the socket doesn't exist. Only signed-in sessions can use them; API keys and AI connections can't. The rooms of texts and records are for the owner and Authors/GMs, and every member can get a ticket for the page they have open. The types are in `packages/types/src/collab`.

#### `POST /projects/:projectSlug/collab/tickets` - Built

`{ model, id, field?, schemaVersion? }`. With `field`, a ticket for editing that text together: `description`, `backstory`, or `notes` of an `Entity`, `content` of a `LoreArticle` or `Scene`, `description` or `thematicStatement` of a `Plotline`, or `synopsis` of a `Work`. Without it, a ticket for the record's own room, which shows who has the record open; `model` may then also be `TimelineEvent`, `Relationship`, `Quest`, `Conversation`, `Map`, or `StyleGuide`, whose `id` is the world's. `schemaVersion` is required with `field`: the `COLLAB_SCHEMA_VERSION` that the page was built with.

**Response:** `{ room, ticket, userId, mode, epoch }`. The ticket admits this session to this room once, within 60 seconds. `userId` is the person it admits. A page that another account opened must not use it, because the server would take what that page sends for this person's. `mode` is `read` for a read-only member or in a read-only world, and `edit` otherwise. A player gets 403 whatever the record is, an unknown record answers 404, and the route answers 503 while this server is not accepting sockets, or when a later release stored the text's document.

`epoch` names the text's document, and is null for a record's room. A copy that a browser kept from another epoch can't be merged, because its text would be repeated. Compare the epochs before loading such a copy into a document that joins.

A text that can't be edited together answers 409 with one of these as `error`:

- `schema_changed`: the page was built with another `schemaVersion`. Reload it, and merge nothing.
- `too_complex`: the text can't be shown with formatting, or has too many paragraphs, list items, or table cells to be edited together. Edit it in the record's form.

#### `POST /projects/:projectSlug/collab/page-tickets` - Built

`{ page?: { kind, id? } }`. A ticket for the room of an open page, which tells it when to load again. `kind` is `Entity`, `LoreArticle`, `Plotline`, or `Work` with the record's `id`, or `Timeline`, `Relationships`, or `Storyboard` without one. An author can leave out `page`, and hears of every change in the world. A player must send it, and hears of a change only when what they may read of that page is different. A player gets the same 404 for a record that is hidden from them and one that doesn't exist.

The response is that of `collab/tickets`, with `epoch` null.

#### `WebSocket /collab` - Built

Speaks the Hocuspocus protocol: `room` is the document name and `ticket` the token, and one socket can join several rooms. The request must come from the web app's origin (403 otherwise). It is refused with 429 after too many connections from one address, and with 503 while this server is not accepting sockets or is full.

- A refused ticket gives the reason `ticket`, `access`, `gone`, `full`, or `unavailable`.
- Stateless messages hold JSON: `{ type: "roster", you, people }` when someone joins or leaves, and `{ type: "saving", save }` followed by `{ type: "saved", save }` around each save. Once "saved" arrives, everyone who reads the record reads the changes.
- `{ type: "unsaved", save, reason, message }` comes in place of "saved" when the text can't be saved as it is: `too_long`, `too_complex`, or `refused`, such as a new secret section over the limit. `message` says it in words for the authors. The server keeps the changes, also after a restart, and the next save that fits holds them. Someone who joins a text that holds such changes gets the message too, with the number of the last save, which can be 0.
- `{ type: "sections-separated", ids }`: nobody can read these secret sections, though no author decided that. Each is a copy, was pasted from another text, or came back after it was removed and no longer has its readers. Only connections with the mode `edit` get it, when a section is added and on joining. It always lists all of them.
- A client that sends `{ type: "save-now" }` as a stateless message makes the server save at once, and gets `saving` and `saved` (or `unsaved`) as the answer, also when there was nothing to save. Send it after each sync, because a save that ended while the client was away was not announced to it.
- `{ type: "changed" }` in a page's room: load the page's data again. It is sent on every joining, because a change can have been missed before, and at most every 2 seconds afterwards. An author's page can get `texts` with it, the ids of records: only their texts were saved since the last message, so a page that shows none of them has nothing to load.
- A client in a record's room sends `{ type: "editing", editing }` when it opens or closes one of the record's forms or texts. The people in that room's roster have `editing` accordingly.
- A client sends `{ type: "sections-seen", ids }` once an author has seen that notice. Until then, or until someone shares the section, the notice is sent again to everyone who joins.
- In awareness, the server writes `user` and keeps only `cursor` from what a client sends.
- Close codes: 1012, connect again with new tickets, because the server restarts, the text's document was started again under another epoch, the server lacks a change that the client's last one builds on, or it removed content from the client's last change that no editor writes, which has the reason `content removed`; 4403, access changed or the record is gone, so ask for new tickets, whose answers say what is left; 4413, the text is too large; 4429, a limit was reached.

---

## MCP Server

Loreum is a remote [Model Context Protocol](https://modelcontextprotocol.io) server built into the API as a stateless Streamable HTTP endpoint (SDK v2, protocol 2026-07-28 with the 2025-era fallback, so every current client works). Each project has its own URL, which is also the OAuth resource identifier:

```
https://api.loreum.app/v1/mcp/<project-slug>
```

Self-hosted instances serve the same endpoint at `${PUBLIC_API_URL}/v1/mcp/<project-slug>`. The older project-less URL `/v1/mcp` still accepts API keys.

### Authentication

Two credentials are accepted as `Authorization: Bearer …`:

| Credential         | Prefix  | How you get it                                                                    | Notes                                                                               |
| ------------------ | ------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| OAuth access token | `lrma_` | The MCP client runs the OAuth 2.1 flow; the user approves in the web consent page | Bound to one project URL (RFC 8707). Rejected everywhere else, including `/v1/mcp`. |
| Project API key    | `lrm_`  | Settings → Connect AI and API keys                                                | For scripts / header-only clients. Must match the project in the URL.               |

Unauthenticated or invalid requests get `401` with

```
WWW-Authenticate: Bearer realm="loreum", error="invalid_token", resource_metadata="https://api.loreum.app/.well-known/oauth-protected-resource/v1/mcp/<slug>"
```

which is how claude.ai, Claude Code, Cursor and other clients discover the authorization server automatically.

Permissions are `READ_ONLY` or `READ_WRITE` (OAuth scopes `read` / `write`), chosen by the user at consent or when creating a key. Read-only credentials do not see write tools in `tools/list`.

A credential acts as the person who created it, with that person's role in the world when each request arrives (see [World access](#world-access)). The owner and Authors/GMs can connect, and so can players whose "AI connections" ability is on. A read-only member's credential reads only, whatever permission it was given. A credential whose creator has left the world, or may no longer connect, gets `401` with `invalid_token`. The owner sees and revokes every API key and connected app of the world; anyone else sees and revokes only their own.

### OAuth 2.1 authorization server

| Endpoint                                                 | Purpose                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /.well-known/oauth-authorization-server`            | RFC 8414 metadata (issuer = `PUBLIC_API_URL`)                                                                                                                                                                                                                                            |
| `GET /.well-known/oauth-protected-resource/v1/mcp/:slug` | RFC 9728 metadata for one project                                                                                                                                                                                                                                                        |
| `POST /v1/oauth/register`                                | RFC 7591 dynamic client registration (public or confidential clients). At most 30 a minute per IP, which leaves room for hosted clients that share addresses; a client with no grant is deleted a day after its registration or its last authorization request, and after a week at most |
| _(client_id = https URL)_                                | Client ID Metadata Documents: the document at that URL is fetched (SSRF-hardened, cached 1h) and used as the registration; always a public client                                                                                                                                        |
| `GET /v1/oauth/authorize`                                | Validates the request, redirects to `${WEB_URL}/authorize` (consent page)                                                                                                                                                                                                                |
| `GET/POST /v1/oauth/consent`                             | Consent page support (cookie session + CSRF). `GET` lists the worlds the user can connect: those they own, then those they belong to where their role can connect, each with `ownerName`. `POST` for a world the user can't connect answers 403                                          |
| `POST /v1/oauth/token`                                   | `authorization_code` (PKCE S256 required) and `refresh_token` grants                                                                                                                                                                                                                     |
| `POST /v1/oauth/revoke`                                  | RFC 7009                                                                                                                                                                                                                                                                                 |
| `GET /v1/projects/:slug/connections`                     | Connected apps for a project (cookie auth): every app for the owner, and their own for anyone else                                                                                                                                                                                       |
| `DELETE /v1/projects/:slug/connections/:id`              | Disconnect an app (revokes all of its tokens); members disconnect only their own                                                                                                                                                                                                         |

Design notes:

- Access tokens (1h), refresh tokens (90d, rotating) and authorization codes (10min, single use) are opaque and stored as SHA-256 hashes. Reuse of a consumed code or refresh token revokes the whole connection, except that a refresh token works again for 30 seconds after its first use, so a client that refreshes twice at once stays connected. A connection ends a year after the user approved it, and the client then asks for approval again.
- Redirect URIs are matched exactly, except loopback (`http://localhost`, `http://127.0.0.1`) where the port is ignored per RFC 8252 so Claude Code's ephemeral-port callback works.
- The `iss` parameter is included in authorization responses (RFC 9207).
- Token and revocation endpoints accept `client_secret_basic`, `client_secret_post`, and `none` (public clients with PKCE).

### Client setup

Claude (web, desktop, mobile): Settings → Connectors → Add custom connector → paste the project URL → approve in Loreum.

Claude Code:

```sh
claude mcp add --transport http loreum https://api.loreum.app/v1/mcp/<project-slug>
# or with an API key instead of signing in:
claude mcp add --transport http loreum https://api.loreum.app/v1/mcp/<project-slug> \
  --header "Authorization: Bearer lrm_your_api_key"
```

Cursor and other JSON-configured clients (OAuth is discovered from the URL):

```json
{
  "mcpServers": {
    "loreum": { "url": "https://api.loreum.app/v1/mcp/<project-slug>" }
  }
}
```

### Tools

All tools are scoped to the credential's project; there is no `projectSlug` parameter. Every tool has a `title`, `readOnlyHint`, and `destructiveHint`. Results are JSON text with internal fields (`projectId`, timestamps) stripped and keys whose value is null left out, so an absent key means no value; domain errors come back as tool errors with a plain message.

Read (all credentials):

| Tool                                 | Input                                      | Returns                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_project`                        | —                                          | The payload of `GET /projects/:slug/summary`                                                                                                                                                                                                                                                                                      |
| `search_project`                     | `query`, `types?`, `limit?`                | Every kind of record in the world, best match first, with excerpts. See [Search](#search)                                                                                                                                                                                                                                         |
| `list_entities`                      | `type?`, `q?`                              | Entities with type fields, tags, other names, and status changes; `q` matches any name                                                                                                                                                                                                                                            |
| `get_entity`                         | `entitySlug`                               | Entity hub: other names, status changes, relationships read from its side with periods and its age at each start, events, lore, tags, field values with pools, table rows and their ids, and calculated values, gallery                                                                                                           |
| `get_entity_field_schema`            | `entityType`                               | A built-in type's `kinds`, `fieldSchema`, and `showSheetOnWiki`                                                                                                                                                                                                                                                                   |
| `get_world_templates`                | —                                          | The templates offered when a world is created, with their types, fields, and relationship labels                                                                                                                                                                                                                                  |
| `get_ready_made_types`               | —                                          | The types Loreum can add, which of them the world has, and how many characters have a species written as text. Not offered to players                                                                                                                                                                                             |
| `get_entity_types`                   | —                                          | Custom item types and field schemas, with `showSheetOnWiki`                                                                                                                                                                                                                                                                       |
| `get_built_in_types`                 | —                                          | The built-in types with their colours                                                                                                                                                                                                                                                                                             |
| `get_entity_type_deletion_impact`    | `slug`, `entities?`                        | What deleting a custom type with its entities would remove. Not offered to players                                                                                                                                                                                                                                                |
| `list_tags`                          | —                                          | Tags                                                                                                                                                                                                                                                                                                                              |
| `search`                             | `query`                                    | ChatGPT connector contract: `{ results: [{ id, title, url }] }` as structuredContent + text                                                                                                                                                                                                                                       |
| `fetch`                              | `id`                                       | ChatGPT connector contract: `{ id, title, text, url, metadata }` for `entity:` / `lore:` / `timeline:` / `scene:` / `quest:` / `conversation:` ids                                                                                                                                                                                |
| `list_relationships`                 | `entitySlug?`                              | Graph edges with both labels, kind, period, and each side's age at the start                                                                                                                                                                                                                                                      |
| `get_tree`                           | `typeSlug?`, `link?`                       | Which way a skill tree or tech tree reads, where authors put its cards and level lines, and what records need because of those                                                                                                                                                                                                    |
| `list_lore_articles`                 | `q?`, `category?`, `entitySlug?`           | Article summaries                                                                                                                                                                                                                                                                                                                 |
| `get_lore_article`                   | `articleSlug`                              | Full article                                                                                                                                                                                                                                                                                                                      |
| `list_lore_categories`               | —                                          | Lore categories in index order, with article counts                                                                                                                                                                                                                                                                               |
| `get_timeline`                       | `entitySlug?`, `significance?`             | Events in order with `statusChanges`; each entity has `displayName` when an other name applies                                                                                                                                                                                                                                    |
| `get_timeline_event`                 | `eventId`                                  | One event, with `statusChanges` and `displayName` per entity                                                                                                                                                                                                                                                                      |
| `get_timeline_event_deletion_impact` | `eventId`                                  | What players or the public would start to see if the event were deleted. Not offered to players                                                                                                                                                                                                                                   |
| `list_eras`                          | —                                          | Eras                                                                                                                                                                                                                                                                                                                              |
| `get_storyboard`                     | —                                          | Plotlines + works with chapters                                                                                                                                                                                                                                                                                                   |
| `get_plotline`                       | `plotlineSlug`                             | Plotline with plot points                                                                                                                                                                                                                                                                                                         |
| `list_plot_structures`               | —                                          | Built-in and own plot structures with their beats                                                                                                                                                                                                                                                                                 |
| `get_work`                           | `workSlug`                                 | Work with chapters                                                                                                                                                                                                                                                                                                                |
| `list_scenes`                        | `chapterId`                                | Scenes with their outline, draft status, POV, location, plotline, and word count; prose comes from `get_scene_manuscript`                                                                                                                                                                                                         |
| `get_scene_manuscript`               | `sceneId`, `offset?`, `maxCharacters?`     | One scene's prose a page at a time, with its `contentHash` and the previous and next scene                                                                                                                                                                                                                                        |
| `get_style_guide`                    | —                                          | The world's style guide                                                                                                                                                                                                                                                                                                           |
| `list_maps`                          | —                                          | Maps with their image, the place each shows, and pin counts                                                                                                                                                                                                                                                                       |
| `get_map`                            | `mapSlug`, `at?`, `within?`, `entitySlug?` | A map with its layers, pins, routes, regions, and journeys, with lengths when the map has a scale; with `at`, where entities are then (`onTheWay` with progress during a journey) and the events and scenes within `within` of it; with `entitySlug`, the places that entity went, with `byRoute` on a stop reached along a route |

Write (`READ_WRITE` only). There is one write tool per kind of record, plus `delete`. Each write tool's input is an object of optional lists, one per operation, and each list item takes the same fields as the REST DTO of that operation. `world` takes single objects, since a world has one of each setting.

| Tool            | Lists, in the order a call runs them                                                                                                                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `entities`      | `create`, `update`, `add_members`                                                                                                                                                                                                                                                                                              |
| `relationships` | `create`, `update`, `arrange_tree`                                                                                                                                                                                                                                                                                             |
| `timeline`      | `create_eras`, `update_eras`, `shift_eras`, `create_events`, `update_events`                                                                                                                                                                                                                                                   |
| `lore`          | `create_categories`, `update_categories`, `reorder_categories` (one object), `create_articles`, `update_articles`                                                                                                                                                                                                              |
| `story`         | `create_plotlines`, `update_plotlines`, `create_works`, `update_works`, `create_chapters`, `update_chapters`, `reorder_chapters`, `create_scenes`, `update_scenes`, `reorder_scenes`, `write_manuscripts`, `create_plot_points`, `update_plot_points`, `reorder_plot_points`, `save_plot_structures`, `update_plot_structures` |
| `tags`          | `create`, `update`                                                                                                                                                                                                                                                                                                             |
| `entity_types`  | `create`, `update`, `set_built_in_colors`, `set_built_in_fields`, `add_ready_made`                                                                                                                                                                                                                                             |
| `gallery`       | `add`, `update`, `reorder`                                                                                                                                                                                                                                                                                                     |
| `maps`          | `create`, `update`, `set_layers`, `place_pins`, `set_routes`, `set_regions`                                                                                                                                                                                                                                                    |
| `world`         | `project`, `style_guide`, `timeline_config`, `credit` (one object each)                                                                                                                                                                                                                                                        |
| `delete`        | `items`: 1 to 100 `{ kind, slug?, id?, name?, characterSlug?, locationSlug?, entities?, moveTo? }`                                                                                                                                                                                                                             |

Inputs mirror the REST DTOs (entities and lore articles accept `tags`, which are created on demand; entity `create` and `update` accept `names` with the [other names](#other-names) rules and `statuses` with the [status changes](#status-changes) rules, and `update` replaces each list unless it sends `namesPatch` or `statusesPatch` to add, change, or remove single entries; the `status` field of `character` and `organization` is deprecated; scenes accept `content` prose). To avoid replacing a text that changed since the client read it, updates of entities, lore articles, plotlines, and works accept `shownTexts`, the texts as they were read, and scene updates and manuscript writes accept `baseContentHash`; when either is out of date, the call is refused and nothing is saved. A character's `gender` and `pronouns` follow the REST rules, including the "Use pronouns" setting, which `world`'s `project` object sets as `usePronouns`. MCP doesn't relabel: when an entity `update` moves a character's gender to another group, its result adds `relabelSuggestions`, the labels on the character's side that could change, which the client applies with `relationships` `update` after asking the author. `relationships` `create` and `update` take `label`, `targetLabel`, `kind`, `meaning`, `start`, and `end` with the [relationship rules](#relationship-rules), and the deprecated `bidirectional`; `update` also takes `swapEnds`. `entities` `add_members` takes `organizationSlug`, `characterSlug`, `role` (up to 100 characters), `start`, and `end`, and returns the membership relationship. Entities, relationships, timeline events, eras, and lore articles take `secret` on `create` and `update` (see [Secret records](#secret-records)). Entities, timeline events, and lore articles take `sections` in the REST shape (see [Secret sections](#secret-sections)). Custom field values follow the [field value rules](#post-projectsprojectslugentity-types---built), including row changes (`{ add, update, remove }`) that change single table rows without sending the whole table; `get_entity` lists row ids. `entity_types` `create`, `update`, and `set_built_in_fields` take the [sheet field types](#post-projectsprojectslugentity-types---built) and `showSheetOnWiki`, and `set_built_in_fields` may leave out `fieldSchema` to change only `kinds` or the switch. `world`'s `project` object takes `kind`, and it and `credit` need admin rights. Every operation calls the same service as its REST route, so it is recorded in history and can be undone. `mcp-parity.spec.ts` maps every REST write route to a tool, a list of a write tool, or a kind of `delete`, or to the reason it has none: creating or deleting a world, credentials, membership, account settings, and the OAuth protocol.

In `maps`, layers are named: `layer` on a pin, route, or region is a layer's name, and `set_layers` adds a layer or changes the one with that name (`newName` renames it), then applies `order`, the names of all the layers. `set_regions` draws regions, or changes the ones with the given `id`, with their `shapes` in the format of [the REST route](#map-layers-and-regions).

`delete` takes items of these kinds: `entity`, `entity_type`, `era`, `lore_article`, `plotline`, and `work` by `slug`; `relationship`, `timeline_event`, `plot_point`, `plot_structure`, `chapter`, and `scene` by `id`; `tag` and `lore_category` by `name`; `gallery_image` by the entity's `slug` and the image's `id`; `quest` and `conversation` by `slug`, while `QUESTS_ENABLED` is on; `map` by `slug`, `map_pin` by the map's `slug` and `locationSlug`, and `map_route`, `map_region`, and `map_layer` by the map's `slug` and the item's `id`; and `org_member` by the organization's `slug` and `characterSlug`, which deletes the character's membership relationship and is refused, listing the relationship ids, when the pair has more than one. `entity_type` items also take `entities` (`move` or `delete`) and `moveTo`, as `DELETE .../entity-types/:slug` does. An item with a field its kind doesn't use is refused. Removing an organization member is a `delete` kind because it discards the membership, so every removal goes through the one destructive tool. A call covers one kind of record (or, for `delete`, any kinds), so a change that spans tools, such as new entities and the events that link them, takes one call per tool, each undone on its own; values from one call's results go into the next call.

How a write or delete call runs:

- **One transaction.** All items run in order in one database transaction, through `AuditLedgerService.batch`. `PrismaService.runInSharedTransaction` makes every query made through the services during the call join it, including reads, so a later item sees what an earlier one wrote, and each service's own transaction runs inside it. An empty list is skipped. A call makes at most 100 changes across all its lists and must finish within two minutes. A call that may rename a record whose references are rewritten (an entity, entity type, event, or quest `name`, or a lore article `title`) takes the world's rename lock first, so renames run one at a time. Other calls wait only for changes to the same records. A change to more than 200 records, such as a rename that many texts link to, locks the whole world for as long as it runs, once the edits in flight are done. While a rename or such a change holds the lock that a write needs, the write waits up to 10 seconds, without holding a database connection, and is then refused with the try-again error. So every other save in the world waits for a change to more than 200 records, and is refused when that takes longer. Writes that lock the same records in different orders can still deadlock; Postgres rolls one back (40P01, or 40001 for a serialization failure), and the ledger runs that transaction again, up to three times with a short random pause. Every write goes through `AuditLedgerService.transact` or `batch`, so this covers REST, MCP, and undo alike. Only when the attempts run out does the client get the try-again error (409 over REST). A wait that reaches the lock timeout is not run again; the client gets the try-again error at once. A rename doesn't wait for other writes, so a link to the old name that another write adds while the rename runs isn't rewritten. Links resolve by name when they are read, so such a link shows as unresolved, as if the rename had come first, and the write's `references` report lists it.
- **Validation.** The tool checks its own arguments before writing anything. An unknown list, an unknown field in an item or a delete item, or an invalid value is refused, and so is a later reference by the old slug or name to a record that an earlier list in the same call renamed (for lore categories this stops a second category being created). Slugs and ids come from list, search, and get results; tool descriptions tell clients not to guess them.
- **Failures.** Every refusal has one shape: `{ error: "<where> failed, so nothing was saved: <reason>", failed }`. For one item, `<where>` is `update[1]` and `failed` is `{ list, index }`. For a whole list, such as one with more than 100 items, or for a `world` object, `<where>` is the list's name (`create`, `project`, or `items` for `delete`) and `failed` is `{ list }`. For a problem with the call as a whole, `<where>` is the tool's name and there is no `failed`, as in `timeline failed, so nothing was saved: unknown list "update_event"; known: create_eras, ...`. Validation problems use the same shape, with the field path in the reason: `create[1] failed, so nothing was saved: type: Invalid option: ...`; an unknown field at any depth, such as `names.0: unknown field "nickname"`, is refused too. An empty `world` object is refused with "send at least one field". If an item fails while running, the transaction rolls back.
- **History cap.** A call that would record more history entries than the world's plan keeps (its changes plus any links its renames rewrite) is refused before anything is saved, since retention would prune it whole and it could never be undone.
- **Results.** `{ historyEntryId, results }`. A write tool's `results` has the lists that were sent, in run order, each with one result per item in input order (`world` keys hold one result). `delete` returns `results` as an array in item order.
- **History.** Every ledger entry a call writes shares one `operationId`. The first entry opens it and has `batch: true`; its id is `historyEntryId`. Undoing that entry undoes the whole call, newest change first (entries are ordered by `ledger_entries.sequence`), and is refused when any record the call changed was changed again afterwards.
- **Annotations.** `delete` and `undo_change` are destructive (`destructiveHint: true`; undoing a create deletes the record). Every other tool sets `destructiveHint: false` explicitly, because MCP clients assume `true` when it is missing.

History tools. `list_history` is offered to every connection, as `GET .../history` answers read-only API keys; `undo_change` needs a read-write credential:

| Tool           | Input                                                      | Returns                                                                                                                                                                                                                                                                               |
| -------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_history` | `targetModel?`, `targetId?`, `limit?` (max 200), `offset?` | `{ entries, total }`, newest first, as `GET .../history` with `at`, `lastChangedAt`, `actor` (`type`, `label`, and `person`, the name of the person behind the change), `contributors` (names), `summary`, `changes`, `operationId`, `batch`, `undoes`, but without the raw snapshots |
| `undo_change`  | `entryId`                                                  | The UNDO entry; same rules, conflict messages, and `notices` as `POST .../history/:id/undo`                                                                                                                                                                                           |

Quests and conversations, registered while `QUESTS_ENABLED` is on, by the rules in [Quests and conversations](#quests-and-conversations):

| Tool                 | Input                                  | Returns                                                          |
| -------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| `list_quests`        | -                                      | As `GET .../quests`                                              |
| `get_quest`          | `questSlug`                            | As `GET .../quests/:questSlug`, with the records that link to it |
| `list_conversations` | -                                      | As `GET .../conversations`. Not offered to players               |
| `get_conversation`   | `conversationSlug`                     | As `GET .../conversations/:slug`. Not offered to players         |
| `list_story_facts`   | -                                      | As `GET .../story-facts`. Not offered to players                 |
| `check_story`        | -                                      | As `GET .../story-check`. Not offered to players                 |
| `story_facts`        | Lists `create`, `update`, `merge`      | Each fact as it is after the change                              |
| `conversations`      | Lists `create`, `update`, `edit_lines` | Each conversation without its lines                              |
| `quests`             | Lists `create`, `update`, `edit_flow`  | Each quest without its flowchart                                 |

The write tools run as the other write tools do. They take slugs where REST takes entity and conversation ids: `giverSlug`, `locationSlug`, `characterSlugs`, `conversationSlug`, and `speakerSlug`. In `edit_flow` and `edit_lines`, a client gives each new row a short name of its own as the `id` and uses that name in the rest of the item; the result's `ids` maps each name to the id it was saved under. Conditions and outcomes are given by the fact's id, as `conditions` and `outcomes`, or in words, as `onlyIf` and `makesTrue`.

Who knows what, by the rules in [Who knows what](#who-knows-what). Not offered to players:

| Tool                      | Input                                | Returns                                                                                |
| ------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------- |
| `get_knowledge`           | `kind`, `target` (slug or id)        | As `GET .../knowledge/:kind/:id`, with the world's `players` and their characters      |
| `get_character_knowledge` | `characterSlug`                      | As `GET .../knowledge/characters/:id`                                                  |
| `knowledge`               | `change`, `players_now` (one object) | For each `change`, who knows it now; for `players_now`, the players' present as stored |

A `change` item names one record and lists `reveal` and `hide`; recipients it doesn't name stay as they are, and a `reveal` for someone who knows it already changes only the fields it sends. The other write tools don't take `knowledge`: to change a text that someone must no longer read, `hide` the record from them first.

Comments and notes, registered while `COLLABORATION_ENABLED` is on. They act as the credential's user, by the rules in [Comments and notes](#comments-and-notes), outside the world's history:

| Tool             | Input                                                                                           | Returns                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `list_comments`  | `kind?` (`entity`, `lore`, or `event`), `record?`, `limit?`                                     | With `kind` and `record`, that record's threads; without them, `{ comments }`, the newest in the world |
| `add_comment`    | `kind`, `record`, `body`, `audience?`, `parentId?`                                              | The comment                                                                                            |
| `update_comment` | `commentId`, `body?`, `resolved?`                                                               | The comment                                                                                            |
| `delete_comment` | `commentId`                                                                                     | `{ deleted }`                                                                                          |
| `list_notes`     | `audience?`, `mine?`, `session?`, `eventId?`, `limit?`, `offset?`, `noteId?`                    | As `GET .../notes`; with `noteId`, that note and its text                                              |
| `write_note`     | `noteId?`, `title?`, `body?`, `audience?`, `timelineEventId?`, `sessionDate?`, `baseUpdatedAt?` | The note. Without `noteId` it creates one, which needs a `title`                                       |
| `delete_note`    | `noteId`                                                                                        | `{ deleted }`                                                                                          |

`record` is an entity's or lore article's slug or id, or a timeline event's id. `list_comments` and `list_notes` are read tools; the others need a read-write credential and are marked destructive only for the deletes.

Player connections. A player's connection reads through the [player view](#what-players-see), and gets one "not found" for hidden and missing records alike. While the world's `playersSeeStoryboard` is on it has `get_storyboard`, `get_plotline`, `get_work`, and `get_scene_manuscript`, which answer as [the player routes](#the-storyboard-for-players) do; `get_work` leaves out the scenes' text, which `get_scene_manuscript` reads once the work is published. It is not offered the other storyboard tools, or any of them while the setting is off, nor `get_style_guide`, `get_entity_type_deletion_impact`, or `get_timeline_event_deletion_impact`. With a read-write credential its write tools are `entities` with only `update` (the fields a player may change, on their assigned characters), `gallery` (`add`, `update`, and `reorder` on those characters), `upload_image`, and `undo_change` on their own entries. It is offered none of the comment and note tools that write.

Images:

| Tool           | Input                                                                                           | Returns                                                                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upload_image` | `url` or `data` (base64 or a base64 data URL), or `images`: up to 10 of `{ url }` or `{ data }` | `{ id, url, width, height, contentType, byteSize }`, as `POST .../images` returns; for `images`, `{ results }` in input order, each `{ ok: true, ...those fields }` or `{ ok: false, error }` |

`upload_image` stores images exactly as `POST /projects/:projectSlug/images` does: the type is detected from the bytes, the 8 MB and storage limits apply, and the resized copies are made. For a `url`, the API fetches only https URLs, resolves the host and refuses it unless every address is public (no private, loopback, link-local, unique-local, CGNAT, multicast, or unspecified IPv4 or IPv6 addresses, including IPv4-mapped IPv6), and connects to the address it checked so a changed DNS answer cannot send the request elsewhere. It follows at most 3 redirects and checks each one the same way, stops reading past 8 MB, and gives up after 15 seconds. `upload_image` isn't a list operation: it fetches a URL and stores a file outside the database, which a rolled-back transaction couldn't remove. Its `images` form stores up to 10 images, 4 at a time, keeps the ones that succeed when others fail, and counts as one request against the MCP rate limit. The `gallery` lists and `delete`'s `gallery_image` kind return the whole gallery per item, as the REST gallery routes do. `world`'s `timeline_config` changes only the fields passed, `null` clears a field, and `start` must be less than `end`; its result is the calendar settings and the `dateGuide` that `get_project` reports. `get_entity` includes the entity's `gallery` in the REST shape.

Resource: `loreum://project/overview` (same payload as `get_project`).

### Rate limiting

Requests with a valid credential are rate limited per person rather than per IP, with one count for all of a person's keys and connections, so many users behind one hosted assistant's egress range do not throttle each other. Searches have lower limits, counted per person. See Rate limits and fair use.

---

## Rate limits and fair use

A request that an API key or OAuth access token signs in is counted for the person it acts as, with one count for all of their keys and connections, so many users behind one hosted assistant do not throttle each other. Everything else is counted per client IP, including a request signed in with a session, a token sent to a route that doesn't take it, and a token that is unknown, expired, or revoked: sending a different made-up token with each request does not escape the IP limit. The counters are shared by every API process. Going over any one window answers `429 Too Many Requests` with `error: "rate_limited"` in the body and a `Retry-After` header in seconds; wait that long before retrying.

| Route class     | Per second | Per 10 seconds | Per minute |
| --------------- | ---------- | -------------- | ---------- |
| Default         | 10         | 50             | 200        |
| MCP             | 40         | 200            | 1,000      |
| Search          | 8          | 40             | 150        |
| Image downloads | 60         | 300            | 1,200      |
| Project export  | 2          | 5              | 10         |
| Metrics scrape  | 2          | 10             | 30         |

Each window starts at a client's first request in it and resets when it ends. If Redis is unavailable, the API allows requests instead of refusing them. The MCP tools `search_project` and `search` are also held to the search limits, with one count per person for all their keys and connections; a refusal there is a tool error. The Stripe webhook (`POST /billing/webhook`) is not limited: its signature authenticates every delivery, and Stripe sends events in bursts.

Scheduled backups of your own projects are fine. A well-behaved job:

- Uses a read-only API key for the project.
- Runs one full export of a project a day at most, checking `GET /projects/:slug/export/allowance` first when it has lost track of its last one, and otherwise calls `GET /projects/:slug/export` with `since` set to the last cursor and `If-None-Match` set to the last ETag, keeping the new cursor from a `304`'s `Loreum-Export-Cursor` header, and running a full export only after a `410`.
- Downloads only the image ids missing from its last backup.
- Waits for `Retry-After` after a `429`, decides what to do next from the body's `error` code, and backs off exponentially after a `5xx`.

A project with thousands of entities and images fits these limits: the data is one request, and each new image is one request. There is no separate bandwidth quota. Operators are alerted when one client is refused repeatedly, downloads an unusually large number of image bytes in an hour, or requests many exports in a day.

### How much a world can hold

On every plan, a world holds up to 100 MB of records and text, 20,000 images, and 1,000 comments on one record. A change that makes a full world larger is refused with 400; edits that don't make it larger, and deletes, still work. A name, title, tag, or date in a request has at most 500 characters. Public lists give the first 300 characters of a linked record's `summary`.

---

## Configuration

### Required Environment Variables

| Variable               | Description                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `DATABASE_URL`         | PostgreSQL connection string                                                               |
| `JWT_SECRET`           | Secret key for JWT signing; in production, a random value of 32 or more characters         |
| `GOOGLE_CLIENT_ID`     | Google OAuth client ID                                                                     |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret                                                                 |
| `GOOGLE_CALLBACK_URL`  | Google OAuth callback URL                                                                  |
| `CORS_ORIGIN`          | Allowed origin for CORS                                                                    |
| `API_PORT`             | API port (default: 3021)                                                                   |
| `API_HOST`             | IP address the API listens on (default: 127.0.0.1)                                         |
| `NODE_ENV`             | `production` or `development`                                                              |
| `R2_ENDPOINT`          | Cloudflare R2 S3 endpoint, `https://<account-id>.r2.cloudflarestorage.com`                 |
| `R2_ACCESS_KEY_ID`     | R2 token access key (object read and write on the bucket)                                  |
| `R2_SECRET_ACCESS_KEY` | R2 token secret                                                                            |
| `R2_BUCKET`            | Private bucket for uploaded images. The API refuses to start without the four R2 variables |

### Optional Environment Variables

| Variable                                                                | Default                  | Description                                                                                                                                                                 |
| ----------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_ACCESS_TTL`                                                        | `2h`                     | JWT expiration                                                                                                                                                              |
| `TOKEN_ROTATION_MINUTES`                                                | `100`                    | Token rotation interval                                                                                                                                                     |
| `SESSION_TTL_DAYS`                                                      | `60`                     | Session TTL                                                                                                                                                                 |
| `REDIS_URL`                                                             | `redis://localhost:6379` | Redis connection                                                                                                                                                            |
| `COOKIE_DOMAIN`                                                         | -                        | Cookie domain scope                                                                                                                                                         |
| `PUBLIC_API_URL`                                                        | `http://localhost:3021`  | Public API origin; OAuth issuer and base of every MCP URL. Must be exactly what clients paste                                                                               |
| `WEB_URL`                                                               | `CORS_ORIGIN`            | Web app origin (consent page, post-login redirect)                                                                                                                          |
| `OAUTH_ACCESS_TOKEN_TTL_SECONDS`                                        | `3600`                   | MCP OAuth access token lifetime                                                                                                                                             |
| `OAUTH_REFRESH_TOKEN_TTL_SECONDS`                                       | `7776000`                | MCP OAuth refresh token lifetime (90 days)                                                                                                                                  |
| `OAUTH_ALLOWED_REDIRECT_URIS`                                           | -                        | Extra redirect URIs accepted for any client (comma separated)                                                                                                               |
| `BILLING_ENABLED`                                                       | `false`                  | Enforce plan features/limits. Off = every account has everything                                                                                                            |
| `COLLABORATION_ENABLED`                                                 | `false`                  | World members, invite links, comments, notes, and secret records. Off, those routes answer 404 and the owner is a world's only role. See DEPLOYMENT.md before turning it on |
| `CO_EDITING_ENABLED`                                                    | `false`                  | The co-editing socket and its tickets. See DEPLOYMENT.md before turning it on                                                                                               |
| `QUESTS_ENABLED`                                                        | `false`                  | Quests and conversations. Off, their routes answer 404 and their MCP tools aren't registered. See DEPLOYMENT.md before turning it on                                        |
| `SECRET_SECTIONS_ENABLED`                                               | `false`                  | Creating [secret sections](#secret-sections). Off, only creating is refused; turn it on once the previous deploy color has drained.                                         |
| `MAP_LAYERS_ENABLED`                                                    | `false`                  | Making a [map layer](#map-layers-and-regions) secret. Off, only that is refused; turn it on once the previous deploy color has drained.                                     |
| `WORLD_RESTORE_ENABLED`                                                 | `false`                  | [Restoring a world](#restoring-a-world). See DEPLOYMENT.md before turning it on                                                                                             |
| `WORLD_RESTORE_WORKER`                                                  | `in-process`             | `separate` when a process of its own restores worlds. See "Restore worker" in DEPLOYMENT.md                                                                                 |
| `R2_KEY_PREFIX`                                                         | (empty)                  | Folder for new image objects, e.g. `dev/` to keep development uploads apart                                                                                                 |
| `DATABASE_POOL_SIZE`                                                    | `10`                     | Postgres connections per API process; all processes together must fit `max_connections`                                                                                     |
| `DATABASE_LOCK_TIMEOUT_MS`                                              | `10000`                  | How long a request waits for a lock held by other work before it gets a retryable 409                                                                                       |
| `TRUST_PROXY`                                                           | -                        | Proxies whose forwarding headers name the client: `loopback` (the default), `cloudflare`, IP addresses, or CIDR ranges. See DEPLOYMENT.md                                   |
| `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN`                            | -                        | Zone and API token (Cache Purge permission) used to purge images from Cloudflare's cache; purges are skipped without them                                                   |
| `BULLMQ_PREFIX`                                                         | `bull`                   | Optional prefix of the job queue keys in Redis, to separate several Loreum instances on one Redis server                                                                    |
| `IMAGE_LINK_TTL_SECONDS`                                                | `3600`                   | How long the signed image links in a project export work, from 60 seconds to 7 days                                                                                         |
| `EXPORT_CURSOR_SECRET`                                                  | -                        | Key that signs project export cursors. Required in production                                                                                                               |
| `METRICS_PORT`                                                          | -                        | Port of the Prometheus metrics server on 127.0.0.1. Off without it                                                                                                          |
| `SENTRY_DSN`                                                            | -                        | GlitchTip or Sentry DSN for error reports. Off without it                                                                                                                   |
| `SENTRY_ENVIRONMENT`                                                    | `NODE_ENV`               | Environment name on error reports                                                                                                                                           |
| `SENTRY_TRACES_SAMPLE_RATE`                                             | `0`                      | Share of requests traced, 0 to 1; 0 reports errors only                                                                                                                     |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_CALLBACK_URL`    | -                        | Discord sign-in; on when all three are set. See DEPLOYMENT.md                                                                                                               |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_CALLBACK_URL` | -                        | LinkedIn sign-in; on when all three are set. See DEPLOYMENT.md                                                                                                              |
| `ALERT_WEBHOOK_URL`                                                     | -                        | Slack- or Discord-compatible webhook that receives alerts                                                                                                                   |
| `ALERT_EMAIL_TO`                                                        | -                        | Deprecated. Comma-separated addresses that receive operator alerts while no admin has turned them on                                                                        |
| `SMTP_HOST`                                                             | -                        | SMTP server for outbound email; without it emails are logged, not sent                                                                                                      |
| `SMTP_PORT`                                                             | `465`                    | SMTP port: 465 uses implicit TLS, any other port requires STARTTLS                                                                                                          |
| `SMTP_USER`, `SMTP_PASSWORD`                                            | -                        | SMTP login, set together or not at all                                                                                                                                      |
| `MAIL_FROM`                                                             | -                        | Sender for outbound email; required with `SMTP_HOST`                                                                                                                        |
| `ABUSE_THROTTLED_PER_5_MIN`                                             | `100`                    | Refused requests from one client in 5 minutes that raise an alert                                                                                                           |
| `ABUSE_IMAGE_GIB_PER_HOUR`                                              | `5`                      | GiB of images sent to one client in an hour that raise an alert                                                                                                             |
| `ABUSE_EXPORTS_PER_DAY`                                                 | `50`                     | Exports requested by one client in a day that raise an alert                                                                                                                |
| `ABUSE_SOCKET_REFUSALS_PER_5_MIN`                                       | `50`                     | Co-editing sockets of one client refused or closed over a limit in 5 minutes that raise an alert                                                                            |

---

## Gaps & Planned Work

Features referenced in the MCP tools or product spec that don't have REST endpoints yet:

| Gap                    | Notes                                                                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Scene.styleNotes`     | Field not yet in schema                                                                                                                                                                                                                                 |
| `Character.voiceNotes` | Field not yet in schema                                                                                                                                                                                                                                 |
| Pagination             | Two list endpoints page: `GET /projects/:slug/history` takes `limit` (50 by default, at most 200) and `offset` and returns `{ entries, total }`, and `GET /worlds` takes `limit` and `offset` and returns `nextOffset`. Other lists return every record |
