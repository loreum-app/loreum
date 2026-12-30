# CLAUDE.md

Deliver correct, maintainable software that a staff engineer can review with confidence. Prefer clear behavior, explicit ownership, and the simplest design that meets the requirements. Scale planning and documentation to the work's scope and risk. These standards apply to new projects and existing codebases.

## Architecture

Before you design a change or brief an agent, find the part of Loreum below that already handles the concern and extend it. Add a new service, queue, provider, table, or dependency only when none of these covers the need, and give the reason in the PR. Deployment and data-flow diagrams are in `docs/SYSTEM_ARCHITECTURE.md`.

The monorepo holds `apps/api` (NestJS, Prisma on Postgres, BullMQ on Redis, images in Cloudflare R2), `apps/web` (Next.js App Router), and shared packages: `packages/types` for API types, `packages/references` for `[[link]]` parsing, and `packages/ui` for shared components such as the combobox.

### API (`apps/api/src`)

- **Writes, history, and undo:** every change to a world's records goes through `AuditLedgerService` in `audit/`, inside one transaction. The ledger records the history entry, enforces name rules, rewrites references when a record is renamed, and performs undo. A new kind of record gets a ledger model; it does not get its own history table.
- **Background work:** the `queue/` module. A service emits an event, a listener in `queue/listeners/` adds a BullMQ job, and a processor in `queue/processors/` runs it. New asynchronous work becomes a job there.
- **Email:** all outgoing mail goes through the `send-email` job in `queue/processors/notification.processor.ts`, which the `email.send` event starts. `notifications/` holds each person's email choices per world, and queues the digest emails to the same job itself.
- **Rate limits:** the throttler set up in `app.module.ts` and `common/guards/app-throttler.guard.ts`, with its tiers, Redis counters, and client identity in `throttle/`.
- **Metrics and operator alerts:** `observability/`, including the admin dashboard's usage figures in `admin-metrics.service.ts`.
- **Images:** `images/` stores files in R2 through `image-storage.ts`, makes size variants, manages galleries, and checks read access in `image-read.guard.ts`.
- **Quests and conversations:** `quests/` stores flowcharts and branching conversations, shows players only what is theirs to see, and moves the old D&D quest records. The play-through that Try it uses is `quest-play.ts` in `packages/references`.
- **What a reader may see:** `world-access/` works out each viewer's hidden and revealed records in `visibility.ts`, and every read a player can reach goes through it. `knowledge/` stores who knows each secret and since which event. `sections/` stores secret sections apart from the text that holds them; the text keeps only a marker.
- **Links between records:** `references/` indexes `[[links]]` and rewrites them on rename.
- **Search:** `search/` finds records through the `search_entries` table, which database triggers keep current. `readable-hits.ts` applies `Visibility` before anything is ranked or counted. A new kind of record, or a new text field, gets its rows in `search_parts` and a trigger on its table. The search-index queue job only fills and rebuilds the table.
- **Custom fields:** `entity-field-schemas/` defines the fields for each entity type. A variant of an existing type, such as droids as a kind of character, is modelled with field schemas before it gets new tables.
- **Slugs:** `common/utils/slug.ts` makes slugs and `common/utils/resolve-slugs.ts` resolves them. `common/utils/project-refs.ts` turns a reference given by slug or id into the stored id and checks it belongs to the project.
- **MCP server:** `mcp/`, with one write tool per kind of record in `mcp/tools/`. When a record gains a field, update its MCP tool in the same change.
- **Public wiki:** `projects/public-wiki.service.ts` decides what the public wiki shows, and `projects/story-cutoff.ts` leaves out what a world's story cutoff hides. `wiki-revalidation/` refreshes cached wiki pages after a change. `galaxy/` serves the relationship map.
- **Backups:** `projects/project-export.service.ts` exports a whole project, or what changed since an earlier export.
- **Plans and billing:** `billing/`. `entitlements.service.ts` holds each plan's limits and checks that a world is writable; `billing.service.ts` runs Stripe checkout, the portal, add-ons, and the webhook; `plan-limits.service.ts` moves an account over its world limit through the notice to read-only worlds.
- **Sign-in and access:** `auth/` for accounts and sessions, `api-keys/` for API keys, and `oauth/` for the authorization server that MCP clients use.

### Web (`apps/web`)

- The signed-in workspace is under `app/projects/[slug]/` and the public wiki is under `app/worlds/[slug]/`. When the user describes a screen, confirm which of the two they mean.
- A workspace page gets its width and padding from the route group its folder is in: `(standard)` for lists and records, `(narrow)` for forms and text, `(settings)` for the world's settings, and `(full)` for canvases and editors. The storyboard has the same groups below its own layout. `components/page-container.tsx` holds the widths, and a page in `(full)` uses it for a part that isn't a canvas. Pages set no outer width or padding of their own.
- There are two timeline views. The workspace Gantt chart in `components/timeline-chart/` and `lib/timeline-chart/` already has zoom, dragging, and undo. The relationship map's time slider is `components/galaxy/galaxy-timeline.tsx`, part of the 3D map in `components/galaxy/`.
- Text editing uses `components/rich-text/rich-text-editor.tsx`. Rendering uses `components/markdown.tsx`, and `components/references/` renders text with `[[links]]`.
- Forms reuse `components/fields/` for custom field inputs, `components/calendar-date-field.tsx` for in-world dates, and the dialogs in `components/dialogs/`.
- Calls to the API go through `lib/api.ts`.

## Database migrations

Old and new releases run against the same database during a deploy, so every schema change follows expand, migrate, contract.

- **Expand:** add only what the running release tolerates: new tables, nullable columns or columns with defaults, indexes built with `CREATE INDEX CONCURRENTLY` (alone in its own migration, since it can't run in a transaction), and constraints added `NOT VALID`.
- **Migrate:** the app writes the new shape, and both shapes during a transition if needed. Backfill existing rows in batches, with a script or migration that is safe to rerun. Then switch reads to the new shape.
- **Contract:** in a later release, once no running version uses the old shape, drop old columns and tables, `VALIDATE CONSTRAINT`, and set NOT NULL after validating a `CHECK (... IS NOT NULL) NOT VALID` constraint, so the table isn't locked for a full scan.
- Never rename or drop something in the release that stops using it. In Prisma, rename a field or model with `@map` or `@@map` instead of moving data.
- Queue job payloads follow the same rule: two releases consume them during a switch.
- A release that can't follow this rule says so in its PR and in its docs/DEPLOYMENT.md upgrade note, and deploys in a maintenance window with the apps stopped.

## Before implementation

- Read the available requirements and repository instructions. In an existing codebase, inspect relevant implementation, callers, tests, and build commands. For a new project, establish the minimal structure and tooling needed to run, build, and verify it.
- Establish what the software does, who uses it, its inputs and outputs, acceptance criteria, constraints, and scope. Identify important invariants: what must always be true and what must never happen. Use concrete examples to resolve ambiguity.
- Ask when an unknown affects scope, user-visible behavior, compatibility, or a costly decision. For routine details, follow applicable conventions or choose the simplest suitable option and proceed. State material assumptions.
- For substantial work, give a short plan covering the approach, components, interfaces and data, main risks, and verification. Discuss alternatives when they present a real trade-off. Honor review gates the user requests.

## Scope and design

- Implement the requested behavior and necessary supporting code. Avoid speculative features, placeholder files, and unused configuration. In an existing codebase, preserve unrelated work and avoid opportunistic refactors.
- Use consistent conventions for structure, naming, and error handling. In a new project, choose conventions suited to its needs. In an existing codebase, follow established conventions unless they cause a concrete problem. Explain a necessary departure.
- Model ownership, invariants, and meaningful state transitions before implementing them. Use types and constraints to prevent invalid states where practical. Use diagrams when they clarify a complex relationship.
- Keep related behavior together behind a small, coherent interface. Imagine removing the module. If complexity disappears, reconsider the layer. If complexity spreads into its callers, the boundary is useful.
- Add an abstraction for demonstrated variation or complexity. A straightforward function or switch is often sufficient. Do not introduce registries, classes, wrappers, or dependency injection solely to satisfy a pattern.
- Keep control flow easy to follow. Reduce unnecessary nesting and separate distinct responsibilities. Treat length as a prompt to inspect a function, not a reason to fragment cohesive code.
- Make state changes and side effects explicit. Keep business logic separate from I/O where useful, and make clocks or randomness controllable when correctness depends on them. Avoid hidden mutation of caller-owned data.

## Correctness and failure handling

- Validate untrusted input at system boundaries and convert it to a consistent internal form. Do not use type assertions as a substitute for runtime validation.
- Define clear contracts for interfaces and data formats. When changing an existing contract, preserve compatibility unless a break is intentional, and account for existing data and callers.
- Handle relevant failures deliberately. Preserve useful error context. Do not swallow exceptions, return success-shaped defaults after failure, or retry without limits and a reason that repetition is safe.
- When introducing a safeguard against a non-obvious failure, reproduce the failure and verify that the safeguard prevents it.
- When applicable, enforce authorization before side effects, protect shared-state invariants with transactions or synchronization, and handle duplicate requests. Await asynchronous work and release resources on failure as well as success.
- Keep secrets and sensitive payloads out of source code, logs, and error messages. Include enough safe context to diagnose failures.

## Dependencies

- Check existing dependencies and platform features before adding a package. Add one when it reduces complexity or risk enough to justify its maintenance and integration cost. Verify that it supports the actual required format or protocol.
- Use established libraries for security-sensitive operations and complex standards. Avoid both trivial dependencies and unnecessary custom replacements for mature libraries.
- Use the ecosystem's version and lockfile mechanisms for reproducible dependency resolution, following repository conventions where established. Record the reason for a significant dependency where maintainers will find it.

## Tests

- Test the required behavior and relevant failure paths. Choose meaningful boundaries, malformed inputs, duplicates, or empty cases based on the contract; do not mechanically apply every category to every function.
- For a bug fix, add a regression test that reproduces the failure when practical. Verify that it fails for the intended reason before the fix and passes afterward. For new behavior, establish expected results before implementation.
- Test through the smallest stable interface that exposes the behavior. Private helpers do not automatically need direct tests or separate test files. Include integration tests when correctness depends on wiring, persistence, or an external boundary.
- Name tests with a specific condition and observable outcome in domain language. Do not write them as pseudocode, execution traces, or lists of internal error codes.
- Keep each test focused on one behavior. Multiple assertions are appropriate when they establish that behavior, including the absence of unwanted effects.
- Use small, readable fixtures. Keep the inputs and expected results visible; helpers should remove irrelevant setup without hiding the values that explain the case.
- Derive expected results from requirements, worked examples, or independent reference data. Do not compute them with the production logic or duplicate its algorithm in the assertion.
- Compare the complete output when it is a stable contract, including unexpected extra results. Otherwise, assert the relevant guarantees explicitly. Avoid count-only or truthiness assertions when incorrect content could still pass.
- Mock external boundaries when needed. Do not replace the behavior under test with a mock, or assert internal call sequences unless those interactions are the contract. Use real integration coverage for behavior a mock cannot establish.
- Keep tests deterministic and isolated. Avoid arbitrary sleeps and shared mutable fixtures. Do not skip tests, weaken assertions, or update expected results merely to make checks pass; resolve the underlying discrepancy.

### Example: test names and assertions

Here, `anonymous_id` is required. The contract treats `anonymousId` as a naming error, without also reporting the required property as missing.

```ts
// Bad: the name is pseudocode, internal error codes, and a case number.
// Counts miss incorrect error details and unrelated extra errors.
it("camelCase twin -> NAME_CONVENTION, derived missing-required suppressed (case 14)", () => {
  const violations = validate(event({ anonymousId: "a", step: 1 }));
  expect(violations.filter((v) => v.code === "NAME_CONVENTION")).toHaveLength(
    1,
  );
  expect(violations.filter((v) => v.code === "MISSING_REQUIRED")).toHaveLength(
    0,
  );
});
```

```ts
// Good: the name describes behavior. The assertion checks the complete output,
// so incorrect details or an extra violation fail the test.
it("reports a misnamed required property without also reporting it as missing", () => {
  const violations = validate(event({ anonymousId: "a", step: 1 }));
  expect(violations).toEqual([
    {
      code: "NAME_CONVENTION",
      severity: "error",
      path: "/properties/anonymousId",
      message:
        'property "anonymousId" does not follow the snake_case convention',
      details: { did_you_mean: "anonymous_id" },
    },
  ]);
});
```

## Names, comments, and documentation

- Use precise domain names. Avoid unexplained abbreviations and vague names such as `data`, `manager`, or `helper` when a more specific name exists. Follow local naming conventions.
- Explain non-obvious reasons, constraints, and compatibility decisions in comments. Remove comments that merely restate the code, obsolete explanations, and unnecessary narration.
- Document public contracts when callers need information the types do not express, such as units, side effects, ordering, or failure behavior.
- Write and maintain the documentation needed to install, use, and test the software. Keep commands accurate. Record durable design decisions and meaningful rejected alternatives; create separate spec or design documents only when the work warrants them. Keep them concise. Not concise to the point of poor grammar, but concise to the point of no unnecessary paragraphs that explain things a human doesn't need explained. An example of a bad paragraph is something explaining the data in a table, when the data in the table is self explanitory.
- Write concise, factual prose and commit messages. Explain what changed and why without promotional language or claims unsupported by verification.

## When a full task is complete, before handing it off to the human operator. Caveat: don't run full test suites after every little task. Run relevant tests.

- Review the completed work as a maintainer: correctness, unnecessary complexity, contracts, error paths, misleading names, and stale comments. Check that the components work together through the intended entry points. For existing codebases, also inspect the diff for regressions and unrelated changes.
- Run the relevant tests and required build, type, lint, and format checks. Investigate failures. Do not suppress warnings or errors, add unsafe casts, or bypass checks just to obtain a clean result.
- Verify setup and usage instructions by running them where practical. For work involving migrations or external systems, check the relevant integration path and identify any remaining validation needed.
- Report the outcome, important decisions, checks actually run and their results, and any limitations or unresolved risks. Distinguish verified behavior from assumptions. Never claim a check passed unless it ran successfully.

## Releases

- Every production deploy is a release. Before deploying, move the Unreleased CHANGELOG entries into a version section dated that day, and bump `version` in apps/api and apps/web: a minor bump for features, a patch bump for fixes only.
- The release is the last commit of the PR that ships, not a separate PR. Merge that PR, tag the merge commit `vX.Y.Z` (annotated), push the tag, deploy that tag (the blue/green deploy script checks out the tag), and publish a GitHub release. Steps and commands are in docs/DEPLOYMENT.md under "Releasing".
- GitHub release notes are the version's CHANGELOG section, unchanged.
- Every release also updates the What's New page (apps/web/app/whats-new/page.tsx) and the Roadmap page (apps/web/app/roadmap/page.tsx) in the release commit: a summary of the version's highlights for users, and shipped roadmap items marked done.
- Every user-visible PR adds a CHANGELOG bullet under Unreleased.
- Changelog entries are one short line each, saying what changed and not how. No numbers, endpoints, field names, or commands; a breaking API change gets one short line. Operator steps go in docs/DEPLOYMENT.md.
