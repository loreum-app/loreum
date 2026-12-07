# 0.9.0 Relationship Model and Ages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Execution order:** the 0.9.0 plans run in this order: this relationship model plan first, then the themes plan (`2026-12-06-090-project-themes.md`), then the galaxy plan (`2026-12-06-090-relationship-galaxy.md`) last. The themes plan can run in parallel with this plan's later tasks once this plan's migrations `20261215000000` to `20261215000400` exist on the branch (Tasks 3 and 6) and Task 7 has created `PLAIN_PROJECT_SETTINGS`. The galaxy plan starts only after this plan and the themes plan are complete, because it consumes the Interfaces both publish.

**Goal:** Give every relationship two labels, an optional period, and a kind (general or membership), replace `OrgMember` with membership relationships, add character gender and pronouns with label pre-fill and atomic relabeling, and show ages computed from status changes.

**Architecture:** One `relationships` row per relationship gains `kind`, `targetLabel`, and event-or-date bounds that reuse the other-name bound code, which this plan first extracts into `apps/api/src/timeline/period-bounds.ts`. The API resolves every bound to a numeric position and computes ages from status changes next to them, so the web app, MCP, and the galaxy plan read positions and ages from responses and never re-derive them. The label pair table, gender columns, life-status labels, and the age arithmetic are pure functions in `@loreum/references`, shared by the API and the web app.

**Tech Stack:** NestJS 12, Prisma 7 with PostgreSQL, Next.js (app router), Vitest, `node:test` for `packages/references`, zod for MCP schemas.

**Spec:** `docs/superpowers/specs/2026-12-05-release-0.9.0-design.md` (Part 1, Part 2, and the Release items those parts own). Themes (Part 3) and the galaxy (Part 4) have their own plans.

## Global Constraints

- Tests run only against `*_test` databases (the suite's global setup derives `<name>_test`; migration tests use `<base>_<purpose>_test` scratch databases and call `assertTestDatabase`). Never connect to the dev database `lorekeeper`.
- Tests follow the repo CLAUDE.md: domain-language names, full-output assertions where the output is a stable contract, expected values written out, not computed with production code.
- One record per relationship, always. No migration step may change what an existing relationship means or drop one.
- `targetLabel` is optional on every write. An empty or whitespace-only `targetLabel` is stored as null.
- `bidirectional` stays in responses for 0.9.0 as a derived, read-only, deprecated field: true when `label` and `targetLabel` match ignoring case. A write with `bidirectional: true` and no `targetLabel` sets `targetLabel` to the label. `bidirectional: false` is ignored.
- Gender is free text on characters only. Male words: `male`, `man`, `boy`, `masculine`. Female words: `female`, `woman`, `girl`, `feminine`. Matching ignores case and surrounding spaces. Empty or any other text is neutral.
- Gender suggestions offered in the editor: `Male`, `Female`, `Nonbinary`. Pronoun presets: `he/him`, `she/her`, `they/them`, `it/its`. Suggested pronouns: `he/him` for male, `she/her` for female, none for neutral.
- "Use pronouns" (`Project.usePronouns`) defaults to off. While off, no read returns pronouns (REST and wiki responses carry `pronouns: null`; MCP `get_entity` leaves the `pronouns` key out, as the spec says), the editor hides the field, and any write that sends `pronouns` is refused with: `Pronouns are turned off for this world. Turn on "Use pronouns" in world settings first.` Turning it off deletes nothing. It is a plain setting: no history entry, no undo.
- The label pair table is the spec's table, verbatim, including the neutral words `Parent of`, `Child of`, `Grandparent of`, `Grandchild of`, `Aunt or uncle of`, `Niece or nephew of`, `Sibling of`, `Spouse of`.
- Migrated memberships: source label `Member of`, or the role exactly as typed (trimmed) when the row had one; target label `Has member`.
- Life-start labels: Alive, Born, Created, Built, Founded, Formed, Established. Life-end labels: Deceased, Dead, Died, Destroyed, Dissolved, Disbanded. Matched with `referenceKey` (ignores case and spacing).
- Ages round down to whole years and stop at the end of life. Characters read "age N"; organizations read "founded N years earlier" or "dissolved after N years"; other types get no age.
- The public wiki never uses secret status changes or secret names.
- Migrations run in the spec's order (see Task 3 and Task 6). This plan owns `20261215000000` through `20261215000400`. The themes plan takes `20261215000500_project_theme` and the galaxy plan takes `20261215000600_drop_graph_layout`.
- `graphLayout` and its `graph-layout` endpoint are not touched here: the spec drops them in a separate migration after `Project.theme`, which belongs to the galaxy plan.
- CHANGELOG entries are one short line each, no field names or endpoints; a breaking API change gets one short line.
- Never use `git stash`. Other agents commit to this branch; `git add` only the files a task names.

## Review Focus

1. **An event that bounds a relationship is deleted, then the delete is undone.** The relationship keeps the event's date and reads `needsEvent: true`, then links back to the event on undo, exactly as other names do. Test in Task 4.
2. **Ages at the edges of a year and in custom calendars.** A birthday later in the year doesn't count yet (standard), and custom values with floating-point noise (`4.6 - 0.6`) still floor to the right whole number. Tests in Task 1.
3. **Two memberships of one pair that touch at an event, or that are both open.** Touching is allowed; two open memberships of the same pair overlap and are refused. Tests in Task 5.
4. **Toggling "Use pronouns" off and on.** Saved pronouns survive, entity edits that don't send pronouns still save while it's off, and reads hide them only while it's off. Test in Task 7.
5. **A one-way relationship where the character is the target.** Changing the character's gender never proposes relabeling the source side's label, because that label describes the other entity. Test in Task 1.

---

## Interfaces published for the themes and galaxy plans

These names and shapes are fixed by this plan. The galaxy plan builds its payload from them; it must not re-derive periods or ages.

### Types in `@loreum/types`

```ts
// packages/types/src/relationships/types.ts
export type RelationshipKind = "general" | "membership";

/** One end of a relationship's period. Same fields as EntityNameBound, plus needsEvent. */
export interface RelationshipBound {
  eventId: string | null;
  eventName: string | null;
  /** The event's date (its end date for the end of a period), as the world writes dates. */
  eventDate: string | null;
  /** Standard calendars: ISO date. Custom calendars: the label the world's calendar gives dateValue. */
  date: string | null;
  dateValue: number | null;
  /** True when the bound's event was deleted; date/dateValue hold the date it kept. */
  needsEvent: boolean;
}

/**
 * A period resolved to timeline positions. Units: era years in standard
 * calendars (fractional; 2071.0 is 1 January 2071 UTC, as eventExtent and
 * msToEraYear use), the world's values in custom calendars. null means open
 * on that side, or a bound that can't be placed in this calendar.
 * "Holds at T": (start === null || start <= T) && (end === null || T <= end).
 */
export interface TimelinePeriod {
  start: number | null;
  end: number | null;
}

/** An entity's age at a moment. Wording comes from ageText in @loreum/references. */
export interface EntityAge {
  /** "character" reads "age N"; "organization" reads "founded N years earlier". */
  kind: "character" | "organization";
  /** Whole years from the entity's start to the moment, or to its end when the moment is after it. */
  years: number;
  /** True when the moment is after the entity's end, so the age stopped there. */
  ended: boolean;
  /** When ended: the end's date as the world writes dates, e.g. "4 ABY". Otherwise null. */
  endDate: string | null;
}

/** Fields every relationship response carries. */
export interface RelationshipCore {
  id: string;
  kind: RelationshipKind;
  /** The source side's label ("Father of"). */
  label: string;
  /** The target side's label ("Son of"); null for a one-way relationship. */
  targetLabel: string | null;
  /** @deprecated Derived: label and targetLabel match ignoring case. Removed after 0.9.0. */
  bidirectional: boolean;
  description: string | null;
  start: RelationshipBound | null;
  end: RelationshipBound | null;
  period: TimelinePeriod;
  /** The source entity's age at period.start; null when no age applies. */
  sourceAge: EntityAge | null;
  /** The target entity's age at period.start; null when no age applies. */
  targetAge: EntityAge | null;
}

export interface Relationship extends RelationshipCore {
  projectId: string;
  sourceEntityId: string;
  targetEntityId: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  sourceEntity: { id: string; name: string; slug: string; type: string };
  targetEntity: { id: string; name: string; slug: string; type: string };
}

/** Where an entity's existence starts and ends, from its status changes. */
export interface EntityLife {
  /** Position of its earliest life-start status change; null when none resolves. */
  start: number | null;
  /** Position of its earliest life-end change after the start; null when none. */
  end: number | null;
  /** The end's date as the world writes dates; null when end is null. */
  endDate: string | null;
}
```

`Character` (`packages/types/src/entities/types.ts`) gains `gender: string | null` and `pronouns: string | null`. `pronouns` is null in every REST and wiki response while the world's "Use pronouns" is off (MCP `get_entity` omits the key). `WikiEntityArticle.character` gains the same two fields. Projects gain `usePronouns: boolean`.

`WikiRelationship = RelationshipCore & { sourceEntity: WikiEntityRef; targetEntity: WikiEntityRef }`.

Prisma `Relationship` columns (Task 3), for code that writes rows directly, such as the galaxy plan's throwaway stress-world script: `kind` (`RelationshipKind`), `targetLabel`, `startEventId`, `startDate`, `startDateValue`, `endEventId`, `endDate`, `endDateValue`, `startDetachedEventId`, `endDetachedEventId`. Every reader goes through `relationshipView` or `loadRelationships` instead of these columns.

### Endpoints

| Endpoint | Response |
|---|---|
| `GET /v1/projects/:projectSlug/relationships` | `Relationship[]` |
| `GET /v1/projects/:projectSlug/relationships/:id` | `Relationship` |
| `GET /v1/projects/:projectSlug/entities/:slug` | hub; `sourceRelationships[]` and `targetRelationships[]` are `RelationshipCore & { targetEntity }` / `& { sourceEntity }` |
| `GET /v1/worlds/:slug/relationships` | `WikiRelationship[]`, ages from public status changes only |
| `GET /v1/worlds/:slug/entities/:entitySlug` | `WikiEntityArticle`; relationship arrays as in the hub, `character.gender`, `character.pronouns` |
| `GET /v1/projects/:slug`, `PATCH /v1/projects/:slug` | project with `usePronouns`; PATCH accepts `usePronouns: boolean` |

### Server functions the galaxy endpoints call

```ts
// apps/api/src/relationships/relationship-view.ts
export const relationshipInclude; // Prisma include: source/target entity refs and start/end events
export function relationshipView(row: RelationshipRow, calendar: StatusCalendar, lives: ReadonlyMap<string, EntityLife>, types: ReadonlyMap<string, EntityType>): Relationship;
export async function loadRelationships(db: Tx, projectId: string, options: { includeSecret: boolean; entityId?: string }): Promise<Relationship[]>;

// apps/api/src/entities/entity-life.ts
export async function loadEntityLives(db: Tx, projectId: string, entityIds: readonly string[] | "all", options: { includeSecret: boolean }): Promise<Map<string, EntityLife>>;
export function ageAt(life: EntityLife | undefined, entityType: EntityType, at: number | null, mode: TimelineMode): EntityAge | null;

// apps/api/src/entities/pronouns.ts
export function visiblePronouns(usePronouns: boolean, pronouns: string | null): string | null;
```

### Shared functions in `@loreum/references` (usable in the galaxy client)

```ts
export function holdsAt(period: { start: number | null; end: number | null }, at: number): boolean;
export function ageBetween(start: number, at: number, mode: "standard" | "custom"): number;
export function ageAtPosition(life: { start: number | null; end: number | null; endDate: string | null }, kind: "character" | "organization" | null, at: number, mode: "standard" | "custom"): AgeValue | null; // AgeValue is structurally EntityAge
export function ageText(age: AgeValue): string;
export function sideLabel(rel: { label: string; targetLabel: string | null }, side: "source" | "target"): { text: string; oneWay: boolean };
```

### Web components the galaxy plan reuses

```tsx
// apps/web/components/dialogs/create-relationship-dialog.tsx (Task 11)
interface CreateRelationshipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  onCreated: (relationship: Relationship) => void;
  /** Pre-selects the source entity; the galaxy passes the focused entity. */
  initialSourceSlug?: string;
  /** Pre-selects the target entity; the galaxy passes connect mode's pick. */
  initialTargetSlug?: string;
  /** Opens with the membership switch on (Task 12's "Add member"). */
  initialKind?: RelationshipKind;
}

// apps/web/components/edit-relationship-dialog.tsx (Task 11); props unchanged from today
interface EditRelationshipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  /** The full Relationship from GET /projects/:projectSlug/relationships/:id. */
  relationship: Relationship | null;
  onUpdated: (relationship: Relationship) => void;
  onDeleted: (id: string) => void;
}

// apps/web/components/relationships/relationship-list.tsx (Task 12)
export function RelationshipList(props: { relationships: Relationship[]; onEdit: (r: Relationship) => void }): JSX.Element;
```

Both dialogs render `RelationshipFields` (Task 11), so the second label, the gender pre-fill, the membership switch, and the period fields appear wherever the dialogs open, the galaxy included, with no extra props. The create dialog loads the entity list (with `type` and `character.gender`) itself, as it does today, so pre-fill works from any caller. The edit dialog's delete confirmation says the delete can be undone from History: `Both entities stay; only the connection between them is removed. You can undo the delete from History.` The old "This cannot be undone." line is removed, because relationship deletes are recorded in history.

### For the themes plan

`apps/api/src/projects/plain-settings.ts` exports `PLAIN_PROJECT_SETTINGS = ["usePronouns"] as const`. `ProjectsService.update` writes these fields without a ledger entry, and `captureOwnRows` for `Project` drops them (as it drops `graphLayout`), so an undo of an earlier project edit never reverts them. Code reads the list rather than naming `usePronouns`, so the themes plan only appends `"theme"` to the constant and adds no mechanism of its own. The settings page gets a "Use pronouns" switch in the project details panel; the theme picker goes in the same panel.

---

## File structure

**Create**
- `packages/references/src/relationship-labels.ts` (+ `.test.ts`): gender columns, the pair table, pre-fill, relabel candidates, pronoun presets, phrase check, side labels.
- `packages/references/src/entity-life.ts` (+ `.test.ts`): life labels, `holdsAt`, `ageBetween`, `ageAtPosition`, `ageText`, membership overlap.
- `apps/api/src/timeline/period-bounds.ts` (+ `.spec.ts`): bound checking, views, positions, and kept detachment, extracted from `entity-names.ts`.
- `apps/api/src/relationships/relationship-view.ts`: Prisma include, API view, loaders.
- `apps/api/src/relationships/relationship-writes.ts`: label, kind, bound, and overlap checks for writes.
- `apps/api/src/relationships/relationship-periods.spec.ts`, `memberships.spec.ts`: integration tests.
- `apps/api/src/entities/entity-life.ts`, `entity-ages.spec.ts`.
- `apps/api/src/entities/pronouns.ts`, `entity-gender.spec.ts`, `gender-relabel.spec.ts`.
- `apps/api/src/projects/plain-settings.ts`.
- `apps/api/src/relationships/org-members-migration.spec.ts`.
- `apps/api/prisma/migrations/20261215000000_relationship_columns/migration.sql`
- `apps/api/prisma/migrations/20261215000100_character_gender_and_pronouns/migration.sql`
- `apps/api/prisma/migrations/20261215000200_org_members_to_relationships/migration.sql`
- `apps/api/prisma/migrations/20261215000300_history_membership_snapshots/migration.sql`
- `apps/api/prisma/migrations/20261215000400_drop_org_members/migration.sql`
- `apps/web/components/workspace/period-bound-field.tsx`: `BoundField` and its draft helpers, moved out of `names-section.tsx`.
- `apps/web/components/relationships/relationship-fields.tsx` (+ test): the shared create/edit form body.
- `apps/web/components/relationships/relationship-text.ts` (+ test): viewer-side sentences, flags.
- `apps/web/components/wiki/relationship-chart.tsx` (+ test): server-rendered SVG chart.
- `apps/web/components/workspace/gender-section.tsx` (+ test): gender, pronouns, and the relabel confirmation.

**Modify (main ones)**: `schema.prisma`; `entity-names.ts`; `relationships.service.ts`, its DTOs and controller; `entities.service.ts`, `entities.controller.ts`, entity DTOs; `record-snapshot.ts`; `audit-ledger.service.ts`; `describe-entry.ts`; `timeline.service.ts`; `public-wiki.service.ts`, `public-wiki.controller.ts`; `projects.service.ts`, project DTOs; MCP `entity.tools.ts`, `relationship.tools.ts`, `write.tools.ts`, `project.tools.ts`, `chatgpt.tools.ts`; `src/test/mcp-client.ts`; `scripts/mcp-eval/*`; `@loreum/types` relationships, entities, wiki, projects; web dialogs, relationship pages, entity pages, settings, wiki entity and relationships pages; docs.

---

### Task 1: Shared label, gender, and age rules

**Files:**
- Create: `packages/references/src/relationship-labels.ts`, `packages/references/src/relationship-labels.test.ts`
- Create: `packages/references/src/entity-life.ts`, `packages/references/src/entity-life.test.ts`
- Modify: `packages/references/src/index.ts` (re-export both), `packages/references/package.json` (description: "Shared text rules for Loreum: [[...]] references, word counts, relationship labels, and ages")

These modules join `word-count.ts` as shared runtime rules; a new package isn't worth its build and alias wiring.

**Interfaces:**
- Produces (relationship-labels.ts):
  - `type GenderColumn = "male" | "female" | "neutral"`
  - `genderColumn(gender: string | null | undefined): GenderColumn`
  - `GENDER_SUGGESTIONS = ["Male", "Female", "Nonbinary"] as const`, `PRONOUN_PRESETS = ["he/him", "she/her", "they/them", "it/its"] as const`
  - `suggestedPronouns(gender: string | null | undefined): string | null`
  - `interface LabelPair { source: Record<GenderColumn, string>; target: Record<GenderColumn, string> }`, `LABEL_PAIRS: readonly LabelPair[]` (the spec's 11 rows; one-word rows repeat the word in all three columns)
  - `suggestLabels(typed: string, sourceGender: string | null, targetGender: string | null): { label: string; targetLabel: string } | null`
  - `relabelFor(label: string, oldGender: string | null, newGender: string | null): string | null`
  - `interface RelabelCandidate { relationshipId: string; side: "source" | "target"; from: string; to: string; otherEntityId: string }`
  - `relabelCandidates(entityId: string, oldGender: string | null, newGender: string | null, relationships: readonly { id: string; sourceEntityId: string; targetEntityId: string; label: string; targetLabel: string | null }[]): RelabelCandidate[]`
  - `sameLabel(a: string, b: string): boolean` (trim, case-insensitive)
  - `sideLabel(rel, side): { text: string; oneWay: boolean }`: the label from that side; for the target side of a one-way relationship, `{ text: rel.label, oneWay: true }`.
  - `labelReadsAsPhrase(label: string): boolean` (false for a single word)
- Produces (entity-life.ts):
  - `LIFE_START_LABELS`, `LIFE_END_LABELS` (spec lists, in spec order), `lifeLabelKind(status: string): "start" | "end" | null`
  - `holdsAt`, `ageBetween`, `ageAtPosition`, `ageText` as in the published interfaces; `interface AgeValue { kind: "character" | "organization"; years: number; ended: boolean; endDate: string | null }`
  - `periodsOverlap(a: Period, b: Period): boolean` with open ends as -∞/+∞ and touching ends not overlapping
  - `findMembershipOverlaps(rels: readonly { id: string; kind: string; sourceEntityId: string; targetEntityId: string; period: Period }[]): [string, string][]` (pairs of ids, each pair sorted, list sorted). Callers build these items: from full `Relationship` rows directly, or from hub rows with the page's entity id on its own side and `targetEntity.id`/`sourceEntity.id` on the other (Task 12).

- [ ] **Step 1: Write the failing tests** (`node:test`, `assert.deepEqual` on whole results)

```ts
describe("genderColumn", () => {
  it("reads male and female words ignoring case and surrounding spaces", () => {
    assert.deepEqual(
      ["Male", " man ", "BOY", "Masculine", "female", "Woman", " girl", "FEMININE"].map(genderColumn),
      ["male", "male", "male", "male", "female", "female", "female", "female"],
    );
  });
  it("treats empty and any other text as neutral", () => {
    assert.deepEqual([null, "", "Nonbinary", "Agender", "Droid (masculine programming)"].map(genderColumn),
      ["neutral", "neutral", "neutral", "neutral", "neutral"]);
  });
});

describe("suggestLabels", () => {
  it("pre-fills the daughter's side of a father's label", () => {
    assert.deepEqual(suggestLabels("Father of", "Male", "Female"), { label: "Father of", targetLabel: "Daughter of" });
  });
  it("uses the source's gender for the source word and the neutral word for an ungendered target", () => {
    assert.deepEqual(suggestLabels("father of", "Female", null), { label: "Mother of", targetLabel: "Child of" });
  });
  it("reads a label from the child's side the other way round", () => {
    assert.deepEqual(suggestLabels("Son of", "Male", "Female"), { label: "Son of", targetLabel: "Mother of" });
  });
  it("gives symmetric rows the same word family on both sides", () => {
    assert.deepEqual(suggestLabels("Married to", "Male", "Female"), { label: "Married to", targetLabel: "Married to" });
    assert.deepEqual(suggestLabels("Sibling of", "Male", "Female"), { label: "Brother of", targetLabel: "Sister of" });
  });
  it("suggests nothing for a label outside the table", () => {
    assert.equal(suggestLabels("Rival of", "Male", "Male"), null);
  });
});

describe("relabelCandidates", () => {
  const luke = "luke";
  const rels = [
    { id: "r1", sourceEntityId: "anakin", targetEntityId: luke, label: "Father of", targetLabel: "Son of" },
    { id: "r2", sourceEntityId: luke, targetEntityId: "leia", label: "Brother of", targetLabel: "Sister of" },
    { id: "r3", sourceEntityId: luke, targetEntityId: "ben", label: "Apprentice of", targetLabel: "Master of" },
    { id: "r4", sourceEntityId: "vader", targetEntityId: luke, label: "Father of", targetLabel: null },
    { id: "r5", sourceEntityId: luke, targetEntityId: "han", label: "Son-in-law of", targetLabel: null },
  ];
  it("proposes the female words for the male words on the character's own side", () => {
    assert.deepEqual(relabelCandidates(luke, "Male", "Female", rels), [
      { relationshipId: "r1", side: "target", from: "Son of", to: "Daughter of", otherEntityId: "anakin" },
      { relationshipId: "r2", side: "source", from: "Brother of", to: "Sister of", otherEntityId: "leia" },
    ]);
  });
  it("leaves the other side of a one-way relationship alone", () => {
    assert.deepEqual(relabelCandidates(luke, "Male", "Female", [rels[3]!]), []);
  });
  it("offers the gendered word when a gender is set for the first time", () => {
    assert.deepEqual(
      relabelCandidates(luke, null, "Male", [{ ...rels[0]!, targetLabel: "Child of" }]),
      [{ relationshipId: "r1", side: "target", from: "Child of", to: "Son of", otherEntityId: "anakin" }],
    );
  });
  it("offers nothing when the gender stays in the same column", () => {
    assert.deepEqual(relabelCandidates(luke, "Nonbinary", "Agender", rels), []);
  });
});

describe("ageBetween", () => {
  it("does not count a birthday later in the year in standard calendars", () => {
    // 15 June of year 1, and 14 and 15 June of year 23, as era years.
    const born = 1 + 165 / 365, dayBefore = 23 + 164 / 365, birthday = 23 + 165 / 365;
    assert.deepEqual([ageBetween(born, dayBefore, "standard"), ageBetween(born, birthday, "standard")], [21, 22]);
  });
  it("floors custom-calendar differences without floating-point noise", () => {
    assert.deepEqual([ageBetween(0.6, 4.6, "custom"), ageBetween(-19, 22.999, "custom")], [4, 41]);
  });
});

describe("ageText", () => {
  it("words character and organization ages", () => {
    assert.deepEqual(
      [
        { kind: "character", years: 22, ended: false, endDate: null },
        { kind: "character", years: 0, ended: false, endDate: null },
        { kind: "character", years: 45, ended: true, endDate: "4 ABY" },
        { kind: "organization", years: 1, ended: false, endDate: null },
        { kind: "organization", years: 25, ended: false, endDate: null },
        { kind: "organization", years: 30, ended: true, endDate: "4 ABY" },
        { kind: "organization", years: 0, ended: true, endDate: "4 ABY" },
      ].map((age) => ageText(age as AgeValue)),
      ["age 22", "under a year old", "died at 45, in 4 ABY", "founded 1 year earlier",
       "founded 25 years earlier", "dissolved after 30 years", "dissolved within a year"],
    );
  });
});

describe("periodsOverlap", () => {
  it("lets a membership that ends at an event touch one that starts there", () => {
    assert.equal(periodsOverlap({ start: 0, end: 3 }, { start: 3, end: null }), false);
  });
  it("treats two open memberships as overlapping", () => {
    assert.equal(periodsOverlap({ start: null, end: null }, { start: null, end: null }), true);
  });
});
```

Also cover `ageAtPosition` (moment before start → null; after end → ended with the end's years and `endDate`; `kind` null → null), `holdsAt` with inclusive ends, `labelReadsAsPhrase("Leader") === false` and `labelReadsAsPhrase("Leader of") === true`, `suggestedPronouns`, `sideLabel` for both sides of a one-way and a two-way relationship, and `findMembershipOverlaps` returning `[["a","b"]]` for two overlapping memberships of one pair while ignoring general relationships and other pairs.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @loreum/references test`
Expected: FAIL, `relationship-labels` and `entity-life` not found.

- [ ] **Step 3: Implement both modules**

Matching rules:
- `relabelFor` finds a row and side whose word in `genderColumn(oldGender)` matches `label` by `sameLabel`, and returns that row and side's word in the new column; null when the columns are equal, nothing matches, or the new word equals the old (ungendered rows).
- `suggestLabels` matches `typed` against every word of every row: a match among a row's source words gives `{ label: source[col(sourceGender)], targetLabel: target[col(targetGender)] }`; a match among target words gives the reverse orientation (`label: target[col(sourceGender)]`, `targetLabel: source[col(targetGender)]`). Source words are checked first, so symmetric rows read the same.
- `relabelCandidates` takes, for each relationship, the label on the entity's own side: `label` where it's the source, `targetLabel` where it's the target (skipped when null). A relationship from the entity to itself yields both sides. Order: input order, source side before target side.
- `ageBetween`, standard mode: convert each era year to a UTC date (`startOfYear(y) + fraction × yearLength`, the same arithmetic as `eraYearToMs` in `apps/api/src/timeline/era-calendar.ts`; say so in a comment), round to the nearest whole day, then years = `atYear - startYear`, minus 1 when (month, day) at `at` is before (month, day) at `start`. Custom mode: `Math.floor(Number((at - start).toFixed(6)))`.
- `ageAtPosition`: null when `kind` is null, `life.start` is null, or `at < life.start`; when `life.end !== null && at > life.end`, `{ years: ageBetween(start, end), ended: true, endDate: life.endDate }`; otherwise `{ years: ageBetween(start, at), ended: false, endDate: null }`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter @loreum/references test`
Expected: PASS, including the existing reference and word-count tests.

- [ ] **Step 5: Commit**

```bash
git add packages/references/src/relationship-labels.ts packages/references/src/relationship-labels.test.ts packages/references/src/entity-life.ts packages/references/src/entity-life.test.ts packages/references/src/index.ts packages/references/package.json
git commit -m "Shared rules for relationship label pairs, gender, and ages"
```

---

### Task 2: Extract the period bound code from other names

**Files:**
- Create: `apps/api/src/timeline/period-bounds.ts`, `apps/api/src/timeline/period-bounds.spec.ts`
- Modify: `apps/api/src/entities/entity-names.ts` (use the extracted functions; behavior unchanged)

**Interfaces:**
- Produces, in `period-bounds.ts`:
  - `type BoundSide = "start" | "end"`
  - `interface BoundEvent extends EventDates { id: string; name: string }`, `boundEventSelect` (the current `eventDatesSelect`)
  - `interface StoredBound { event: BoundEvent | null; date: string | null; dateValue: number | null; detachedEventId: string | null }`
  - `interface CheckedBound { eventId: string | null; date: string | null; dateValue: number | null; position: number }`
  - `checkBound(bound: EntityNameBoundInput | null | undefined, side: BoundSide, subject: string, mode: TimelineMode, labels: CalendarLabels, eventsById: Map<string, BoundEvent>): CheckedBound | null`; `subject` reads as `"the relationship \"Father of\""` or `"\"Darth Vader\""`, so messages read `The start of "Darth Vader" ...` exactly as today
  - `assertPeriodOrder(start: CheckedBound | null, end: CheckedBound | null, subject: string): void`: the end-before-start check moved from `prepareNames`, refusing with `The period of <subject> ends before it starts.` when both are set and `end.position < start.position`
  - `boundView(bound: StoredBound, side: BoundSide, calendar: StatusCalendar): EntityNameBound | null` (unchanged output for names)
  - `boundPosition(bound: StoredBound, side: BoundSide, mode: TimelineMode): number | null | undefined`
  - `keptDetachment(...)` moved as is, exported
  - `async loadBoundEvents(db: Tx, projectId: string, inputs: readonly (EntityNameBoundInput | null | undefined)[]): Promise<Map<string, BoundEvent>>`

- [ ] **Step 1: Write the failing test** in `period-bounds.spec.ts` (pure, no database): `checkBound` refuses `{ eventId, date }` together with `The start of the relationship "Father of" is either an event (eventId) or a date, not both.`, accepts a custom `dateValue` and labels it with the calendar, `assertPeriodOrder` refuses an end before the start with `The period of the relationship "Father of" ends before it starts.` and accepts equal positions, and `boundPosition` returns `undefined` for a non-ISO standard date and the event's end for an end bound.
- [ ] **Step 2: Run to verify it fails.** Run: `pnpm --filter api exec vitest run src/timeline/period-bounds.spec.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Move the code.** `entity-names.ts` keeps its exports (`entityNameView`, `periodOf`, `prepareNames`, `writeNames`, and the rest) and calls the moved functions, including `assertPeriodOrder` (subject: the name in double quotes) in place of its own order check; `storedBound(row, side)` for names now also returns `detachedEventId`.
- [ ] **Step 4: Run the new test and the existing other-name and status suites.** Run: `pnpm --filter api exec vitest run src/timeline/period-bounds.spec.ts src/entities/entity-names.spec.ts src/entities/entity-other-names.spec.ts src/entities/entity-statuses.spec.ts src/mcp/mcp-entity-names.spec.ts`. Expected: PASS with no changed assertions.
- [ ] **Step 5: Commit** (`git add` the three files) with message `Extract period bounds from other names for reuse`.

---

### Task 3: Schema for labels, periods, kind, gender, and pronouns

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: migrations `20261215000000_relationship_columns`, `20261215000100_character_gender_and_pronouns`
- Create: `apps/api/src/relationships/relationship-view.ts`, `apps/api/src/relationships/relationship-writes.ts`
- Modify: `packages/types/src/relationships/{types,request}.ts`, `packages/types/src/graph/types.ts` (no change to `GraphEdge` shape; keep `bidirectional`), `packages/types/src/wiki/index.ts`, `packages/types/src/projects/*`
- Modify: `apps/api/src/relationships/relationships.service.ts`, `dto/create-relationship.dto.ts`, `dto/update-relationship.dto.ts`
- Modify: `apps/api/src/projects/public-wiki.service.ts`, `public-wiki.controller.ts`, `apps/api/src/mcp/tools/relationship.tools.ts`, `entity.tools.ts`, `chatgpt.tools.ts` (stop selecting the dropped column)
- Modify: `apps/api/src/audit/describe-entry.ts` (Relationship fields)
- Test: `apps/api/src/relationships/relationships.spec.ts`

**Schema:**

```prisma
enum RelationshipKind {
  general
  membership
}

model Relationship {
  // existing id, projectId, sourceEntityId, targetEntityId, label, description, metadata, createdAt
  kind                 RelationshipKind @default(general)
  /// The target side's label; null for a one-way relationship.
  targetLabel          String?
  startEventId         String?
  startDate            String?
  startDateValue       Float?
  endEventId           String?
  endDate              String?
  endDateValue         Float?
  /// See EntityName.startDetachedEventId.
  startDetachedEventId String?
  endDetachedEventId   String?
  startEvent TimelineEvent? @relation("RelationshipStart", fields: [startEventId], references: [id], onDelete: SetNull)
  endEvent   TimelineEvent? @relation("RelationshipEnd", fields: [endEventId], references: [id], onDelete: SetNull)
  @@index([startEventId])
  @@index([endEventId])
  @@index([projectId, kind, sourceEntityId, targetEntityId])
}
// TimelineEvent: relationshipStarts Relationship[] @relation("RelationshipStart"); relationshipEnds ... "RelationshipEnd"
// Character: gender String?, pronouns String?
// Project: usePronouns Boolean @default(false)
```

`bidirectional` is removed from the model.

`20261215000000_relationship_columns/migration.sql`: create the enum, add the columns, foreign keys, and indexes, then `UPDATE "relationships" SET "targetLabel" = "label" WHERE "bidirectional" = true;`, then drop `bidirectional`. Comment the update: a two-way relationship had one label that read the same from both sides.

`20261215000100_character_gender_and_pronouns/migration.sql`: `characters.gender TEXT`, `characters.pronouns TEXT`, `projects."usePronouns" BOOLEAN NOT NULL DEFAULT false`. Generate both with `prisma migrate dev --create-only` against a `*_test` database URL, then split by hand.

**Interfaces:**
- Consumes: `boundView`, `boundPosition`, `boundEventSelect` (Task 2); `sameLabel` (Task 1). Ages are not computed here: Task 9 creates `ageAt` and wires it in.
- Produces: the published types; `relationshipInclude`, `RelationshipRow`, `relationshipView(row, calendar)` (Task 9 adds the `lives` and `types` parameters of the published signature), `loadRelationships(db, projectId, options)`; `prepareLabels` in `relationship-writes.ts`; `CreateRelationshipRequest.description` widens to `string | null`, and `CreateRelationshipRequest` gains `targetLabel?: string | null`, `kind?: RelationshipKind`, `start?: EntityNameBoundInput | null`, `end?: EntityNameBoundInput | null`; `UpdateRelationshipRequest` (new interface) the same, all optional.

- [ ] **Step 1: Write the failing tests** in `relationships.spec.ts`, replacing the count-only list test:

```ts
it("stores both labels and reads them back with a derived two-way flag", async () => {
  const res = await call("post", "/relationships", {
    sourceEntitySlug: "gandalf", targetEntitySlug: "frodo", label: "Mentor of", targetLabel: "Mentored by",
  }).expect(201);
  expect(res.body).toEqual({
    id: expect.any(String), projectId: expect.any(String),
    sourceEntityId: gandalf.id, targetEntityId: frodo.id,
    kind: "general", label: "Mentor of", targetLabel: "Mentored by", bidirectional: false,
    description: null, metadata: null, createdAt: expect.any(String),
    start: null, end: null, period: { start: null, end: null },
    sourceAge: null, targetAge: null,
    sourceEntity: { id: gandalf.id, name: "Gandalf", slug: "gandalf", type: "CHARACTER" },
    targetEntity: { id: frodo.id, name: "Frodo", slug: "frodo", type: "CHARACTER" },
  });
});

it("treats an old two-way write as the same label on both sides", async () => {
  const res = await call("post", "/relationships", {
    sourceEntitySlug: "gandalf", targetEntitySlug: "frodo", label: "Friend of", bidirectional: true,
  }).expect(201);
  expect([res.body.targetLabel, res.body.bidirectional]).toEqual(["Friend of", true]);
});

it("stores an empty other-side label as a one-way relationship", async () => { /* targetLabel "  " → null, bidirectional false */ });
it("refuses a label longer than 100 characters", async () => { /* 400, message "The label is longer than 100 characters." */ });
it("lists relationships with both labels, newest first", async () => { /* full toEqual on the array of two */ });
```

Add a history test (in `relationships.spec.ts`): updating `targetLabel` records an entry whose description lists `Label (other side)` changing from none to `Mentored by`, and undo restores null. Assert the full `changes` array from `GET /history/:id` the way `describe-entry.spec.ts` does.

- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter api exec vitest run src/relationships/relationships.spec.ts`. Expected: FAIL (`targetLabel` unknown property / missing fields).
- [ ] **Step 3: Write the schema and both migrations; run `pnpm --filter api db:generate`.**
- [ ] **Step 4: Implement `relationship-view.ts` and update the service, DTOs, and selects.**
  - `relationshipView` builds `start`/`end` with `boundView` plus `needsEvent: event === null && detachedEventId !== null`, `period` from `boundPosition` (undefined → null), `bidirectional` from `sameLabel(label, targetLabel ?? "")` when `targetLabel` is set, and `sourceAge: null`, `targetAge: null` (Task 9 computes them).
  - `RelationshipsService.create/update/findById/findAllByProject` return `relationshipView` output. Label checks (trim, 1 to 100 characters, empty `targetLabel` → null, the `bidirectional` compatibility rule) go in `relationship-writes.ts` as `prepareLabels(dto, stored?: { label: string; targetLabel: string | null }): { label: string; targetLabel: string | null }`.
  - DTOs: `targetLabel` (`@IsOptional() @ValidateIf(v !== null) @IsString() @MaxLength(100)`), `kind` (`@IsIn(["general","membership"])`), `start`/`end` (`@ValidateNested() @Type(() => EntityNameBoundDto)`; reuse the bound DTO from `entity-name.dto.ts`), `bidirectional` marked `deprecated: true` in `@ApiPropertyOptional`.
  - Public wiki and MCP readers that selected `bidirectional` select `targetLabel` and derive the flag through `relationshipView` or `sameLabel`.
  - `describe-entry.ts` Relationship fields: `kind` (short, values `general` → "General", `membership` → "Membership"), `targetLabel: short("Label (other side)")`; keep `bidirectional` for views recorded before 0.9.0.
- [ ] **Step 5: Run.** Run: `pnpm --filter api exec vitest run src/relationships src/audit/describe-entry.spec.ts src/projects/public-wiki.spec.ts src/mcp/mcp-write-tools.spec.ts` and `pnpm --filter @loreum/types check-types`. Expected: PASS. Fix fixtures that asserted `bidirectional` from storage so they assert the derived value.
- [ ] **Step 6: Commit** the schema, both migrations, the new and changed API files, and the types, with message `Relationships get a target label and kind; characters get gender and pronouns columns`.

---

### Task 4: Relationship periods

**Files:**
- Modify: `apps/api/src/relationships/relationship-writes.ts`, `relationships.service.ts`
- Modify: `apps/api/src/timeline/timeline.service.ts` (`delete`)
- Modify: `apps/api/src/audit/record-snapshot.ts` (`FOREIGN_KEYS.relationship`, `EVENT_LINKS.relationship`, `captureDependents` for `TimelineEvent`, `relinkDetached` scope)
- Modify: `apps/api/src/audit/describe-entry.ts` (the `period` field's label)
- Test: `apps/api/src/relationships/relationship-periods.spec.ts`, `apps/api/src/audit/describe-entry.spec.ts`

**Interfaces:**
- Consumes: `checkBound`, `assertPeriodOrder`, `loadBoundEvents`, `keptDetachment` (Task 2); `relationshipView` (Task 3).
- Produces: `prepareBounds(db: Tx, projectId: string, subjectLabel: string, input: { start?: EntityNameBoundInput | null; end?: EntityNameBoundInput | null }, stored: StoredRelationshipBounds | null): Promise<RelationshipBoundData>` where `RelationshipBoundData` holds the eight bound columns (including both detached ids) plus `period: { start: number | null; end: number | null }` for the overlap check in Task 5. On update, a side left `undefined` keeps the stored bound; `null` opens it.

- [ ] **Step 1: Write the failing tests** (`relationship-periods.spec.ts`, integration, one standard world and one custom world set up like `entity-other-names.spec.ts`):
  - "stores a period from an event to a date and resolves both ends to positions": create with `start: { eventId: yavin }` (event `0000-05-25`), `end: { date: "0004-05-01" }`; assert the full `start`, `end`, and `period` objects. Write the expected positions as literals with a comment showing the arithmetic: `period.start` is `0.39617486338797814` (year 0 is a leap year in the proleptic Gregorian calendar `Date` uses; 25 May is 145 days after 1 January, so 145 / 366), and `period.end` is `4.330601092896175` (year 4 is a leap year; 1 May is 121 days in, so 4 + 121 / 366).
  - "refuses a period that ends before it starts" → 400 `The period of the relationship "Father of" ends before it starts.`
  - "places custom-calendar bounds by value and labels them with the world's calendar": `start: { dateValue: -19 }` in a world with before-zero suffix `BBY` → `start.date === "19 BBY"`, `period.start === -19`.
  - "keeps an event's date when the event is deleted and links it again when the delete is undone": delete the start event; GET shows `start: { eventId: null, eventName: null, eventDate: null, date: "0000-05-25", dateValue: null, needsEvent: true }` and an unchanged `period.start`; undo the event delete; GET shows the event bound again with `needsEvent: false`.
  - "moving a kept-date bound clears its link to the deleted event": after the delete, update `start: { date: "0001-01-01" }`, undo the event delete, and the start stays at the date.
  - "a relationship with no bounds holds for the whole story" → `period: { start: null, end: null }`.
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter api exec vitest run src/relationships/relationship-periods.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `prepareBounds` uses `checkBound` and `assertPeriodOrder` with subject `the relationship "<label>"`, so the refusal reads as in the test; it doesn't repeat the order check.
  - `TimelineService.delete` copies the event's dates into relationship bounds and sets the detached ids, mirroring the two `entityName.updateMany` calls.
  - In `record-snapshot.ts`: `FOREIGN_KEYS.relationship` adds `startEventId`/`endEventId` → `timelineEvent`; `EVENT_LINKS.relationship` gets start and end links (`end: true` on the end); `captureDependents("TimelineEvent")` adds `pointersTo(tx, "relationship", "startEventId"/"endEventId", id)`; `relinkDetached` uses a per-table project scope (`{ entity: { projectId } }` for names and statuses, `{ projectId }` for relationships).
  - History view: the period reads like a name's period. In `record-snapshot.ts`, move the from/to phrasing out of `nameEntryView` into a helper both use, and have `viewOf` give a Relationship view one `period` field phrased that way ("from Battle of Yavin to 4 ABY", "from X", "until X", or null) in place of the eight bound columns, the two detached-id columns, and the `startEvent`/`endEvent` labels, which it leaves out. `describe-entry.ts` only adds `period: short("Period")` to the Relationship fields. A test in `describe-entry.spec.ts` asserts the full change list for a period edit, in the existing change-entry shape: `[{ kind: "value", field: "period", label: "Period", summary: "Set Period to from Battle of Yavin to 0004-05-01", before: null, after: "from Battle of Yavin to 0004-05-01" }]`.
- [ ] **Step 4: Run.** Run: `pnpm --filter api exec vitest run src/relationships src/timeline src/audit`. Expected: PASS.
- [ ] **Step 5: Commit** with message `Relationships start and end at events or dates`.

---

### Task 5: Memberships as relationships

**Files:**
- Modify: `apps/api/src/relationships/relationship-writes.ts`, `relationships.service.ts`
- Modify: `apps/api/src/entities/entities.controller.ts`, `dto/add-org-member.dto.ts` (members routes now call `RelationshipsService`)
- Modify: `apps/api/src/mcp/tools/relationship.tools.ts` (gains `add_org_member` and `remove_org_member`, moved from `entity.tools.ts`), `entity.tools.ts`, `write.tools.ts` (descriptions), `apps/api/src/test/mcp-client.ts`
- Test: `apps/api/src/relationships/memberships.spec.ts`, `apps/api/src/mcp/mcp-write-tools.spec.ts`

**Interfaces:**
- Consumes: `prepareBounds` (Task 4), `periodsOverlap` (Task 1).
- Produces:
  - `assertKindFits(kind: RelationshipKind, source: { type: EntityType; name: string }, target: { type: EntityType; name: string }): void`: a membership runs from a CHARACTER to an ORGANIZATION, else 400 `A membership runs from a character to an organization.`
  - `assertNoMembershipOverlap(db: Tx, projectId: string, sourceId: string, targetId: string, period: TimelinePeriod, exceptId: string | null, names: { character: string; organization: string }): Promise<void>`: 400 `This membership of <character> in <organization> overlaps another one (relationship <id>). Memberships of the same pair can't overlap; end one before the other starts.` Stored bounds that can't be placed count as open.
  - `RelationshipsService.addMembership(projectId, input: { organizationSlug: string; characterSlug: string; role?: string; start?: EntityNameBoundInput | null; end?: EntityNameBoundInput | null }, audit?): Promise<Relationship>`: label `role.trim() || "Member of"`, targetLabel `"Has member"`.
  - `RelationshipsService.removeMembership(projectId, organizationSlug, characterSlug, audit?): Promise<void>`: none → 404 `<character> is not a member of <organization>.`; more than one → 400 `<character> has <n> memberships in <organization> (relationships <id>, <id>). Delete one by its relationship id instead.` (ids sorted); one → the ordinary relationship delete.
  - REST `POST /projects/:projectSlug/entities/:slug/members` (body `{ characterSlug, role?, start?, end? }`) returns the `Relationship`; `DELETE .../members/:characterSlug` returns 204.
  - MCP `relationships.create`/`update` items accept `kind`, `targetLabel`, `start`, `end` (start/end: `{ eventId } | { date } | { dateValue } | null`); `entities.add_members` items accept `start` and `end` and return the membership relationship; `delete` kind `org_member` is unchanged in inputs.

- [ ] **Step 1: Write the failing tests** (`memberships.spec.ts`):
  - "a membership runs from a character to an organization": creating `kind: "membership"` from an organization to a character → 400 with the message above.
  - "lets a character leave and rejoin at the same event": membership A ends at event X, membership B starts at X → both 201.
  - "refuses two open memberships of the same pair" → 400, full message with A's id.
  - "refuses an update that makes two memberships overlap", and "allows overlapping general relationships of the same pair".
  - "an organization's member route creates a membership labeled with the role as typed": `POST /entities/rebel-alliance/members { characterSlug: "leia", role: "Leader" }` → full `Relationship` with `kind: "membership", label: "Leader", targetLabel: "Has member"`.
  - "removing a member with two memberships names both and deletes nothing", and the single-membership delete records a `Relationship` DELETE whose undo restores the membership.
  - MCP (`mcp-write-tools.spec.ts`): `entities.add_members` returns the membership relationship; `delete` `org_member` with two memberships returns the error text with both ids; `relationships.create` with `kind`, `targetLabel`, `start` round-trips.
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter api exec vitest run src/relationships/memberships.spec.ts src/mcp/mcp-write-tools.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Overlap check runs in create, update (when kind, either entity, or a bound changes, and the result is a membership), and `addMembership`, after `ledger.capture` and inside the transaction. Lock both endpoints' membership set by locking the pair: call `lockRecord(tx, { projectId, model: "Relationship", targetId: \`pair:${sourceId}:${targetId}\` })` before reading the pair's memberships, so two concurrent writes can't both pass the check. MCP descriptions: `add_members` says it creates a membership relationship and refuses only an overlap; `delete` text for `org_member` says it refuses when the pair has more than one membership and to delete by relationship id; `create_relationship` describes `label` as the source side and `targetLabel` as the target side, and that `bidirectional` is deprecated.
- [ ] **Step 4: Run.** Run: `pnpm --filter api exec vitest run src/relationships src/mcp`. Expected: PASS, including `mcp-parity.spec.ts` (routes unchanged).
- [ ] **Step 5: Commit** with message `Memberships are relationships with periods that can't overlap`.

---

### Task 6: Migrate organization members and their history, drop OrgMember

**Files:**
- Create: migrations `20261215000200_org_members_to_relationships`, `20261215000300_history_membership_snapshots`, `20261215000400_drop_org_members`
- Create: `apps/api/src/relationships/org-members-migration.spec.ts`
- Modify: `schema.prisma` (remove `OrgMember`, `Character.orgMemberships`, `Organization.members`)
- Modify: `apps/api/src/audit/record-snapshot.ts` (remove `orgMember` from `Table` and every map; legacy membership set), `audit-ledger.service.ts` (legacy guard), `entities.service.ts` (remove `findMembership`, `addOrgMember`, `removeOrgMember`, member includes), `public-wiki.service.ts` (remove `orgMemberships`, `members` selects), `packages/types/src/wiki/index.ts` (remove those fields), `apps/api/scripts/mcp-eval/{snapshot,tasks}.ts`, `apps/api/src/audit/undo.spec.ts`, `apps/api/src/mcp/mcp-world-tools.spec.ts`, `apps/api/src/projects/public-wiki.spec.ts` (its `prisma.orgMember` fixture becomes a membership relationship; the article assertion loses `orgMemberships`)
- Modify: `apps/web/app/worlds/[slug]/entities/[entitySlug]/page.tsx` (remove the Memberships section and the member rows of the Members section, which read the removed `orgMemberships` and `members` fields; child organizations stay; Task 10 rebuilds both from membership relationships). The workspace organization page declares its own `OrgMember` type, so it still type-checks; its member list reads empty until Task 12, so run Tasks 5, 6, and 12 close together.
- Test: `apps/api/src/audit/legacy-membership-undo.spec.ts`

**Migration 0200:** one membership relationship per `org_members` row, id `'orgm_' || md5(m."characterId" || ':' || m."organizationId")`, `projectId` from the organization's entity, `kind 'membership'`, `label COALESCE(NULLIF(btrim(m.role), ''), 'Member of')`, `targetLabel 'Has member'`, no bounds, `createdAt now()`. No ledger entries.

**Migration 0300:** a temporary PL/pgSQL function rewrites `ledger_entries."restoreData"`, then is dropped. `beforeData` and `afterData` are left as recorded. For each entry with non-null `restoreData`:
1. Every relationship row in `rows.relationship` and `cascade.relationship`: set `targetLabel` to its label when `bidirectional` is true, else null; set `kind` to `general`; set the eight bound columns to null; remove `bidirectional`. When the row lacks `label` or `bidirectional` because `fromView.relationship` lists them, read them from `beforeData`; remove `bidirectional` from `fromView.relationship`.
2. `cascade.orgMember` (character deletes) and `rows.orgMember` of `DELETE` entries (organization deletes): each row becomes a membership relationship row (same id rule, label rule, `projectId` of the entry, `createdAt` of the entry) appended to `cascade.relationship`; the `orgMember` key is removed.
3. `rows.orgMember` of `UPDATE` entries (organization edits, including add and remove member): converted the same way into `rows.relationship` (the legacy membership set); the `orgMember` key is removed. An empty set becomes `rows.relationship: []`.

**Legacy membership set restore:** `ownedSets("Entity", id)` gains `relationship: { targetEntityId: id, kind: "membership", id: { startsWith: "orgm_" } }`. Only rewritten snapshots carry `rows.relationship` on an Entity, so new entries are unaffected. Undoing such an entry deletes the organization's migrated memberships and inserts the recorded set, which is what the entry's undo did before the upgrade; memberships created after the upgrade are left alone. `setView` shows these rows as `members` entries (`<character name> (<label>)`), matching the old view. In `reverseEntry`, before restoring an `UPDATE` of an Entity whose restore has `rows.relationship`, `assertLegacyMembershipsUnchanged(tx, entry, restore)` refuses with `This change can't be undone: a membership it changed was edited after it. Undo that change first.` when any non-undone, non-UNDO `Relationship` ledger entry newer than the entry targets an id in the scope (the organization's current `orgm_` memberships plus the ids in `rows.relationship`).

**Interfaces:**
- Consumes: Tasks 3 to 5.
- Produces: no `orgMember` model, field, or type in non-test source under `apps/api/src` or `packages/types` (the MCP `org_member` delete kind and the `add_org_member`/`remove_org_member` operation names stay; the two migration specs and the migration SQL name the old table); the legacy guard as described.

- [ ] **Step 1: Write the failing migration test** (`org-members-migration.spec.ts`, structured like `src/timeline/detached-events-migration.spec.ts`: scratch database `<base>_org_members_migration_test`, run migrations before `20261215000200`, insert fixtures, apply 0200 to 0400). Fixtures: Leia in the Rebel Alliance with role `Leader`, Han with no role; ledger entries for (a) a Relationship UPDATE whose row has `bidirectional: true` and `label: "Friend of"`, (b) a compacted Relationship UPDATE row with `fromView.relationship: ["label", "bidirectional"]` and `beforeData: { label: "Ally of", bidirectional: true, ... }`, (c) an organization DELETE with `rows.orgMember`, (d) a character DELETE with `cascade.orgMember`, (e) an organization UPDATE (add member) with `rows.orgMember: []`. Assertions, each with `toEqual` on the full JSON:
  - "copies each member into a membership labeled with the role as typed": the two relationships rows.
  - "rewrites two-way relationship rows in history to the same label on both sides": entries (a) and (b) `restoreData`.
  - "rewrites deleted organizations' and characters' members into deleted memberships": entries (c) and (d).
  - "rewrites an organization's member edits into a membership set": entry (e) `rows.relationship: []` and no `orgMember` key.
  - "drops the members table": `to_regclass('org_members')` is null.
- [ ] **Step 2: Write the failing undo tests** (`legacy-membership-undo.spec.ts`, full test database): insert an organization, migrated memberships with `orgm_` ids, and ledger entries in the rewritten shape; then through `POST /history/:id/undo` (the existing undo route):
  - "undoing a pre-upgrade added member removes that membership and keeps memberships added since": assert the full list of the organization's memberships after undo.
  - "undoing a pre-upgrade removed member brings the membership back".
  - "refuses to undo a pre-upgrade member change after that membership was edited": 409 with the guard message, memberships unchanged.
  - "undoing a pre-upgrade organization delete restores its members as memberships".
- [ ] **Step 3: Run to verify they fail.** Run: `pnpm --filter api exec vitest run src/relationships/org-members-migration.spec.ts src/audit/legacy-membership-undo.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Write the three migrations, change the schema, and remove `orgMember` code.** Run `pnpm --filter api db:generate`. `undo.spec.ts` tests that asserted `orgMemberships` assert the organization's membership relationships instead.
- [ ] **Step 5: Run.** Run: `pnpm --filter api test`. Expected: PASS. Then `pnpm --filter api check-types`, `pnpm --filter api lint`, `pnpm --filter @loreum/types check-types`, `pnpm --filter web check-types`, and `pnpm --filter web exec vitest run "app/worlds/[slug]/entities"`.
- [ ] **Step 6: Commit** with message `Move organization members into membership relationships and drop the members table`.

---

### Task 7: Gender, pronouns, and the "Use pronouns" setting (API and MCP)

**Files:**
- Create: `apps/api/src/entities/pronouns.ts`, `apps/api/src/projects/plain-settings.ts`, `apps/api/src/entities/entity-gender.spec.ts`
- Modify: `apps/api/src/entities/dto/{create,update}-entity.dto.ts` (`CharacterFieldsDto.gender`, `.pronouns`: `@IsOptional() @ValidateIf(v !== null) @IsString() @MaxLength(60)`), `entities.service.ts` (writes, reads, enforcement), `projects.service.ts` (`update`), `dto/update-project.dto.ts` (`usePronouns?: boolean`), `record-snapshot.ts` (Project capture drops plain settings), `describe-entry.ts` (`gender: short("Gender")`, `pronouns: short("Pronouns")`), `public-wiki.service.ts` (character gender and pronouns), MCP `entity.tools.ts` (`characterFields.gender`, `.pronouns`; `get_entity` and `update_entity`), `project.tools.ts` (`update_project` accepts `usePronouns`), `write.tools.ts` (descriptions), `packages/types` (entities, projects, wiki)

**Interfaces:**
- Consumes: `genderColumn`, `relabelCandidates` (Task 1).
- Produces:
  - `visiblePronouns(usePronouns: boolean, pronouns: string | null): string | null`
  - `assertPronounsAllowed(usePronouns: boolean, sent: unknown): void` (refuses when `sent !== undefined` while off, with the Global Constraints message)
  - `PLAIN_PROJECT_SETTINGS`
  - MCP `update_entity` result gains `relabelSuggestions: { relationshipId: string; side: "source" | "target"; from: string; to: string; other: { name: string; slug: string } }[]` when the update moved the character's gender to another column; the key is absent otherwise. MCP never relabels on its own.
  - Empty gender or pronoun text is stored as null.

- [ ] **Step 1: Write the failing tests** (`entity-gender.spec.ts`):
  - "stores a character's gender as typed and reads it back": `character: { gender: "Droid (masculine programming)" }` → hub `character.gender` equals it.
  - "refuses pronouns while the world doesn't use them": 400 with the exact message; the character is unchanged.
  - "hides saved pronouns while the setting is off and shows them again when it's back on": turn on, save `xe/xem`, turn off (GET hub and wiki article show `pronouns: null`; MCP `get_entity`'s `character` has no `pronouns` key, asserted with a full `toEqual` on `character`; an update of `species` succeeds), turn on, all three show `xe/xem`.
  - "changing Use pronouns adds no history entry, and undoing an earlier world edit leaves it as it is": rename the world, turn pronouns on, undo the rename, `usePronouns` is still true and the history list has only the rename and its undo.
  - "gender isn't accepted for other types": `PATCH` a location with `character: { gender: "Male" }` → the existing extension-mismatch error (assert its message).
  - MCP: "a gender change through MCP lists the relationships to relabel": Luke (target of `Father of`/`Son of`) changes from Male to Female via `entities.update` → `relabelSuggestions` equals `[{ relationshipId, side: "target", from: "Son of", to: "Daughter of", other: { name: "Anakin Skywalker", slug: "anakin-skywalker" } }]`, and the relationship's label is unchanged.
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter api exec vitest run src/entities/entity-gender.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `ProjectsService.update` writes `PLAIN_PROJECT_SETTINGS` fields directly with `prisma.project.update` (outside the ledger transaction) and the rest through the existing ledger path; when only plain settings are sent, no ledger entry is written. `captureOwnRows("Project")` deletes `graphLayout` and every `PLAIN_PROJECT_SETTINGS` key from the row. MCP `get_entity` drops `pronouns` from `character` while the setting is off (the key is absent, matching "leaves pronouns out").
- [ ] **Step 4: Run.** Run: `pnpm --filter api exec vitest run src/entities src/projects src/mcp src/audit`. Expected: PASS.
- [ ] **Step 5: Commit** with message `Characters have gender and pronouns; worlds choose whether to use pronouns`.

---

### Task 8: Atomic gender change with relabels

**Files:**
- Modify: `apps/api/src/entities/dto/update-entity.dto.ts` (`relabels?: RelabelDto[]`, max 100), `entities.controller.ts` (`PATCH :slug` calls `updateWithRelabels` when `relabels` is present), `entities.service.ts`, `relationships.service.ts` (`relabelSide`)
- Modify: `packages/types/src/entities/request.ts` (`RelabelInput`, `UpdateEntityRequest.relabels`)
- Test: `apps/api/src/entities/gender-relabel.spec.ts`

**Interfaces:**
- Consumes: `relabelCandidates`, `genderColumn` (Task 1); `AuditLedgerService.batch`.
- Produces:
  - `interface RelabelInput { relationshipId: string; side: "source" | "target"; from: string; to: string }`
  - `EntitiesService.updateWithRelabels(projectId: string, slug: string, dto: UpdateEntityDto & { relabels: RelabelInput[] }, audit: AuditContext)`, resolving to the same hub view `update` returns (`ReturnType<EntitiesService["update"]>`)
  - `RelationshipsService.relabelSide(projectId: string, entityId: string, input: RelabelInput, audit?: AuditContext): Promise<void>`
  - Refusals: relabels on a non-character, or without a gender change in the same request → 400 `Relabels are saved only together with a change of the character's gender.`; a relationship that no longer exists → 409 `The relationship "<from>" was deleted after the list was loaded. Reload the list and try again.`; a side whose current text isn't exactly `from`, or a relationship that no longer involves the entity on that side → 409 `The relationship "<current side label> <other name>" changed after the list was loaded. Reload the list and try again.`; `to` empty or over 100 characters → 400.

- [ ] **Step 1: Write the failing tests** (`gender-relabel.spec.ts`; fixtures: Anakin `Father of`/`Son of` Luke, Luke `Brother of`/`Sister of` Leia, Luke male):
  - "saves a gender change and the confirmed relabels as one history entry": PATCH Luke `{ character: { gender: "Female" }, relabels: [r1 target Son of → Daughter of, r2 source Brother of → Sister of] }` → 200; both labels changed; `GET /history` shows one top-level entry (the batch) whose undo is the only one needed.
  - "undoing the combined entry restores the gender and every label": after undo, gender `Male`, `Son of`, `Brother of`.
  - "refuses the whole save when a listed relationship was deleted after the list was loaded": delete r2 first, then PATCH with both relabels → 409 with the deleted message naming `"Brother of"`; Luke's gender is still `Male`, r1's target label is still `Son of`, and the history list is unchanged apart from the delete.
  - "refuses the whole save when a listed label was edited by someone else": change r1's target label to `Heir of`, PATCH → 409 naming `Heir of Anakin Skywalker`; nothing changed.
  - "undo of the combined entry is refused when a relabeled relationship changed later": edit r1's description after the save, undo → 409 with the existing message `This change can't be undone: a record it changed changed after it. Undo that change first.`; gender and labels unchanged.
  - "relabels without a gender change are refused".
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter api exec vitest run src/entities/gender-relabel.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `updateWithRelabels` runs `auditLedger.batch(projectId, audit, work, { lockRenames: dto.name !== undefined })`. Inside, `update` runs first (locks and records the Entity, which opens the batch's operation), then `relabelSide` for each relabel in ascending `relationshipId` order, matching `compareLockOrder` (Entity before Relationship, then by id), so it can't deadlock with an undo. `relabelSide` captures (locks) the relationship, re-reads it, checks it, writes the side's label, and records a Relationship UPDATE. Any throw rolls back the whole batch.
- [ ] **Step 4: Run.** Run: `pnpm --filter api exec vitest run src/entities src/audit/undo-safety.spec.ts src/mcp/mcp-locks.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** with message `Save a gender change and its confirmed relabels together`.

---

### Task 9: Ages in API responses

**Files:**
- Create: `apps/api/src/entities/entity-life.ts`, `apps/api/src/entities/entity-ages.spec.ts`
- Modify: `relationship-view.ts` (`relationshipView` gains the `lives` and `types` parameters and computes `sourceAge`/`targetAge` with `ageAt` at `period.start`; `loadRelationships` loads lives; every caller passes them), `entities.service.ts` (hub relationship arrays as `RelationshipCore`), `public-wiki.service.ts` and `public-wiki.controller.ts` (`listRelationships` uses `loadRelationships(..., { includeSecret: false })`; article relationship arrays), MCP `entity.tools.ts` (`get_entity` relationships), `chatgpt.tools.ts` (fetch text), `packages/types` (hub and wiki relationship arrays)

**Interfaces:**
- Consumes: `lifeLabelKind`, `ageAtPosition`, `sideLabel`, `ageText` (Task 1); `statusPosition`, `inTimelineOrder`, `dateLabel`, `loadStatusCalendar` (`entity-statuses.ts`).
- Produces: `loadEntityLives`, `lifeOf(rows: readonly EntityStatusRow[], calendar: StatusCalendar): EntityLife`, `ageAt` (published signatures). MCP `get_entity.relationships[]` items: `{ id, kind, direction: "outgoing" | "incoming", label: string | null /* this entity's side; null for the target side of a one-way relationship */, otherSideLabel: string | null, bidirectional /* deprecated */, description, start, end, period, age: EntityAge | null, ageText: string | null, other: { id, name, slug, type } }`. ChatGPT fetch lines read `- <this side's label> <other name>` (one-way incoming: `- <other name>: <label>`), followed by `, from <bound>` and `, <ageText>` when present.

- [ ] **Step 1: Write the failing tests** (`entity-ages.spec.ts`; custom calendar with `BBY`/`ABY` labels; Anakin `Born` at event `41 BBY`, `Deceased` at `4 ABY`; Luke `Born` at `19 BBY`; Rebel Alliance `Founded` at `2 BBY`; relationship Anakin `Father of` Luke starting at the `19 BBY` birth event; Leia membership in the Alliance from `0 BBY`):
  - "shows the parent's age at the start of the relationship": relationship `sourceAge` equals `{ kind: "character", years: 22, ended: false, endDate: null }`, `targetAge` `{ kind: "character", years: 0, ended: false, endDate: null }`.
  - "an organization's age reads as years since its founding": the membership's `targetAge` equals `{ kind: "organization", years: 2, ended: false, endDate: null }`.
  - "an age stops at death": a relationship starting at `10 ABY` has `sourceAge` `{ kind: "character", years: 45, ended: true, endDate: "4 ABY" }` (10 ABY is after the death, so the age stops at it: 4 - (-41) = 45; custom values put 41 BBY at -41 and 4 ABY at 4, and the zero side changes only how 0 is labeled).
  - "no age when the start is open, before the birth, or the entity has no birth": three relationships, all `null` ages.
  - "locations and items get no age".
  - "the public wiki ignores secret status changes": mark Luke's `Born` secret; the wiki article and `/worlds/:slug/relationships` show `targetAge: null`; the workspace hub still shows the age.
  - "uses the earliest life start and the first life end after it": `Created` and `Born` both present; `Destroyed` before the start is ignored.
  - MCP: "get_entity reads each relationship from the entity's side with its age": Luke's item for Anakin equals `{ ..., direction: "incoming", label: "Son of", otherSideLabel: "Father of", age: { kind: "character", years: 0, ended: false, endDate: null }, ageText: "under a year old", ... }` (full object).
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter api exec vitest run src/entities/entity-ages.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `lifeOf` walks `inTimelineOrder` rows, skips rows whose `statusPosition` is null, takes the first `start` kind as start and the first `end` kind after it as end, with `endDate` from `dateLabel` of that row's event or kept date. `loadEntityLives` reads statuses for the ids (`secret: false` unless `includeSecret`).
- [ ] **Step 4: Run.** Run: `pnpm --filter api exec vitest run src/entities src/projects src/relationships src/mcp`. Expected: PASS.
- [ ] **Step 5: Commit** with message `Relationships carry each side's age at their start`.

---

### Task 10: Public wiki pages: relationships from the entry's side, the period chart, gender and pronouns

**Files:**
- Create: `apps/web/components/relationships/relationship-text.ts`, `relationship-text.test.ts`
- Create: `apps/web/components/wiki/relationship-chart.tsx`, `relationship-chart.test.tsx`
- Modify: `apps/web/app/worlds/[slug]/entities/[entitySlug]/page.tsx` (+ `page.test.tsx`), `apps/web/app/worlds/[slug]/relationships/page.tsx`

**Interfaces:**
- Consumes: the published types; `sideLabel`, `ageText` (Task 1); `boundLabel` (`lib/entity-names.ts`); `chartCalendar`, `formatPosition` (`lib/timeline-chart/calendar.ts`).
- Produces (`relationship-text.ts`):
  - `interface SideRow { id: string; kind: RelationshipKind; label: string; oneWay: boolean; other: { id; name; slug; type }; description: string | null; start: RelationshipBound | null; end: RelationshipBound | null; period: TimelinePeriod; age: EntityAge | null }`
  - `sideRows(entity: { sourceRelationships: (RelationshipCore & { targetEntity })[]; targetRelationships: (RelationshipCore & { sourceEntity })[] }): SideRow[]` (a self-relationship appears once, from the source side)
  - `relationshipSentence(row: SideRow): string`: `Father of Luke Skywalker, from 19 BBY, age 22`; one-way incoming: `Anakin Skywalker: Father of, from 19 BBY`; with an end, on Leia's page: `Member of Rebel Alliance, from 0 BBY to 4 ABY, age 19`; the same membership on the organization's page: `Has member Leia Organa, from 0 BBY to 4 ABY, founded 2 years earlier`. The age is always the viewing entity's own (`SideRow.age` is `sourceAge` on the source side and `targetAge` on the target side), per the spec's "Calls made".
  - `relationshipFlags(rel: RelationshipCore, overlaps: ReadonlySet<string>): string[]`: `"Add the other side's label"` when `targetLabel` is null; `"Edit the role into a phrase, such as \"Leader of\""` for a membership whose label fails `labelReadsAsPhrase`; `"Overlaps another membership of the same pair"` when its id is in `overlaps`; for the workspace in Task 12.
- `RelationshipChart({ rows, calendar }: { rows: SideRow[]; calendar: ChartCalendar })`: server component, plain SVG. One row per relationship with a start or end, ordered by start (open starts first, then by name). Range: the smallest and largest finite position over the rows' periods; equal or missing → that value ± 1. Open ends run to the chart's edge. Each row's text is `relationshipSentence` without the age; the age appears after the start tick label and in the bar's `<title>`. About five axis ticks labeled with `formatPosition`. The row label links to the other entity's page. No client JavaScript.

- [ ] **Step 1: Write the failing tests.**
  - `relationship-text.test.ts`: full-string assertions for the four sentences above (Leia born 19 BBY: 0 - (-19) = 19; the Alliance founded 2 BBY: 0 - (-2) = 2), `sideRows` for an entity with one outgoing two-way, one incoming two-way, and one incoming one-way relationship (full array), and `relationshipFlags` for each flag.
  - `relationship-chart.test.tsx`: render with two rows (one `period: { start: -19, end: 4 }`, one `{ start: 0, end: null }`) in a `BBY`/`ABY` custom calendar; assert the row labels in order (`["Son of Anakin Skywalker", "Member of Rebel Alliance"]`), the axis tick texts (exact list), and that the open-ended bar's right edge equals the chart's plot width.
  - Entity `page.test.tsx`: the Relationships section shows `Son of Anakin Skywalker` for an incoming two-way relationship and `Anakin Skywalker: Father of` for an incoming one-way one; relationships without a period appear under "Throughout the story"; the infobox shows `Gender: Female` and `Pronouns: she/her`, and no Pronouns row when the API sends null; a character's Memberships section lists membership relationships with their period, and an organization's Members section marks a membership with an end as "Former".
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter web exec vitest run components/relationships components/wiki/relationship-chart.test.tsx "app/worlds/[slug]/entities"`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, chart, and page changes. The wiki relationships list page groups by the source label and shows both labels and the period per row (`Anakin Skywalker → Father of / Son of → Luke Skywalker, from 19 BBY`).
- [ ] **Step 4: Run** the same command. Expected: PASS. Then `pnpm --filter web check-types`.
- [ ] **Step 5: Commit** with message `Wiki entries read relationships from their own side and chart their periods`.

---

### Task 11: Relationship dialogs with both labels, membership, and periods

**Files:**
- Create: `apps/web/components/workspace/period-bound-field.tsx` (moved `BoundDraft`, `OPEN`, `boundDraft`, `boundInput`, `BoundField` from `names-section.tsx`; `boundDraft` accepts `EntityNameBound | RelationshipBound | null`)
- Create: `apps/web/components/relationships/relationship-fields.tsx`, `relationship-fields.test.tsx`
- Modify: `apps/web/components/workspace/names-section.tsx` (imports), `apps/web/components/dialogs/create-relationship-dialog.tsx`, `apps/web/components/edit-relationship-dialog.tsx` (+ `edit-relationship-dialog.test.tsx`, `create-dialogs.test.tsx`)

**Interfaces:**
- Consumes: `suggestLabels`, `LABEL_PAIRS` (Task 1); `BoundField` (moved); entities list with `type` and `character.gender`.
- Produces:
  - `interface RelationshipDraft { label: string; targetLabel: string; kind: RelationshipKind; description: string; start: BoundDraft; end: BoundDraft }`
  - `RelationshipFields({ draft, onChange, source, target, events, mode }: { draft: RelationshipDraft; onChange: (patch: Partial<RelationshipDraft>) => void; source: { name: string; type: string; gender: string | null } | null; target: same | null; events: TimelineEvent[]; mode: TimelineMode | null })`
  - `relationshipBody(draft: RelationshipDraft, mode: TimelineMode): Pick<CreateRelationshipRequest, "label" | "targetLabel" | "kind" | "description" | "start" | "end">`
  - `CreateRelationshipDialog` keeps `open`, `onOpenChange`, `projectSlug`, `onCreated`, `initialSourceSlug?`, and `initialTargetSlug?`, and gains `initialKind?: RelationshipKind`. `EditRelationshipDialog` keeps its props unchanged. Both are listed in the published Interfaces; the galaxy plan opens them with a focused source or a connect-mode pair.
  - The edit dialog's delete confirmation drops "This cannot be undone." and reads `Both entities stay; only the connection between them is removed. You can undo the delete from History.`
- Behavior: the source label input offers every source and target word of `LABEL_PAIRS` as suggestions (a `datalist`-backed `Input`, as the facts panel does for typed options). When the author picks or finishes typing a source label (on blur or suggestion pick) and `suggestLabels` returns a pair, the source label becomes the gendered word only if the author picked from the list, and the target label is pre-filled only while it is empty or still holds the previous pre-fill. The membership switch shows only when one side is a character and the other an organization; turning it on with an empty source label pre-fills `Member of` and `Has member`, and the dialog swaps source and target when the organization was picked as the source. Start and end use `BoundField`. Drafts persist per dialog with `draftKey(projectId, relationshipId ?? "new-relationship", "relationship")` and `restoreDraftOf`, following `components/timeline-chart/event-card.tsx`; `useDialogUnsavedChanges` guards closing, as today.

- [ ] **Step 1: Write the failing tests** (`relationship-fields.test.tsx`, React Testing Library):
  - "picking Father of for a female target pre-fills Daughter of".
  - "a pre-fill the author edited is kept when the source label changes".
  - "the membership switch appears only between a character and an organization, and pre-fills Member of and Has member".
  - "relationshipBody sends a custom-calendar start by value and an open end as null": `toEqual({ label: "Member of", targetLabel: "Has member", kind: "membership", description: null, start: { dateValue: -19 }, end: null })`.
  - Edit dialog test: the dialog shows both labels and the period, saving sends `targetLabel`, `start`, `end`; a 400 overlap message from the API is shown in the dialog.
  - Edit dialog test: "the delete confirmation says the delete can be undone from History": the confirmation's text contains `You can undo the delete from History.` and not `cannot be undone`.
  - `names-section.test.tsx` passes unchanged.
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter web exec vitest run components/relationships components/edit-relationship-dialog.test.tsx components/dialogs components/workspace/names-section.test.tsx`. Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** with message `Relationship dialogs edit both labels, membership, and the period`.

---

### Task 12: Workspace relationship lists, entity sections, and organization members

**Files:**
- Create: `apps/web/components/relationships/relationship-list.tsx`, `relationship-list.test.tsx`
- Modify: `apps/web/app/projects/[slug]/relationships/page.tsx` (list view renders `RelationshipList`), `apps/web/app/projects/[slug]/entities/_components/entity-sections.tsx` (`mergeRelationships` removed and replaced by `sideRows`; rows show the side label, period, age, and flags), every caller of `mergeRelationships`: `apps/web/app/projects/[slug]/entities/characters/[entitySlug]/page.tsx`, `locations/[entitySlug]/page.tsx`, `[typeSlug]/[entitySlug]/page.tsx`, and `organizations/[entitySlug]/page.tsx` (the organization page also builds its Members section from membership relationships; the add-member form is replaced by an "Add member" button opening `CreateRelationshipDialog` with `initialTargetSlug` and `initialKind: "membership"`)
- Test: `apps/web/app/projects/[slug]/entities/_components/entity-sections.test.tsx` (modify; it exists), organization page test (create `page.test.tsx` beside it)

**Interfaces:**
- Consumes: `sideRows`, `relationshipSentence`, `relationshipFlags` (Task 10); `findMembershipOverlaps` (Task 1); dialogs (Task 11).
- Overlap input: hub rows carry the other entity but not both ids, so each page builds `findMembershipOverlaps` items itself. The organization page uses its `targetRelationships` with `sourceEntityId: rel.sourceEntity.id` and `targetEntityId: <organization id>`; entity sections use `sourceRelationships` (`sourceEntityId: <entity id>`, `targetEntityId: rel.targetEntity.id`) and `targetRelationships` the other way round; `RelationshipList` passes its full `Relationship` rows. `relationshipFlags` takes the `RelationshipCore` part of each row.
- Produces: the list view rendered by a `RelationshipList` component exported from `apps/web/components/relationships/relationship-list.tsx` (`{ relationships: Relationship[]; onEdit: (r: Relationship) => void }`), which the galaxy plan reuses as the workspace page's second view and its no-WebGL fallback (listed in the published Interfaces).

- [ ] **Step 1: Write the failing tests.**
  - Entity sections: "a character's relationships read from its own side with period and age": `Son of Anakin Skywalker, from 19 BBY, under a year old`; "a one-way relationship asks for the other side's label".
  - Organization page: "members list each membership with its period and mark ended ones as former"; "a membership whose role is one word is flagged"; "two overlapping memberships of one character are both flagged".
  - `RelationshipList`: rows show `source → label / targetLabel → target` and the period; flags as above.
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter web exec vitest run "app/projects/[slug]/entities" components/relationships`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS. Then `pnpm --filter web check-types`, and `grep -rn "mergeRelationships" apps/web` finds nothing.
- [ ] **Step 5: Commit** with message `Workspace lists show both labels, periods, ages, and membership flags`.

---

### Task 13: Character gender and pronouns editing, the relabel dialog, and the setting

**Files:**
- Create: `apps/web/components/workspace/gender-section.tsx`, `gender-section.test.tsx`, `apps/web/components/project-details-panel.test.tsx`
- Modify: `apps/web/app/projects/[slug]/entities/characters/[entitySlug]/page.tsx` (+ `page.test.tsx`), `apps/web/components/project-details-panel.tsx` ("Use pronouns" switch), `apps/web/lib/project-context.tsx` if the project type lacks `usePronouns`

**Interfaces:**
- Consumes: `GENDER_SUGGESTIONS`, `PRONOUN_PRESETS`, `suggestedPronouns`, `relabelCandidates`, `genderColumn` (Task 1); `RelabelInput` and the PATCH contract (Task 8).
- Produces: `GenderSection({ entity, usePronouns, draftKey, onSave, reload }: { entity: EntityHub; usePronouns: boolean; draftKey: string; onSave: (body: { character: { gender: string | null; pronouns?: string | null }; relabels?: RelabelInput[] }) => Promise<void>; reload: () => Promise<EntityHub> })`. `onSave` rejects with the `ApiError`; on a 409, the section calls `reload` and recomputes the list from the returned entity.

- Behavior: a section in the character rail, edited like the other rail sections (`useSectionEdit`), with a gender input offering `GENDER_SUGGESTIONS` and, only when `usePronouns`, a pronouns input offering `PRONOUN_PRESETS`. While editing, with `usePronouns` on, a gender set, and pronouns empty, a line reads `Suggested pronouns: she/her` with a "Use" button that fills the field; nothing is saved unless the author saves. On save, when `genderColumn` changes and `relabelCandidates` (from the hub's relationships) is non-empty, a confirmation lists each as `Son of Anakin Skywalker → Daughter of Anakin Skywalker` with a checkbox (all checked) and "Save" / "Back"; saving sends the gender and the checked relabels in one PATCH. With no candidates, it saves the gender alone. A 409 shows the API message above the reloaded list.
- Settings: the project details panel gets a "Use pronouns" switch with the help text `Show a pronouns field on characters, on the public wiki, and to AI clients.` Saving sends `PATCH /projects/:slug { usePronouns }` and updates the project context.

- [ ] **Step 1: Write the failing tests** (`gender-section.test.tsx`, fetch stubbed as in `names-section.test.tsx`):
  - "the pronouns field is hidden while the world doesn't use pronouns".
  - "suggests she/her for a female gender and saves it only when the author accepts".
  - "changing Luke to female asks to relabel Son of and Brother of, and saves the checked ones with the gender": the stubbed PATCH body equals `{ character: { gender: "Female" }, relabels: [{ relationshipId: "r1", side: "target", from: "Son of", to: "Daughter of" }] }` after unchecking r2.
  - "a relationship changed elsewhere shows the API's message and the reloaded list".
  - "staying in the same gender column saves without asking".
  - Character `page.test.tsx`: the gender section renders with the hub's gender.
  - `components/project-details-panel.test.tsx` (create): "turning on Use pronouns sends usePronouns and updates the project".
- [ ] **Step 2: Run to verify they fail.** Run: `pnpm --filter web exec vitest run components/workspace/gender-section.test.tsx components/project-details-panel.test.tsx "app/projects/[slug]/entities/characters"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `pnpm --filter web check-types`. Expected: PASS.
- [ ] **Step 5: Commit** with message `Edit a character's gender and pronouns, with confirmed relabels`.

---

### Task 14: Documentation, changelog, deployment note, and full checks

**Files:**
- Modify: `docs/API_REFERENCE.md` (Relationships: new fields, bounds, kind, deprecated `bidirectional`, membership rules; Entities: `gender`, `pronouns`, `relabels`, members routes; Projects: `usePronouns`; Public Wiki: relationship and article shapes, removed `orgMemberships`/`members`; MCP tools), `apps/web/app/docs/relationships/page.tsx`, `apps/web/app/docs/mcp/page.tsx` and `apps/web/app/docs/mcp/tools/page.tsx`, `apps/web/app/docs/worlds/page.tsx` (the "Use pronouns" setting), `CHANGELOG.md` (Unreleased), `docs/DEPLOYMENT.md` ("Upgrade notes by release" → 0.9.0), `docs/ERD.md` (Relationship columns, `OrgMember` removed)

- [ ] **Step 1: CHANGELOG under Unreleased**, one line each:

```markdown
### Relationships

- Each relationship has a label for each side, so it reads correctly from both entities.
- Relationships can start and end at timeline events or dates.
- Organization membership is a kind of relationship, with periods, history, and undo.
- Wiki entries chart when each relationship held.
- Relationships show each side's age at their start when births and foundings are on the timeline.

### Characters

- Characters have a gender, which suggests the matching relationship labels.
- Worlds can turn on pronouns for characters.
- Changing a character's gender offers to update the gendered labels in one change.

### API

- Breaking: organization member lists are replaced by membership relationships.
- The two-way flag on relationships is deprecated.

### MCP

- Breaking: relationship and entity tools changed; reconnect AI clients after upgrading.
```

- [ ] **Step 2: DEPLOYMENT 0.9.0 upgrade note:** back up the database first; build every package (`pnpm build`), because `@loreum/references` gained modules the API and web app import; `prisma migrate deploy` applies the migrations in order (relationship columns, gender and pronouns, members to memberships, history rewrite, drop `org_members`, then the themes and galaxy migrations); the `org_members` table is dropped after its rows are copied, so restore from the backup to roll back; restart; AI clients must reconnect. Note that every existing relationship reads as "throughout the story" until periods are entered.
- [ ] **Step 3: Docs pages and API_REFERENCE**, written in the repo's voice; the relationships docs page explains both labels, pre-fill, membership, periods, ages, and the relabel confirmation.
- [ ] **Step 4: Full checks.** Run: `pnpm --filter @loreum/references test`, `pnpm --filter api test`, `pnpm --filter web test`, `pnpm check-types`, `pnpm lint`, and the `check-build` skill. Expected: all pass. Run `grep -rn "orgMember\|OrgMember\|org_member\b" apps/api/src packages/types/src apps/web/app apps/web/components | grep -v "org-members-migration.spec.ts\|legacy-membership-undo.spec.ts"` and expect only the MCP `org_member` delete kind and the `add_org_member`/`remove_org_member` operation names (in `write.tools.ts`, `relationship.tools.ts`, `src/test/mcp-client.ts`, and their specs) and the `AddOrgMemberDto` of the members route. The two excluded specs and the migration SQL under `apps/api/prisma/migrations` must name the old table.
- [ ] **Step 5: Commit** the docs, CHANGELOG, DEPLOYMENT, and ERD with message `Document the 0.9.0 relationship model, gender, pronouns, and ages`.

---

## Spec gaps and decisions made here

- **Typing a target-side word as the source label** ("Son of"): the spec says "matches any word in a row" but not which orientation. This plan reads it the other way round (`Son of` → target `Father of`/`Mother of`/`Parent of`), so the pre-fill never contradicts the typed label.
- **Organization age wording under a year, and a one-year age**: not given. This plan uses "founded under a year earlier", "founded 1 year earlier", "dissolved within a year", "dissolved after 1 year", and "died under a year old, in X".
- **The membership age example**: the spec's "Member of the Rebel Alliance, from 0 BBY, founded 2 years earlier" shows the organization's age on the character's line, which contradicts its own call that an entry shows only its own entity's age. This plan follows the call: the character's line shows the character's age, and "founded N years earlier" appears on the organization's page (Task 10).
- **REST enforcement of pronouns**: the spec states the refusal for MCP. This plan enforces it in the service, so REST and MCP behave the same.
- **MCP `world.project` and `usePronouns`**: the spec names only `theme` for the world tool. This plan lets `update_project` set `usePronouns` too, for parity with REST.
- **Search snippets that show relationships**: none exist today, so nothing changes there.
- **Undo of pre-upgrade organization member edits**: the spec requires them to keep working but doesn't say how they interact with memberships edited after the upgrade. This plan restores only migrated memberships and refuses when one of them was edited since (Task 6).
- **`bidirectional` column**: dropped in the first migration; snapshot rows are rewritten in the history migration so old undos keep working.
