"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  BuiltInEntityType,
  CalculatedValues,
  Entity,
  EntityHub,
  FieldDefinition,
  FieldPlacement,
  ItemType,
  ItemTypeWithCount,
  SheetOnWikiSetting,
} from "@loreum/types";
import {
  checkFormulas,
  type FormulaCheckOptions,
  type LinkedType,
} from "@loreum/references";
import { ChevronLeft, GripVertical, Plus } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Switch } from "@loreum/ui/switch";
import { api, ApiError } from "@/lib/api";
import { useCustomTypes } from "@/lib/custom-types-context";
import { fieldValuesOf, type FieldValues } from "@/lib/field-values";
import { useWorldReadOnly } from "@/lib/project-context";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  calculatedCell,
  calculatedField,
  calculatedPoolMax,
  liveCalculated,
  tableRows,
} from "@/lib/sheet";
import { cn } from "@/lib/utils";
import { DesignerPreview, sampleValues } from "./designer-preview";
import {
  FieldSettings,
  KindsEditor,
  fieldSummary,
  type FormulaContext,
  type LinkTarget,
} from "./field-settings";
import type { FormulaName } from "./formula-editor";
import {
  SECTION_MAX_LENGTH,
  designProblems,
  designerGroups,
  draftsSignature,
  dropDraft,
  fieldDraft,
  inDisplayOrder,
  moveDraft,
  newFieldDraft,
  toDefinition,
  type DesignerGroup,
  type FieldDraft,
} from "./model";

/** Whose fields the designer edits. */
export type DesignerTarget =
  | { kind: "builtIn"; entityType: BuiltInEntityType }
  | { kind: "customType"; typeSlug: string };

const BUILT_IN_NAMES: Record<BuiltInEntityType, string> = {
  CHARACTER: "Characters",
  LOCATION: "Locations",
  ORGANIZATION: "Organizations",
};
const BUILT_IN_TYPES = Object.keys(BUILT_IN_NAMES) as BuiltInEntityType[];

/** One of the type's records, as the preview shows it. */
interface PreviewRecord {
  slug: string;
  name: string;
  kind: string | null;
  values: FieldValues;
  calculated?: CalculatedValues;
}

const SAMPLE = "__sample__";

function recordValues(hub: EntityHub): FieldValues {
  return fieldValuesOf(
    hub.character?.customFields ??
      hub.location?.customFields ??
      hub.organization?.customFields ??
      hub.item?.fields,
  );
}

function groupTitle(group: Pick<DesignerGroup, "placement" | "section">) {
  const part = group.placement === "sheet" ? "Sheet" : "Summary";
  return group.section ? `${part} › ${group.section}` : part;
}

/**
 * The designer of a type's fields and sheet, as a page: the field list
 * grouped as the record page shows it, the selected field's settings, and
 * a live preview of the sheet with one of the type's records or sample
 * values. Formulas are checked as they are typed, with the same checker the
 * API uses, and their problems block Save. On a phone the list, a field's
 * settings, and the preview are separate screens, and Move up and Move down
 * replace dragging.
 */
export function SheetDesigner({
  projectSlug,
  target,
  typeName,
  backHref,
}: {
  projectSlug: string;
  target: DesignerTarget;
  /** Plural name of the type, such as "Characters" or "Units". */
  typeName: string;
  /** The type's list of records. */
  backHref: string;
}) {
  const readOnly = useWorldReadOnly();
  const mobile = useIsMobile();
  const { types, upsert } = useCustomTypes();
  const customTypes: ItemType[] = useMemo(() => types ?? [], [types]);
  const currentType =
    target.kind === "customType"
      ? customTypes.find((t) => t.slug === target.typeSlug)
      : undefined;

  const [drafts, setDrafts] = useState<FieldDraft[]>([]);
  const [kinds, setKinds] = useState<string[]>([]);
  const [baseline, setBaseline] = useState(draftsSignature([], []));
  // Whether the public wiki shows the type's sheet, and its saved value.
  const [showSheetOnWiki, setShowSheetOnWiki] = useState(true);
  const [savedShowSheetOnWiki, setSavedShowSheetOnWiki] = useState(true);
  const [builtInSchemas, setBuiltInSchemas] = useState<
    Partial<Record<BuiltInEntityType, FieldDefinition[]>>
  >({});
  const [entities, setEntities] = useState<Entity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [selected, setSelected] = useState<number | null>(null);
  const [pane, setPane] = useState<"settings" | "preview">("settings");
  const [mobileView, setMobileView] = useState<"fields" | "preview">("fields");
  // On a phone, whether the selected field's screen is open.
  const [mobileOpen, setMobileOpen] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  // A field's screen, or the list it returns to, starts at the top.
  useEffect(() => {
    if (mobile) top.current?.scrollIntoView?.({ block: "start" });
  }, [mobile, mobileOpen, selected]);
  const [addingSection, setAddingSection] = useState(false);
  const [sectionDraft, setSectionDraft] = useState("");
  const [dragging, setDragging] = useState<number | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  const [showProblems, setShowProblems] = useState(false);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [loadedPreview, setLoadedPreview] = useState<PreviewRecord | null>(
    null,
  );
  const [previewError, setPreviewError] = useState<{
    slug: string;
    message: string;
  } | null>(null);

  const schemaPath =
    target.kind === "builtIn"
      ? `/projects/${projectSlug}/entity-schemas/${target.entityType}`
      : `/projects/${projectSlug}/entity-types/${target.typeSlug}`;

  // The schema is read fresh: the designer starts from what is stored,
  // whatever the shared state last saw. The built-in types' schemas are
  // read too, for formulas that read a linked character, location, or
  // organization.
  useEffect(() => {
    let stale = false;
    const own: Promise<[FieldDefinition[], string[], boolean]> =
      target.kind === "builtIn"
        ? Promise.all([
            api<FieldDefinition[]>(schemaPath),
            api<string[]>(`${schemaPath}/kinds`),
            api<SheetOnWikiSetting>(`${schemaPath}/wiki`).then(
              (setting) => setting.showSheetOnWiki,
            ),
          ])
        : api<ItemType>(schemaPath).then((t) => [
            t.fieldSchema,
            [],
            t.showSheetOnWiki,
          ]);
    Promise.all([
      own,
      Promise.all(
        BUILT_IN_TYPES.map((type) =>
          api<FieldDefinition[]>(
            `/projects/${projectSlug}/entity-schemas/${type}`,
          ),
        ),
      ),
      api<Entity[]>(`/projects/${projectSlug}/entities`),
    ])
      .then(([[schema, storedKinds, storedShowSheet], builtIns, rows]) => {
        if (stale) return;
        const loaded = inDisplayOrder(
          (Array.isArray(schema) ? schema : []).map((f) => fieldDraft(f, true)),
        );
        const loadedKinds = Array.isArray(storedKinds) ? storedKinds : [];
        setDrafts(loaded);
        setKinds(loadedKinds);
        setBaseline(draftsSignature(loaded, loadedKinds));
        // A type saved before the switch existed reads as on.
        const sheetShown = storedShowSheet !== false;
        setShowSheetOnWiki(sheetShown);
        setSavedShowSheetOnWiki(sheetShown);
        setBuiltInSchemas(
          Object.fromEntries(
            BUILT_IN_TYPES.map((type, i) => [
              type,
              Array.isArray(builtIns[i]) ? builtIns[i] : [],
            ]),
          ),
        );
        setEntities(Array.isArray(rows) ? rows : []);
        setSelected((current) => current ?? loaded[0]?.uid ?? null);
        setLoadError(null);
      })
      .catch((err) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load the fields.",
        );
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, schemaPath, target.kind, attempt]);

  // The type's own records, which the preview can show.
  const records = entities.filter((e) =>
    target.kind === "builtIn"
      ? e.type === target.entityType
      : e.type === "ITEM" && e.item?.itemType?.slug === target.typeSlug,
  );
  const previewChoice = previewId ?? records[0]?.slug ?? SAMPLE;

  useEffect(() => {
    if (previewChoice === SAMPLE) return;
    let stale = false;
    api<EntityHub>(`/projects/${projectSlug}/entities/${previewChoice}`)
      .then((hub) => {
        if (stale) return;
        setLoadedPreview({
          slug: previewChoice,
          name: hub.name,
          kind: hub.kind,
          values: recordValues(hub),
          calculated: hub.calculated,
        });
        setPreviewError(null);
      })
      .catch((err) => {
        if (stale) return;
        setPreviewError({
          slug: previewChoice,
          message:
            err instanceof ApiError
              ? err.message
              : "Couldn't load the record to preview.",
        });
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, previewChoice]);
  // Sample values until the chosen record has loaded.
  const preview = loadedPreview?.slug === previewChoice ? loadedPreview : null;
  const previewProblem =
    previewError?.slug === previewChoice ? previewError.message : null;

  const signature = draftsSignature(drafts, kinds);
  const dirty =
    !loading &&
    !loadError &&
    (signature !== baseline || showSheetOnWiki !== savedShowSheetOnWiki);
  useUnsavedChangesGuard(dirty);

  const fields = useMemo(() => drafts.map(toDefinition), [drafts]);

  // The type a link points at, for formulas such as weapon.dps. A link to
  // the type being designed reads its fields as drafted.
  const checkOptions: FormulaCheckOptions = useMemo(() => {
    const linkedType = (entityTypeId: string): LinkedType | undefined => {
      if (target.kind === "builtIn" && entityTypeId === target.entityType) {
        return { name: typeName, fields };
      }
      if (currentType && entityTypeId === currentType.id) {
        return { name: typeName, fields };
      }
      const builtIn = BUILT_IN_TYPES.find((t) => t === entityTypeId);
      if (builtIn) {
        return {
          name: BUILT_IN_NAMES[builtIn],
          fields: builtInSchemas[builtIn] ?? [],
        };
      }
      const custom = customTypes.find((t) => t.id === entityTypeId);
      return custom && { name: custom.name, fields: custom.fieldSchema };
    };
    return { linkedType };
  }, [target, typeName, fields, currentType, builtInSchemas, customTypes]);

  const problems = designProblems(drafts, checkOptions);
  const checks = useMemo(
    () => checkFormulas(fields, checkOptions),
    [fields, checkOptions],
  );

  // The preview: the chosen record's values, or samples, with calculated
  // values worked out from the drafted formulas.
  const previewSchema = fields.filter(
    (f) => !preview || f.kind === undefined || f.kind === preview.kind,
  );
  const previewValues = preview?.values ?? sampleValues(fields);
  const live = liveCalculated(
    previewSchema,
    previewValues,
    preview?.calculated,
  );
  const previewName = preview?.name ?? "Sample values";
  const linkName = (id: string) =>
    entities.find((e) => e.id === id)?.name ?? null;

  const formulas: FormulaContext = {
    names: (node) => formulaNames(fields, node, checkOptions),
    problem: (node) => {
      const owner = formulaOf(fields, node);
      if (!owner?.trim()) return null;
      return checks.find((p) => p.key === node)?.message ?? null;
    },
    result: (node) => {
      const [key, member] = node.split(".");
      const field = fields.find((f) => f.key === key);
      if (!field) return null;
      let value;
      let where = previewName;
      if (field.type === "calculated") value = calculatedField(live, field.key);
      else if (field.type === "pool")
        value = calculatedPoolMax(live, field.key);
      else if (field.type === "table" && member) {
        const row = tableRows(previewValues[field.key])[0];
        if (!row) return `${previewName} has no rows to show a result for.`;
        const first = field.columns?.[0];
        const rowName = first ? row.cells[first.key] : undefined;
        if (typeof rowName === "string" && rowName) where += ` › ${rowName}`;
        value = calculatedCell(live, field.key, row.id, member);
      }
      if (!value) return null;
      if (value.error) return `${where}: ${value.error}`;
      return `${where}: ${value.display || "—"}`;
    },
  };

  const groups = designerGroups(drafts);
  const ordered = groups.flatMap((g) => g.drafts);
  const selectedDraft = drafts.find((d) => d.uid === selected) ?? null;
  const sectionNames = [
    ...new Set(drafts.map((d) => d.field.section?.trim()).filter(Boolean)),
  ] as string[];
  const linkTargets: LinkTarget[] = [
    ...BUILT_IN_TYPES.map((t) => ({ value: t, label: BUILT_IN_NAMES[t] })),
    ...customTypes.map((t) => ({ value: t.id, label: t.name })),
  ];

  const update = (uid: number, change: (draft: FieldDraft) => FieldDraft) =>
    setDrafts((prev) => prev.map((d) => (d.uid === uid ? change(d) : d)));

  const addField = (placement: FieldPlacement, section?: string) => {
    const draft = newFieldDraft(placement, section);
    setDrafts((prev) => inDisplayOrder([...prev, draft]));
    setSelected(draft.uid);
    setPane("settings");
    setMobileOpen(true);
  };
  const addToSelectedGroup = () => {
    const base = selectedDraft?.field;
    addField(
      base?.type === "table" || base?.placement === "sheet"
        ? "sheet"
        : base
          ? "summary"
          : "sheet",
      base?.section,
    );
  };

  const removeField = (uid: number) => {
    const index = ordered.findIndex((d) => d.uid === uid);
    const next = ordered.filter((d) => d.uid !== uid);
    setDrafts(next);
    setSelected(next[Math.max(0, index - 1)]?.uid ?? null);
    setMobileOpen(false);
  };

  const handleSave = async () => {
    if (problems.length > 0) {
      setShowProblems(true);
      setSaveError("Fix the problems listed below before saving.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    const fieldSchema = ordered.map(toDefinition);
    try {
      if (target.kind === "builtIn") {
        // Fields and kinds are saved together, so a refused change saves
        // neither.
        await api(schemaPath, {
          method: "PUT",
          body: JSON.stringify({ fieldSchema, kinds, showSheetOnWiki }),
        });
      } else {
        upsert(
          await api<ItemTypeWithCount>(schemaPath, {
            method: "PATCH",
            body: JSON.stringify({ fieldSchema, showSheetOnWiki }),
          }),
        );
      }
      // Saved keys can't change from here on.
      const saved = ordered.map((d) => ({
        ...d,
        saved: true,
        keyEdited: true,
        columns: d.columns.map((c) => ({ ...c, saved: true, keyEdited: true })),
      }));
      setDrafts(saved);
      setBaseline(draftsSignature(saved, kinds));
      setSavedShowSheetOnWiki(showSheetOnWiki);
      setSavedNote(true);
    } catch (err) {
      setSaveError(
        err instanceof ApiError ? err.message : "Couldn't save the fields.",
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    );
  }
  if (loadError) {
    return (
      <div
        role="alert"
        className="flex flex-col items-center gap-3 py-24 text-center"
      >
        <p className="text-sm text-destructive">{loadError}</p>
        <Button
          variant="outline"
          onClick={() => {
            setLoading(true);
            setLoadError(null);
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </Button>
      </div>
    );
  }

  const noun = typeName.toLowerCase();

  const fieldRow = (draft: FieldDraft, group: DesignerGroup) => {
    const def = toDefinition(draft);
    const active = draft.uid === selected;
    const hasProblem = problems.some((p) => p.uid === draft.uid);
    return (
      <li
        key={draft.uid}
        draggable={!readOnly && !mobile}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", String(draft.uid));
          e.dataTransfer.effectAllowed = "move";
          setDragging(draft.uid);
        }}
        onDragEnd={() => setDragging(null)}
        onDragOver={(e) => dragging !== null && e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (dragging === null) return;
          setDrafts((prev) =>
            dropDraft(prev, dragging, {
              before: draft.uid,
              placement: group.placement,
              section: group.section,
            }),
          );
          setDragging(null);
        }}
        className={cn(dragging === draft.uid && "opacity-50")}
      >
        <button
          type="button"
          aria-current={active ? "true" : undefined}
          onClick={() => {
            setSelected(draft.uid);
            setPane("settings");
            setMobileOpen(true);
          }}
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/60",
            active && !mobile && "bg-muted",
          )}
        >
          {!readOnly && !mobile && (
            <GripVertical
              aria-hidden
              className="size-3.5 shrink-0 cursor-grab text-muted-foreground"
            />
          )}
          <span className="min-w-0 flex-1 truncate font-medium">
            {def.label || "New field"}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {fieldSummary(def)}
          </span>
          {hasProblem && (
            <span className="shrink-0 text-xs text-destructive">Problem</span>
          )}
          {mobile && (
            <span aria-hidden className="text-muted-foreground">
              ›
            </span>
          )}
        </button>
      </li>
    );
  };

  const dropZone = (placement: FieldPlacement, section: string | null) => ({
    onDragOver: (e: React.DragEvent) => dragging !== null && e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      if (dragging === null) return;
      setDrafts((prev) =>
        dropDraft(prev, dragging, { before: null, placement, section }),
      );
      setDragging(null);
    },
  });

  const fieldList = (
    <div className="space-y-4">
      {target.kind === "builtIn" && !readOnly && (
        <KindsEditor
          noun={noun}
          kinds={kinds}
          onChange={(next) => {
            setKinds(next);
            // A field of a removed kind applies to every record again.
            setDrafts((prev) =>
              prev.map((d) =>
                d.field.kind && !next.includes(d.field.kind)
                  ? { ...d, field: { ...d.field, kind: undefined } }
                  : d,
              ),
            );
          }}
        />
      )}
      <div>
        <h2 className="eyebrow mb-1 text-muted-foreground">Fields</h2>
        {drafts.length === 0 && (
          <p className="py-3 text-sm text-muted-foreground">
            No fields yet. Add one to start the sheet.
          </p>
        )}
        {(["summary", "sheet"] as const).map((placement) => {
          const own = groups.filter((g) => g.placement === placement);
          return (
            <div key={placement} className="mt-3">
              {own.length === 0 && dragging !== null && (
                <div
                  {...dropZone(placement, null)}
                  className="rounded-md border border-dashed px-2 py-2 text-xs text-muted-foreground"
                >
                  Drop here to move the field to the{" "}
                  {placement === "sheet" ? "sheet" : "summary"}
                </div>
              )}
              {own.map((group) => (
                <section
                  key={`${placement}/${group.section ?? ""}`}
                  aria-label={groupTitle(group)}
                  {...dropZone(group.placement, group.section)}
                  className="mb-3"
                >
                  <h3 className="px-2 text-xs font-medium text-muted-foreground">
                    {groupTitle(group)}
                    {placement === "summary" && !group.section && (
                      <span className="font-normal"> (beside the article)</span>
                    )}
                  </h3>
                  <ul className="mt-1 space-y-0.5">
                    {group.drafts.map((d) => fieldRow(d, group))}
                  </ul>
                </section>
              ))}
            </div>
          );
        })}
      </div>
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addToSelectedGroup}
          >
            <Plus />
            Add field
          </Button>
          {addingSection ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                const name = sectionDraft.trim();
                if (!name) return;
                addField("sheet", name);
                setSectionDraft("");
                setAddingSection(false);
              }}
            >
              <Label htmlFor="new-section" className="sr-only">
                Section name
              </Label>
              <Input
                id="new-section"
                autoFocus
                value={sectionDraft}
                maxLength={SECTION_MAX_LENGTH}
                placeholder="Section name"
                className="h-7 w-40 text-sm"
                onChange={(e) => setSectionDraft(e.target.value)}
              />
              <Button type="submit" size="sm">
                Add
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setAddingSection(false)}
              >
                Cancel
              </Button>
            </form>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setAddingSection(true)}
            >
              <Plus />
              Add section
            </Button>
          )}
        </div>
      )}
    </div>
  );

  const problemList = (
    <section aria-label="Problems" className="space-y-1">
      <h2 className="eyebrow text-muted-foreground">Problems</h2>
      {problems.length === 0 ? (
        <p className="text-sm text-muted-foreground">None</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {problems.map((problem, i) => (
            <li key={i}>
              <button
                type="button"
                className="text-left text-destructive underline-offset-2 hover:underline"
                onClick={() => {
                  if (problem.uid !== null) {
                    setSelected(problem.uid);
                    setMobileOpen(true);
                  }
                  setPane("settings");
                }}
              >
                {problem.message}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const index = ordered.findIndex((d) => d.uid === selected);
  const settings = selectedDraft ? (
    <fieldset disabled={readOnly} className="min-w-0">
      <FieldSettings
        key={selectedDraft.uid}
        draft={selectedDraft}
        onChange={(change) => update(selectedDraft.uid, change)}
        kinds={target.kind === "builtIn" ? kinds : []}
        sectionNames={sectionNames}
        linkTargets={linkTargets}
        calculatedFields={fields.filter(
          (f) =>
            f.type === "calculated" &&
            (f.kind ?? null) === (selectedDraft.field.kind ?? null),
        )}
        formulas={formulas}
        canMoveUp={
          moveDraft(drafts, selectedDraft.uid, -1)[index]?.uid !==
          selectedDraft.uid
        }
        canMoveDown={
          moveDraft(drafts, selectedDraft.uid, 1)[index]?.uid !==
          selectedDraft.uid
        }
        onMove={(offset) =>
          setDrafts((prev) => moveDraft(prev, selectedDraft.uid, offset))
        }
        onRemove={() => removeField(selectedDraft.uid)}
      />
    </fieldset>
  ) : (
    <p className="py-8 text-center text-sm text-muted-foreground">
      Choose a field to change its settings.
    </p>
  );

  const previewChooser = (
    <div className="flex items-center gap-2">
      <Label htmlFor="preview-as" className="text-xs text-muted-foreground">
        Preview as
      </Label>
      <select
        id="preview-as"
        className="h-8 rounded-md border bg-background px-2 text-sm"
        value={previewChoice}
        onChange={(e) => setPreviewId(e.target.value)}
      >
        {records.map((r) => (
          <option key={r.id} value={r.slug}>
            {r.name}
          </option>
        ))}
        <option value={SAMPLE}>Sample values</option>
      </select>
    </div>
  );

  const previewPane = (
    <div className="space-y-3">
      {previewProblem && (
        <p role="alert" className="text-sm text-destructive">
          {previewProblem}
        </p>
      )}
      <DesignerPreview
        schema={previewSchema}
        values={previewValues}
        calculated={live}
        linkName={linkName}
      />
    </div>
  );

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
      <div className="min-w-0">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft aria-hidden className="size-3" />
          {typeName}
        </Link>
        <h1 className="truncate text-xl font-semibold tracking-[-0.01em]">
          {typeName} › Fields and sheet
        </h1>
      </div>
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex items-center gap-2">
            <Switch
              id="show-sheet-on-wiki"
              checked={showSheetOnWiki}
              onCheckedChange={setShowSheetOnWiki}
            />
            <Label htmlFor="show-sheet-on-wiki" className="text-sm font-normal">
              Show the sheet on the public wiki
            </Label>
          </div>
          {savedNote && !dirty && (
            <span role="status" className="text-sm text-muted-foreground">
              Saved.
            </span>
          )}
          <Button onClick={handleSave} disabled={saving || !dirty}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>
      )}
      {readOnly && (
        <p className="w-full text-sm text-muted-foreground">
          This world is read-only, so its fields can&apos;t change.
          {!showSheetOnWiki && " The public wiki doesn't show the sheet."}
        </p>
      )}
      {saveError && (
        <p role="alert" className="w-full text-sm text-destructive">
          {saveError}
        </p>
      )}
    </div>
  );

  if (mobile) {
    // On a phone, a field opens as its own screen.
    if (selectedDraft && mobileView === "fields" && mobileOpen) {
      return (
        <div ref={top} className="space-y-4 p-4">
          {header}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setMobileOpen(false)}
            className="-ml-2"
          >
            <ChevronLeft />
            Fields
          </Button>
          {settings}
          {problemList}
        </div>
      );
    }
    return (
      <div ref={top} className="space-y-4 p-4">
        {header}
        <div role="tablist" aria-label="Designer" className="flex gap-1">
          {(["fields", "preview"] as const).map((view) => (
            <Button
              key={view}
              role="tab"
              aria-selected={mobileView === view}
              variant={mobileView === view ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setMobileView(view)}
            >
              {view === "fields" ? "Fields" : "Preview"}
            </Button>
          ))}
        </div>
        {mobileView === "fields" ? (
          <>
            {fieldList}
            {(showProblems || problems.length > 0) && problemList}
          </>
        ) : (
          <>
            {previewChooser}
            {previewPane}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4 md:p-6">
      {header}
      <div className="grid gap-6 md:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
        <div className="min-w-0">{fieldList}</div>
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" aria-label="Designer" className="flex gap-1">
              {(["settings", "preview"] as const).map((view) => (
                <Button
                  key={view}
                  role="tab"
                  aria-selected={pane === view}
                  variant={pane === view ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => setPane(view)}
                >
                  {view === "settings" ? "Settings" : "Preview"}
                </Button>
              ))}
            </div>
            {previewChooser}
          </div>
          {pane === "settings" ? (
            <>
              {settings}
              {problemList}
            </>
          ) : (
            previewPane
          )}
        </div>
      </div>
    </div>
  );
}

/** The formula a node holds: a field's, a pool maximum's, or a column's. */
function formulaOf(
  fields: readonly FieldDefinition[],
  node: string,
): string | undefined {
  const [key, member] = node.split(".");
  const field = fields.find((f) => f.key === key);
  if (!field) return undefined;
  if (member === undefined) return field.formula;
  if (member === "max" && field.type === "pool") return field.maxFormula;
  return field.columns?.find((c) => c.key === member)?.formula;
}

/**
 * The names a node's formula can read, as insert buttons: the record's
 * fields of its kind, a table's columns as table.column for aggregates, the
 * fields of a linked type as link.field, and in a table's column, the
 * row's other columns.
 */
function formulaNames(
  fields: readonly FieldDefinition[],
  node: string,
  options: FormulaCheckOptions,
): FormulaName[] {
  const [key, member] = node.split(".");
  const owner = fields.find((f) => f.key === key);
  if (!owner) return [];
  const names: FormulaName[] = [];
  const linkedFields = (link: {
    key: string;
    label: string;
    entityTypeId?: string;
  }) => {
    if (!link.entityTypeId) return;
    const linked = options.linkedType?.(link.entityTypeId);
    for (const f of linked?.fields ?? []) {
      if (f.type === "table" || f.type === "entity_ref") continue;
      names.push({
        key: `${link.key}.${f.key}`,
        label: `${link.label} › ${f.label}`,
      });
    }
  };
  if (owner.type === "table" && member) {
    for (const column of owner.columns ?? []) {
      if (column.key === member) continue;
      if (column.type === "entity_ref") linkedFields(column);
      else names.push({ key: column.key, label: column.label });
    }
  }
  for (const field of fields) {
    if (field.kind !== undefined && field.kind !== owner.kind) continue;
    // A formula doesn't read its own field; a column reads its own row instead.
    if (field.key === owner.key) continue;
    if (field.type === "table") {
      for (const column of field.columns ?? []) {
        if (column.type === "entity_ref") continue;
        names.push({
          key: `${field.key}.${column.key}`,
          label: `${field.label} › ${column.label}`,
        });
      }
    } else if (field.type === "entity_ref") {
      linkedFields(field);
    } else if (field.type === "pool") {
      names.push({ key: field.key, label: field.label });
      names.push({ key: `${field.key}.max`, label: `${field.label} maximum` });
    } else {
      names.push({ key: field.key, label: field.label });
    }
  }
  return names;
}
