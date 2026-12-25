import type {
  SceneDraftStatus,
  StoryGrid,
  StoryGridCharacter,
  StoryGridPlace,
  StoryGridQuest,
  StoryGridScene,
  UpdateSceneRequest,
} from "@loreum/types";

/* A work's scenes against its characters, plotlines, or places. */

export type GridAxis = "characters" | "plotlines" | "places";

/** A record that can be a column. */
export type GridRecord = StoryGridPlace &
  Partial<Pick<StoryGridCharacter, "type" | "itemTypeSlug">>;

export interface GridMark {
  /**
   * `point`: only a plot point of the plotline links to the scene, which
   * doesn't list the plotline itself.
   */
  kind: "pov" | "main" | "in" | "gives" | "point";
  /** A character's role, or the plot points that link to the scene. */
  notes: string[];
}

export type GridMarks = ReadonlyMap<string, GridMark>;

interface CountedRow {
  id: string;
  partId: string;
  title: string;
  /** Its place among the work's rows, from 0, whatever is filtered. */
  index: number;
  marks: GridMarks;
}
export interface GridSceneRow extends CountedRow {
  kind: "scene";
  /** Its number among the work's scenes, from 1. */
  number: number;
  draftStatus: SceneDraftStatus;
}
export interface GridQuestRow extends CountedRow {
  kind: "quest";
  slug: string;
}
export interface GridPartRow {
  kind: "part";
  id: string;
  title: string;
  number: number;
  /** How many rows it has. */
  size: number;
  /** How many of its rows have each column. */
  counts: ReadonlyMap<string, number>;
}
export type GridRow = GridPartRow | GridSceneRow | GridQuestRow;

/** A run of rows, by index, first and last included. */
export interface RowRun {
  from: number;
  to: number;
}

export interface GridColumn extends GridRecord {
  count: number;
  first: number | null;
  last: number | null;
  /** Rows without it after its first appearance, in order. */
  absences: RowRun[];
  longest: RowRun | null;
}

export const runLength = (run: RowRun | null) =>
  run ? run.to - run.from + 1 : 0;

/** A row shows as absent within a run at least this long. */
export const LONG_ABSENCE = 10;

export function buildStoryGrid(
  grid: StoryGrid,
  axis: GridAxis,
  /**
   * Records to show as columns although no row has them. Of one that a row
   * has, the grid's own version counts, as it may have been renamed since.
   */
  extra: readonly GridRecord[] = [],
): { rows: GridRow[]; columns: GridColumn[]; total: number } {
  const rows: GridRow[] = [];
  const appearances = new Map<string, number[]>();
  let index = 0;
  let sceneNumber = 0;
  for (const part of grid.parts) {
    const counts = new Map<string, number>();
    const inPart: (GridSceneRow | GridQuestRow)[] = [
      ...part.scenes.map((scene) => ({
        kind: "scene" as const,
        id: scene.id,
        partId: part.id,
        title: scene.title ?? "Untitled scene",
        index: index++,
        number: ++sceneNumber,
        draftStatus: scene.draftStatus,
        marks: sceneMarks(scene, axis),
      })),
      ...(axis === "plotlines"
        ? []
        : part.quests.map((quest) => ({
            kind: "quest" as const,
            id: quest.id,
            slug: quest.slug,
            partId: part.id,
            title: quest.name,
            index: index++,
            marks: questMarks(quest, axis),
          }))),
    ];
    for (const row of inPart) {
      for (const id of row.marks.keys()) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
        const at = appearances.get(id);
        if (at) at.push(row.index);
        else appearances.set(id, [row.index]);
      }
    }
    rows.push(
      {
        kind: "part",
        id: part.id,
        title: part.title,
        number: part.sequenceNumber,
        size: inPart.length,
        counts,
      },
      ...inPart,
    );
  }
  const records = new Map<string, GridRecord>(
    [...extra, ...grid[axis]].map((record) => [record.id, record]),
  );
  const columns = [...records.values()].map((record) =>
    columnOf(record, appearances.get(record.id) ?? [], index),
  );
  return { rows, columns, total: index };
}

function columnOf(
  record: GridRecord,
  at: readonly number[],
  total: number,
): GridColumn {
  const absences = at.flatMap((index, i): RowRun[] => {
    const next = at[i + 1] ?? total;
    return next - index > 1 ? [{ from: index + 1, to: next - 1 }] : [];
  });
  return {
    ...record,
    count: at.length,
    first: at[0] ?? null,
    last: at.at(-1) ?? null,
    absences,
    longest: absences.reduce<RowRun | null>(
      (longest, run) => (runLength(run) > runLength(longest) ? run : longest),
      null,
    ),
  };
}

function sceneMarks(scene: StoryGridScene, axis: GridAxis): GridMarks {
  if (axis === "characters") {
    return new Map(
      scene.characters.map(({ id, isPov, role }) => [
        id,
        { kind: isPov ? "pov" : "in", notes: role ? [role] : [] },
      ]),
    );
  }
  const marks = new Map<string, GridMark>(
    scene[axis].map((id, i) => [
      id,
      { kind: i === 0 ? "main" : "in", notes: [] },
    ]),
  );
  if (axis === "plotlines") {
    for (const { plotlineId, title } of scene.plotPoints) {
      const mark = marks.get(plotlineId);
      if (mark) mark.notes.push(title);
      else marks.set(plotlineId, { kind: "point", notes: [title] });
    }
  }
  return marks;
}

const questMarks = (
  quest: StoryGridQuest,
  axis: "characters" | "places",
): GridMarks =>
  new Map(
    quest[axis].map((id) => [
      id,
      { kind: id === quest.giverId ? "gives" : "in", notes: [] },
    ]),
  );

// ── What shows ────────────────────────────────────────────────────────────

export type ColumnFilter =
  "all" | "absent-5" | "absent-10" | "absent-20" | "once" | "never";
export type ColumnSort = "first" | "name" | "count" | "absence";

const matchesFilter: Record<ColumnFilter, (column: GridColumn) => boolean> = {
  all: () => true,
  "absent-5": ({ longest }) => runLength(longest) >= 5,
  "absent-10": ({ longest }) => runLength(longest) >= 10,
  "absent-20": ({ longest }) => runLength(longest) >= 20,
  once: ({ count }) => count === 1,
  never: ({ count }) => count === 0,
};

const byName = (a: GridColumn, b: GridColumn) => a.name.localeCompare(b.name);
/** Columns without an appearance go last. */
const byFirst = (a: GridColumn, b: GridColumn) =>
  a.first === b.first ? 0 : (a.first ?? Infinity) - (b.first ?? Infinity);
const sorts: Record<ColumnSort, (a: GridColumn, b: GridColumn) => number> = {
  // Of those that first appear together, the ones that matter more go first.
  first: (a, b) => byFirst(a, b) || b.count - a.count || byName(a, b),
  name: byName,
  count: (a, b) => b.count - a.count || byName(a, b),
  absence: (a, b) =>
    runLength(b.longest) - runLength(a.longest) ||
    byFirst(a, b) ||
    byName(a, b),
};

const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function shownColumns(
  columns: readonly GridColumn[],
  { find, show, sort }: { find: string; show: ColumnFilter; sort: ColumnSort },
): GridColumn[] {
  const wanted = plain(find.trim());
  return columns
    .filter(
      (column) =>
        matchesFilter[show](column) && plain(column.name).includes(wanted),
    )
    .sort(sorts[sort]);
}

export function shownRows(
  rows: readonly GridRow[],
  {
    partId,
    status,
    collapsed,
  }: {
    partId: string | null;
    status: SceneDraftStatus | null;
    collapsed: ReadonlySet<string>;
  },
): GridRow[] {
  const matching = rows.filter(
    (row) =>
      (!partId || (row.kind === "part" ? row.id : row.partId) === partId) &&
      (!status ||
        row.kind === "part" ||
        (row.kind === "scene" && row.draftStatus === status)),
  );
  const withRows = new Set(
    matching.flatMap((row) => (row.kind === "part" ? [] : row.partId)),
  );
  return matching.filter((row) =>
    row.kind === "part"
      ? !status || withRows.has(row.id)
      : !collapsed.has(row.partId),
  );
}

// ── Changes ───────────────────────────────────────────────────────────────

/** Adds a record to a scene, or removes it. */
export interface GridChange {
  axis: GridAxis;
  sceneId: string;
  column: GridRecord;
  add: boolean;
}

const CHANGE_FIELDS = {
  characters: { add: "addCharacterSlugs", remove: "removeCharacterSlugs" },
  plotlines: { add: "addPlotlineSlugs", remove: "removePlotlineSlugs" },
  places: { add: "addLocationSlugs", remove: "removeLocationSlugs" },
} as const satisfies Record<
  GridAxis,
  Record<"add" | "remove", keyof UpdateSceneRequest>
>;

export const changeBody = ({
  axis,
  column,
  add,
}: GridChange): UpdateSceneRequest => ({
  [CHANGE_FIELDS[axis][add ? "add" : "remove"]]: [column.slug],
});

/** The grid once a change is saved. */
export function withChange(grid: StoryGrid, change: GridChange): StoryGrid {
  const { axis, sceneId, column, add } = change;
  const { id, name, slug, type = "CHARACTER", itemTypeSlug = null } = column;
  const record = { id, name, slug };
  const known = grid[axis].some((other) => other.id === id);
  return {
    ...grid,
    ...(add &&
      !known && {
        [axis]: [
          ...grid[axis],
          axis === "characters" ? { ...record, type, itemTypeSlug } : record,
        ],
      }),
    parts: grid.parts.map((part) =>
      part.scenes.some(({ id }) => id === sceneId)
        ? {
            ...part,
            scenes: part.scenes.map((scene) =>
              scene.id === sceneId ? changedScene(scene, change) : scene,
            ),
          }
        : part,
    ),
  };
}

function changedScene(
  scene: StoryGridScene,
  { axis, column, add }: GridChange,
): StoryGridScene {
  if (axis === "characters") {
    const others = scene.characters.filter(({ id }) => id !== column.id);
    if (add && others.length < scene.characters.length) return scene;
    return {
      ...scene,
      characters: add
        ? [...others, { id: column.id, isPov: false, role: null }]
        : others,
    };
  }
  const others = scene[axis].filter((id) => id !== column.id);
  if (add && others.length < scene[axis].length) return scene;
  return { ...scene, [axis]: add ? [...others, column.id] : others };
}
