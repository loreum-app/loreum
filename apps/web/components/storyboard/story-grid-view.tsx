"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type SceneDraftStatus,
  type StoryGrid,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { Sheet, SheetContent, SheetTitle } from "@loreum/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { ArrowLeft, SlidersHorizontal } from "lucide-react";
import { LiveRecordPage } from "@/components/live/live-record";
import { LoadFailure } from "@/components/load-failure";
import { UndoButtons } from "@/components/quests/edit-buttons";
import { SignalDot } from "@/components/signal-panel";
import { StoryGridDetails } from "@/components/storyboard/story-grid-details";
import {
  MARK_LABEL,
  MarkSign,
  StoryGridTable,
  type GridPlace,
} from "@/components/storyboard/story-grid-table";
import { useStoryGrid } from "@/components/storyboard/use-story-grid";
import { useIsMobile } from "@/hooks/use-mobile";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useWorldReadOnly } from "@/lib/project-context";
import { questHref } from "@/lib/quests/api";
import { appHrefForEntity } from "@/lib/references";
import { DRAFT_STATUSES } from "@/lib/storyboard";
import {
  buildStoryGrid,
  LONG_ABSENCE,
  shownColumns,
  shownRows,
  type ColumnFilter,
  type ColumnSort,
  type GridAxis,
  type GridColumn,
  type GridMark,
  type GridQuestRow,
  type GridRecord,
  type GridSceneRow,
} from "@/lib/story-grid";
import { cn } from "@/lib/utils";

const AXES: { value: GridAxis; label: string }[] = [
  { value: "characters", label: "Characters" },
  { value: "plotlines", label: "Plotlines" },
  { value: "places", label: "Places" },
];

const SORTS: Record<ColumnSort, string> = {
  first: "First appearance",
  name: "Name",
  count: "Most appearances",
  absence: "Longest absence",
};

/** The choice that filters nothing. */
const ANY = "any";
const STATUS_NAMES = {
  [ANY]: "Any draft status",
  ...Object.fromEntries(
    DRAFT_STATUSES.map(({ value, label }) => [value, label]),
  ),
} as Record<SceneDraftStatus | typeof ANY, string>;

/** What the author looks at in the grid. */
interface GridChoices {
  axis: GridAxis;
  find: string;
  show: ColumnFilter;
  sort: ColumnSort;
  partId: string | null;
  status: SceneDraftStatus | null;
  collapsed: ReadonlySet<string>;
  active: GridPlace;
  /** Characters and places added as columns that no scene has yet. */
  extra: Record<GridAxis, readonly GridRecord[]>;
}

const START: GridChoices = {
  axis: "characters",
  find: "",
  show: "all",
  sort: "first",
  partId: null,
  status: null,
  collapsed: new Set(),
  active: { rowId: null, columnId: null },
  extra: { characters: [], plotlines: [], places: [] },
};

// By the work's id. Kept until the browser tab reloads, so that coming back from a scene shows
// the grid as it was left.
const lastChoices = new Map<string, GridChoices>();

/** A work's scenes against its characters, plotlines, or places. */
export function StoryGridView({
  projectSlug,
  workSlug,
}: {
  projectSlug: string;
  workSlug: string;
}) {
  const editor = useStoryGrid(projectSlug, workSlug);
  const { grid, failure } = editor;
  const works = `/projects/${projectSlug}/storyboard/works`;
  useBreadcrumbLabel(grid?.work.title, `${works}/${workSlug}`);

  if (failure && !grid) {
    return failure.missing ? (
      <p className="py-24 text-center text-muted-foreground">Work not found</p>
    ) : (
      <LoadFailure message={failure.message} onRetry={editor.retry} />
    );
  }
  if (!grid) {
    return (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    );
  }
  return (
    <div className="mx-auto max-w-[110rem] space-y-4 px-4 py-6 sm:px-6 sm:py-8">
      <LiveRecordPage live={editor.live} model="Work" id={grid.work.id}>
        <LoadedGrid
          grid={grid}
          editor={editor}
          projectSlug={projectSlug}
          // Someone can rename the work, and so move it, while this is open.
          workHref={`${works}/${grid.work.slug}`}
        />
      </LiveRecordPage>
    </div>
  );
}

function LoadedGrid({
  grid,
  editor,
  projectSlug,
  workHref,
}: {
  grid: StoryGrid;
  editor: ReturnType<typeof useStoryGrid>;
  projectSlug: string;
  workHref: string;
}) {
  const router = useRouter();
  const readOnly = useWorldReadOnly();
  const [choices, setChoices] = useState<GridChoices>(
    () => lastChoices.get(grid.work.id) ?? START,
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const mobile = useIsMobile();
  const [detailsOpen, setDetailsOpen] = useState(false);
  useEffect(() => {
    lastChoices.set(grid.work.id, choices);
  }, [grid.work.id, choices]);
  const choose = (change: Partial<GridChoices>) =>
    setChoices((current) => ({ ...current, ...change }));

  const { axis, find, show, sort, partId, status, collapsed, active } = choices;
  const extra = choices.extra[axis];
  const { records } = editor;
  const built = useMemo(
    () =>
      buildStoryGrid(
        grid,
        axis,
        extra.map((record) => records.get(record.id) ?? record),
      ),
    [grid, axis, extra, records],
  );
  const columns = useMemo(
    () => shownColumns(built.columns, { find, show, sort }),
    [built, find, show, sort],
  );
  const rows = useMemo(
    () => shownRows(built.rows, { partId, status, collapsed }),
    [built, partId, status, collapsed],
  );
  const rowsByIndex = useMemo(
    () =>
      new Map(
        built.rows.flatMap((row): [number, GridSceneRow | GridQuestRow][] =>
          row.kind === "part" ? [] : [[row.index, row]],
        ),
      ),
    [built],
  );
  const activeRow = rows.find(({ id }) => id === active.rowId) ?? null;
  const activeColumn = columns.find(({ id }) => id === active.columnId) ?? null;

  const { part, parts, pov } = WORK_FORMAT_RULES[grid.work.format];
  // A work of another format can still have marks from when it was a novel.
  const hasPov =
    pov ||
    built.rows.some(
      (row) =>
        row.kind !== "part" &&
        [...row.marks.values()].some(({ kind }) => kind === "pov"),
    );
  const hasQuests = built.rows.some(({ kind }) => kind === "quest");
  const rowNoun = hasQuests
    ? { one: "row", many: "rows" }
    : { one: "scene", many: "scenes" };

  const toggle = (place: GridPlace) => {
    const row = rows.find(({ id }) => id === place.rowId);
    const column = columns.find(({ id }) => id === place.columnId);
    if (readOnly || row?.kind !== "scene" || !column) return;
    const mark = row.marks.get(column.id);
    // A plot point stays linked, so its plotline can only be added.
    const add = mark === undefined || mark.kind === "point";
    editor.change({ axis, sceneId: row.id, column, add });
    // Its column stays when the last scene with it is gone.
    if (
      !add &&
      axis !== "plotlines" &&
      !extra.some((e) => e.id === column.id)
    ) {
      addColumn(column);
    }
  };
  const addColumn = ({ id, name, slug, type, itemTypeSlug }: GridRecord) =>
    setChoices((current) => ({
      ...current,
      extra: {
        ...current.extra,
        [axis]: [
          ...current.extra[axis],
          { id, name, slug, type, itemTypeSlug },
        ],
      },
    }));
  const collapse = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    choose({ collapsed: next });
  };
  const hrefOfRow = (row: GridSceneRow | GridQuestRow) =>
    row.kind === "scene"
      ? `${workHref}/scenes/${row.id}`
      : questHref(projectSlug, row.slug);
  const hrefOfColumn = ({ slug, type, itemTypeSlug }: GridColumn) =>
    axis === "plotlines"
      ? `/projects/${projectSlug}/storyboard/plotlines/${slug}`
      : appHrefForEntity(projectSlug, {
          type: axis === "places" ? "LOCATION" : (type ?? "CHARACTER"),
          slug,
          itemTypeSlug: itemTypeSlug ?? null,
        });
  const open = (place: GridPlace) => {
    const row = rows.find(({ id }) => id === place.rowId);
    const column = columns.find(({ id }) => id === place.columnId);
    if (row?.kind === "part") collapse(row.id);
    else if (row) router.push(hrefOfRow(row));
    else if (column) router.push(hrefOfColumn(column));
  };
  /** Shows a row that a filter or a collapsed chapter can hide. */
  const goTo = (index: number) => {
    const row = rowsByIndex.get(index);
    if (!row) return;
    const next = new Set(collapsed);
    next.delete(row.partId);
    choose({
      collapsed: next,
      partId: partId === row.partId ? partId : null,
      status:
        row.kind === "scene" && row.draftStatus === status ? status : null,
      active: { rowId: row.id, columnId: active.columnId },
    });
  };

  const { undo, redo } = editor;
  useEffect(() => {
    if (readOnly) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      const key = event.key.toLowerCase();
      if (key === "z") (event.shiftKey ? redo : undo)();
      else if (key === "y") redo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [readOnly, undo, redo]);

  const details = (
    <StoryGridDetails
      axis={axis}
      row={activeRow}
      column={activeColumn}
      rowsByIndex={rowsByIndex}
      rowNoun={rowNoun}
      hrefOfRow={hrefOfRow}
      hrefOfColumn={hrefOfColumn}
      readOnly={readOnly}
      onToggle={() => toggle(active)}
      onGoTo={goTo}
    />
  );
  const parted = built.rows.filter((row) => row.kind === "part");
  const axisNoun = AXES.find(
    ({ value }) => value === axis,
  )!.label.toLowerCase();
  const showLabels: Record<ColumnFilter, string> = {
    all: `All ${axisNoun}`,
    "absent-5": `Absent for 5 ${rowNoun.many} or more`,
    "absent-10": `Absent for 10 ${rowNoun.many} or more`,
    "absent-20": `Absent for 20 ${rowNoun.many} or more`,
    once: "Appear once",
    never: "Never appear",
  };
  const filterCount = [
    find.trim() !== "",
    show !== "all",
    partId !== null,
    status !== null,
  ].filter(Boolean).length;

  return (
    <>
      <header>
        <Link
          href={workHref}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-3.5" />
          Back to the outline
        </Link>
        <p className="eyebrow mt-4 flex items-center gap-2.5 text-muted-foreground">
          <SignalDot />
          Story grid
        </p>
        <h1 className="mt-2 text-[clamp(1.6rem,2.6vw,2.2rem)] leading-[1.1] tracking-[-0.035em] break-words">
          {grid.work.title}
        </h1>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label="Compare scenes with"
          variant="outline"
          value={[axis]}
          onValueChange={([next]) => {
            if (!next) return;
            choose({
              axis: next as GridAxis,
              find: "",
              show: "all",
              active: { rowId: active.rowId, columnId: null },
            });
          }}
        >
          {AXES.map(({ value, label }) => (
            <ToggleGroupItem key={value} value={value}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button
          variant="outline"
          className="sm:hidden"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <SlidersHorizontal />
          Filters{filterCount > 0 && ` (${filterCount})`}
        </Button>
        {!readOnly && (
          <div className="flex items-center sm:ml-auto">
            <UndoButtons editor={{ ...editor, failed: [] }} />
          </div>
        )}
      </div>

      <div
        className={cn(
          "grid-cols-2 gap-2 sm:flex sm:flex-wrap",
          filtersOpen ? "grid" : "hidden",
        )}
      >
        <Input
          type="search"
          aria-label={`Find ${axisNoun}`}
          placeholder={`Find ${axisNoun}`}
          value={find}
          onChange={(event) => choose({ find: event.target.value })}
          className="col-span-2 sm:w-48"
        />
        <Choice
          label={`Which ${axisNoun}`}
          names={showLabels}
          value={show}
          onChange={(next) => choose({ show: next })}
        />
        <Choice
          label="Order of columns"
          names={SORTS}
          value={sort}
          onChange={(next) => choose({ sort: next })}
        />
        <Choice
          label={part}
          names={{
            [ANY]: `All ${parts.toLowerCase()}`,
            ...Object.fromEntries(parted.map(({ id, title }) => [id, title])),
          }}
          value={partId ?? ANY}
          onChange={(next) => choose({ partId: next === ANY ? null : next })}
        />
        <Choice
          label="Draft status"
          names={STATUS_NAMES}
          value={status ?? ANY}
          onChange={(next) => choose({ status: next === ANY ? null : next })}
        />
        {!readOnly && axis !== "plotlines" && (
          <AddColumn
            axis={axis}
            records={records}
            shown={built.columns}
            onAdd={(record) => {
              addColumn(record);
              choose({
                find: "",
                show: "all",
                active: { rowId: active.rowId, columnId: record.id },
              });
            }}
          />
        )}
      </div>

      {editor.problem && (
        <p role="alert" className="text-sm text-destructive">
          {editor.problem}
        </p>
      )}

      {built.total === 0 ? (
        <Nothing>This work has no scenes yet.</Nothing>
      ) : built.columns.length === 0 ? (
        <Nothing>
          {axis === "plotlines"
            ? "This world has no plotlines yet."
            : `No scene has ${axisNoun} yet.${readOnly ? "" : " Add one as a column to start."}`}
        </Nothing>
      ) : (
        <>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-2">
              <StoryGridTable
                label={`${grid.work.title}: scenes and ${axisNoun}`}
                axis={axis}
                rows={rows}
                columns={columns}
                collapsed={collapsed}
                active={active}
                onActive={(place) => choose({ active: place })}
                onShow={mobile ? () => setDetailsOpen(true) : undefined}
                onToggle={toggle}
                onOpen={open}
                onCollapse={collapse}
              />
              <p role="status" className="text-sm empty:hidden">
                {columns.length === 0
                  ? `No ${axisNoun} match these filters.`
                  : rows.length === 0
                    ? "No scenes match these filters."
                    : ""}
              </p>
            </div>
            {mobile ? (
              <Sheet open={detailsOpen} onOpenChange={setDetailsOpen}>
                <SheetContent side="right" className="overflow-y-auto p-5">
                  <SheetTitle className="eyebrow text-muted-foreground">
                    Details
                  </SheetTitle>
                  {details}
                </SheetContent>
              </Sheet>
            ) : (
              <div className="self-start rounded-xl border bg-card p-4">
                {details}
              </div>
            )}
          </div>
          <Legend
            axis={axis}
            hasPov={hasPov}
            hasQuests={hasQuests}
            rowNoun={rowNoun.many}
            partNoun={partNouns(grid.work.format).one}
            readOnly={readOnly}
          />
        </>
      )}
    </>
  );
}

function Nothing({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed px-4 py-16 text-center text-muted-foreground">
      {children}
    </p>
  );
}

function Choice<Value extends string>({
  label,
  names,
  value,
  onChange,
}: {
  label: string;
  names: Record<Value, string>;
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <Select
      items={names}
      value={value}
      onValueChange={(next) => next && onChange(next as Value)}
    >
      <SelectTrigger aria-label={label} className="w-full min-w-0 sm:w-auto">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(names) as Value[]).map((key) => (
          <SelectItem key={key} value={key}>
            {names[key]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Adds a column for a character or place that no scene has yet. */
function AddColumn({
  axis,
  records,
  shown,
  onAdd,
}: {
  axis: "characters" | "places";
  records: ReadonlyMap<string, GridRecord>;
  shown: readonly GridColumn[];
  onAdd: (record: GridRecord) => void;
}) {
  const types = axis === "places" ? ["LOCATION"] : ["CHARACTER", "ITEM"];
  const known = new Set(shown.map(({ id }) => id));
  const others = [...records.values()]
    .filter(({ id, type }) => type && types.includes(type) && !known.has(id))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (others.length === 0) return null;
  const label = axis === "places" ? "Add a place" : "Add a character";
  return (
    <Combobox
      options={others.map(({ id, name }) => ({ value: id, label: name }))}
      value=""
      onValueChange={(id) => {
        const record = records.get(id);
        if (record) onAdd(record);
      }}
      placeholder={label}
      className="col-span-2 w-full sm:w-48"
    />
  );
}

function Legend({
  axis,
  hasPov,
  hasQuests,
  rowNoun,
  partNoun,
  readOnly,
}: {
  axis: GridAxis;
  hasPov: boolean;
  hasQuests: boolean;
  rowNoun: string;
  partNoun: string;
  readOnly: boolean;
}) {
  const kinds: GridMark["kind"][] =
    axis === "characters"
      ? [
          ...(hasPov ? (["pov"] as const) : []),
          "in",
          ...(hasQuests ? (["gives"] as const) : []),
        ]
      : axis === "plotlines"
        ? ["main", "in", "point"]
        : ["main", "in"];
  return (
    <div className="space-y-2 text-[13px] text-muted-foreground">
      <ul
        aria-label="What the marks mean"
        className="flex flex-wrap items-center gap-x-5 gap-y-2"
      >
        {kinds.map((kind) => (
          <li key={kind} className="flex items-center gap-2">
            <MarkSign mark={{ kind, notes: [] }} />
            {MARK_LABEL[axis][kind]}
          </li>
        ))}
        {axis !== "places" && (
          <li className="flex items-center gap-2">
            <MarkSign mark={{ kind: "in", notes: [""] }} />
            {axis === "characters" ? "Has a role there" : "Has a plot point"}
          </li>
        )}
        <li className="flex items-center gap-2">
          <span
            aria-hidden
            className="h-4 border-l-2 border-dashed border-signal"
          />
          Absent for {LONG_ABSENCE} {rowNoun} or more
        </li>
      </ul>
      <p className="max-sm:hidden">
        Arrow keys move the selection.{" "}
        {!readOnly &&
          "Space, or a click on the selected cell, adds or removes. "}
        Enter opens the scene, or opens and closes a {partNoun}.
      </p>
    </div>
  );
}
