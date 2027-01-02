# Deployment Guide

How to deploy Loreum to production.

## Infrastructure

| Service     | Provider        | Purpose                                     |
| ----------- | --------------- | ------------------------------------------- |
| Application | Home-lab server | API + Web in blue/green slots behind Caddy  |
| Database    | PostgreSQL 18   | Primary data store                          |
| Cache/Queue | Redis 7         | Session cache, BullMQ job queue             |
| Storage     | Cloudflare R2   | Images, file uploads                        |
| Backups     | Cloudflare R2   | Nightly encrypted database and env backups  |
| Monitoring  | Healthchecks.io | Alerts when a nightly backup fails or skips |
| CDN         | Cloudflare      | Static assets, tunnel/proxy                 |
| Email       | Cloudflare      | Email Service, over SMTP                    |
| Payments    | Stripe          | Subscriptions, checkout                     |
| DNS         | Cloudflare      | loreum.app                                  |

## Environment Variables

### Root (Docker Compose)

```env
POSTGRES_USER=
POSTGRES_PASSWORD=
POSTGRES_DB=loreum
# Optional. Redis asks for this password when it is set. The API then needs
# it in REDIS_URL; see "Redis password" below before you set or change it.
REDIS_PASSWORD=
# Required while OpenSearch's security plugin is on (the default; see
# OPENSEARCH_DISABLE_SECURITY). It becomes the initial password of the
# admin user, and the container's health check logs in with it.
OPENSEARCH_ADMIN_PASSWORD=
# Optional. "true" turns the security plugin off: plain HTTP, no login.
# Only for local development.
OPENSEARCH_DISABLE_SECURITY=false
```

OpenSearch 2.12 and later refuse to start with the security plugin on and
no initial admin password. The password needs at least 8 characters,
including an uppercase letter, a lowercase letter, a digit, and a special
character, and OpenSearch's strength check must rate it strong, which
rules out dictionary words and simple patterns. A long random value passes,
for example `printf 'Os-%s!7Q' "$(openssl rand -hex 16)"`. OpenSearch reads
it only when it first sets up its security index, so changing it later
does not change the admin password. The production server has it set.

Compose publishes Postgres, Redis, and OpenSearch on `127.0.0.1` only. The
API runs on the same host and connects through localhost; use an SSH
tunnel to reach them from another machine.

#### Redis password

The API signs in with the password in `REDIS_URL`, and Redis accepts a
connection that sends a password it doesn't ask for. Set the password in this
order, so the API never loses Redis for longer than the container's restart:

1. Make one with `openssl rand -hex 32`. It has no characters that a URL has
   to escape.
2. Put it in the API's settings as
   `REDIS_URL=redis://default:<password>@localhost:<REDIS_PORT>`, and deploy.
3. Wait until the previous slot has stopped. Its processes still connect
   without the password.
4. Set `REDIS_PASSWORD` in the compose settings and run
   `docker compose up -d loreum-redis`. The data is kept. Jobs wait and rate
   limits are off for the few seconds Redis takes to restart.
5. Check that `docker compose ps` shows Redis as healthy, and that the API's
   `/v1/ready` answers 200.

A slot whose settings lack the password can't use Redis afterwards, so clear
`REDIS_PASSWORD` and recreate the container before you go back to such
settings. Other programs that read this Redis, such as a metrics exporter,
need the password too.

### API (`apps/api/.env`)

```env
DATABASE_URL=postgresql://...
REDIS_URL=redis://...
# Optional. The IP address the API listens on; 127.0.0.1 when unset, which a
# proxy on the same host reaches. In a container, or for a proxy on another
# host, set the address it connects to, or 0.0.0.0 for all of them.
API_HOST=127.0.0.1
# Required. Signs sessions, emailed codes, and links. In production the API
# refuses to start unless it is a random value of 32 or more characters, such
# as the output of: openssl rand -hex 32. Changing it signs everyone out and
# breaks the invite and unsubscribe links in emails already sent.
JWT_SECRET=
CSRF_SECRET=
# MCP / OAuth: the exact public origins clients use (HTTPS in production)
PUBLIC_API_URL=https://api.loreum.app
WEB_URL=https://loreum.app
# Plans and Stripe; see "Billing with Stripe" below. Six STRIPE_*
# settings are all or nothing, and BILLING_ENABLED=true needs them. The two
# STRIPE_PRICE_TEAM_* prices are optional, and put Team on sale.
BILLING_ENABLED=false
# Local and staging servers only. "true" lets billing run with a test-mode
# key, with which anyone can get a paid plan with a test card.
# BILLING_ALLOW_STRIPE_TEST_MODE=true
# World members, invite links, secrets, comments, and notes. Turn on only
# after the previous deploy color is drained; see the 0.13.0 upgrade note.
COLLABORATION_ENABLED=false
# Creating secret sections in a text. Turn on only after the previous deploy
# color is drained; see the 0.15.0 upgrade note.
SECRET_SECTIONS_ENABLED=false
# Making a map's layer secret. Turn on only after the previous deploy color is
# drained; see the 0.16.0 upgrade note.
MAP_LAYERS_ENABLED=false
# Optional. "true" opens the co-editing socket at /v1/collab, where the owner
# and Authors/GMs write in one text together. Off by default. See "Co-editing
# sockets" below. Turn on only after the previous deploy color is drained;
# see the 0.17.0 upgrade note.
CO_EDITING_ENABLED=false
# Restoring a whole world to an earlier time. Turn on only after the previous
# deploy color is drained; see the upgrade note on restoring a world.
WORLD_RESTORE_ENABLED=false
# Optional. "separate" when a process of its own restores worlds
# (dist/src/restore-worker.js); ops/deploy/ecosystem.config.cjs sets it. By
# default the API's process does. See "Restore worker" below.
# WORLD_RESTORE_WORKER=in-process
STRIPE_SECRET_KEY=
# The publishable key (pk_...) of the same account and mode. Without it,
# people pay on Stripe's own page.
STRIPE_PUBLISHABLE_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_PRO_MONTHLY=
STRIPE_PRICE_PRO_YEARLY=
STRIPE_PRICE_STORAGE_ADDON=
STRIPE_PRICE_STORAGE_ADDON_YEARLY=
STRIPE_PRICE_TEAM_MONTHLY=
STRIPE_PRICE_TEAM_YEARLY=
# Optional. The customer portal's settings in Stripe (bpc_...); the account's
# default ones when unset.
STRIPE_PORTAL_CONFIGURATION=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=https://api.loreum.app/v1/auth/google/callback
# Optional. Discord and LinkedIn sign-in, each on when its three variables
# are set and USER_EMAIL_ENABLED is true. See "Sign-in providers" below.
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
DISCORD_CALLBACK_URL=https://api.loreum.app/v1/auth/discord/callback
LINKEDIN_CLIENT_ID=
LINKEDIN_CLIENT_SECRET=
LINKEDIN_CALLBACK_URL=https://api.loreum.app/v1/auth/linkedin/callback
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
R2_ENDPOINT=
# Optional, positive integers. Postgres connections per API process, and how
# long a request waits for a lock before it gets a retryable 409.
DATABASE_POOL_SIZE=10
DATABASE_LOCK_TIMEOUT_MS=10000
# Optional. The same random value as the web app's. With it, the API asks
# the web app at WEB_URL to refresh a world's wiki pages after each change.
WIKI_REVALIDATE_SECRET=
# Optional. Proxies whose forwarding headers name the client: loopback,
# cloudflare, IP addresses, or CIDR ranges, comma-separated. Defaults to
# loopback. See "Client IPs" below.
TRUST_PROXY=loopback,cloudflare
# Required in production. Signs project export cursors so clients cannot
# forge them; a random string of 32 or more characters.
EXPORT_CURSOR_SECRET=
# Optional. Prefix of every job queue key in Redis; "bull" (BullMQ's own
# default) when unset. Only needed to separate several Loreum instances
# (staging, review) that share one Redis server: give each its own.
BULLMQ_PREFIX=
# Optional. How long a project export's signed image links work, in seconds
# (60 to 604800); 3600 by default.
IMAGE_LINK_TTL_SECONDS=
# Optional. Cloudflare zone id and an API token with the Zone > Cache Purge
# permission, so the API can remove images from the edge cache when they stop
# being public. Without them, purges are skipped and logged.
CLOUDFLARE_ZONE_ID=
CLOUDFLARE_API_TOKEN=
# Optional. Port of the Prometheus metrics server, which listens on
# 127.0.0.1 only. Off when unset. See "Monitoring" below.
METRICS_PORT=9464
# Optional. GlitchTip DSN for error reports; off when unset.
# SENTRY_ENVIRONMENT defaults to NODE_ENV. SENTRY_TRACES_SAMPLE_RATE (0 to 1)
# defaults to 0, which reports errors only.
SENTRY_DSN=
SENTRY_ENVIRONMENT=production
# Optional. Slack- or Discord-compatible URL that receives operator alerts.
ALERT_WEBHOOK_URL=
# Set by ops/deploy/ecosystem.config.cjs for each blue/green slot; leave them
# out of .env. Set together: the slot's name, and the file that names the
# live slot. The API runs its queue workers only while its slot is live.
# LOREUM_SLOT=
# LOREUM_LIVE_SLOT_FILE=
# Optional. Email over SMTP. Without SMTP_HOST the API logs each email
# instead of sending it. With it, MAIL_FROM is required, and the API refuses
# to start without it. SMTP_PORT defaults to 465, which
# uses implicit TLS; on any other port the server must offer STARTTLS.
# SMTP_USER and SMTP_PASSWORD are set together, or both left empty for a
# server that takes no login. Changing provider means changing these
# settings only. For Cloudflare Email Service, MAIL_FROM must be on a domain
# onboarded to Email Sending, and SMTP_PASSWORD is a Cloudflare API token
# with the "Email Sending: Edit" permission; SMTP_USER is the literal string
# api_token.
SMTP_HOST=smtp.mx.cloudflare.net
SMTP_PORT=465
SMTP_USER=api_token
SMTP_PASSWORD=
MAIL_FROM=Loreum alerts <alerts@loreum.app>
# Optional. "true" once SMTP delivers to any user's address, which Discord
# and LinkedIn sign-in need for their verification codes, and which emails
# world invites (without it, inviters copy the link). With it, the API
# refuses to start in production without SMTP_HOST. Off by default.
USER_EMAIL_ENABLED=true
# Optional, and deprecated. Comma-separated addresses that receive operator
# alerts while no admin has turned them on (see "Operator alerts" below).
# Remove it once an admin has; a later release stops reading it.
ALERT_EMAIL_TO=ops@example.com
```

Each API process and restore worker opens up to `DATABASE_POOL_SIZE` connections, plus 3 for
reading committed state while a change is saved (since 0.13.0). That sum
times the number of these processes, plus room for migrations and scripts,
must stay below Postgres `max_connections`. The API
refuses to start if either variable is set to something other than a positive
integer. Co-editing uses up to 6 of the `DATABASE_POOL_SIZE` connections, so
keep it at 10 or more while `CO_EDITING_ENABLED` is on.

### Web (`apps/web/.env`)

```env
NEXT_PUBLIC_API_URL=
# Optional; must equal the API's WIKI_REVALIDATE_SECRET
WIKI_REVALIDATE_SECRET=
# Optional. The API's address on this machine, used by server-side
# rendering; NEXT_PUBLIC_API_URL when unset. Production: the API's port.
API_INTERNAL_URL=http://127.0.0.1:3021/v1
# Optional. The site's public address, used in the sitemap and in links to
# pages for search engines; https://loreum.app when unset. Built into the
# bundle.
NEXT_PUBLIC_SITE_URL=
# Optional. GlitchTip DSN for error reports from the browser and the server.
# Built into the bundle, so set it before `next build`. Off when unset.
NEXT_PUBLIC_SENTRY_DSN=
# Optional. Defaults to NODE_ENV.
NEXT_PUBLIC_SENTRY_ENVIRONMENT=production
```

The web app reads `API_INTERNAL_URL` when it starts (`next start` loads
`.env`); it is not built into the bundle, so changing it needs a restart,
not a rebuild. In blue/green slots the PM2 config sets it to the slot's own
API, overriding `.env`. `NEXT_PUBLIC_API_URL` is built
in, so changing it needs a rebuild.

Without `WIKI_REVALIDATE_SECRET`, public wiki pages show a change up to a
minute after it is saved, and never more than two minutes after. With it set
in both apps, the next visit after a change shows it. A failed refresh
request is logged as a warning by the API and the page refreshes on that
schedule instead. Creator profiles always refresh on that schedule.

## Sign-in providers

Google sign-in is required. Discord and LinkedIn are optional: each one is
on when its client ID, client secret, and callback URL are all set and
`USER_EMAIL_ENABLED` is `true`, and the sign-in page shows its button only
then. The API refuses to start when only some of a provider's three
variables are set.

Each provider sends the browser back to one callback URL on the API.
Register both URLs with the provider, and set the callback variable to the
one for that environment:

| Provider | Production                                         | Local development                                 |
| -------- | -------------------------------------------------- | ------------------------------------------------- |
| Google   | `https://api.loreum.app/v1/auth/google/callback`   | `http://localhost:3021/v1/auth/google/callback`   |
| Discord  | `https://api.loreum.app/v1/auth/discord/callback`  | `http://localhost:3021/v1/auth/discord/callback`  |
| LinkedIn | `https://api.loreum.app/v1/auth/linkedin/callback` | `http://localhost:3021/v1/auth/linkedin/callback` |

Each provider account is its own Loreum account, and nothing is linked or
joined by email. A provider account's first sign-in creates an account,
unless an account with a verified address already gives the same address.
Then the API creates nothing and the sign-in page tells the user to sign in
the way they created the account. It names the existing account's providers
only when the provider signing in says it verified the address, so a
provider account carrying someone else's address learns nothing about how
they sign in. Accounts that never verified their address do not block a new
one, so nobody can lock an address's owner out by claiming it first. Accounts
that already share an address, from before this rule, keep working.

An address counts as verified when Google verified it. Discord's
verification has been abused to claim other people's addresses, so Discord
and LinkedIn accounts, and Google accounts whose address Google did not
verify, are emailed a 6-digit code. Until the account enters it, the API
refuses it everything except reading itself, the verification routes, and
signing out, including API keys, the MCP endpoint, and OAuth consent. A code
expires after 10 minutes or 5 wrong tries; an account can have one code sent
a minute to the same address and 5 an hour. In a day, an account can have 10
codes sent, 5 of them to one address, and an address gets at most 10.
`outbound_emails` records each code email's subject, which does not contain
the code.

The admin storage script (`admin:storage`) takes an email or a username.
When several accounts give the email, it lists their usernames and changes
nothing.

To sign an account out of every browser, run
`pnpm --filter api admin:end-sessions <email|username>` in the live slot. The
account's API keys and connected AI apps keep working; its owner revokes those
in each world's settings.

### Discord

1. In the [Discord Developer Portal](https://discord.com/developers/applications),
   create an application.
2. On its **OAuth2** page, copy the client ID, reset and copy the client
   secret, and add both redirect URLs.
3. Set `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, and
   `DISCORD_CALLBACK_URL`. The API asks for the `identify` and `email`
   scopes.

### LinkedIn

1. In the [LinkedIn Developer Portal](https://www.linkedin.com/developers/apps),
   create an app. LinkedIn requires a company page for it, and a page admin
   must verify the app.
2. On the **Products** tab, add **Sign In with LinkedIn using OpenID
   Connect**.
3. On the **Auth** tab, copy the client ID and primary client secret, and
   add both URLs under **Authorized redirect URLs for your app**.
4. Set `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, and
   `LINKEDIN_CALLBACK_URL`. The API asks for the `openid`, `profile`, and
   `email` scopes.

## Build & Deploy

Production deploys with `ops/deploy/loreum-deploy` (see "Blue/green
deploys"), which runs these steps in the idle slot. The commands below are
for other setups.

```sh
# Apply database migrations and regenerate the Prisma client.
# db:migrate runs `prisma migrate dev`, which is for development only.
pnpm --filter api exec prisma migrate deploy
pnpm --filter api exec prisma generate

# Build all packages (shared packages first, then the API and web app)
pnpm build

# One-off backfills that a release asks for (safe to re-run)
pnpm --filter api db:backfill-references
pnpm --filter api db:backfill-word-counts
pnpm --filter api images:backfill-variants
pnpm --filter api db:backfill-slugs --apply
pnpm --filter api db:backfill-name-slugs --apply
pnpm --filter api db:backfill-event-locations
pnpm --filter api db:backfill-actor-users
pnpm --filter api db:backfill-sheet-options --apply
pnpm --filter api images:backfill-sha256
pnpm --filter api images:remove-metadata

# Start production
pnpm --filter api start
pnpm --filter web start
```

`pnpm --filter web start` (or `npm run start` in `apps/web`) listens on
`127.0.0.1:3020` only. The web app trusts `CF-Connecting-IP` to name the
visitor, so nothing but the tunnel or a reverse proxy on the same host may
reach it; point the tunnel at `http://localhost:3020` or
`http://127.0.0.1:3020`. Don't start it with a bare `next start`, which
listens on every interface.

### Backfills

Some releases add an index over existing content and ask for a one-off backfill
after migrating. Each backfill is idempotent, so running it twice, or on a
fresh database, is harmless.

| Release                           | Command                                               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| References (`content_references`) | `pnpm --filter api db:backfill-references`            | Indexes `[[...]]` references in existing entities, lore, events, and storyboard text so backlinks and rename rewriting cover content written before the release.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Manuscripts (`scene_manuscript`)  | `pnpm --filter api db:backfill-word-counts`           | Stores the word count of scene prose written before the release, so scene, chapter, and work totals include it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Image sizes (`image_variants`)    | `pnpm --filter api images:backfill-variants`          | Generates the 160, 640, and 1600 pixel WebP copies of images uploaded before the release. Reads and writes R2, so it needs the R2 variables; until an image is processed, every size request gets its original. Exits non-zero and names any image it could not process; run it again to retry them.                                                                                                                                                                                                                                                                                                                                     |
| Native-script slugs               | `pnpm --filter api db:backfill-slugs --apply`         | Gives records whose slug is empty or starts with "-" (names the old slug rules emptied, such as "Фортуна") a slug from the current rules. Without `--apply` it prints the changes and writes nothing. `--include-accented` also re-slugs names with accented Latin letters whose slug lost the letter ("padm-amidala" becomes "padme-amidala"); old addresses of re-slugged records stop working. It writes no history entries.                                                                                                                                                                                                          |
| Other-name slugs (`name_slugs`)   | `pnpm --filter api db:backfill-name-slugs --apply`    | Stores the address of other names saved before the release, so their addresses lead to their entities again. Until it runs, an address made from an older other name returns 404. Without `--apply` it prints the changes and writes nothing.                                                                                                                                                                                                                                                                                                                                                                                            |
| Event locations (`maps`)          | `pnpm --filter api db:backfill-event-locations`       | Sets the location of each event that has none and exactly one location participant, as the `20261230000200_event_locations_backfill` migration does, for events the previous release saved during the deploy.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Image fingerprints (`sha256`)     | `pnpm --filter api images:backfill-sha256`            | Stores the SHA-256 of image files (originals and resized copies) stored before 0.13.0, which exports list as `sha256`. Reads every such file from R2, so it needs the R2 variables. It reads 8 files at once and hashes each as it streams, so it holds little memory. Its time is set by R2's latency and the link: about 5 to 6 minutes per 10,000 images at about 50 ms per read, and longer on a slow link, where it is about the images' total stored size divided by the bandwidth. Until a file is processed, exports list its `sha256` as null. Exits non-zero and names any file it could not read; run it again to retry them. |
| History people (`ledger_entries`) | `pnpm --filter api db:backfill-actor-users`           | Records the person behind history entries written before 0.13.0: the user, or the user who created the API key or AI connection. Entries whose user, key, or connection was deleted stay without one. It works in batches of 5,000 entries and skips entries that already name a person.                                                                                                                                                                                                                                                                                                                                                 |
| Sheet options (`fieldSchema`)     | `pnpm --filter api db:backfill-sheet-options --apply` | Converts the options 0.12 saved in types' fields to the 0.13.0 ones: a number shown as an ability score becomes a score box with a calculated modifier, and a signed number gets the signed format. Records' values and other types are left alone. Run it only after 0.12 has stopped serving. Without `--apply` it prints how many it would convert and writes nothing. It works in batches of 100 types and writes no history entries, so undoing a change to a type's fields from before the conversion brings the old options back; run it again to convert them.                                                                   |
| Codes for spaces (0.17.0)         | `pnpm --filter api db:backfill-space-codes --apply`   | Removes the codes `&#x20;` that earlier releases wrote for spaces at the start and end of lines, from texts and their history. Run it only after 0.16 has stopped serving. Without `--apply` it prints how many it would clean and writes nothing. Exits non-zero and names any record it could not clean; run it again to retry them.                                                                                                                                                                                                                                                                                                   |
| Picture metadata (0.22.0)         | `pnpm --filter api images:remove-metadata`            | Removes metadata, such as where a photo was taken, from the original files of pictures uploaded before 0.22.0. Reads and writes R2 and purges Cloudflare, so it needs the variables of both. Run it only after 0.21 has stopped serving; see the 0.22.0 upgrade note.                                                                                                                                                                                                                                                                                                                                                                    |
| Story facts (`story_facts`)       | `CALL story_facts_backfill();` in `psql`              | Makes a story fact of each condition and result that quests and conversations have in words, as the `20270302000100_story_facts_backfill` migration does. It works in batches of 500, skips what already has its facts, and is safe while people write.                                                                                                                                                                                                                                                                                                                                                                                  |

The references migration also creates `ledger_entries_operationId_idx` with a
plain `CREATE INDEX`, which blocks writes to `ledger_entries` while it builds.
At current table sizes that takes moments; on a much larger ledger, apply it in
a quiet window or create the index `CONCURRENTLY` by hand first.

### Upgrade notes by release

`prisma migrate deploy` applies every migration listed here. The other steps
are manual. Migrations follow expand, migrate, contract (see "Database
migrations" in CLAUDE.md); a release whose migrations can't says so in its
note and needs a maintenance window.

A release can't undo a change that a newer release recorded in a table the
newer one added a column to. While the older release is live after a rollback,
such an undo fails and changes nothing. It works again once the newer release
is live.

- **0.22.1, checkout:** No migration and no maintenance window. Before the
  deploy, add `STRIPE_PUBLISHABLE_KEY` to the API's environment: the
  publishable key (`pk_live_...`) of the account and mode that
  `STRIPE_SECRET_KEY` belongs to. Without it, checkout still works on Stripe's
  own page. With a key of the other mode, the API refuses to start. Checkouts
  opened before the deploy can still be paid. After a rollback to 0.22.0, a
  checkout opened on 0.22.1 still starts its plan through the webhook, but
  Stripe returns the buyer to `/checkout`, which 0.22.0 doesn't have.
- **0.22.0, sign-in and server settings:** Expand only, and no maintenance
  window. `20270425000000_email_code_limits` adds a table.

  Before deploying, check `api.env`. The API now refuses to start in
  production with a `JWT_SECRET` that is missing, shorter than 32 characters,
  or the example from `.env.example`. It also listens on `127.0.0.1` only. The
  deploy script's PM2 config sets that address; a server where the proxy is in
  a container or on another host sets `API_HOST`. Before you run
  `docker compose up` again, check whether the compose settings already have a
  `REDIS_PASSWORD`. Redis ignored it until this release and now asks for it,
  so follow "Redis password" above first.

  People who signed in more than 180 days ago sign in once more, and AI
  connections approved more than a year ago need approval again. Codes sent
  before the deploy work for as long as their email says.

  The web app now sends a Content-Security-Policy and other security headers,
  and renders every page for the request. The policy allows Cloudflare Web
  Analytics. Turn off any other script that a proxy or CDN adds to pages,
  because the browser blocks it. `Strict-Transport-Security` keeps browsers
  on HTTPS for a year after a visit, so the site has to stay on HTTPS.

  Once you don't expect to roll back, delete the Redis key `credentials:live`,
  which only earlier releases read.

- **0.22.0, billing:** Expand only, and no maintenance window.
  `20270422000000_subscription_checks` adds two nullable columns to
  `subscriptions`, `20270422000100_first_vat_sales` adds a table,
  `20270422000300_history_retention` adds another, and
  `20270422000400_subscription_payment_state` adds two more nullable columns
  to `subscriptions`. An image storage limit set with `admin:storage` now only
  raises an account's storage: where the plan gives more, the plan's applies. A
  server that runs billing with a test-mode key refuses to start until it
  sets `BILLING_ALLOW_STRIPE_TEST_MODE=true`. Before billing is turned on,
  add the webhook events and key permissions that "Billing with Stripe"
  lists, and run `pnpm --filter api stripe:setup`.
- **0.22.0, pictures:** Expand only, and no maintenance window.
  `20270426000000_image_metadata_removed` adds a nullable column to `images`.
  Uploads have their metadata removed from this release on. For the pictures
  already stored, once the previous release has stopped serving, run:

  ```bash
  pnpm --filter api images:remove-metadata
  ```

  It needs the database, R2, and Cloudflare cache variables. It stores each
  clean file under a new key that ends in `-clean`, moves the picture to it,
  deletes the first file, and purges the picture from Cloudflare's cache. The
  API can keep serving while it runs. A picture that fails is listed and the
  command exits with an error; run it again until it reports no failures. Don't
  run it while a backup is downloading pictures, because links to the replaced
  files stop working. The next backup downloads the clean files, and older
  backups still hold the first ones, with their metadata.

- **0.21.0, restoring a world:** Expand-only, with no backfills or
  maintenance window. `20270421000000_world_restores` adds the `world_restores`
  and `world_restore_records` tables, `20270421000100_ledger_transaction_time`
  adds a column to `ledger_entries` without rewriting the table, and
  `20270421000200_restore_follow_up` adds two columns to `world_restores`.
  `20270421000300_removed_sections_world_key` builds an index without blocking
  writes, and `20270421000400_removed_sections_primary_key` makes it the
  primary key of `removed_sections`, which then has the world in it.
  `20270421000500_import_saving_after` adds a column to `imports`. All but
  the index give up after waiting 5 seconds for a lock, and then change
  nothing. If one fails with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back <its name>`
  and then the migrations again. If building the index fails, first run
  `DROP INDEX CONCURRENTLY IF EXISTS "removed_sections_projectId_id_key"`.

  There is a new queue, `world-restore`, and each slot has a new PM2 process
  for it, `loreum-world-restore-<slot>`, which can take 2 GB of memory while it
  restores a large world. See "Restore worker" under "Blue/green deploys". The
  first deploy of this release is run by the script of the release before it,
  which starts the new process and doesn't stop it with its slot. That does no
  harm: it takes no jobs while its slot isn't live, and the next deploy
  replaces it. An installation without the deploy script needs no second
  process: the API restores worlds itself unless `WORLD_RESTORE_WORKER` is
  `separate`.

  1. Leave `WORLD_RESTORE_ENABLED` unset and deploy.
  2. Only if 0.19.0 was live again after a later release had been, mark the
     history of every world as incomplete until now:

     ```bash
     psql "$DATABASE_URL" -c 'UPDATE "projects" SET "historyCompleteFrom" = (SELECT "last_value" FROM "ledger_entries_sequence_seq");'
     ```

     Worlds can then be restored only to moments after this. 0.19.0 recorded
     changes without the columns that the later release had added, and may have
     pruned the entries that show which changes those are.

  3. When you don't expect to roll back to the previous release any more, set
     `WORLD_RESTORE_ENABLED=true` in `/opt/loreum-shared/env/api.env` and
     deploy the same release again, which starts the API and the restore worker
     with it. The previous release can't undo a restore. It refuses changes to
     a world that is being restored, but some of them first wait up to 10
     seconds and hold a database connection meanwhile.
  4. Check that `loreum-deploy status` shows the live slot's restore worker
     online.

  A preview needs the finished search index to look for secrets, and says so
  while the API is still filling it (see the note on search). Loading a dump
  into a new server needs no step for the history.

  Before a rollback, set `WORLD_RESTORE_ENABLED=false`, restart the live
  slot's API and restore worker, and wait until this query finds nothing:

  ```sql
  SELECT "id" FROM "world_restores" WHERE "status" = 'APPLYING';
  ```

  The previous release shows a restore as one entry for each record, and can't
  undo them. A world can be restored to moments since it was first changed on
  0.19.0. What releases before that recorded lacks what a restore needs, and
  the API works that out from the history. What 0.19.0 records after a rollback
  from a later release lacks something too, and needs step 2.

- **0.20.0, invented calendars:** An expand-only migration and no maintenance
  window. `20270420000000_invented_calendars` adds nullable columns to
  `projects`, `eras`, `timeline_events`, `entity_names`, `entity_statuses`,
  `relationships`, `map_region_shapes`, and `knowledge_grants`, without
  rewriting a table. It gives up after waiting 5 seconds for a lock, and then
  changes nothing. If it fails with "canceling statement due to lock timeout",
  run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270420000000_invented_calendars`
  and then the migrations again.

  The release before it ignores the columns. After a rollback, its timeline
  chart, maps, and wiki timeline place and show a date of an invented calendar
  as a number, such as 1182.9, while lists of events keep the words. It reads a
  date of the standard calendar that was written as a month or a year as the
  first day of it. A date that is moved there stays a number until an author
  writes it again. It can't undo a change to a calendar, nor any change to a
  record that has a date in the new columns, such as a new name for an event in
  "Frostfall 1182"; this release can.

  While the release before it serves the same database, it can show readers a
  record dated only by year, season, or month that the story cutoff hides in
  this one. The blue/green switch moves all traffic at once, so this can happen
  only after a rollback. Before one, move the cutoff of each such world to
  before that date.

- **0.20.0, family tree:** Expand only, and no maintenance window.
  `20270415000000_relationship_family` adds `family` to `relationships`, empty
  in every row. It gives up after waiting 5 seconds for a lock, and then changes
  nothing. If it fails with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270415000000_relationship_family`
  and then the migrations again. The previous release ignores the column. A
  relationship that it deletes and brings back itself loses its place in the
  family tree when only an author's choice put it there.

- **0.19.0, imports:** Two expand-only migrations, no environment variables
  or backfills, and no maintenance window. `20270411000000_imports` adds the
  `imports` table, and `20270411000100_import_history` the nullable `importId`
  to `ledger_entries`. Each gives up after waiting 5 seconds for a lock, and
  then changes nothing. If it fails with "canceling statement due to lock timeout",
  run
  `pnpm --filter api exec prisma migrate resolve --rolled-back <migration>` with
  its name, and then the migrations again. Importing is available where `COLLABORATION_ENABLED` and
  `SECRET_SECTIONS_ENABLED` are on. An upload can be 51 MB, so a reverse proxy
  in front of `/v1/me/imports` must allow request bodies of that size. The API
  writes an upload to `loreum-imports` in the server's temporary folder until
  it is in the image bucket, so that folder needs a few hundred MB free. Files
  are read in one thread of each API process, which can use 512 MB, and
  planned in up to three, which can use 384 MB each. At worst that is about
  1.7 GB of heap, and twice as much while two releases run during a deploy. They
  rarely need that much, but leave the host room for it. There are two new
  queues, `imports` and `import-saves`. Uploaded files are kept under
  `imports/` in the image bucket until the import is saved, cancelled, or 7
  days old. After a rollback, unfinished imports wait, and their files stay,
  until this release runs again. Meanwhile 0.18.0 logs "Unknown maintenance job:
  import-sweep" every hour, which does no harm.

- **0.19.0, unlinked names:** Expand-only, with no environment variables,
  backfills, or maintenance window. `20270410000000_unlinked_name_dismissals`
  adds a table. It gives up after waiting 5 seconds for a lock, and then changes
  nothing. If it fails with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270410000000_unlinked_name_dismissals`
  and then the migrations again. The previous release ignores the table, and
  reads and undoes the links as it does any other change.

- **0.19.0, bent lines in quests:** Expand only, and no maintenance window.
  `20270413000000_quest_path_points` adds the empty column `points` to
  `quest_paths`. It gives up after waiting 5 seconds for a lock, and then
  changes nothing. If it fails with "canceling statement due to lock timeout",
  run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270413000000_quest_path_points`
  and then the migrations again. While the previous release still serves
  requests, and after a rollback to it, it can't undo a delete or a change of a
  quest's path that this release saved, and a path that it deletes and brings
  back itself loses its points.

- **0.19.0, icons of records:** Expand only, and no maintenance window.
  `20270414000000_entity_icon` adds the empty column `icon` to `entities`. It
  gives up after waiting 5 seconds for a lock, and then changes nothing. If it
  fails with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270414000000_entity_icon`
  and then the migrations again. While the previous release still serves
  requests, and after a rollback to it, it can't undo a delete or a change of
  any entity that this release saved: the undo fails and changes nothing. An
  entity that it deletes and brings back itself loses its icon.

- **0.19.0, skill tree layouts:** Expand only, and no maintenance window.
  `20270414000100_tree_layouts` adds the `tree_layouts`, `tree_places`, and
  `tree_levels` tables, which the previous release doesn't read. It gives up
  after waiting 5 seconds for a lock, and then changes nothing. If it fails
  with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270414000100_tree_layouts`
  and then the migrations again. The previous release answers 409 when someone
  undoes a change of a layout or of its level lines there. An entity or custom
  type that it deletes and brings back itself loses its places in the trees,
  and the tree of that type, or of what links to that entity, loses its
  arrangement and level lines. Its pages and game data export don't say which
  level a record needs, and its full export leaves the layouts and level lines
  out.

- **0.19.0, characters of a species:** Expand only, and no maintenance
  window. `20270412000000_characters_species_index` builds an index with
  `CREATE INDEX CONCURRENTLY`. If it fails, run
  `DROP INDEX CONCURRENTLY IF EXISTS "characters_species_idx";` and
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270412000000_characters_species_index`,
  and then the migrations again.

- **0.19.0, ready-made types and the relationship chart:** Expand only, and
  no maintenance window. `20270403000000_ready_made_types_and_meanings` adds
  `readyMade` to `item_types` and `meaning` to `relationships`, both empty in
  every row. It gives up after waiting 5 seconds for a lock, and then changes
  nothing. If it fails with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270403000000_ready_made_types_and_meanings`
  and then the migrations again.

  While the previous release still serves requests, and after a rollback to it,
  it can't undo a delete or a change of a relationship or a custom type that
  this release saved: the undo fails and changes nothing. A relationship or type
  that it deletes and brings back itself loses the new value. So do the
  relationships of an entity that it deletes and brings back: they lose their
  meaning, such as "needs" or "strong against". It shows a
  character's species record in their fields, and not beside their role.

- **0.19.0, voice scripts and translations:** Expand only, and no
  maintenance window. `20270401000000_script_sheets` adds the `script_tracks`
  and `script_texts` tables, which the previous release doesn't read. It gives
  up after waiting 5 seconds for a lock, and then changes nothing. If it fails
  with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270401000000_script_sheets`
  and then the migrations again. The previous release answers 409 when someone
  undoes a mark or an upload there. After a rollback, its full export leaves
  these records out, and an incremental export fails for a world whose marks or
  translations changed after its cursor.

- **0.19.0, complete history:** An expand-only migration and no
  maintenance window. `20270402000000_complete_history` adds `replacedRows`,
  `rowsVersion`, `rowsXactId`, and `restoreId` to `ledger_entries` and
  `historyCompleteFrom` and `restoringUntil` to `projects`, without rewriting
  either table. It gives up after waiting 5 seconds for a lock, and then
  changes nothing. If it fails with "canceling statement due to lock timeout",
  run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270402000000_complete_history`
  and then the migrations again.

  The columns prepare restoring a world to an earlier moment. History written
  by an earlier release, during the deploy or after a rollback, is marked as
  incomplete by itself. After a rollback, once this release runs again and
  the backfills above that the rollback calls for have run, also mark what
  they and that release may have deleted or changed without a history entry:

  ```sql
  UPDATE "projects" SET "historyCompleteFrom" =
    (SELECT "last_value" FROM "ledger_entries_sequence_seq");
  ```

- **0.18.0, workspace search:** Expand-only migrations and no maintenance
  window. The first migration creates the `pg_trgm` and `btree_gin`
  extensions, which a database role may do when it has `CREATE` on the
  database. The role in the Compose files has it.

  1. Only where the API connects as a role of your own, connect as that role
     before deploying and check it:

     ```sql
     SELECT has_database_privilege(current_user, current_database(), 'CREATE');
     ```

     If the answer is `f`, run this as a superuser in the same database first:

     ```sql
     CREATE EXTENSION IF NOT EXISTS pg_trgm;
     CREATE EXTENSION IF NOT EXISTS btree_gin;
     ```

  2. Deploy. The migrations, in order:
     - `20270310000000_search_entries` adds the `search_entries` and
       `search_fills` tables and the functions that write them.
     - `20270310000100_search_triggers` adds a trigger to each table that is
       searched, and one to `projects`. It gives up after waiting 5 seconds for a lock, and then
       changes nothing. If it fails with "canceling statement due to lock
       timeout" or "deadlock detected", run
       `pnpm --filter api exec prisma migrate resolve --rolled-back 20270310000100_search_triggers`
       and then the migrations again.
     - `20270310000200_search_entries_words_index`,
       `20270310000300_search_entries_name_index`, and
       `20270310000400_search_entries_names_by_project_index` build indexes
       with `CREATE INDEX CONCURRENTLY`. If one fails, drop the invalid index,
       mark that migration rolled back with `prisma migrate resolve` as above,
       and then run the migrations again.
     - `20270310000500_search_write_speed` replaces the function that writes
       index rows with a faster one.
  3. Nothing else is needed. The API adds existing records to the index in
     the background, starting within five minutes, and the search page says
     that some records may be missing until it is done. This query lists what
     is left:

     ```sql
     SELECT source, position FROM search_fills WHERE "finishedAt" IS NULL;
     ```

  The previous release keeps working while both run and after a rollback: it
  doesn't read the new tables, and the triggers index what it writes. After a
  rollback, it logs an "Unknown search index job" warning every five minutes,
  which is harmless.

  To build the index again at any time, run
  `pnpm --filter api search:rebuild`. Search keeps working meanwhile, and the
  command can be run again after a failure.

- **0.18.0, large changes:** No migrations. Deleting a type with many
  records, renaming a record that many texts link to, and undoing either now
  locks the whole world, and only 0.17.0 and later wait for that lock. When
  you upgrade from a release before 0.17.0, a save on the old slot can be
  overwritten by such a change on the new one. Upgrade to 0.17.0 first, or put
  this release in place in a maintenance window, with the old slot stopped
  before the new one takes requests.

- **0.18.0, story facts:** Expand and migrate, and no maintenance
  window. The migrations, in order:

  - `20270302000000_story_facts` adds the `story_facts` and
    `story_fact_uses` tables, and triggers on `quest_nodes`, `quest_paths`, and
    `conversation_lines`. It gives up after waiting 5 seconds for a lock, and
    then changes nothing. If it fails with "canceling statement due to lock
    timeout" or "deadlock detected", run
    `pnpm --filter api exec prisma migrate resolve --rolled-back 20270302000000_story_facts`
    and then the migrations again.
  - `20270302000100_story_facts_backfill` makes a fact of each condition and
    result that quests and conversations have, 500 rows at a time. It skips
    what it has done, so after an interruption mark it rolled back as above
    and run the migrations again. The same backfill can be run by
    hand; see "Backfills" above.

  While the previous release still serves requests, and after a rollback to
  it, the triggers read the conditions it saves into facts. It shows a
  condition on a number or a text as a phrase, such as "Approval is at least
  5", and keeps its meaning. Facts made by the backfill and the triggers have
  no history entry. Until the switch is complete:

  - A phrase that ends in ": no" stays a fact of its own, as it is to the
    previous release. The exception is a phrase that is new to a card, path,
    or line, after someone used the new release to say that the same fact is
    no. "Has the key: no" then means that fact.
  - A phrase that would read like a number or text fact, such as the name
    "Approval" alone, becomes a yes/no fact with " (yes or no)" after its
    name.
  - After an undo in the previous release, it can show a fact's earlier name on
    a card, path, or line until someone saves that in the new release. The
    condition is on the right fact.
  - The previous release answers 409, with "Another change to this world is in
    progress", when someone undoes a change to a fact there. The undo works in
    the new release.

  After a rollback:

  - The previous release goes on refusing to undo creating, changing, merging,
    or deleting a fact.
  - An incremental export fails for a world whose facts changed after its
    cursor. A full export works and leaves the facts out.

- **0.18.0, names of custom fields in game data:** Expand only, and no
  maintenance window. `20270303000000_field_export_names` adds a table. It gives
  up after waiting 5 seconds for a lock, and then changes nothing. If it fails
  with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270303000000_field_export_names`
  and then the migrations again. Fields that exist already, and those that the
  previous release adds, get their names at the next save of their type or the
  first game data export in the new release. The previous release doesn't read or
  write the table, so what it saves can't change a name.

- **0.18.0, quest cards:** Expand only, and no maintenance window.
  `20270312000000_quest_nodes_project` links each card to its world, and the next
  migration checks the existing cards. The first gives up
  after waiting 5 seconds for a lock, and then changes nothing. If it fails with
  "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270312000000_quest_nodes_project`
  and then the migrations again.

- **0.18.0, Consistency page:** Expand only, and no maintenance window.
  `20270311000000_dismissed_problems` adds a table, which the previous release
  doesn't read or write. It gives up after waiting 5 seconds for a lock, and
  then changes nothing. If it fails with "canceling statement due to lock
  timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270311000000_dismissed_problems`
  and then the migrations again.

- **0.18.0, the storyboard for readers:** Expand only, and no maintenance
  window. `20270219000000_players_see_storyboard` adds `playersSeeStoryboard` to
  `projects`, off for every world, and the previous release runs unchanged. It
  gives up after waiting 5 seconds for a lock, and then changes nothing. If it
  fails with "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270219000000_players_see_storyboard`
  and then the migrations again.

- **0.17.0, deploying it:** No maintenance window and one backfill. The
  entries below describe the backfill and the migrations. The release needs Node 22.19 or later
  (0.16 needed 22.12); check `node --version` as the user that runs PM2.

  1. Run the deploy with the 0.17.0 copy of the script. The installed one comes
     from the live release and doesn't build `packages/rich-text`, so the build
     would fail, with the live slot still serving.

     ```sh
     git -C /opt/loreum fetch --tags
     git -C /opt/loreum show v0.17.0:ops/deploy/loreum-deploy > /tmp/loreum-deploy-0.17.0
     bash /tmp/loreum-deploy-0.17.0 deploy v0.17.0
     ```

     Leave `CO_EDITING_ENABLED` unset. Later deploys and rollbacks use the
     installed `loreum-deploy` again.

  2. Once the 0.16 slot has stopped serving, clean stored texts as described
     in "0.17.0, codes for spaces" below.

  3. Before you turn co-editing on, check that `loreum-deploy status` shows the
     old slot's workers paused, and that `DATABASE_POOL_SIZE` is unset or at
     least 10: open texts use up to 6 of those connections. Both slots together
     open up to twice the pool size plus 6, which must stay below Postgres's
     `max_connections`.

  4. Set `CO_EDITING_ENABLED=true` in `/opt/loreum-shared/env/api.env`, and
     apply it with `loreum-deploy deploy v0.17.0`. This deploy replaces the
     0.16 build in the idle slot, so from then on going back to 0.16 takes a
     deploy of its tag, and `loreum-deploy rollback` goes to 0.17.0 without
     co-editing.

  5. Check the socket through the public address, as two authors in two
     browsers with the same scene open. In the browser's developer tools, the
     Network tab lists the socket as `/v1/collab`:
     - The address starts with `wss://`, the status is 101, and each author sees
       the other's typing.
     - The same socket is still open after both have left the text alone for
       three minutes. Cloudflare closes a socket that carries nothing for 100
       seconds; the API sends a ping every 20 seconds to prevent that.
     - Remove one author from the world. Their socket closes with code 4403,
       and their page says that they can't edit the text any more.
     - Leave the scene open in one tab, type in it, and run the deploy of step 4
       again. About 45 seconds after the switch the socket closes with code
       1012, the page connects again by itself, and the text goes on to `Saved`
       with nothing missing. `/v1/health` on the old slot's own port shows
       `coEditing` as `closed`. Both slots now have co-editing on.

  To turn co-editing off, set `CO_EDITING_ENABLED=false` and run
  `loreum-deploy deploy v0.17.0`. The old slot stores the open texts before it
  closes their sockets, and open pages change to the form with `Save` by
  themselves. In an emergency, `pm2 restart loreum-api-<slot> --update-env`
  does the same at once and drops requests for up to a minute.

- **0.17.0, codes for spaces:** Earlier releases wrote a space at the start or
  end of a line as `&#x20;`, which readers can see wherever a text is shown
  without formatting. Once the 0.16 slot has stopped serving, and before
  co-editing is turned on, remove the codes in the live slot's checkout. Count
  them first:

  ```bash
  pnpm --filter api db:backfill-space-codes
  pnpm --filter api db:backfill-space-codes --apply
  ```

  It cleans each record together with its history, so undo and restore keep
  working, and adds no history entries. Codes inside code blocks, inline code,
  and secret sections stay. The next incremental export sends the cleaned
  records again, except one that has no history left, which a full export has.
  Cached wiki pages show the result once their cache time passes. A record that
  it can't clean stays as it was; the command goes on with the others, names it
  at the end, and exits non-zero. Run it again to retry those. It is safe
  to re-run, so run it again after any rollback and roll forward.

- **0.17.0, shared documents:** Two expand-only migrations and no maintenance
  window. `20270217000000_text_documents` adds the `text_documents` table.
  `20270218000000_removed_sections` adds `removed_sections` and replaces two
  columns of `text_documents` that no release used. Each gives up after
  waiting 5 seconds for a lock, and then changes nothing. If one fails with
  "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back <its name>`
  and then the migrations again.

  While `CO_EDITING_ENABLED` is off, nothing reads or writes the table except the daily
  cleanup, and texts are saved as before. The Roadmap and Compare pages list
  live editing as available from the deploy on, so don't leave a long gap.

  0.16 ignores the table, so a rollback needs no step. It saves the texts
  themselves, and 0.17.0 merges those changes into the shared documents when
  the texts are next opened. Before a rollback, turn `CO_EDITING_ENABLED` off
  and deploy the live release again, or let the old slot drain: this stores
  the open texts. Changes that authors were told are not saved, because a text
  was too long, stay in `text_documents` and can't be seen in 0.16. The JSON
  export of 0.17.0 has them as `unsavedTexts`.

- **0.17.0, history sittings:** An expand-only migration and no maintenance
  window. `20270216000000_ledger_sittings` adds `contributorUserIds`,
  `lastChangedAt`, and `sittingOpenedAt` to `ledger_entries`, without
  rewriting the table. It gives up after waiting 5 seconds for a lock, and
  then changes nothing. If it fails with "canceling statement due to lock
  timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back 20270216000000_ledger_sittings`
  and then the migrations again.

  0.16.0 ignores the new columns, so after a rollback a history entry that
  several people wrote names only the person who began it, and shows that
  person the others' changes when they are a player. A player who began such an
  entry can also undo all of it, including what the others wrote. A text whose secret
  sections were changed by an undo made in 0.16.0 can't always be restored:
  0.17.0 refuses when the history lacks a section's words.

  0.16.0 also deletes old history by when an entry began, so it can delete an
  entry that later saves extended while it keeps older changes. An incremental
  export whose cursor is from before those saves then leaves the change out
  without an error. After a rollback, run a full export of each world that is
  backed up incrementally, and use its cursor from then on.

- **0.16.5:** No migrations, environment variables, or backfills.
- **0.16.4:** No migrations, environment variables, or backfills.
- **0.16.3:** No migrations, environment variables, or backfills.
- **0.16.2:** No migrations, environment variables, or backfills.
- **0.16.1:** No migrations, environment variables, or backfills, and no
  maintenance window.
- **0.16.0, map layers:** Expand-only migrations and no maintenance window.
  Until `MAP_LAYERS_ENABLED` is on, the API refuses to make a layer secret.
  Other changes to layers and regions work, and a layer that is already
  secret stays hidden.

  1. Leave `MAP_LAYERS_ENABLED` unset and deploy. The migrations, in order:
     - `20270201000000_map_layers_and_regions` adds the `map_layers`,
       `map_regions`, and `map_region_shapes` tables and a nullable `layerId` on `map_placements` and
       `map_routes`. It gives up after waiting 5 seconds for a lock, and then
       changes nothing. If it fails with "canceling statement due to lock
       timeout", run
       `pnpm --filter api exec prisma migrate resolve --rolled-back 20270201000000_map_layers_and_regions`
       and then the migrations again.
     - `20270201000100_map_placements_layer_index` and
       `20270201000200_map_routes_layer_index` build indexes with
       `CREATE INDEX CONCURRENTLY`. If one fails, drop the invalid index
       before running the migrations again.
     - `20270201000300_map_layer_keys` validates two foreign keys, without
       blocking reads or writes.
       Until the previous slot has drained, avoid deleting timeline events that
       start a region's borders: 0.15.0 deletes them without keeping their date,
       so the borders are left off the map until their author gives them a new
       start.
  2. When the previous slot has drained, set `MAP_LAYERS_ENABLED=true` in
     `/opt/loreum-shared/env/api.env` and restart the live slot's API
     (`pm2 restart loreum-api-<slot> --update-env`), which drops requests for
     up to a minute.

  0.15.0 has no layers, so while it is live after a rollback, players and the
  public wiki see every pin and route on a secret layer. Before rolling back,
  list the worlds that would show something:

  ```sql
  SELECT DISTINCT p.slug FROM map_layers l
  JOIN projects p ON p.id = l."projectId" WHERE l.secret;
  ```

  If it lists any, prefer fixing forward. Layers and regions stay stored
  during a rollback. Avoid deleting or undoing changes to maps there: 0.15.0
  doesn't record or restore layers, so a map, pin, or route it puts back is on
  the base layer in 0.16.0. Avoid deleting timeline events there too: a region's
  shape that starts at one loses its date, and is left off the map until its
  author gives it a new start.

- **0.16.0, plot structures:** Expand-only migrations and no maintenance
  window.
  - `20270202000000_plot_structures` adds the `plot_structures` table, and
    nullable columns on `plotlines` and `plot_points`. It gives up after
    waiting 5 seconds for a lock, and then changes nothing. If it fails with
    "canceling statement due to lock timeout", run
    `pnpm --filter api exec prisma migrate resolve --rolled-back 20270202000000_plot_structures`
    and then the migrations again.
  - `20270202000100_plot_points_target_position_check` validates a check,
    without blocking reads or writes.

  After a rollback, 0.15.0 keeps the structures and shows plotlines made from
  one as ordinary plotlines. While it is live:
  - An incremental export fails for a world whose plot structures changed
    after its cursor. A full export works and leaves the structures out.
  - 0.15.0 can't undo a change to a structure, or one whose undo has to
    restore a plotline's structure or a plot point's guidance or usual place.
  - Avoid deleting plotlines and plot points that came from a structure:
    0.15.0 deletes them without recording their guidance and usual places, so
    an undo brings them back without those.

- **0.15.0:** Expand-only migrations and no maintenance window.

  The migrations, in order:

  - `20270115000000_eras_world_key` and
    `20270115000100_relationships_world_key` build unique indexes with
    `CREATE INDEX CONCURRENTLY`. If one fails, drop the invalid index before
    running the migrations again.
  - `20270115000200_knowledge_and_sections` adds the `knowledge_grants` and
    `text_sections` tables, and columns on `projects` and
    `content_references` that are nullable or have a default.
  - `20270115000300_projects_players_now_index` and
    `20270115000400_content_references_section_index` build indexes with
    `CREATE INDEX CONCURRENTLY`, with the same remedy.
  - `20270115000500_knowledge_and_sections_keys` validates two foreign keys
    and a check, without blocking reads or writes.
  - `20270115001000_notification_settings` adds the `notification_settings`
    and `world_visits` tables, which 0.14.0 ignores.
  - `20270115002000_member_rejoined_at` adds a nullable column to
    `world_members`.

  The migrations that lock busy tables in a transaction
  (`20270115000200`, `20270115001000`, and `20270115002000`) give up after
  waiting 5 seconds for a lock, and then change nothing. If one fails with
  "canceling statement due to lock timeout", run
  `pnpm --filter api exec prisma migrate resolve --rolled-back <migration>`
  and then the migrations again.

  While 0.14.0 still serves requests, and after a rollback to it, players
  see nothing that was revealed to them. Avoid deleting records and undoing
  deletions there: 0.14.0 restores a deleted record without who knew it, and
  deletes an event without keeping its date for the reveals that start at it
  or for a players' present set to it. Nothing secret is shown by that in
  0.15.0: a reveal whose event is gone stays hidden, and when the players'
  present is gone, so does every reveal with a start. An author has to choose
  the start or the players' present again, even when the deletion was undone
  in 0.14.0.

  - Emails about worlds start with the deploy wherever
    `COLLABORATION_ENABLED` and `USER_EMAIL_ENABLED` are `true`. They need no
    flag of their own: only the live slot's workers take jobs, and 0.14.0
    refuses to send a queued one after a rollback, because it has no
    recipient.
  - Unsubscribe links are signed with `JWT_SECRET`. Changing it breaks the
    links in emails already sent; people can still change the setting on
    their account page.

- **0.15.0, secret sections:** No maintenance window. Until
  `SECRET_SECTIONS_ENABLED` is on, the API refuses to create a section.
  Reading, editing, deleting, and undoing the ones that exist always work.

  1. Leave `SECRET_SECTIONS_ENABLED` unset and deploy.
  2. When the previous slot has drained, set `SECRET_SECTIONS_ENABLED=true`
     in `/opt/loreum-shared/env/api.env` and restart the live slot's API
     (`pm2 restart loreum-api-<slot> --update-env`), which drops requests for
     up to a minute.

  Before rolling back to 0.14.0, set `SECRET_SECTIONS_ENABLED=false` and
  restart the 0.15.0 slot's API. Sections stay stored. While 0.14.0 is live:
  - Nobody can read a section's words there. Pages show its marker line as
    text, on the public wiki too, so readers can tell that a section exists.
  - 0.14.0 leaves sections out of exports, search, and backlinks, and
    doesn't change the links in them when a record is renamed.
  - Don't undo a change made to a record with sections. 0.14.0 answers 500
    for a deletion, with nothing changed. For an edit it restores the text
    without restoring the section, so a marker may have no words.
  - A player who saves a text there can remove a marker. The section itself
    is kept, and 0.15.0 shows its marker to authors at the end of the text.
  - The nightly image sweep doesn't look for pictures in sections. It keeps
    a picture while the world's history still mentions it, and may delete a
    picture that only an older section shows.

  After deploying 0.15.0 again, run
  `pnpm --filter api db:backfill-references`, because 0.14.0 removes a
  section's links from the index when someone saves its record.

- **0.14.0:** Expand-only migrations and no maintenance window.

  1. Leave `QUESTS_ENABLED` unset and deploy. The migrations, in order:
     - `20270101000000_quests_and_conversations` adds the tables for quests
       and conversations, `works.format` with a constant default, and two
       nullable columns on `content_references`.
     - `20270101000100_content_references_quest_index` and
       `20270101000200_content_references_conversation_index` build their
       indexes with `CREATE INDEX CONCURRENTLY`. If one fails, drop the
       invalid index before running the migrations again.
     - `20270101000300_content_references_quest_keys` validates the two
       foreign keys, without blocking reads or writes.
     - `20270101000400_conversation_checks_and_sections` adds two kinds of
       conversation line and two nullable columns for them.
     - `20270101000500_character_types` adds `item_types.actsAsCharacter`,
       false by default.
  2. When the previous slot has drained, set `QUESTS_ENABLED=true` in
     `/opt/loreum-shared/env/api.env` and restart the live slot's API
     (`pm2 restart loreum-api-<slot> --update-env`), which drops requests
     for up to a minute. Until then the API answers 404 for quests and
     conversations, and the app doesn't show the section.

  Before rolling back to 0.13.0, set `QUESTS_ENABLED=false` and restart the
  0.14.0 slot's API. Quests stay stored, but 0.13.0 leaves them out of
  exports and can't undo changes to them. Undoing the deletion of a
  character, place, event, work, or part of a work there doesn't reconnect
  the quests that named it. 0.13.0 also can't undo two changes to works made
  under 0.14.0, and answers 500: a change of a work's format, and the
  deletion of a work in a format other than novel.

- **0.13.0:** Expand-only migrations and no maintenance window.
  Do these in order.

  1. Before deploying, check Postgres `max_connections`. Each API process
     opens up to 3 connections beyond `DATABASE_POOL_SIZE`, for reading
     committed state while a change is saved, and both slots run during the
     deploy, so allow for 2 × (`DATABASE_POOL_SIZE` + 3) plus room for
     migrations and scripts.
  2. Check that `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_API_TOKEN` are set
     wherever images are edge-cached (see "Cloudflare edge caching of
     images"). From this release, an image of a published world is public
     only while a record the public can see uses it, and after each change
     to a published world the API purges the images the change made
     private.
  3. Leave `COLLABORATION_ENABLED` off and deploy. The migrations, in order:
     - `20261231000000_world_members` adds the `world_members`,
       `world_invites`, and `character_assignments` tables,
       `projects.kind` with a constant default, and the nullable
       `ledger_entries.actorUserId`.
     - `20261231000100_show_sheet_on_wiki` adds `showSheetOnWiki`, true by
       default, to `entity_field_schemas` and `item_types`.
     - `20261231000300_comments_and_notes` adds the `comments` and
       `member_notes` tables.
     - `20261231000400_comment_roles_and_note_entries` adds two nullable
       columns, and a trigger that deletes an account's private notes when
       its user row is deleted.
     - `20261231000500_member_plan_limits` adds
       `subscriptions.membersOverLimitSince`,
       `subscriptions.membersReadOnlyAfter`, and
       `world_members.keptOverLimit`.
     - `20261231000600_member_notice_limits` adds the limits each member
       notice announced to `subscriptions`, and
       `world_members.grandfathered`.
     - `20261231000700_record_secrets` adds `secret`, false by default, to
       `entities`, `relationships`, `eras`, `timeline_events`, and
       `lore_articles`.
     - `20261231000800_image_sha256` adds the nullable `sha256` to `images`
       and `image_variants`. The export's ETag now also counts the files
       that have one, so every project's ETag changes once with this
       release, and again as the backfill fills them in: a backup client's
       next conditional export is a `200`.
     - `20261231001000_invite_email_only` drops `world_invites.label`,
       which no release has read.
     - `20261231001100_player_sheet_settings` adds
       `playersSeePartySheets` (true by default) and `playersSeeNpcSheets`
       (false by default) to `projects`.
     - `20261231001200_world_types` renames `GAME` to `TABLETOP` and adds
       `VIDEO_GAME` in the `WorldKind` enum, which no release has read.
     - `20261231001300_invite_codes` adds the `invite_codes` table.
  4. Wait until the deploy has finished and the previous slot is drained:
     its traffic has moved and its workers have paused. Until then, the
     previous release's public wiki ignores `secret` and the sheet switch,
     and writes history entries without a person.
  5. Right after that, convert the sheet options `abilityModifier` and
     `signed` that 0.12 saved in types' fields, as its 5e campaign template
     did. In the live slot's checkout, count them first, then convert:

     ```bash
     pnpm --filter api db:backfill-sheet-options
     pnpm --filter api db:backfill-sheet-options --apply
     ```

     Until it runs, 0.13.0 shows those numbers without their modifier or
     sign, and an author who saves the type's fields drops the options. It
     can't run earlier, because 0.12.1 doesn't know the options that replace
     them and refuses to save a type with a calculated field. It names any
     ability score it had to leave as it is. Cached wiki pages show the
     result once their cache time passes. It is safe to re-run, so run it
     again after any rollback and roll forward.

  6. Purge the images cached at the edge under the API's `/v1/images/`
     path, by prefix where the Cloudflare plan offers it, or with Purge
     Everything. The previous release served every image of a published
     world as public, and Cloudflare keeps those copies for up to a day.
  7. Run `pnpm --filter api db:backfill-actor-users` in the live slot's
     checkout, to record the person behind history entries written before
     the switch. It is safe to re-run, so run it again after any rollback
     and roll forward.
  8. Run `pnpm --filter api images:backfill-sha256` in the live slot's
     checkout, with the R2 variables set, to store the fingerprint of image
     files stored before the switch, including any the previous release
     stored during the deploy. It reads every such file from R2 once; see
     "Backfills" for its running time. It is safe to re-run and to run
     while the API serves, so run it again after any rollback and roll
     forward.
  9. Set `COLLABORATION_ENABLED=true` in `/opt/loreum-shared/env/api.env`
     and restart the live slot's API
     (`pm2 restart loreum-api-<slot> --update-env`), which drops requests
     for up to a minute (see "Blue/green deploys"). Until the flag is on,
     the API hides the members, invites, comments, and notes routes and
     tools, gives members no access, and refuses to mark records secret.

  Each API process caches a world's hidden records, keyed by a
  `visibility:version:<projectId>` counter in Redis that every committed
  change moves on. With Redis down the API loads them on every request. A
  script that writes to the database directly, such as a backfill, doesn't
  move the counter, so caches may show the old state for up to a minute,
  the cache's age limit. When the API can't move the counter it logs an
  error and purges the change's images a second time 65 seconds later,
  after every process has dropped its cached copy. A counter Redis has lost
  starts again from a random number, so a process never mistakes an old
  copy for the current one.

  Only a change to something the hidden set is read from (a secret flag,
  the story cutoff, dates, other names, status changes), or one that takes
  an image away from a record (its gallery, a map's image or place, a
  mention in text, a published manuscript), reads committed state to
  decide which images to purge. If that read fails, the API purges all of
  the world's images, four URLs each, 30 to a Cloudflare request.

  Invites are emailed to the invited address only while
  `USER_EMAIL_ENABLED=true`. Without it, inviting still works, and the
  inviter copies the link and sends it, but only an account with the
  invited address can accept, since the code for other accounts can't be
  emailed. Invite emails and codes come from "Loreum" at `MAIL_FROM`'s address; operator alerts keep
  `MAIL_FROM` as set. The daily invite email limits (30 per account, 3 per
  address, with any +tag removed) and invite code limits (10 per address, 10 per
  account, 5 per account to one address) are counted in Redis like the request
  limits, and allow everything while Redis is unavailable. A queued invite
  email whose invite was revoked or replaced is skipped on
  its next try. Sent email jobs are removed from
  the queue at once, since their text holds the link or code; a job that
  fails every try stays in the failed set for 30 days.

  Players are grandfathered the way worlds are. Everyone who is a player
  when the API first starts with `BILLING_ENABLED=true`, and every player
  who joins while it is off, never counts toward a plan's players and never
  becomes read-only. From 0.17.0, a new Author/GM always takes a seat, and
  the first start with billing on doesn't change that; one already marked
  as grandfathered by an earlier release stays so and takes none. A
  grandfathered member whose role the owner changes counts from then on,
  and members who join after billing has started count.

  After a rollback to 0.12.1, types saved with the new field types (dice,
  pool, table, calculated) are readable, but 0.12.1 refuses to save their
  fields, so their schemas can't be edited until 0.13.0 is deployed again.
  That includes types with ability scores that step 5 converted. Numbers in
  the signed format show without their sign, and 0.12.1 drops the format if
  it saves the type's fields.

  Don't edit values of the new field types while rolled back, and tell
  anyone who edits worlds with them. 0.12.1 accepts any text for a type it
  doesn't know, so text saved into a pool or table field replaces the
  stored pool or every row of the table, and 0.13.0 can't read it back.

  Before rolling back to a release older than 0.13.0:
  1. Set `COLLABORATION_ENABLED=false` and restart the 0.13.0 slot's API,
     so that slot, which keeps running after the switch, gives members no
     access either.
  2. Revoke the API keys and AI connections that members made. Older
     releases treat every key and AI connection of a world as the owner's,
     with full access to the world and its private images:

     ```sql
     UPDATE api_keys k SET "revokedAt" = now() FROM projects p
      WHERE k."projectId" = p.id AND k."userId" <> p."ownerId"
        AND k."revokedAt" IS NULL;
     UPDATE mcp_connections c SET "revokedAt" = now() FROM projects p
      WHERE c."projectId" = p.id AND c."userId" <> p."ownerId"
        AND c."revokedAt" IS NULL;
     ```

  3. Older releases show records marked secret on the public wiki, and
     sheets whose type has the wiki switch off. This lists the published
     worlds that have secret records:

     ```sql
     SELECT p.slug FROM projects p
      WHERE p.visibility <> 'PRIVATE' AND (
        EXISTS (SELECT 1 FROM entities t WHERE t."projectId" = p.id AND t.secret)
        OR EXISTS (SELECT 1 FROM relationships t WHERE t."projectId" = p.id AND t.secret)
        OR EXISTS (SELECT 1 FROM eras t WHERE t."projectId" = p.id AND t.secret)
        OR EXISTS (SELECT 1 FROM timeline_events t WHERE t."projectId" = p.id AND t.secret)
        OR EXISTS (SELECT 1 FROM lore_articles t WHERE t."projectId" = p.id AND t.secret));
     ```

- **0.12.1:** No migrations, environment variables, or backfills, and no
  maintenance window.
- **0.12.0:** Expand-only migrations and no maintenance window. Production
  moves from the single `/opt/loreum` checkout to blue/green slots behind
  Caddy, with a few seconds of downtime at the cutover. Do these in order.
  1. Follow steps 1 to 3 of "Moving to blue/green": install Caddy, move the
     env files to `/opt/loreum-shared/env`, and clone both slots.
  2. Edit the shared env files before any slot starts.
     `GET /v1/metrics` and `METRICS_TOKEN` are gone: remove
     `METRICS_TOKEN`. Each slot's API serves metrics on its own loopback
     port, which the deploy script sets (see "Monitoring").
     `ALERT_EMAIL_TO` is no longer required with `SMTP_HOST`; keep it until
     step 6. Optionally set `SENTRY_DSN` in `api.env` and
     `NEXT_PUBLIC_SENTRY_DSN` in `web.env` (read at build time), and the
     Discord or LinkedIn sign-in variables with `USER_EMAIL_ENABLED=true`
     (see "Sign-in providers"). Leave `BILLING_ENABLED` off.
  3. Continue "Moving to blue/green" from step 4. The deploy installs the
     new packages (`@sentry/node` and `stripe` in the API, `@sentry/nextjs`
     in the web app) and applies these migrations, in this order.
     `20261220000000_billing`, `20261222000000_operator_alert_settings`,
     `20261224000200_user_email_verified`,
     `20261224000300_session_previous_token_iat`, and
     `20261224000400_email_verification` each wait at most 5
     seconds for their table locks, because 0.11.2 keeps querying those
     tables. If a long transaction holds one, the migration fails with
     nothing changed; run
     `pnpm --filter api exec prisma migrate resolve --rolled-back <migration name>`
     in the new slot's checkout and deploy again.
     - `20261220000000_billing` marks every existing world as
       grandfathered: it never counts toward a plan's world limit. Worlds
       created while `BILLING_ENABLED` is off are grandfathered too, so
       turning billing on is the moment the limit starts.
     - `20261220000100_subscription_customer_index` builds a unique index
       on `subscriptions` concurrently; if it fails, follow the note in its
       migration file.
     - `20261221000000_removed_sign_in_methods` adds a table that 0.12.0
       does not use; a later release drops it.
     - `20261222000000_operator_alert_settings` adds two columns to `users`
       with constant defaults and rewrites nothing.
     - `20261224000000_accounts_one_per_provider_check` stops the deploy if
       a user has two accounts of one provider, which no release creates on
       purpose. If it fails, its migration file says what to do.
     - `20261224000100_accounts_user_provider_unique` builds a unique index
       on `accounts` concurrently; if it fails, follow the note in its
       migration file.
     - `20261224000200_user_email_verified` adds a column to `users` and
       marks every account with a Google sign-in as verified, so no
       existing user is asked for a code.
     - `20261224000300_session_previous_token_iat` adds a nullable column
       to `sessions`.
     - `20261224000400_email_verification` drops the unique index on
       `users.email`, since several accounts can now give one address,
       adds the `email_verifications` table for emailed codes, and marks
       again the Google accounts that 0.11.2 created since
       `20261224000200`. An account 0.11.2 creates after that is marked at
       its next Google sign-in; until then 0.12.0 shows it the code page,
       where it can verify by code or sign out and sign in with Google.
     - `20261224100000_billing_start` adds the table where the API records
       when billing first started. Worlds the old slot creates during the
       deploy are not marked as grandfathered, and the API marks them when
       billing starts.
     - `20261230000200_event_locations_backfill` sets the location of
       each event that has none and exactly one location participant.
       Events 0.11.2 saves during the deploy get no location, so once the
       old slot has stopped serving, run
       `pnpm --filter api db:backfill-event-locations` in the new slot's
       checkout. Run it promptly: it also sets a location an author has
       cleared since. Like the migration, it writes no history entries.

     The API's queue workers now run only in the live slot, and
     `GET /v1/health` adds `queueWorkers`.

  4. After the cutover, a session token stops working 60 seconds after it
     is rotated, and using it later ends its session. Each sign-in now gets
     its own session; 0.11 gave a second sign-in from the same IP address
     and browser version the existing session, so a private window and a
     normal one, or two computers behind one router, may share one. When
     both of those browsers are used after the cutover, the one holding the
     older token ends the shared session and both are signed out once.
     Signing in again gives each its own session. A browser whose last
     rotation response from 0.11 never arrived is signed out once too, as
     is one whose token 0.11.2 rotates during the cutover while another
     of its requests is in flight.
     Everyone else stays signed in. A sign-in that is
     at the provider during the cutover comes back without the new state
     cookie and fails once; signing in again works.
  5. While 0.11.2 still serves requests during the cutover, or after a
     rollback to 0.11.x, a Google sign-in there joins the first account
     that gives its email, which can be one created through Discord or
     LinkedIn in 0.12.0, and 0.11 does not check addresses. Plan no
     rollback to 0.11 once Discord or LinkedIn sign-in is on.
  6. Have an admin turn on operator alerts in account settings, then remove
     `ALERT_EMAIL_TO` from `api.env`. The live API keeps the old value until
     its slot next starts, which does no harm: it sends to that address only
     while no admin has alerts on. Don't restart the live slot for this (see
     "Env files" under "Blue/green deploys"); the next deploy starts without
     it.
  7. Set up "Monitoring" and then "Backups".
  8. Billing stays off until you set it up as "Billing with Stripe"
     describes.
  9. Linking and removing sign-in methods were dropped before release.
     `removed_sign_in_methods` and the unique index on
     `accounts ("userId", "provider")` stay until a later contract
     release.
- **0.11.2:** One expand-only migration and no maintenance window.
  `20261223000000_oauth_client_last_authorize` adds a nullable column to
  `oauth_clients`. Dynamic OAuth client registration gets its own rate
  limit, and a daily maintenance job deletes registered MCP clients that
  never received a grant. The MCP endpoint refuses JSON-RPC batch requests,
  so a client that sends one gets an error instead of the batched calls.
- **0.11.1:** No migrations and no maintenance window. Wiki pages are now
  rendered for each request from cached API data, so the first page views
  after the restart are slower while the cache fills. While the API is
  down, wiki pages keep showing cached data for up to two minutes and then
  show the error page; before, they kept serving the last rendered page.
  The web app must start listening on loopback in the same restart that
  starts its new code, which trusts `CF-Connecting-IP`, so the PM2 process
  is replaced rather than restarted.
  1. In `apps/web/.env`, set `API_INTERNAL_URL` to the API's own address,
     `http://127.0.0.1:<API_PORT>/v1` (production: `http://127.0.0.1:3021/v1`).
  2. Build both apps as usual while the old release runs.
  3. Restart the API: `PM2_HOME=/opt/pm2 pm2 restart loreum-api`.
  4. Replace the web process, which ran `bash -c "npx next start -p 3020"`
     on every interface, with one that runs the package's start script:

     ```sh
     export PM2_HOME=/opt/pm2
     pm2 delete loreum-web
     pm2 start bash --name loreum-web --cwd /opt/loreum/apps/web -- -c "npm run start"
     pm2 save
     ```

  5. Check that `ss -ltn | grep 3020` shows `127.0.0.1:3020` and no
     `*:3020`, and that https://loreum.app loads through the tunnel (it
     targets `http://localhost:3020`). Open a few wiki pages, then confirm
     the web log (`pm2 logs loreum-web`) has no "Public wiki API returned
     429" and the API's failed-request log shows no `ip=` of the server's
     own public address.

- **0.11.0:** Needs a maintenance window. The two join-table
  migrations add a column, fill it, make it NOT NULL, and change foreign
  keys in one release, which the previous release's API cannot run against,
  so the API must be stopped while they run. Do these in order.
  1. Run `pnpm install`: the API adds `nodemailer`.
  2. Set up email in Cloudflare and the API settings (see "Email" below).
     Production never set `RESEND_API_KEY`, so there is no Resend setting to
     move; delete it from `apps/api/.env` if it is there, since the API no
     longer reads it.
  3. Run the cross-world link check below on the production database and
     confirm it returns no rows. The join-table migrations refuse to run
     while any exist.
  4. Build, then stop the API (including the MCP endpoint). After the
     migrations, an API still running the old release fails to create
     links, chapters, scenes, plot points, and gallery images until it is
     restarted.
     Alert emails still queued from the old release carry no key; the new
     API sends them as before, one row per try, without the check that
     stops a second send.
  5. Move Postgres's data into its named volume. Until now Compose mounted
     the named volume at `/var/lib/postgresql/data`, but the postgres 18
     image stores its data in `/var/lib/postgresql/18/docker` and declares
     `/var/lib/postgresql` as its volume, so the database is in an anonymous
     volume and the named one is empty. Do this on production and on every
     existing development setup, with the API stopped. Never run
     `docker compose down` (or `up -V`, or a volume prune) before this step
     is done: it would orphan the database. From the directory with
     `docker-compose.yml` and the root `.env`:

     ```sh
     set -a; . ./.env; set +a
     PG=loreum-postgres${CONTAINER_SUFFIX}
     # a. Back up, and note the database's size and a row count.
     docker exec "$PG" pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > before-volume-move.dump
     docker exec "$PG" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc \
       "SELECT pg_database_size(current_database()), (SELECT count(*) FROM ledger_entries)"
     # b. Find the anonymous volume (mounted at /var/lib/postgresql) and the
     #    named one (mounted at /var/lib/postgresql/data).
     docker inspect "$PG" --format '{{range .Mounts}}{{.Name}} {{.Destination}}{{"\n"}}{{end}}'
     OLD=<name shown for /var/lib/postgresql>
     NEW=<name shown for /var/lib/postgresql/data>
     # c. Stop the container and copy, keeping ownership and permissions.
     #    It copies only into an empty named volume, and stops on any
     #    layout it doesn't expect.
     docker stop "$PG"
     docker run --rm -v "$OLD":/from:ro -v "$NEW":/to alpine sh -c '
       if [ -f /from/18/docker/PG_VERSION ] && [ -z "$(ls -A /to)" ]; then
         cp -a /from/. /to/ && echo copied
       elif [ -f /to/18/docker/PG_VERSION ] && [ ! -f /from/18/docker/PG_VERSION ]; then
         echo "already in the named volume, nothing to copy"
       else
         echo "unexpected layout: nothing copied"; exit 1
       fi'
     ```

     On Linux, which production runs, the database is in the anonymous
     volume and step c copies it. Docker Desktop resolves the nested mount
     differently and has kept development databases in the named volume
     already, at `18/docker`; there step c copies nothing.

     With this release's `docker-compose.yml` in place, run
     `docker compose up -d`. It recreates Postgres with the named volume at
     `/var/lib/postgresql`, and Redis and OpenSearch with their ports
     published on `127.0.0.1` only. Run the size and count query from step a
     again: both figures must match. Keep the old volume until they do, and
     restore from `before-volume-move.dump` if they don't; once they match,
     `docker volume rm "$OLD"` frees it. Confirm with `docker ps` that
     `loreum-opensearch` is healthy. Its health check now uses HTTPS and
     the admin login while the security plugin is on. A server that never set
     `OPENSEARCH_ADMIN_PASSWORD` must add it to the root `.env` first (see
     "Root (Docker Compose)") and run
     `docker compose up -d --no-deps loreum-opensearch`; until then
     OpenSearch restarts in a loop. Production already has it set.

  6. `prisma migrate deploy` applies these migrations, in this order. Each
     join-table migration checks for rows that join two worlds before it
     changes anything and stops with an error naming the check below if
     there are any; the rest of each runs in one transaction. If one
     stopped, fix or delete the rows the check lists, run
     `pnpm --filter api exec prisma migrate resolve --rolled-back <migration name>`,
     and migrate again.
     - `20261218000000_join_table_project_scope` adds `projectId` to
       `entity_tags`, `lore_article_tags`, `timeline_event_entities`, and
       `lore_article_entities`, fills it from the article, event, or entity
       each row belongs to, and makes both foreign keys of those tables, and
       the source and target keys of `relationships`, include `projectId`.
       It also adds reverse-lookup indexes to those tables and to
       `plot_point_entities` and `scene_characters`.
     - `20261218000100_story_and_gallery_project_scope` adds `projectId` to
       `chapters`, `scenes`, and `plot_points`, filled from the work,
       chapter, or plotline, and to `scene_characters`, `scene_settings`,
       `scene_arcs`, `plot_point_entities`, and `entity_images`, filled from
       the scene, plot point, or entity. Every foreign key of those tables
       that leads to a record of the world includes `projectId`, as do the
       entity key of `entity_former_slugs` and the source keys of
       `content_references`. A gallery image must be an image uploaded to
       the entity's world.
     - `20261218000200_outbound_email_tries` adds nullable `idempotencyKey`
       and `attempts` (1 for existing rows) to `outbound_emails`.
     - `20261218000300_outbound_email_key_index` builds the unique index on
       `idempotencyKey` with `CREATE INDEX CONCURRENTLY`.
     - `20261218000400_ledger_created_at_index` builds an index on
       `ledger_entries("createdAt")` with `CREATE INDEX CONCURRENTLY`, for
       the admin dashboard. If the build fails, run
       `DROP INDEX CONCURRENTLY "ledger_entries_createdAt_idx";`, then
       `prisma migrate resolve --rolled-back 20261218000400_ledger_created_at_index`,
       and migrate again.
  7. Run the SMTP login check from "Email" below, then start both apps.

  **Email.** In the Cloudflare dashboard, onboard the sending domain under
  Email Service > Email Sending, so its DNS records are added, and wait
  until the domain shows as verified. Create an API token (My Profile > API
  Tokens > Create Custom Token) with the account permission "Email Sending:
  Edit". In `apps/api/.env`, set `SMTP_HOST=smtp.mx.cloudflare.net`,
  `SMTP_PORT=465`, `SMTP_USER=api_token`, `SMTP_PASSWORD` to the token,
  `MAIL_FROM` to an address on the onboarded domain.
  This command connects with those settings and logs in without sending
  anything; it prints `SMTP login OK`, or the error and reply codes:

  ```sh
  cd apps/api && node --env-file=.env -e '
    require("nodemailer").createTransport({
      host: process.env.SMTP_HOST, port: 465, secure: true,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    }).verify().then(() => console.log("SMTP login OK"),
      (e) => { console.error(e.code, e.responseCode); process.exit(1); })'
  ```

  After the next alert, its row in `outbound_emails` shows `SENT`, or
  `FAILED` with the SMTP reply code.

  **Cross-world link check.** Each row is a link between records of two
  worlds: a tag on an entity or article; an entity on an event, article,
  scene, or plot point; a scene's location or plotline; a gallery image from
  another world or from an account; a relationship whose end is in another
  world than the relationship; an old address or a reference row whose
  record is in another world. Run it with `psql "$DATABASE_URL"` before
  migrating. Loreum never writes such rows, so a row here comes from an
  older bug or a manual edit, and the author should decide whether to
  recreate the link inside one world before you delete it.

  ```sql
  WITH scene_world AS (
         SELECT s.id, w."projectId" FROM scenes s
           JOIN chapters c ON c.id = s."chapterId"
           JOIN works w ON w.id = c."workId"),
       point_world AS (
         SELECT p.id, pl."projectId" FROM plot_points p
           JOIN plotlines pl ON pl.id = p."plotlineId")
  SELECT 'entity_tags' AS link, l."entityId" AS owner_id, l."tagId" AS linked_id,
         e."projectId" AS owner_world, t."projectId" AS linked_world
    FROM entity_tags l
    JOIN entities e ON e.id = l."entityId"
    JOIN tags t ON t.id = l."tagId"
   WHERE e."projectId" <> t."projectId"
  UNION ALL
  SELECT 'lore_article_tags', l."loreArticleId", l."tagId", a."projectId", t."projectId"
    FROM lore_article_tags l
    JOIN lore_articles a ON a.id = l."loreArticleId"
    JOIN tags t ON t.id = l."tagId"
   WHERE a."projectId" <> t."projectId"
  UNION ALL
  SELECT 'timeline_event_entities', l."timelineEventId", l."entityId", ev."projectId", e."projectId"
    FROM timeline_event_entities l
    JOIN timeline_events ev ON ev.id = l."timelineEventId"
    JOIN entities e ON e.id = l."entityId"
   WHERE ev."projectId" <> e."projectId"
  UNION ALL
  SELECT 'lore_article_entities', l."loreArticleId", l."entityId", a."projectId", e."projectId"
    FROM lore_article_entities l
    JOIN lore_articles a ON a.id = l."loreArticleId"
    JOIN entities e ON e.id = l."entityId"
   WHERE a."projectId" <> e."projectId"
  UNION ALL
  SELECT 'relationships', r.id, s.id || ' -> ' || t.id, r."projectId",
         s."projectId" || ' -> ' || t."projectId"
    FROM relationships r
    JOIN entities s ON s.id = r."sourceEntityId"
    JOIN entities t ON t.id = r."targetEntityId"
   WHERE s."projectId" <> r."projectId" OR t."projectId" <> r."projectId"
  UNION ALL
  SELECT 'scene_characters', l."sceneId", l."entityId", s."projectId", e."projectId"
    FROM scene_characters l
    JOIN scene_world s ON s.id = l."sceneId"
    JOIN entities e ON e.id = l."entityId"
   WHERE s."projectId" <> e."projectId"
  UNION ALL
  SELECT 'scene_settings', l."sceneId", l."entityId", s."projectId", e."projectId"
    FROM scene_settings l
    JOIN scene_world s ON s.id = l."sceneId"
    JOIN entities e ON e.id = l."entityId"
   WHERE s."projectId" <> e."projectId"
  UNION ALL
  SELECT 'scene_arcs', l."sceneId", l."plotlineId", s."projectId", pl."projectId"
    FROM scene_arcs l
    JOIN scene_world s ON s.id = l."sceneId"
    JOIN plotlines pl ON pl.id = l."plotlineId"
   WHERE s."projectId" <> pl."projectId"
  UNION ALL
  SELECT 'plot_point_entities', l."plotPointId", l."entityId", p."projectId", e."projectId"
    FROM plot_point_entities l
    JOIN point_world p ON p.id = l."plotPointId"
    JOIN entities e ON e.id = l."entityId"
   WHERE p."projectId" <> e."projectId"
  UNION ALL
  SELECT 'entity_images', l."entityId", l."imageId", e."projectId",
         coalesce(i."projectId", 'account ' || i."accountOwnerId")
    FROM entity_images l
    JOIN entities e ON e.id = l."entityId"
    JOIN images i ON i.id = l."imageId"
   WHERE i."projectId" IS DISTINCT FROM e."projectId"
  UNION ALL
  SELECT 'entity_former_slugs', f.slug, f."entityId", f."projectId", e."projectId"
    FROM entity_former_slugs f
    JOIN entities e ON e.id = f."entityId"
   WHERE f."projectId" <> e."projectId"
  UNION ALL
  SELECT 'content_references', r.id, r."sourceModel" || ' ' || r."sourceId", r."projectId",
         coalesce(e."projectId", a."projectId", ev."projectId", pl."projectId",
                  p."projectId", w."projectId", cw."projectId", s."projectId")
    FROM content_references r
    LEFT JOIN entities e ON e.id = r."entityId"
    LEFT JOIN lore_articles a ON a.id = r."loreArticleId"
    LEFT JOIN timeline_events ev ON ev.id = r."timelineEventId"
    LEFT JOIN plotlines pl ON pl.id = r."plotlineId"
    LEFT JOIN point_world p ON p.id = r."plotPointId"
    LEFT JOIN works w ON w.id = r."workId"
    LEFT JOIN chapters c ON c.id = r."chapterId"
    LEFT JOIN works cw ON cw.id = c."workId"
    LEFT JOIN scene_world s ON s.id = r."sceneId"
   WHERE coalesce(e."projectId", a."projectId", ev."projectId", pl."projectId",
                  p."projectId", w."projectId", cw."projectId", s."projectId")
         <> r."projectId";
  ```

- **0.10.0:** Do these in order.
  1. Run `pnpm install`: the API adds `@aws-sdk/s3-request-presigner`,
     `@prometheus-io/client`, `saxes`, and `css-tree`.
  2. Set the new API settings. Set `TRUST_PROXY` before relying on per-IP
     limits (see "Client IPs"); the API refuses to start with the old forms
     `true` or a hop count. Set `EXPORT_CURSOR_SECRET` (any random string of
     32 or more characters): the API refuses to start in production without
     it. Rate limits keep their counters in Redis, which the API already
     needs for its job queue. `METRICS_TOKEN`, `ALERT_WEBHOOK_URL`,
     `CLOUDFLARE_ZONE_ID`, and `CLOUDFLARE_API_TOKEN` are optional, as are
     `RESEND_API_KEY`, `MAIL_FROM`, and `ALERT_EMAIL_TO` for email alerts;
     the API refuses to start with the key but without the other two.
  3. Optionally set `WIKI_REVALIDATE_SECRET`: generate a random value (for
     example `openssl rand -hex 32`), set it in both `apps/api/.env` and
     `apps/web/.env`, and check that `WEB_URL` in the API's environment
     reaches the web app.
  4. `prisma migrate deploy` applies these migrations, in this order. None
     needs a backfill, and none rewrites a table.
     - `20261215000700_ledger_transaction_ids` adds a nullable column and an
       index to `ledger_entries`; existing rows stay null.
     - `20261215000800_outbound_emails` adds the table that records each
       email attempt. This is the first release that sends email.
     - `20261216000000_lore_timeline_anchor` adds nullable `timelineEventId`
       and `eraId` columns with indexes to `lore_articles`.
     - `20261216000100_scene_settings_and_arcs` creates `scene_settings` and
       `scene_arcs` for a scene's locations and plotlines besides the main
       ones.
     - `20261216000200_entity_kinds` adds an empty `kinds` array to
       `entity_field_schemas` and a nullable `kind` column, with an index, to
       `entities`.
     - `20261216000300_public_until` adds nullable `publicUntilDate` and
       `publicUntilValue` columns to `projects`. Existing worlds have no
       cutoff.
     - `20261216000400_hidden_record_count` adds `hiddenRecordCount` (0) to
       `projects`, refreshed after each change to a world.
     - `20261217000000_map_range` adds nullable `mapRangeStart` and
       `mapRangeEnd` columns to `projects` for the relationship map's
       default range.
  5. Build, then stop both apps.
  6. Required: run `pnpm --filter api db:backfill-name-slugs --apply`, then
     start both apps. Until it runs, addresses made from other names saved
     before this release return 404. It runs before the new apps start
     because it writes no history entries, so an incremental export from a
     cursor issued before it ran would not include the addresses it stores;
     with the old apps stopped, no name is saved without an address after it
     runs.
  7. In Cloudflare, add the cache rule for public images described in
     "Cloudflare edge caching of images".
  8. Required: run the SVG emblem upload check from "Image resizing (sharp)"
     on the server and confirm the answer is 201 with
     `"contentType":"image/png"`.
- **0.9.0:** This note covers every 0.9.0 migration. The relationship
  migrations move organization members into relationships and drop the old
  table, the theme migration adds the project theme, and the last migration
  drops the old graph layout. They run in this order:
  - `20261215000000_relationship_columns` adds `kind`, `targetLabel`, and
    the period columns to `relationships`, copies the label of each two-way
    relationship into `targetLabel`, and drops `bidirectional`.
  - `20261215000100_character_gender_and_pronouns` adds `gender` and
    `pronouns` to `characters`, and `usePronouns` (default false) to
    `projects`.
  - `20261215000200_org_members_to_relationships` copies each
    `org_members` row into a membership relationship from the character to
    the organization. The role, trimmed, becomes the character's label
    ("Member of" when empty), and the organization's label is "Has member".
  - `20261215000300_history_membership_snapshots` rewrites the restore data
    of existing history entries, so undoing an entry recorded before the
    upgrade restores the same relationships and memberships. It writes no
    history entries.
  - `20261215000400_drop_org_members` drops `org_members`. Rolling back
    means restoring the backup.
  - `20261215000500_project_theme` adds `theme` to `projects`, with every
    world on Loreum. It does not rewrite the table.
  - `20261215000600_drop_graph_layout` drops `graphLayout` from `projects`,
    discarding saved relationship graph positions; history entries that
    contain it still undo, because the history reader ignores the field.
    The drop is irreversible, and the pre-release backup is the only way to
    get the positions back.

  Existing relationships have no period, so they read as "throughout the
  story" until authors enter one. The shared types changed, and the API
  and web app import new modules from `@loreum/references`, so build every
  package.

  Before deploying, count the organization roles longer than 100
  characters:

  ```sql
  SELECT count(*) FROM org_members WHERE length(btrim(role, E' \t\r\n')) > 100;
  ```

  The query trims spaces, tabs, and line breaks as the migration does. The
  migration copies each role whole as a label and never truncates it.
  The 100-character limit applies only when a label is changed, so these
  labels keep working; the count tells authors how many labels they will
  have to shorten when they next edit them.

  Stop the API, including the MCP endpoint, before migrating. Rows the
  0.8.1 API writes while the migrations run would be lost, and its
  relationship writes fail once `bidirectional` is dropped. Back up after
  stopping it, so a restore loses nothing written before the migrations.
  Build first to keep the downtime short. Deploy in this order:

  ```sh
  # 1. Build every package. Nothing here touches the database.
  git pull
  pnpm install --frozen-lockfile
  pnpm --filter api exec prisma generate
  pnpm build

  # 2. Stop the API and web processes with the host's process manager.

  # 3. Back up the database.
  pg_dump --format=custom --file=loreum-pre-0.9.0.dump "$DATABASE_URL"

  # 4. Migrate.
  pnpm --filter api exec prisma migrate deploy

  # 5. Start the API and web processes.
  ```

  The MCP tool schemas changed, so after deploying, tell users to reconnect
  or refresh their Loreum connector in their AI clients.

- **0.8.1:** Migration `20261214000000_timeline_zero_side`
  adds `timelineZeroSide` to `projects`, a text column that defaults to
  `after` and is limited to `before` or `after` by a check constraint.
  Existing worlds keep their year 0 labels. It is additive and takes moments.
  The shared types changed, so build `@loreum/types` before the API and web
  app. No environment variables or backfills.
- **0.8.0:** No migrations, environment variables, or
  backfills. The MCP write tools changed: the per-action tools and `batch`
  are replaced by one write tool per kind of record and a `delete` tool.
  Connected MCP clients keep a cached tool list, so after deploying, tell
  users to reconnect or refresh their Loreum connector (in claude.ai,
  Claude Code, ChatGPT, and other clients); until they do, their calls to
  the old tool names fail with "Tool <name> not found". The REST chapter
  and scene routes now reject positions below 1.
- **0.7.1:** Migration `20261212000000_name_slugs` adds an indexed `slug`
  column to `entity_names` and a `name` column to `entity_former_slugs`, and
  fills `name` for existing former slugs from the history. Migration
  `20261213000000_detached_event_ids` adds the event a status change or
  name bound lost to an event delete, filled from the history for rows
  still without their event. Both are additive and take moments at current
  sizes. The shared types changed, so build `@loreum/types` before the API
  and web app. Deploy in this order:

  ```sh
  # Nothing here touches the database; 0.7.0 keeps serving.
  git pull
  pnpm install --frozen-lockfile
  pnpm --filter api exec prisma generate
  pnpm build

  # Back to back, so the window is seconds.
  pnpm --filter api exec prisma migrate deploy
  pnpm --filter api db:backfill-name-slugs --apply
  # Restart the API and web processes with the host's process manager.
  pnpm --filter api db:backfill-name-slugs --apply
  ```

  Where `pnpm build` (turbo) can't run, build the packages one by one in
  this order instead:

  ```sh
  pnpm --filter @loreum/types build
  pnpm --filter @loreum/references build
  pnpm --filter api exec prisma generate
  pnpm --filter api exec nest build
  pnpm --filter web exec next build
  ```

  Everything that doesn't touch the database runs first because the 0.7.0
  API keeps writing while the migrations and backfill run, and in that time
  its event deletes leave rows without the new marker and its saves leave
  other names without a slug. `prisma generate` reads only the schema and
  the builds reach no database, so both are safe before migrating. The
  second backfill fills names saved in the remaining seconds; it only
  touches names without a slug. Two optional environment variables,
  `DATABASE_POOL_SIZE` and `DATABASE_LOCK_TIMEOUT_MS`, are described under
  the API environment. The REST chapter routes now reject titles over 200
  characters and negative positions.

  Known limitation: when an event and then an entity linked to it were
  deleted before the upgrade and both are restored after it, the entity's
  other names and status changes come back with the event's dates but are
  not linked to the event again. The author can link them again by hand.

- **0.7.0:** Migration `20261211000000_ledger_batches` adds the `batch` and
  `sequence` columns to `ledger_entries` and is additive. Filling `sequence`
  for existing rows rewrites the table, which blocks writes to it while the
  migration runs; at current sizes that takes moments. The shared types
  changed, so build `@loreum/types` before the API and web app, and run
  `prisma generate` before building the API. No new environment variables
  or backfills.
- **0.6.0:** Migration `20261210000000_entity_statuses` adds
  the `entity_statuses` table and is additive; the old `status` columns of
  `characters` and `organizations` stay. The shared types changed, so build
  `@loreum/types` before the API and web app, and run `prisma generate`
  before building the API. No new environment variables or backfills.
- **0.5.2:** Migration `20261209000000_entity_former_slugs` adds the
  `entity_former_slugs` table and is additive. The shared types changed, so
  build `@loreum/types` before the API and web app, and run `prisma generate`
  before building the API. No new environment variables or backfills. Old
  slugs are recorded from this release on; an entity renamed before it keeps
  returning 404 at its old address unless you add a row for that slug.
- **0.5.1:** No migrations, environment variables, or backfills. Only the
  web app changed, so rebuild and restart it.
- **0.5.0:** Migration `20261208000000_entity_names` adds the
  `entity_names` table and is additive. The shared types changed, so build
  `@loreum/types` before the API and web app, and run `prisma generate`
  before building the API. No new environment variables or backfills.
- **0.4.0:** Migrations `20261206000000_gallery_image_crop` and
  `20261207000000_timeline_before_zero_labels` are additive. Run
  `pnpm --filter api db:backfill-slugs` to list records whose slug the old
  rules left empty, then run it with `--apply` to fix them. Authenticated MCP
  requests can be up to 12 MB so that base64 image uploads fit, so a reverse
  proxy in front of `/v1/mcp` must allow request bodies of that size.
- **0.3.0:** The API refuses to start without `R2_ENDPOINT`,
  `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET` (see
  `apps/api/.env.example`), and it needs sharp (see below). After migrating,
  run `db:backfill-references`, `db:backfill-word-counts`, and
  `images:backfill-variants`. Migration `20261202000000_entity_ref_target_ids`
  converts stored entity reference targets from type slugs to type ids.
- **0.2.4:** Migrations `20261127120000_audit_ledger` and
  `20261127182429_add_style_guide_and_voice_notes` are additive. Rebuild the
  API, or run `pnpm --filter api db:generate`, and restart it after migrating.
- **0.2.2:** Migration `20260916120000_item_type_description` is additive.
- **0.2.0:** Migration `20260905120000_mcp_oauth_connections`. Set
  `PUBLIC_API_URL`, `WEB_URL`, and `BILLING_ENABLED`; the `OAUTH_*` variables
  in `apps/api/.env.example` are optional.

### Image resizing (sharp)

The API resizes uploaded images with [sharp](https://sharp.pixelplumbing.com/),
which ships prebuilt libvips binaries as optional packages per platform
(`@img/sharp-linux-x64`, `@img/sharp-win32-x64`, and so on). `pnpm install`
fetches only the binary for the machine it runs on, so run it on the server
or inside the Linux image; a `node_modules` copied from another operating
system makes the API fail at startup because sharp cannot load. No build
tools are needed, and sharp has no install script to allow in
`pnpm-workspace.yaml`.

SVG uploads are turned into PNG pictures in a separate Node process per
upload, started from `dist/src/images/svg-render-child.js` next to the API's own
code. On Linux it runs under `/bin/sh` with a 3 GiB address-space limit
(`ulimit -v`), which Node and sharp need about half of to start; on Windows
and macOS, used for development, it runs without an operating-system limit.
The process gets only `PATH` from the API's environment (and `SystemRoot`,
`TEMP`, and `TMP` on Windows), so database and storage secrets never reach
it. The render process uses one libvips thread and `MALLOC_ARENA_MAX=2`, so the
limit does not depend on the server's core count. A render process that
fails, including one that runs out of memory, is logged with its exit code,
signal, and output, and the upload gets 503.

After each deploy, confirm that SVG rendering works under the limit on the
server: upload a small emblem with an API key for any project and check that
the answer is 201 with `"contentType":"image/png"`. A 503 means the render
process failed; its log line in the API output says why.

```bash
cat > /tmp/emblem.svg <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><linearGradient id="g"><stop offset="0" stop-color="#fc0"/><stop offset="1" stop-color="#a60"/></linearGradient></defs>
  <circle cx="32" cy="32" r="30" fill="url(#g)" stroke="#000" stroke-width="2"/>
  <text x="32" y="38" text-anchor="middle" font-size="14">L</text>
</svg>
SVG
curl -sS -H "Authorization: Bearer $API_KEY" \
  -F "file=@/tmp/emblem.svg;type=image/svg+xml" \
  "https://api.loreum.app/v1/projects/$PROJECT_SLUG/images"
```

The test image is not attached to anything, so it is deleted after a day.

## Blue/green deploys

Production runs two checkouts of the repository, blue and green. One slot is
live; the other holds the previous release for rollback. Caddy listens on
the ports cloudflared targets and forwards each request to the slot named
in `traffic-slot`, which it reads per request, so the tunnel's config never
changes and a switch needs no Caddy reload.

| Path or port                            | Use                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| `/opt/loreum-blue`, `/opt/loreum-green` | Slot checkouts                                                                         |
| `/opt/loreum`                           | Link to `/opt/loreum-shared/current`                                                   |
| `/opt/loreum-shared/current`            | Link to the live slot, updated at each switch                                          |
| `/opt/loreum-shared/env/`               | `compose.env`, `api.env`, `web.env`; each slot's `.env` files link here                |
| `/opt/loreum-shared/live-slot`          | Slot whose queue workers run: `blue`, `green`, or `none` (before the first switch)     |
| `/opt/loreum-shared/traffic-slot`       | Slot Caddy sends traffic to                                                            |
| `/opt/loreum-shared/deploy.log`         | One line per deploy and switch                                                         |
| `/opt/loreum-shared/no-rollback`        | Slot that rollback refuses after a `--maintenance` deploy                              |
| 127.0.0.1:3020, 3021                    | Caddy: web and API of the live slot                                                    |
| 127.0.0.1:3120, 3121                    | Blue: web, API (`loreum-web-blue`, `loreum-api-blue` in PM2)                           |
| 127.0.0.1:3220, 3221                    | Green: web, API (`loreum-web-green`, `loreum-api-green`)                               |
| 127.0.0.1:9465, 9466                    | Blue and green API metrics, scraped by Alloy                                           |
| No port                                 | Each slot's restore worker (`loreum-world-restore-blue`, `loreum-world-restore-green`) |

`loreum-deploy deploy <ref>` does this, in order, and stops at the first
failure with the live slot still serving:

1. Stops the idle slot, checks out `<ref>` there, links the shared env
   files, deletes the old build, installs, and builds every package.
2. Runs `prisma migrate deploy`. The live release keeps working, because
   migrations are expand-only (see "Database migrations" in CLAUDE.md).
3. Starts the idle slot under PM2 and checks it directly: `/v1/ready` must
   answer 200 (Postgres, Redis, and queue workers as intended) within two
   minutes, each path in `SMOKE_PATHS` must answer 2xx or 3xx, its queue
   workers must be paused, and its restore worker must run for 15 seconds, or
   for 45 if PM2 restarted it.
4. Writes the slot to `live-slot`. Both APIs read it, so the new slot's
   queue workers start and the old slot's pause; the script waits until the
   new slot reports its workers running.
5. Replaces `traffic-slot` with the slot's name. New requests go to the new
   slot at once, and requests in flight finish on the old one. The script
   then checks that both proxy ports answer from the new slot (Caddy adds a
   `Loreum-Slot` response header). If the check fails, the script gives the
   previous slot its traffic and workers back. It then logs the switch and
   updates the `current` link; if the link can't be written, the script
   finishes the remaining steps and exits with an error naming the command
   that fixes it.
6. Waits up to ten minutes for the old slot's workers to finish their
   active jobs and pause, saves the PM2 process list, and prunes the pnpm
   store. The old slot keeps serving HTTP on its own ports.

`loreum-deploy rollback` checks the other slot, starting it first if it is
stopped, and switches to it the same way; running it again rolls forward.
If that slot's workers are still finishing a job from before the last
switch, traffic moves at once and its workers start when the job ends.
`loreum-deploy status` prints the live slot, each slot's version, PM2 state,
and worker state, and which slot each proxy port reaches. `stop-idle` stops
the idle slot to free its memory. `switch <slot>` moves to a running slot,
for example after `deploy <ref> --no-switch`. `--dry-run` on any command
prints what it would change. Run the script from the live release, through
`/usr/local/bin/loreum-deploy` (a link to
`/opt/loreum/ops/deploy/loreum-deploy`).

**Queue workers.** Both slots' APIs share Redis, so both could take jobs.
The API runs its BullMQ workers only while `live-slot` names its slot
(`LOREUM_SLOT`, set by `ops/deploy/ecosystem.config.cjs`) and checks the
file every two seconds. The new slot's workers start before traffic moves,
so for a moment the new release runs jobs the old one queued, as after an
in-place restart. Once its workers pause, the old release takes no more
jobs; pausing waits for the jobs it is running. Each API registers the
repeatable job schedulers at startup under fixed ids, replacing the
existing ones, so two slots never schedule a job twice; the schedule in Redis is the one
from the last API started. Only the live slot's API raises the failed-jobs
alert. Without `LOREUM_SLOT` (development, tests) the workers always run.

**Restore worker.** Restoring a large world takes up to 2 GB of memory and
minutes of computing, so each slot has a process that does only that:
`loreum-world-restore-<slot>`, the same build with the entry point
`dist/src/restore-worker.js`. It runs the jobs of the `world-restore` queue,
one at a time, and only while its slot is live, like the API's workers. It
has no port. Its memory limit is `--max-old-space-size` in
`ecosystem.config.cjs`; if a restore needs more, the process ends, the
world stays as it was, and PM2 starts the process again.

`ecosystem.config.cjs` also sets `WORLD_RESTORE_WORKER=separate` for the API,
which then takes no such jobs itself. The restore worker notes in Redis every
10 seconds that it runs. When it hasn't for 45 seconds, the API refuses new
previews and restores with 503 and a message to try again in a few minutes;
everything else works. `pm2 logs loreum-world-restore-<slot>` shows why it stopped.

An installation that starts only `dist/src/main.js` leaves
`WORLD_RESTORE_WORKER` unset, and the API's process restores worlds. It then
needs the same 2 GB on top of what it uses otherwise
(`node --max-old-space-size`), and answers more slowly while it restores a
large world. To run the worker without PM2, start
`node --max-old-space-size=2048 dist/src/restore-worker.js` in `apps/api` with
the API's environment, and set `WORLD_RESTORE_WORKER=separate` for both.

If `live-slot` is missing, both slots' workers pause and each API logs an
error, because running them would let both slots take jobs. To recover,
write the name of the slot that `traffic-slot` names; its workers start
within two seconds:

```sh
cat /opt/loreum-shared/traffic-slot > /opt/loreum-shared/live-slot
```

**Stopping a slot.** PM2 stops an API with SIGINT. The API stops accepting
connections, finishes its open requests (including MCP tool calls) and
running queue jobs, then closes its database and Redis connections. PM2
kills it after 60 seconds (`kill_timeout` in `ecosystem.config.cjs`); a job
cut off that way is retried. With co-editing on, the API first stores every
open text and closes the sockets, which takes at most 20 seconds. A text
whose save isn't finished 5 seconds before that is stored as it is, and saved
when an author next opens it.

The restore worker finishes the job it runs, for up to 5 minutes, which is
longer than any job may take. A job cut off after that changes nothing in the
world and runs again. Stopping an idle slot therefore usually takes a moment.
`deploy --maintenance` waits for it too, because it stops the live API and the
live restore worker before migrating.

**Co-editing sockets.** With `CO_EDITING_ENABLED=true`, each API accepts
WebSockets at `/v1/collab` while `live-slot` names its slot. Caddy forwards
them without extra configuration, and an open socket stays on the slot it
connected to when `traffic-slot` changes. Therefore the old slot, 45 seconds
after it stops being live, stores its open texts, closes its sockets with
code 1012, and refuses new ones; browsers then connect to the new slot. If
the deploy script gives the traffic back within that time, nobody is
disconnected. If it does so later, the slot accepts sockets again as soon as
it reads the file. A missing or unreadable `live-slot` leaves the sockets as
they are. `/v1/health` on the old slot's own port shows the progress in
`coEditing`: `draining`, then `closed` with no rooms or sockets.

`CORS_ORIGIN` must equal the web app's origin exactly, because the API
refuses a socket from any other origin. Redis is required: without it, no
ticket can be used, so nobody joins a text. The API also uses Redis to tell
both slots when someone loses access; a message lost in an outage is made up
for by a check of every socket each 30 seconds. Changes made in a form or
through MCP reach an open text the same way: at once through Redis, and
within 30 seconds without it.

**Caches.** Each slot has its own `.next` build and data cache. The API asks
`WEB_URL` (through Cloudflare and Caddy) to refresh wiki pages, which reaches
only the live slot, so the idle slot's cache goes stale. After a rollback it
can show a page read before the switch, never more than two minutes old.
Both slots use the same `WIKI_REVALIDATE_SECRET` from `web.env` and
`api.env`.

**Env files.** `/opt/loreum-shared/env` holds the only copy, and each slot's
`.env`, `apps/api/.env`, and `apps/web/.env` link to it. The PM2 config
adds only per-slot values: `API_PORT`, `METRICS_PORT`, `LOREUM_SLOT`, and
`LOREUM_LIVE_SLOT_FILE` for the API, the last two for the restore worker,
`WORLD_RESTORE_WORKER` for both, and `API_INTERNAL_URL` and the port for
the web app. A changed env file takes effect when a slot starts. To apply
one without dropping requests, deploy the live release again
(`loreum-deploy deploy <live tag>`): the deploy starts the idle slot with the
new env, checks it, and switches to it. The slot that was live keeps the old
env until it next starts, so a rollback to it runs with the old values; run
the same deploy again once the change is confirmed to give both slots the
new env. Web variables named `NEXT_PUBLIC_*` are built into the bundle, and
the deploy's build picks them up.

Restarting the live slot in place (`pm2 restart loreum-api-blue --update-env`)
also applies the change, but PM2 stops the old process first, and the API
finishes its open requests and jobs for up to 60 seconds before the new one
starts. Caddy has no other upstream for the live slot, so requests fail with
502 for up to a minute. The restore worker reads the same env file and is
restarted on its own (`pm2 restart loreum-world-restore-blue --update-env`).

**Releases that need a maintenance window.** `deploy <ref> --maintenance`
stops the live API before migrating (the old web app keeps serving cached
pages), stops the old slot after the switch, and writes `no-rollback`:
`rollback` refuses that slot until a database restore, then needs `--force`.

**Resources.** Both slots run at once, so the server needs memory for two
API and two web processes, plus 2 GB for the live slot's restore worker (an
idle one takes about 200 MB), and Postgres connections for four pools
(`DATABASE_POOL_SIZE` plus 3 each). Each deploy replaces the idle slot's build, so
builds don't accumulate; the script refuses to start with less than
`MIN_FREE_MB` free.

**Docker Compose.** Postgres, Redis, and OpenSearch keep running across
deploys. Run Compose with the project name pinned, so a slot directory's
name never creates new, empty volumes:
`cd /opt/loreum && docker compose -p loreum up -d`.

**Settings.** Environment variables of `loreum-deploy`, all optional:

| Variable               | Default                      | Meaning                                                  |
| ---------------------- | ---------------------------- | -------------------------------------------------------- |
| `LOREUM_BASE`          | `/opt`                       | Parent of the `loreum-blue` and `loreum-green` checkouts |
| `LOREUM_SHARED`        | `/opt/loreum-shared`         | Shared env files and state                               |
| `LOREUM_CURRENT_LINK`  | `/opt/loreum-shared/current` | Link to the live slot                                    |
| `PM2_HOME`             | `/opt/pm2`                   | PM2's state directory                                    |
| `PROXY_START_CMD`      | `sudo systemctl start caddy` | Starts Caddy for `switch --cutover`                      |
| `SMOKE_PATHS`          | `/`                          | Space-separated web paths checked before a switch        |
| `HEALTH_TIMEOUT`       | 120                          | Seconds a new API gets to report healthy                 |
| `WORKER_PAUSE_TIMEOUT` | 600                          | Seconds to wait for the old slot's workers to pause      |
| `MIN_FREE_MB`          | 4096                         | Free disk space a deploy needs                           |

The ports are fixed in both `loreum-deploy` and `ops/deploy/Caddyfile`.

**Why Caddy, switched by a file.** Caddy needs no TLS or certificate setup
here, its config is short, it passes the client address headers the API
needs, and it can read a file per request to choose an upstream. Reloading
Caddy with new upstreams was tried first: in the test container, about one
request in 60 reloads under load was reset or refused. With the
`traffic-slot` file, 44 switches under load dropped none. The admin API is
off; a change to the Caddyfile itself takes `sudo systemctl restart caddy`,
which drops connections for a moment.

**Testing the scripts.** `ops/test/run.sh` runs shellcheck, the retention
rules, the switch and rollback logic behind a real Caddy with stand-in
slots (including switches under load), and a backup and restore of the
development database with the signature and tampering checks, in a Linux
container. It needs Docker and the
Compose Postgres running.

**Load-testing co-editing.** `ops/test/co-editing-load.sh` builds the API and
measures it while simulated authors write, in containers of its own that it
removes at the end. It needs Docker on Linux and 10 free cores. The usage
notes at the top of the script list its settings.

### Moving to blue/green

A one-time change from the single `/opt/loreum` checkout, done once v0.12.0
is tagged. Traffic stops for the few seconds of step 6. Run as the user
that owns `/opt/loreum` and PM2, with `export PM2_HOME=/opt/pm2`. `/opt`
belongs to root, so step 2 creates the new directories with `sudo` and
gives them to that user, and step 8 changes `/opt/loreum` with `sudo`. After
that, the deploy script writes only inside those directories.

1. Install Caddy from its apt repository
   (<https://caddyserver.com/docs/install#debian-ubuntu-raspbian>). The
   package starts Caddy on port 80 at once; stop it until the cutover, and
   install the Loreum config:

   ```sh
   sudo systemctl disable --now caddy
   git -C /opt/loreum fetch --tags
   git -C /opt/loreum show v0.12.0:ops/deploy/Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null
   ```

2. Create the shared and slot directories, then move the env files to the
   shared directory and link them back, so the running processes and every
   slot read the same files:

   ```sh
   sudo install -d -o "$USER" -g "$(id -gn)" /opt/loreum-shared /opt/loreum-blue /opt/loreum-green
   mkdir -p /opt/loreum-shared/env
   chmod 700 /opt/loreum-shared/env   # /opt/loreum-shared stays readable: Caddy reads traffic-slot
   mv /opt/loreum/.env /opt/loreum-shared/env/compose.env
   mv /opt/loreum/apps/api/.env /opt/loreum-shared/env/api.env
   mv /opt/loreum/apps/web/.env /opt/loreum-shared/env/web.env
   ln -s /opt/loreum-shared/env/compose.env /opt/loreum/.env
   ln -s /opt/loreum-shared/env/api.env /opt/loreum/apps/api/.env
   ln -s /opt/loreum-shared/env/web.env /opt/loreum/apps/web/.env
   ```

   The PM2 config sets `NODE_ENV=production` and the address the API
   listens on.

3. Clone both slots, and check out v0.12.0 in green so its copy of the
   script can deploy blue:

   ```sh
   git clone https://github.com/loreum-app/loreum.git /opt/loreum-blue
   git clone https://github.com/loreum-app/loreum.git /opt/loreum-green
   git -C /opt/loreum-green checkout --detach v0.12.0
   ```

4. Build and start blue next to the running release. It writes `none` to
   `live-slot`, so blue's queue workers stay paused while the old API runs
   its own:

   ```sh
   /opt/loreum-green/ops/deploy/loreum-deploy deploy v0.12.0 --no-switch
   ```

5. Check blue directly: `curl -s 127.0.0.1:3121/v1/health` reports
   `"status":"healthy"` and `"queueWorkers":"paused"`, and
   `curl -sI 127.0.0.1:3120/` answers 200.

6. Cut over. This stops the old processes, which frees ports 3020 and 3021,
   starts Caddy, moves workers and traffic to blue, and checks both proxy
   ports:

   ```sh
   pm2 stop loreum-api loreum-web && \
     /opt/loreum-green/ops/deploy/loreum-deploy switch blue --cutover
   ```

   If it fails, go back with
   `sudo systemctl stop caddy; pm2 start loreum-api loreum-web`.

7. Check that `ss -ltnp | grep -E ':30(20|21) '` shows Caddy on 127.0.0.1
   and ::1, that https://loreum.app and https://api.loreum.app/v1/health load
   through the tunnel, and that the API's failed-request log shows visitor
   addresses in `ip=`. Then make Caddy start at boot:
   `sudo systemctl enable caddy`.

8. Retire the old layout and point the shortcuts at the live slot:

   ```sh
   pm2 delete loreum-api loreum-web && pm2 save
   sudo mv /opt/loreum /opt/loreum-0.11.2
   sudo ln -s /opt/loreum-shared/current /opt/loreum
   sudo ln -s /opt/loreum/ops/deploy/loreum-deploy /usr/local/bin/loreum-deploy
   loreum-deploy status
   ```

   Delete `/opt/loreum-0.11.2` after the next deploy succeeds. Compose
   commands from now on: `cd /opt/loreum && docker compose -p loreum ...`.

The next release deploys to green with `loreum-deploy deploy <ref>`.

## Backups

`loreum-backup` runs nightly at 02:30 UTC from a systemd timer, before the
API's 03:00 maintenance jobs. It dumps the database with `pg_dump -Fc` from
the Compose Postgres container, checks that `pg_restore` can read the dump,
encrypts it and a tarball of the env files with
[age](https://age-encryption.org/), writes a `MANIFEST` naming the backup
and each file's SHA-256, signs it with an SSH key (`ssh-keygen -Y sign`),
and uploads the files with rclone to `BACKUP_REMOTE/<YYYY-MM-DDTHHMMSSZ>/`
in a separate R2 bucket, `MANIFEST.sig` last. A backup without
`MANIFEST.sig` is incomplete: its upload failed, and listing, retention, and
restore ignore it. After a successful upload the run deletes incomplete
backups and the backups outside the retention: the newest backup of each of the 7 newest days, 4
newest ISO weeks, and 12 newest months that have one. A backup name dated
after the run means someone else wrote to the bucket; the run then prunes
nothing and fails. It pings Healthchecks.io at the start, on success, and
on failure with the log, so a failed or missed night alerts. Settings are
in `/etc/loreum/backup.env`; `ops/backup/backup.env.example` describes each
one.

Keys and what each protects against:

| Key                           | Kept                                  | Without it                                               |
| ----------------------------- | ------------------------------------- | -------------------------------------------------------- |
| age private key               | Password manager and an offline copy  | Nobody can read a backup, including a compromised server |
| SSH signing key               | Server only, `/etc/loreum`, root, 600 | Nobody can make a backup that `loreum-restore` accepts   |
| R2 token, Object Read & Write | Server only, in `backup.env`          | Nobody can add or delete backups                         |
| R2 token, Object Read         | Restore machines                      | Nobody can download backups                              |

Anyone can encrypt to the age public key, so a backup's ciphertext proves
nothing about who made it; the signature does. `loreum-restore` verifies it
against a pinned public key (`BACKUP_ALLOWED_SIGNERS`) and every checksum
before it decrypts anything, so someone holding only an R2 key cannot plant
a backup that a restore accepts. A compromised server can sign; the
protection against that is restoring only a backup named on purpose, from
before the compromise.

The env files are backed up because a lost server would otherwise lose every
secret at once; encrypted to the same keys, they add little exposure beside
the database dump, which is the more sensitive file. rclone was chosen over
the AWS CLI because it is one static binary with a Cloudflare R2 provider,
reads its remote from environment variables, and verifies each upload's
size and MD5.

**What R2 can enforce.** R2 API tokens are scoped to buckets and grant
Admin, Object Read & Write, or Object Read; there is no write-only or
append-only token, and the server's token needs read and delete to list and
prune. A bucket lock rule makes objects under a prefix impossible to delete
or overwrite until they reach an age, whoever asks; it is the only R2
control that keeps a stolen server token from destroying recent backups.
Keep it shorter than the 7-day daily retention, or pruning fails and alerts.
`rclone copy --immutable` refuses to overwrite a backup, but that is the
client's own check.

### Setting up backups

1. Install the tools: `sudo apt install age`, and rclone 1.60 or later
   from <https://rclone.org/downloads/> (the `.deb` package; Ubuntu 22.04's
   apt rclone is too old for the R2 provider). `ssh-keygen` comes with
   OpenSSH.
2. On your own machine, create the age key pair. Keep
   `loreum-backup-key.txt` in the password manager and one offline copy;
   never put it on the server:

   ```sh
   age-keygen -o loreum-backup-key.txt   # prints "Public key: age1..."
   ```

   A second key pair, held by someone else, guards against losing the
   first; list both public keys and either decrypts.

3. In Cloudflare, create the bucket `loreum-backups`, an R2 API token with
   Object Read & Write on that bucket only, and a second token with Object
   Read on it for restores. Add a bucket lock rule (R2 > bucket > Settings >
   Bucket lock) of 5 days on the `production/` prefix.
4. In Healthchecks.io, create a check with the cron schedule `30 2 * * *`
   in UTC and a grace time of 1 hour, and copy its ping URL.
5. On the server, from the live slot:

   ```sh
   sudo install -d -m 700 /etc/loreum
   sudo install -m 600 /opt/loreum/ops/backup/backup.env.example /etc/loreum/backup.env
   sudoedit /etc/loreum/backup.env    # R2 token, endpoint, ping URL
   echo "age1..." | sudo tee /etc/loreum/backup-recipients.txt
   sudo ssh-keygen -t ed25519 -N '' -C loreum-backup -f /etc/loreum/backup-signing-key
   # The allowed signers line for restore machines:
   echo "loreum-backup namespaces=\"loreum-backup\" $(sudo cat /etc/loreum/backup-signing-key.pub)"
   sudo install -D -m 755 -t /usr/local/lib/loreum-backup \
     /opt/loreum/ops/backup/loreum-backup /opt/loreum/ops/backup/loreum-restore \
     /opt/loreum/ops/backup/retention.sh
   sudo install -m 644 -t /etc/systemd/system \
     /opt/loreum/ops/backup/loreum-backup.service /opt/loreum/ops/backup/loreum-backup.timer
   sudo systemctl daemon-reload
   sudo systemctl enable --now loreum-backup.timer
   sudo systemctl start loreum-backup.service
   journalctl -u loreum-backup -n 30
   ```

   Save the allowed signers line in the password manager beside the age
   key: restore machines pin it. The service runs as root, which can read
   the env files and use Docker. The installed copies are owned by root;
   repeat the two `install` commands when a release changes `ops/backup`.

6. Run the restore drill below once, and again after any change to the
   backup setup.

### Restoring a backup

`loreum-restore` restores only a backup named with `--backup`
(`--list` prints the names) and refuses names dated in the future. It
downloads that backup, verifies the manifest's signature against
`BACKUP_ALLOWED_SIGNERS` and that the manifest names this backup, checks
every file against the manifest, and only then decrypts. By default it
restores into a throwaway `postgres:18-alpine` container with no network,
checks that every migration in the backup finished and that the main tables
are readable, prints their row counts, and removes the container (`--keep`
leaves it for inspection). With `--env-dir` it also decrypts the env files
into a new directory, refusing an archive with links, special files, or
absolute or `..` paths.

**Drill.** Run it on your own machine, so the private key stays off the
server. It needs age, rclone, OpenSSH, and Docker. Put a `backup.env` there
with `BACKUP_REMOTE`, the read-only R2 token, and `BACKUP_ALLOWED_SIGNERS`
pointing at a file holding the saved allowed signers line, then:

```sh
export BACKUP_CONFIG=./backup.env
ops/backup/loreum-restore --list | head -n 3
ops/backup/loreum-restore --backup 2026-12-15T023012Z --identity ~/loreum-backup-key.txt
```

Compare the printed counts with production's, which differ only by the
writes since the backup.

**Recovery.** To replace the production database, stop both slots' APIs
(`pm2 stop loreum-api-blue loreum-api-green`), rename the damaged database
(`ALTER DATABASE lorekeeper RENAME TO lorekeeper_damaged`), and restore the
chosen backup into the running Compose container. It asks you to type the
backup's name before it writes:

```sh
loreum-restore --backup <name> --identity <key file> \
  --into-container loreum-postgres --target-db lorekeeper
```

On a new server, add `--env-dir <new directory>` to recover the env files.
Start the live slot's API, and drop the renamed database once the restored
one is confirmed. This path runs the dump's SQL as the Compose superuser,
which is why it takes only a signed backup named on purpose.

## Billing with Stripe

Billing is off until `BILLING_ENABLED=true`. Before that, every account has
every feature but seats for other Authors/GMs, which only a complimentary
Team plan has, and Free's image storage (or its complimentary plan's), and
no billing endpoint works. Set up Stripe in test mode first, then repeat in
live mode with live keys.

`stripe:setup` compares a Stripe account with the steps below and lists what
is wrong. It changes nothing unless you pass `--apply`, which makes the
missing products, prices, webhook endpoint, and portal settings, keeps what
already fits, and prints the settings to copy. Running it again is safe. It
reads the other settings from the API's environment. Give it a key of its
own in `STRIPE_SETUP_KEY`, with write access to Products, Prices, Webhook
Endpoints, and Customer portal, and read access to Tax, to Payment Method
Configurations, and to the account, and delete that key afterwards. Without one it uses `STRIPE_SECRET_KEY`.

```bash
pnpm --filter api stripe:setup                 # lists problems only
pnpm --filter api stripe:setup --apply --webhook-secret-file ./stripe-webhook-secret
```

A live key also needs `--live`. Stripe shows a webhook endpoint's signing
secret only once, so the script writes it to the file you name, which must
not exist yet. Only its owner can read it on Linux and macOS; on Windows it
gets the folder's permissions. Copy the secret to `STRIPE_WEBHOOK_SECRET` and
delete the file.

1. **Products and prices.** Create a product "Loreum Pro" with two recurring
   prices in USD, $8 a month and $80 a year, and a product "Extra storage"
   with two recurring prices billed per unit (one unit is one 10 GB block),
   $2 a month and $20 a year. A subscription's items must share one billing
   interval, so each Pro interval has its own add-on price. Set every
   price's tax behavior to **exclusive**. Put the price ids in
   `STRIPE_PRICE_PRO_MONTHLY`, `STRIPE_PRICE_PRO_YEARLY`,
   `STRIPE_PRICE_STORAGE_ADDON` (monthly; the name predates the yearly
   price), and `STRIPE_PRICE_STORAGE_ADDON_YEARLY`.

   To sell Team as well, create a product "Loreum Team" with two recurring
   prices billed per unit (one unit is one seat), $12 a month and $120 a
   year, also tax exclusive, and put their ids in
   `STRIPE_PRICE_TEAM_MONTHLY` and `STRIPE_PRICE_TEAM_YEARLY`. Set both or
   neither: without them the app starts, sells Pro only, and shows Team as
   not on sale. Don't remove them while anyone pays for Team, because the
   API recognizes a Team subscription by its price.

2. **Stripe Tax.** Turn on Stripe Tax, set the origin address and the
   products' tax code (software as a service), and add a registration for
   each place Loreum must collect tax. Checkout collects a billing address
   and adds tax where a registration applies.
3. **Payment methods** (Settings > Payments > Payment methods). Turn off
   everything but cards and Link; Apple Pay and Google Pay are cards too.
   Other methods, such as bank debits, can fail days after the plan has
   started. Checkout offers only cards and Link whatever this says, but the
   customer portal offers what is turned on here. `stripe:setup` lists what
   to turn off.
4. **Customer portal** (Settings > Billing > Customer portal). Allow
   updating payment methods and viewing invoices. Allow cancelling
   subscriptions **at the end of the billing period**. Leave **switching
   plans off**, and set the default return URL to
   `https://loreum.app/account`. Leave **changing quantities off** too.
   Owners switch between monthly and yearly, change storage blocks and Team
   seats, and move between Pro and Team on the account page: Loreum refuses to
   remove a seat someone is using, and moves the add-on
   to the new interval's price in the same update, which the portal can't
   do, and the portal can't add an item to a subscription.
5. **Failed payments** (Settings > Billing > Subscriptions and emails). Turn
   on Stripe's emails for failed payments and for payments the customer must
   confirm, set the retry schedule, and choose to cancel the subscription
   when retries run out. A past-due account keeps its plan during the
   retries, and can't change it until the payment is made. When the plan
   ends, the API voids the invoice that was left unpaid. Stripe's longest
   retry schedule is two months, so an account that is past due for 65 days
   loses its plan even if Stripe hasn't cancelled it, and the operators get
   an alert to cancel it in Stripe.

   Under Settings > Billing > Automatic, set disputed payments to cancel the
   subscription immediately without prorating. The API does the same when it
   gets the event. Turn
   [Adaptive Pricing](https://dashboard.stripe.com/settings/adaptive-pricing)
   off, so invoices are charged at the prices the site shows; the API already
   turns it off for checkout.

6. **Webhook.** Add an endpoint at `https://api.loreum.app/v1/billing/webhook`
   on API version `2026-11-18.endive` (the version the API's SDK uses; see
   `STRIPE_API_VERSION`), listening for `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `customer.subscription.paused`,
   `customer.subscription.resumed`,
   `customer.subscription.pending_update_applied`,
   `customer.subscription.pending_update_expired`, `invoice.paid`,
   `invoice.payment_failed`, `invoice.payment_action_required`,
   `invoice.finalization_failed`, and `charge.dispute.created`. Put its signing secret in
   `STRIPE_WEBHOOK_SECRET`.
7. **Keys.** Put the secret key (or a restricted key with write access to
   Customers, Checkout Sessions, Customer portal, Subscriptions, Invoices,
   and Refunds, and read access to Prices and Invoice Payments) in
   `STRIPE_SECRET_KEY`, and the publishable key in `STRIPE_PUBLISHABLE_KEY`.
   The API gives the publishable key to the checkout page, which needs it to
   show the payment form; without it, people pay on Stripe's own page. The API
   refuses to start when the two keys are of different modes. The API
   refuses webhook events whose mode differs from the key's. With billing on
   it refuses to start with a test-mode key, unless
   `BILLING_ALLOW_STRIPE_TEST_MODE=true`.
8. Run `pnpm --filter api stripe:setup --live` until it finds no problems.
9. Set `BILLING_ENABLED=true` and restart the live slot's API
   (`pm2 restart loreum-api-<slot> --update-env`). On its first start with
   billing on, the API records the moment in `billing_start` and marks
   every world and player that exists then as grandfathered, so those worlds
   stay editable on every plan and those players never count toward a limit.
   Authors/GMs who joined on a complimentary Team plan keep counting toward
   its seats. Later starts leave worlds and members as they are. That first
   start can't be taken back, so the API reads the configured prices from
   Stripe before it and refuses to start when one has another amount,
   currency, interval, or tax behavior than the site shows. It also refuses
   while an account has a paid plan without a Stripe subscription, and names
   those accounts: set their `plan` in `subscriptions` to `FREE`, and give a
   complimentary plan to those who should keep one. Later starts
   compare the prices too, and alert the operators instead.

   While billing is off, every account has Team's change history: 60 days,
   and each world's newest 5,000 changes. On Free it is 7 days and 100
   changes, on Pro 30 days and 1,000. After the first start, accounts on
   Free and Pro keep the longer history for 30 more days. An owner who would
   lose history then is emailed the date within an hour, and sees it on their
   worlds and account pages. An account that moves to a higher plan before
   the date keeps that plan's history.

To test locally, set `BILLING_ALLOW_STRIPE_TEST_MODE=true` and any `whsec_`
value of your own as `STRIPE_WEBHOOK_SECRET`, start the API, and run this next
to it. It sends the test account's events to the API on your machine, signed
with that secret:

```bash
pnpm --filter api stripe:forward-events
```

Checkout in test mode takes the card `4242 4242 4242 4242`; the card
`4000 0000 0000 0341` attaches and then fails, which tests past-due accounts.

The card `4000 0027 6000 3184` asks for 3-D Secure on every payment. Use
Stripe's test clocks to test renewals.

A new seat, more storage, a move to Team, and a switch to yearly take effect
once paid. When the customer's bank asks them to confirm the payment, or the
card is declined, the change waits for 23 hours, and the account page links
to Stripe's page for that invoice. The webhook applies the change once it is
paid. Stripe drops an unpaid change and voids its invoice, and a second
change does the same to the first.

The hourly `stripe-subscriptions` maintenance job reads subscriptions from
Stripe again, for events that never arrived: every one once a day, hourly
those that are past due, past their period's end, or waiting for a payment,
and any bought in the last three days that no account has.

**Refunds and disputes.** A plan follows its subscription, so a refund in the
Stripe dashboard doesn't end it. To refund someone and end their plan, refund
the payment and cancel the subscription immediately. When a customer disputes
a payment of a subscription, the API cancels that subscription immediately,
without credit, and sends an operator alert with the date to answer the dispute
by. The account gets the usual 30 days of notice. If the dispute ends in your
favor and the customer wants to stay, they buy the plan again.

**Invoices Stripe can't finish.** When Stripe can't finalize an invoice, for
example because it can't work out the tax for an address, it doesn't collect
it, and the plan stays active. The operators get an alert that names the
invoice. Correct the customer's address in Stripe, then finalize the invoice
there.

**Subscriptions Stripe doesn't have.** When Stripe answers that a subscription
doesn't exist while it does have the account's customer, the plan ends and the
operators get an alert. When the customer is missing too, or more than three
subscriptions are missing in one run, the job changes nothing and alerts: the
API may have the key of another Stripe account.

**Deleting an account that pays.** Deleting a user from the database doesn't
tell Stripe, which would go on charging the card. First open the customer in
Stripe (`externalCustomerId` in `subscriptions`), cancel the subscription
immediately, refund what the refund rule or the customer asks for, and wait
until the row in `subscriptions` says `CANCELED`. Then delete the account, and
delete the customer in Stripe, unless its invoices are needed for the books.

**Turning billing off after launch.** `BILLING_ENABLED=false` only stops Loreum
from looking at plans: Stripe goes on renewing every subscription, and the API
no longer reads its events. To stop charging people:

1. In Stripe, set every subscription to cancel at the end of its period, or
   cancel it immediately and refund the unused time.
2. Keep billing on until the last one has ended, so each plan ends here too.
3. Then set `BILLING_ENABLED=false` and restart the API.

With billing off, every account has Team's features and change history again.
When billing is turned on a second time, `billing_start` already has its row,
and the 30 days of longer history are not given again: the nightly cleanup
deletes history by each account's plan at once.

**VAT.** The first paid sale to a customer in the EU, and the first in the
UK, each send the operators one email with the customer's country and the
last day to register for VAT there: the 10th of the next month in the EU,
and 30 days after the sale in the UK. Monaco counts as the EU, and Northern
Ireland and the Isle of Man as the UK. After registering, add the
registration in Stripe Tax. The sales are recorded in `first_vat_sales`.

The payment form is part of Loreum's `/checkout` page, and Stripe's own page is
the way out when the form doesn't load. Only `/checkout` has a
Content-Security-Policy that allows Stripe's hosts.

Starting a checkout for the same plan, interval, seats, and return page opens
the one the account already has, unless it closes within the hour. Starting one
that differs in any of these expires the others. When someone has paid, their
browser asks the API to read the checkout from Stripe, so the plan starts even
if the webhook is late. Both save it the same way, and either can come first.
If two checkouts still both complete, the webhook keeps the subscription the
account already has, refunds the second one's payment, cancels it, and logs a
warning naming both.

When an account drops to a plan with fewer worlds than it has made since
billing started, its owner is emailed and has 30 days to choose the world
that stays editable. The hourly `plan-limits` maintenance job then makes the
others read-only. Those worlds stay in the database, and upgrading or deleting
worlds makes them editable again. The owner can still make a read-only world
private. After that the owner can change which world stays
editable once in 30 days.

An account gets the whole 30 days again only after its plan covered it for 90
days in a row. When a plan ends sooner than that, the owner gets the days that
were left of the last notice, and the limits apply at once when none were. The
same holds for the notices about members and about change history, which is
kept as the earlier plan kept it for 30 days after a plan ends.

An email that was never queued, because the API stopped right after it saved
the notice, is sent by a later `plan-limits` run.

### Complimentary plans

An admin can give an account Pro (or Team with a number of seats) without
payment, from the **Accounts** section of `/admin`:

1. Search for the account by part of its username or email, and choose
   **Open**.
2. Choose the plan, an optional end date, and a private note such as why the
   account has it, then choose **Grant complimentary plan**. The same form
   changes the plan later, and **End complimentary plan now** ends it.

A complimentary plan counts as the account's plan everywhere a paid one
does: the world limit, history retention, and image storage (per seat on
Team). With billing off, the plan raises the account's image storage to the
plan's allowance, and a Team plan lets the owner invite Authors/GMs up to its
seats, the owner's own being the first. When it ends while billing is off,
those who joined keep editing and the owner can't invite more. A storage
limit set with `pnpm --filter api admin:storage` applies where it is larger
than the allowance.

The account page shows the plan as complimentary with its end date. While it
is active, the account can only buy a higher plan: Team, for one with
complimentary Pro. Stripe's webhook never changes or removes it. When the
account also pays for a plan, the higher of the two applies, and with Team in
both the larger number of seats. The Stripe subscription keeps running: the
account page shows when it renews and how to cancel it, and the admin page
says the account also pays.

The hourly `plan-limits` maintenance job ends a complimentary plan once its
end date passes. The account then falls back to its paid plan or to Free,
and if it has more worlds than that plan allows, the 30-day notice above
starts. The admin page lists every active complimentary plan and each
account's history of grants, changes, and ends with the admin who made them
(recorded in `admin_actions`).

## Releasing

Every production deploy is a release. Changelog entries are one short line
each, saying what changed and not how; operator steps go under "Upgrade notes
by release" above. GitHub release notes are the version's CHANGELOG section,
unchanged.

The release is the last commit of the PR that ships; it gets no PR of its
own.

1. As the last commit of that PR, rename `## Unreleased` in `CHANGELOG.md` to
   `## [X.Y.Z] - YYYY-MM-DD` with today's date, add a one-sentence summary
   beneath it, and add an empty `## Unreleased` above it. Bump `version` in
   `apps/api/package.json` and `apps/web/package.json`: a minor bump when the
   release has features, a patch bump when it has only fixes.
2. In the same commit, add the release to the What's New page
   (`apps/web/app/whats-new/page.tsx`) with a short title and highlights
   written for users, and update the Roadmap page
   (`apps/web/app/roadmap/page.tsx`): mark shipped items done and add items
   for shipped work it does not list.
3. Wait for CI, and squash-merge the PR.
4. Tag the merge commit and push the tag. The deploy and the upgrade notes
   name the release by its tag, so it must exist first:

   ```sh
   git fetch origin
   git tag -a vX.Y.Z origin/main -m "vX.Y.Z"
   git push origin vX.Y.Z
   ```

   A pushed tag is never moved: if the deploy fails and needs a code change,
   that change ships as the next patch release.

5. On the server, deploy the tag (see "Blue/green deploys"); follow the
   release's upgrade note, and add `--maintenance` when it asks for a
   maintenance window:

   ```sh
   loreum-deploy deploy vX.Y.Z
   ```

6. Publish the release:

```sh
# The CHANGELOG section for X.Y.Z, without its heading
awk -v v='X.Y.Z' 'index($0, "## [" v "]") == 1 {f=1; next} f && /^## / {exit} f' CHANGELOG.md \
  | sed -e '/./,$!d' > release-notes.md

gh release create vX.Y.Z --verify-tag --latest \
  --title "vX.Y.Z: Short summary" --notes-file release-notes.md
```

To correct an existing release after editing its CHANGELOG section, extract
the section the same way and run
`gh release edit vX.Y.Z --notes-file release-notes.md`.

## CI/CD

The public repository runs CI (lint, test, build) on every pull request via GitHub Actions.

Production deployment is handled by a separate private repository that:

1. Pulls the latest commit from the public repo
2. Builds the Docker images
3. Deploys to the production infrastructure
4. Runs database migrations

This separation keeps deployment secrets and infrastructure config out of the open source codebase.

## Rate limits, metrics, and alerts

Limits are listed in [API_REFERENCE.md](API_REFERENCE.md#rate-limits-and-fair-use).
Their counters live in Redis, so several API processes share them. Limits
fail open: while Redis is down the API allows requests, counts every bearer
token against its sender's IP, does not apply the one-full-export-a-day limit,
and logs the failure once a minute. Commands
are never queued while the connection is down, so an outage adds no delay to
requests. At startup the API waits up to five seconds for Redis.

**Client IPs.** The API takes a request's client address from the
connection, then walks back through the proxies listed in `TRUST_PROXY`:
each trusted proxy's last `X-Forwarded-For` entry is the address it received
the request from. When the walk reaches a Cloudflare edge address and
`cloudflare` is listed, the client is the address in `CF-Connecting-IP`.
Forwarding headers from any other sender are ignored, so a client cannot
choose its own address.

Choose the value from the path a request takes:

- Cloudflare, then a reverse proxy on the same host: `loopback,cloudflare`.
  The proxy must append to `X-Forwarded-For` (nginx:
  `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`; Caddy:
  `trusted_proxies` covering cloudflared's loopback address, as in
  `ops/deploy/Caddyfile`) and pass `CF-Connecting-IP` through. Production
  runs this way: cloudflared, then Caddy, then the live slot.
- A reverse proxy on the same host, no Cloudflare: `loopback` (the default).
- A proxy on another host: its address or subnet, such as `10.0.0.5`.

The Cloudflare ranges are compiled into the API from
<https://www.cloudflare.com/ips/>; update `CLOUDFLARE_RANGES` in
`apps/api/src/common/client-ip.ts` when Cloudflare announces a change. With `cloudflare` listed, each process fetches the published lists in the
background at startup and logs a warning if they differ from the compiled
ones; it never delays startup or changes which ranges are trusted. If the
origin can be reached without Cloudflare, a client that connects to it
directly is counted by its own address, which is correct, but it skips
Cloudflare's own protections; restrict the origin's firewall to Cloudflare's
ranges or use Cloudflare Tunnel. Failed and slow requests are logged with
`ip=`; check that it shows client addresses, not the proxy's. Requests with a
valid API key or access token are counted for the person it acts as, and are
not affected. To find that person, the API looks the token's hash up in a list
of live API key and OAuth access token hashes kept in Redis
(`credentials:users`), so made-up tokens cost no database query and count
against the sender's IP. Issuing and revoking a credential updates the set
immediately. Every five minutes, one API process
rebuilds the set from the database, which picks up changes the set missed,
such as writes made while Redis was down. Deleting a project removes its
credentials from the set at once. The set only
chooses the bucket; the route's auth check still verifies every token.

**Requests from the web app's server.** The web app renders wiki pages on
the server for each request and reaches the API at `API_INTERNAL_URL` over
loopback, so those requests do not leave through the public hostname and
come back through Cloudflare as the server's public IP. Every read is made
for the visitor whose request is being rendered: the web app forwards the
visitor's address in `X-Forwarded-For`, which the API believes from a
loopback peer (`TRUST_PROXY` includes `loopback`), so the read counts
against the visitor's own limit. The address is the request's
`CF-Connecting-IP`, which Cloudflare sets; the web app never passes on a
client's own forwarding headers. A request with no valid `CF-Connecting-IP`
names no visitor and counts against the server's loopback address. That
header can be trusted only while the web app is reachable through the
tunnel alone, so bind it to `127.0.0.1`.

Answers about content that exists are cached by path and shared by every
visitor for a minute, or until the world changes, so only the visitor who
finds an answer missing or stale causes an API read. Not-found and failed
answers, answers reached through a former or other slug, and addresses a
visitor composes, such as an entity list filter for a type the world
doesn't have, are read for that visitor and never stored, so the cache
holds at most one entry per page of real content. Addresses longer than
the API's server accepts are answered as not found without a read. An answer is never shown more than two minutes after it was
read, even if the cache still holds it. The web app reads nothing outside a
visitor's request.

**Metrics.** Set `METRICS_PORT` to serve `GET /metrics` for Prometheus on
`127.0.0.1:<METRICS_PORT>`, a server separate from the public API. It
listens on loopback only, so only a process on the same machine (Alloy, see
"Monitoring") can reach it, and it needs no token. The public API has no
metrics route. Series:

- `loreum_http_requests_total` by method, route pattern, and status class
  (`2xx`, `4xx`, `5xx`), and `loreum_http_request_duration_seconds` by
  method and route pattern. Paths that match no route share the label
  `unmatched`, and ids never appear in a label.
- `loreum_http_throttled_total`: rate-limit refusals by route and whether
  the client was a credential or an IP.
- `loreum_queue_jobs` by queue and state (`waiting`, `active`, `delayed`),
  and `loreum_queue_failed_jobs` by queue.
- `loreum_readiness_check` by check (`postgres`, `redis`,
  `queue_workers`): 1 while it passes.
- `loreum_db_pool_connections` by state (`in_use`, `idle`),
  `loreum_db_pool_waiting_queries`, and `loreum_db_connection_errors_total`.
- `loreum_outbound_email_failures_total` by kind.
- `loreum_image_bytes_served_total`, `loreum_project_exports_total`,
  `loreum_redis_up`, `loreum_rate_limit_storage_failures_total` (rate limit
  checks that could not reach Redis and allowed the request), and Node
  process metrics.

Which client is responsible appears in the alerts and logs, not in labels.
Counters belong to one API process: give each process its own
`METRICS_PORT` and scrape each one.

**Refused requests and sign-ins.** The API logs each request it answers 403,
and each request it answers 401 although it carried a credential, with its
route and client address. It also logs sign-ins, refused sign-ins, sign-outs,
and sessions that were ended. These lines name accounts and sessions by id and
hold no tokens, codes, names, or email addresses.

**Alerts.** The API counts, per person or IP and across processes,
refused requests (5 minutes), image bytes sent (1 hour), and exports (1 day).
Markdown and game data exports count only once their project's daily limit
refuses them.
The first time a client reaches a limit in a window, a message such as
"Possible abuse: user:<account id> was refused by the rate limiter
repeatedly" is logged, emailed to the operator alert recipients (see
"Operator alerts" below and "Email"), and posted
to `ALERT_WEBHOOK_URL` when that is set, as JSON with `text` (Slack) and
`content` (Discord). Messages never contain tokens or passwords. When an
API process loses Redis for 30 seconds it sends one alert that rate limits
are off, and another when Redis is back; each process alerts for itself.

Each process sends one alert per subject (a kind of abuse and a client, or a
Redis outage) an hour, and at most ten alerts an hour in all. Alerts held
back are listed in one summary at the end of the hour, so a sustained attack
sends a few messages, not one per window. A Redis outage that ends and starts
again is a new alert even within the hour. Limits are
`ABUSE_THROTTLED_PER_5_MIN`, `ABUSE_IMAGE_GIB_PER_HOUR`,
`ABUSE_EXPORTS_PER_DAY`, and `ABUSE_SOCKET_REFUSALS_PER_5_MIN`.

**Email.** Operator alerts are the first email the API sends. It sends
over SMTP (Cloudflare Email Service in production), as plain text, and
records every email in the `outbound_emails` table (kind, recipient count,
subject, outcome, tries) without its body. An abuse alert is queued: the
request that crossed a limit only adds a `send-email` job to the
`notifications` queue, and the queue's worker, which runs inside each API
process, sends it. The job carries a random key, the same on every try, and
every try updates that key's row, marked `SENDING` before the message goes
to the server, so a try after a recorded send does not send again. An alert can still arrive twice when the server accepted it
but its reply was lost, or when the row could not be updated after the
send. A failed send is tried again 5
minutes, 20 minutes, 1 hour, 2 hours, and 4 hours after the first try; a job
that fails every try stays in the queue's failed set for 30 days (up to 10,000 per queue; an alert goes out when a queue holds 1,000), its last error is
logged, and the metric `loreum_queue_failed_jobs` counts it. The Redis
outage alert cannot use a queue kept in Redis, so the API process sends it
directly, in the background. Each step of a send has its own 10-second
limit: connecting, the server's greeting, and each wait for the server's
reply, so a slow server can stretch a send past 10 seconds in total. At most 24 alert
emails go out per UTC day across all processes; alerts past that are
recorded as held back and listed in a digest, sent hourly once the day's
limit allows. Without `SMTP_HOST` each email is written to the log
instead.

## Monitoring

The app server runs Grafana Alloy, which scrapes the API's metrics port and
the host's CPU, memory, and disk, tails the PM2 logs, and pushes both to the
monitoring host. There, Prometheus and Grafana alerting evaluate the rules
in `ops/monitoring/alerts.yml` and notify Discord and email; GlitchTip
receives error reports from the API and the web app. An external uptime
checker requests `GET https://api.loreum.app/v1/ready`. Nothing pages while
everything works.

- `ops/monitoring/alloy.alloy`: the Alloy configuration for the app server.
  Its header lists the environment variables to set (remote write and Loki
  URLs and their basic auth). It scrapes both blue/green slots, whose APIs
  `loreum-deploy` starts with `METRICS_PORT` 9465 (blue) and 9466 (green);
  `METRICS_PORT` in `api.env` applies only to an API started outside the
  slots.
- `ops/monitoring/alerts.yml`: alert rules for the API (down, not ready,
  Postgres or Redis unreachable, 5xx rate, p95 latency, database pool,
  queue backlog, failed jobs, email failures) and the host (CPU, memory,
  disk). Lines marked `FILL IN` need values from the monitoring host. Check
  them with `promtool check rules alerts.yml`.
- Backups report to Healthchecks, which alerts on a missed run itself.
- Error reports: set `SENTRY_DSN` for the API and `NEXT_PUBLIC_SENTRY_DSN`
  for the web app to a GlitchTip project's DSN. Only errors are sent:
  server errors and uncaught exceptions, never expected 4xx responses.
  Events carry no cookies, request bodies, query strings, or headers other
  than `Accept`, `Content-Type`, `Host`, and `User-Agent`. Tokens and
  passwords in messages are replaced with `[redacted]`, URLs of other sites
  (such as the alert webhook) are cut to their origin, and database errors
  are reported by class, code, and model only, since their messages can
  quote stored values. Releases are named
  `loreum-api@<version>` and `loreum-web@<version>`. Browser stack traces
  stay minified, since no source maps are uploaded.

**Operator alerts.** The API's own alerts (possible abuse, a Redis outage,
failed jobs piling up, and the daily digest of held-back alerts) are emailed
to every admin who turned on "Email me operator alerts" in the Operator
alerts section of their account page, at the address they entered there or
their sign-in email. Accounts without the ADMIN role cannot see or use the
setting. While no admin has turned it on, alerts go to `ALERT_EMAIL_TO`;
once one has, remove `ALERT_EMAIL_TO`, which a later release stops reading.
If the database cannot be read when an alert is sent, the API uses the last
list it read.

## Cloudflare edge caching of images

Public image responses (`GET /v1/images/:id` of public and unlisted worlds,
and published profile avatars) say `s-maxage=86400`, so Cloudflare may keep
them for a day; private ones say `private` with `Vary: Cookie,
Authorization`, which Cloudflare never caches. When an image stops being
public, the API queues a purge of every URL it is served at (the original and
each `?w=` width) through Cloudflare's purge API: a world going from public or
unlisted to private, a public world deleted, an image removed from a public
world's gallery, an image deleted by the nightly sweep, an avatar
unpublished or replaced, and, since 0.13.0, an image of a published world
that a change leaves no publicly visible record using (see the 0.13.0
upgrade note). Purges run on the maintenance queue's retry ladder;
one that fails every try stays in the failed set and is counted in
`loreum_queue_failed_jobs`.

Dashboard steps (once, at deploy):

1. Set `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_API_TOKEN` (a token limited to
   Zone > Cache Purge on the API's zone), and restart.
2. Add a Cache Rule for the API's hostname matching URI path starts with
   `/v1/images/`: eligible for cache, edge TTL "Use cache-control header if
   present", browser TTL "Respect origin", and a cache key that includes the
   query string (the `w` width). Do not use "Ignore cache-control header" or
   "Cache everything" with an override: the `private` answers must stay out of
   the cache.
3. Check: request a public image twice and look for `cf-cache-status: HIT`;
   request a private project's image and look for `DYNAMIC` or `BYPASS`.

### Deleting a picture by hand

To remove an uploaded picture for good, note its `storageKey` in `images`, and
delete its rows in one transaction. A restore of the world to an earlier moment
leaves out the pictures that no longer exist.

```sql
BEGIN;
DELETE FROM "entity_images" WHERE "imageId" = '<id>';
UPDATE "maps" SET "imageId" = NULL WHERE "imageId" = '<id>';
DELETE FROM "images" WHERE "id" = '<id>';
COMMIT;
```

Then delete every object in the bucket whose key starts with the `storageKey`
(without `-clean` at its end, if it has that: the resized copies don't),
and purge the image's URLs from Cloudflare. The history has no entry for this.
Until an author saves the character or map again that showed the picture, the
world can't be restored to a moment before that record's last change; the
preview names the record.

## Cloudflare and hosted AI clients

claude.ai, Claude Desktop, and ChatGPT reach the API from their own servers, and Cloudflare classifies that traffic as AI bots. With **Block AI training bots / AI Crawl Control** (or Bot Fight Mode) enabled on the zone, Cloudflare answers their authenticated MCP request with 403 at the edge: the OAuth flow completes, the API log shows the token being issued, and then nothing arrives. The connector reports "the integration rejected the credentials it just issued".

Fix in the Cloudflare dashboard: allow AI crawlers for `api.loreum.app`, or add a WAF custom rule with action **Skip** (managed rules and bot protection) for

```
(http.host eq "api.loreum.app" and (starts_with(http.request.uri.path, "/v1/mcp") or starts_with(http.request.uri.path, "/v1/oauth") or starts_with(http.request.uri.path, "/.well-known/")))
```

Security → Events shows the blocked POSTs from Anthropic's range `160.79.104.0/21` if this is the cause. Claude Code and curl are unaffected because they connect from your own machine, which is why the server looks healthy from everywhere except the hosted client.

## Smoke testing the MCP endpoint

After a deploy, confirm discovery and the auth challenge from outside:

```sh
curl -s https://api.loreum.app/.well-known/oauth-authorization-server | jq .issuer
curl -s https://api.loreum.app/.well-known/oauth-protected-resource/v1/mcp/<slug> | jq .resource
curl -si -X POST https://api.loreum.app/v1/mcp/<slug> -H 'content-type: application/json'   -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep -i www-authenticate
```

`PUBLIC_API_URL` must equal the origin in those URLs exactly, or claude.ai will reject the metadata. For a full local check, `pnpm --filter api exec tsx scripts/smoke-fixture.ts` prints a project slug and API key you can point any MCP client at.

## Health Checks

```
GET /v1/ready
```

Readiness, for an external uptime checker: `200 {"status":"ready"}` when
Postgres answers a query, Redis answers `PING`, and the queue workers are
running (or, in the idle blue/green slot, paused), each within 2 seconds;
otherwise `503 {"status":"unavailable"}`. The body never says which check
failed: the API logs that when the result changes, and
`loreum_readiness_check` shows it. A result is reused for 5 seconds, so
frequent requests cost one round of checks.

```
GET /v1/health
```

Liveness: answers while the process runs. Returns `status` (`healthy` or
`degraded`, by whether the database answered), the database check, and
`queueWorkers`: `running`, or `pausing` and then `paused` in the idle
blue/green slot. While `CO_EDITING_ENABLED` is on it also returns
`coEditing`, with the socket's `state` (`open`, `draining`, `closed`, or
`stopped`) and the numbers of open `rooms` and `sockets` in this process. The
answer is 200 in every case, so checks must read `status`.
