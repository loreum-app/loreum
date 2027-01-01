"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Plus, TriangleAlert, X } from "lucide-react";
import {
  TREE_LIMITS,
  type AddTreeLevelRequest,
  type ArrangeTreeRequest,
  type CreateEntityRequest,
  type CreateLinkedEntityRequest,
  type CreateRelationshipRequest,
  type Entity,
  type EntityListItem,
  type Relationship,
  type TreeDirection,
  type TreeDirectionRequest,
  type TreeLayout,
  type TreeLevel,
  type TreePlace,
  type TreeView,
  type UpdateTreeLevelRequest,
} from "@loreum/types";
import {
  levelLinesProblem,
  levelLineText,
  meaningText,
  requirementAt,
  requirementText,
} from "@loreum/references";
import { Button } from "@loreum/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { CreateEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { CreateRelationshipDialog } from "@/components/dialogs/create-relationship-dialog";
import { EditRelationshipDialog } from "@/components/edit-relationship-dialog";
import { LoadFailure } from "@/components/load-failure";
import type {
  MovedCard,
  NewCard,
  NewLine,
  PictureChoice,
} from "@/components/relationships/chart/chart-canvas";
import {
  RecordIconDialog,
  RecordImageDialog,
} from "@/components/relationships/picture-dialogs";
import { LevelLineDialog } from "@/components/relationships/level-line-dialog";
import { ChartList } from "@/components/relationships/chart-list";
import { useIsMobile } from "@/hooks/use-mobile";
import { api, apiWithHistoryEntry } from "@/lib/api";
import {
  useBreadcrumbLabel,
  useBreadcrumbParent,
} from "@/lib/breadcrumb-labels";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useWorldReadOnly } from "@/lib/project-context";
import { undoHistoryEntry } from "@/lib/history";
import { useLivePage } from "@/lib/live/live-page";
import { failureMessage } from "@/lib/quests/api";
import {
  chartHref,
  linkChoices,
  needCircles,
  relationshipChart,
  savedPlace,
  TREE_DIRECTION_LABELS,
  treeName,
  turned,
  usualDirection,
  type Places,
  type RelationshipChart,
} from "@/lib/relationship-chart";
import { MEANING_LABELS } from "@/lib/relationship-meaning";
import {
  nextPlaceForLine,
  placeForLine,
  requirementNews,
} from "@/lib/tree-levels";
import { fitsLimits, shownPlaces, tidyTree } from "@/lib/tree-tidy";
import { singularTypeName } from "@/lib/type-noun";
import { undoFailureText } from "@/lib/undo-failure";
import { useRouteParams } from "@/lib/use-route-params";

const ChartCanvas = dynamic(
  () => import("@/components/relationships/chart/chart-canvas"),
  {
    ssr: false,
    loading: () => (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    ),
  },
);

/** The select's value for "no choice". Slugs and ids are never empty. */
const ALL = "";

interface World {
  entities: EntityListItem[];
  relationships: Relationship[];
}

/** A tree's layout as the server has it, and which tree it is of. */
interface Tree {
  view: TreeView;
  layout: TreeLayout;
}

const sameView = (a: TreeView, b: TreeView) =>
  a.type === b.type &&
  a.link?.field === b.link?.field &&
  a.link?.entityId === b.link?.entityId;

/** The address of a tree's layout, or of a part of it such as "/places". */
function treePath(
  projectSlug: string,
  { type, link }: TreeView,
  part = "",
  more: Record<string, string> = {},
): string {
  const params = new URLSearchParams({
    ...(type !== null && { type }),
    ...(link && { linkField: link.field, linkEntityId: link.entityId }),
    ...more,
  });
  const query = params.size > 0 ? `?${params}` : "";
  return `/projects/${projectSlug}/relationships/tree${part}${query}`;
}

const NO_PLACES: TreePlace[] = [];
const NO_LEVELS: TreeLevel[] = [];
const NO_REQUIREMENTS: TreeLayout["requirements"] = [];

const placesToSave = (arrangement: Places): TreePlace[] =>
  Array.from(arrangement, ([entityId, at]) =>
    savedPlace({ entityId, ...at }, "down"),
  );

/** The new places of the cards that differ. */
const movedCards = (before: Places, after: Places): TreePlace[] =>
  placesToSave(after).filter(({ entityId, forward, side }) => {
    const { x, y } = before.get(entityId)!;
    return x !== side || y !== forward;
  });

/** How long the notice about a moved card stays. */
const MOVE_NOTICE_MS = 6000;

/** The outcome of the last change, shown over the tree. */
type Notice =
  | {
      kind: "done";
      text: string;
      historyEntryId: string | null;
      /** Goes away by itself. */
      brief?: boolean;
    }
  | { kind: "failed"; text: string };

/** A level line inside a sentence: "level 10", or "Bronze Age". */
const lineName = (line: Pick<TreeLevel, "level" | "name">) =>
  line.name ?? levelLineText(line).toLowerCase();

/** The id of a new line until it is saved. Until then, it can't be changed. */
const unsavedId = () => `unsaved:${crypto.randomUUID()}`;
const isUnsaved = (line: TreeLevel) => line.id.startsWith("unsaved:");

/** A change to a tree, worked out from one state of its layout. */
type LayoutChange =
  | {
      /** The layout after it, shown until the server has answered. */
      next: TreeLayout;
      path: string;
      options: RequestInit;
      /** The notice, unless the change also changes what a record needs. */
      done: string;
      brief?: boolean;
    }
  /** There is nothing to save, and perhaps something to say. */
  | { next: null; notice: Notice | null };

const refused = (text: string): LayoutChange => ({
  next: null,
  notice: { kind: "failed", text },
});

/** Where a layout's cards are, as the tree reads from top to bottom. */
const arrangementOf = (chart: RelationshipChart, from: TreeLayout): Places =>
  shownPlaces(
    chart,
    from.places,
    from.levels.map(({ forward }) => forward),
  );

/** Where cards are shown, for the ones that have no stored place yet. */
const allPlaces = (
  arrangement: Places,
  except: readonly TreePlace[] = [],
): TreePlace[] => {
  const left = new Set(except.map(({ entityId }) => entityId));
  return placesToSave(arrangement)
    .filter(({ entityId }) => !left.has(entityId))
    .slice(0, TREE_LIMITS.cards);
};

/**
 * All stored places after a change. The server also keeps those of records
 * that left the tree.
 */
const withPlaces = (
  { places }: TreeLayout,
  others: readonly TreePlace[],
  moved: readonly TreePlace[] = [],
): TreePlace[] => [
  ...new Map(
    [...others, ...places, ...moved].map((place) => [place.entityId, place]),
  ).values(),
];

const inOrder = (lines: TreeLevel[]) =>
  [...lines].sort((a, b) => a.forward - b.forward);

const listOfNames = new Intl.ListFormat("en", {
  style: "long",
  type: "conjunction",
});

/**
 * What needs what, and what is strong against what: a skill tree or a tech
 * tree, drawn from the relationships that have a meaning.
 */
export default function RelationshipChartPage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const router = useRouter();
  const search = useSearchParams();
  const readOnly = useWorldReadOnly();
  const mobile = useIsMobile();
  const { types, error: typesError, reload: reloadTypes } = useCustomTypes();
  const [world, setWorld] = useState<World | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<"flowchart" | "list">("flowchart");
  const [editing, setEditing] = useState<Relationship | null>(null);
  const [adding, setAdding] = useState<"record" | "line" | null>(null);
  /** The card a new record was drawn from, while its dialog is open. */
  const [addingTo, setAddingTo] = useState<NewCard | null>(null);
  /** A level line that is changed, or where a new one goes. */
  const [lining, setLining] = useState<TreeLevel | { wanted: number } | null>(
    null,
  );
  const [picturing, setPicturing] = useState<PictureChoice | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [tree, setTree] = useState<Tree | null>(null);

  const readWorld = useCallback(async (): Promise<World> => {
    const [entities, relationships] = await Promise.all([
      api<EntityListItem[]>(`/projects/${slug}/entities`),
      api<Relationship[]>(`/projects/${slug}/relationships?meaning=any`),
    ]);
    return { entities, relationships };
  }, [slug]);
  /**
   * The layout as the server had it last. The next change is worked out from
   * it. Null when something else may have changed it since, or before it is
   * loaded.
   */
  const savedTree = useRef<Tree | null>(null);
  const showSaved = useCallback((saved: Tree) => {
    savedTree.current = saved;
    setTree(saved);
  }, []);
  const reload = useCallback(() => {
    savedTree.current = null;
    setAttempt((n) => n + 1);
  }, []);
  useEffect(() => {
    let stale = false;
    readWorld().then(
      (loaded) => {
        if (stale) return;
        setWorld(loaded);
        setLoadError(null);
      },
      (error: unknown) => {
        if (!stale) setLoadError(failureMessage(error, "load the tree"));
      },
    );
    return () => {
      stale = true;
    };
  }, [readWorld, attempt]);

  // The address keeps the choice, so a tree can be opened and shared by link.
  const type = types?.find((t) => t.slug === search.get("type")) ?? null;
  const name = treeName(type);
  useBreadcrumbLabel(name);
  const typePath = type && `/projects/${slug}/entities/${type.slug}`;
  useBreadcrumbParent(typePath);
  const links = useMemo(
    () => (type && world ? linkChoices(type, world.entities) : []),
    [type, world],
  );
  const link =
    links.find((l) => `${l.field}:${l.entityId}` === search.get("link")) ??
    null;
  const chart = useMemo(
    () =>
      world &&
      relationshipChart(world.entities, world.relationships, {
        type: type?.slug ?? null,
        link,
      }),
    [world, type, link],
  );

  const viewType = type?.slug ?? null;
  const [linkField, linkEntityId] = [link?.field, link?.entityId];
  const treeView = useMemo(
    (): TreeView => ({
      type: viewType,
      link:
        linkField && linkEntityId
          ? { field: linkField, entityId: linkEntityId }
          : null,
    }),
    [viewType, linkField, linkEntityId],
  );
  const readTree = useCallback(
    async (): Promise<Tree> => ({
      view: treeView,
      layout: await api<TreeLayout>(treePath(slug, treeView)),
    }),
    [slug, treeView],
  );
  /** The last change that affects the layout; the next one waits for it. */
  const saving = useRef<Promise<void>>(Promise.resolve());
  // Which tree the address names is known once its type and link are.
  const viewKnown = world !== null && types !== null;
  useEffect(() => {
    if (!viewKnown) return;
    let stale = false;
    const saved = saving.current;
    saved.then(readTree).then(
      (loaded) => {
        // A change made since then brings the layout along when it is saved.
        if (stale || saving.current !== saved) return;
        showSaved(loaded);
        setTreeError(null);
      },
      (error: unknown) => {
        if (!stale) setTreeError(failureMessage(error, "load the tree"));
      },
    );
    return () => {
      stale = true;
    };
  }, [viewKnown, readTree, showSaved, attempt]);
  const shownTree = tree && sameView(tree.view, treeView) ? tree : null;
  const shown = useMemo(
    () => world && shownTree && { world, tree: shownTree },
    [world, shownTree],
  );
  const latestView = useRef(treeView);
  useEffect(() => {
    latestView.current = treeView;
  }, [treeView]);
  /** The last change when the page began to load what someone else changed. */
  const savingAtLoad = useRef<Promise<void> | null>(null);
  useLivePage({
    page: { kind: "Relationships" },
    shown,
    load: async () => {
      const before = saving.current;
      await before;
      savingAtLoad.current = before;
      const [nextWorld, nextTree] = await Promise.all([
        readWorld(),
        readTree(),
      ]);
      return { world: nextWorld, tree: nextTree };
    },
    show: (next) => {
      setWorld(next.world);
      // Someone can have opened another tree meanwhile, which loads itself.
      if (!sameView(next.tree.view, latestView.current)) return;
      // What was read before a change of this page may lack it.
      if (saving.current === savingAtLoad.current) showSaved(next.tree);
      else reload();
    },
  });
  const layout = shownTree?.layout;
  const direction = layout?.direction ?? usualDirection(type);
  const stored = layout?.places ?? NO_PLACES;
  const levels = layout?.levels ?? NO_LEVELS;
  const requirements = layout?.requirements ?? NO_REQUIREMENTS;
  /** Where the cards are, as the tree reads from top to bottom. */
  const arrangement = useMemo(
    () =>
      chart &&
      shownPlaces(
        chart,
        stored,
        levels.map(({ forward }) => forward),
      ),
    [chart, stored, levels],
  );
  const places = useMemo(
    () => arrangement && turned(arrangement, direction),
    [arrangement, direction],
  );
  // A tree that nobody arranged is tidy, and one request can't place more
  // cards than the limit. Whether an arranged tree is tidy is only worked out
  // when someone asks for it, because that takes a while in a large tree.
  const canTidy = useMemo(
    () =>
      arrangement !== null &&
      stored.length > 0 &&
      Math.max(stored.length, arrangement.size) <= TREE_LIMITS.cards &&
      fitsLimits({
        places: arrangement,
        lines: levels.map(({ forward }) => forward),
      }),
    [arrangement, stored, levels],
  );

  /** What each record needs, such as "level 10". */
  const requirementOf = useMemo(
    () =>
      new Map(
        requirements.map((each) => [each.entityId, requirementText(each)!]),
      ),
    [requirements],
  );
  /** The same, of the cards that need more than the lines they are past ask. */
  const needsMore = useMemo(
    () =>
      new Map(
        [...requirementOf].filter(([id, text]) => {
          const at = arrangement?.get(id);
          return at && requirementText(requirementAt(at.y, levels)) !== text;
        }),
      ),
    [requirementOf, arrangement, levels],
  );

  const circles = useMemo(
    () =>
      world && chart
        ? needCircles(world.entities, world.relationships, chart)
        : [],
    [world, chart],
  );

  useEffect(() => {
    if (notice?.kind !== "done" || !notice.brief) return;
    const timer = setTimeout(() => setNotice(null), MOVE_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  if (loadError !== null && !world) {
    return <LoadFailure message={loadError} onRetry={reload} />;
  }
  if (types === null && typesError !== null) {
    return <LoadFailure message={typesError} onRetry={reloadTypes} />;
  }
  if (!chart || !arrangement || !places || types === null) {
    return (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    );
  }

  const chooseType = (typeSlug: string) =>
    router.replace(chartHref(slug, typeSlug || undefined), { scroll: false });
  const chooseLink = (value: string) =>
    router.replace(chartHref(slug, type!.slug, value), { scroll: false });

  /**
   * Runs a change after the ones before it, so that it starts from what they
   * saved. `isLast` tells whether another one waits.
   */
  const inTurn = <T,>(
    change: (isLast: () => boolean) => Promise<T>,
  ): Promise<T> => {
    const result = saving.current.then(() =>
      change(() => saving.current === turn),
    );
    const turn: Promise<void> = result.then(
      () => undefined,
      () => undefined,
    );
    saving.current = turn;
    return result;
  };

  /**
   * Shows how a change went. What failed since the last click stays visible,
   * also when a change after it is saved.
   */
  const report = (outcome: Notice) =>
    setNotice((shown) => {
      if (shown?.kind !== "failed") return outcome;
      if (outcome.kind === "done" || shown.text.includes(outcome.text)) {
        return shown;
      }
      return { kind: "failed", text: `${shown.text} ${outcome.text}` };
    });

  /** The shown tree's layout as the server has it. For use in a turn. */
  const savedLayout = async (): Promise<TreeLayout> => {
    const saved = savedTree.current;
    if (saved && sameView(saved.view, treeView)) return saved.layout;
    return (await readTree()).layout;
  };

  const addLine = ({ meaning, source, target }: NewLine) => {
    const text = meaningText(meaning, source.entity.name, target.entity.name);
    const body: CreateRelationshipRequest = {
      sourceEntitySlug: source.entity.slug,
      targetEntitySlug: target.entity.slug,
      meaning,
      ...MEANING_LABELS[meaning],
    };
    setNotice(null);
    void inTurn(async () => {
      try {
        const { historyEntryId } = await apiWithHistoryEntry<Relationship>(
          `/projects/${slug}/relationships`,
          { method: "POST", body: JSON.stringify(body) },
        );
        report({ kind: "done", text: `${text}.`, historyEntryId });
      } catch (error) {
        report({
          kind: "failed",
          text: failureMessage(error, "save the relationship"),
        });
      }
      // Also after a failure: an earlier change may have failed too, and its
      // reload gives way to this one.
      reload();
    });
  };

  /**
   * Shows a change to the layout at once, and saves it after the ones before
   * it. `plan` works it out from what the page shows, and again from what the
   * earlier changes saved. It has to take everything it needs of the layout
   * from its argument.
   */
  const changeLayout = (
    plan: (from: TreeLayout) => LayoutChange,
    action: string,
  ) => {
    const now = plan(layout!);
    if (!now.next) {
      if (now.notice) setNotice(now.notice);
      return;
    }
    setNotice(null);
    setTree({ view: treeView, layout: now.next });
    void inTurn(async (isLast) => {
      const show = (saved: TreeLayout) => {
        const tree = { view: treeView, layout: saved };
        savedTree.current = tree;
        if (!isLast()) return;
        setTree((shown) =>
          shown && sameView(shown.view, treeView) ? tree : shown,
        );
      };
      try {
        const from = await savedLayout();
        const change = plan(from);
        if (!change.next) {
          show(from);
          if (isLast() && change.notice) report(change.notice);
          return;
        }
        const { data, historyEntryId } = await apiWithHistoryEntry<TreeLayout>(
          change.path,
          change.options,
        );
        show(data);
        if (!isLast() || historyEntryId === null) return;
        const news = requirementNews(
          from.requirements,
          data.requirements,
          (id) => world!.entities.find((entity) => entity.id === id)?.name,
        );
        report({
          kind: "done",
          text: news ?? change.done,
          historyEntryId,
          brief: change.brief && news === null,
        });
      } catch (error) {
        report({ kind: "failed", text: failureMessage(error, action) });
        reload();
      }
    });
  };

  /** Saves new places, and keeps the other cards where they are shown. */
  const savePlaces = (
    from: TreeLayout,
    arrangement: Places,
    moved: TreePlace[],
    more: Pick<ArrangeTreeRequest, "seen" | "seenLevels" | "levels">,
  ) => {
    const others = allPlaces(arrangement, moved);
    const body: ArrangeTreeRequest = { ...treeView, moved, others, ...more };
    const movedLines = new Map(
      more.levels?.map(({ id, forward }) => [id, forward]),
    );
    return {
      next: {
        ...from,
        places: withPlaces(from, others, moved),
        levels: from.levels.map((line) => ({
          ...line,
          forward: movedLines.get(line.id) ?? line.forward,
        })),
      },
      path: `/projects/${slug}/relationships/tree/places`,
      options: { method: "PUT", body: JSON.stringify(body) },
    };
  };

  const moveCards = (cards: MovedCard[]) => {
    const names = cards.map(
      ({ entityId }) =>
        chart.cards.find((card) => card.entity.id === entityId)!.entity.name,
    );
    const moved = cards.map((card) => savedPlace(card, direction));
    changeLayout(
      (from) => ({
        ...savePlaces(from, arrangementOf(chart, from), moved, {}),
        done:
          names.length === 1
            ? `Moved ${names[0]}.`
            : `Moved ${names.length} cards.`,
        brief: true,
      }),
      "save the move",
    );
  };

  // The result depends on every card, so it isn't saved over someone else's
  // move that this page hasn't shown yet.
  const tidyUp = () =>
    changeLayout((from) => {
      const { levels } = from;
      const arrangement = arrangementOf(chart, from);
      const tidy = tidyTree(chart, {
        places: arrangement,
        lines: levels.map(({ forward }) => forward),
      });
      if (!fitsLimits(tidy)) {
        return refused("The cards are too far apart to tidy up.");
      }
      const moved = movedCards(arrangement, tidy.places);
      const movedLines = levels
        .map(({ id }, i) => ({ id, forward: tidy.lines[i]! }))
        .filter(({ forward }, i) => forward !== levels[i]!.forward);
      if (moved.length === 0 && movedLines.length === 0) {
        return {
          next: null,
          notice: {
            kind: "done",
            text: "The tree is tidy.",
            historyEntryId: null,
            brief: true,
          },
        };
      }
      return {
        ...savePlaces(
          from,
          arrangement,
          // The request names a card even when only lines move.
          moved.length > 0 ? moved : placesToSave(arrangement).slice(0, 1),
          {
            seen: from.places,
            levels: movedLines,
            seenLevels: levels.map(({ id, forward }) => ({ id, forward })),
          },
        ),
        done: "Tidied up.",
      };
    }, "tidy up");

  /** The cards and the other lines of a tree, for finding a line's place. */
  const aroundLine = (
    from: TreeLayout,
    id?: string,
  ): [cards: number[], others: TreeLevel[]] => [
    Array.from(arrangementOf(chart, from).values(), ({ y }) => y),
    from.levels.filter((line) => line.id !== id),
  ];

  const levelsPath = `/projects/${slug}/relationships/tree/levels`;

  /** Moves a line to where `find` says, given what is around it. */
  const relocateLevel = (
    { id, level, name }: TreeLevel,
    find: (
      line: TreeLevel,
      ...around: ReturnType<typeof aroundLine>
    ) => ReturnType<typeof placeForLine>,
  ) =>
    changeLayout((from) => {
      const line = from.levels.find((each) => each.id === id);
      if (!line) return refused("That level line is gone.");
      if (isUnsaved(line)) return { next: null, notice: null };
      const { forward, problem } = find(line, ...aroundLine(from, id));
      if (forward === null || forward === line.forward) {
        return problem ? refused(problem) : { next: null, notice: null };
      }
      const others = allPlaces(arrangementOf(chart, from));
      const body: UpdateTreeLevelRequest = { ...treeView, forward, others };
      return {
        next: {
          ...from,
          places: withPlaces(from, others),
          levels: inOrder(
            from.levels.map((each) =>
              each.id === id ? { ...each, forward } : each,
            ),
          ),
        },
        path: `${levelsPath}/${id}`,
        options: { method: "PATCH", body: JSON.stringify(body) },
        done: `Moved ${lineName({ level, name })}.`,
        brief: true,
      };
    }, "move the line");

  const moveLevel = (line: TreeLevel, wanted: number) =>
    relocateLevel(line, (now, ...around) =>
      placeForLine(now, wanted, ...around),
    );
  const stepLevel = (line: TreeLevel, way: 1 | -1) =>
    relocateLevel(line, (now, ...around) =>
      nextPlaceForLine(now, way, ...around),
    );

  /** Saves the open level line. Returns why the tree can't have it, or null. */
  const saveLevel = (
    text: Pick<TreeLevel, "level" | "name">,
  ): string | null => {
    const line = lining && "id" in lining ? lining : null;
    if (line && line.level === text.level && line.name === text.name) {
      setLining(null);
      return null;
    }
    const id = line?.id ?? unsavedId();
    const plan = (from: TreeLayout): LayoutChange => {
      const others = allPlaces(arrangementOf(chart, from));
      const places = withPlaces(from, others);
      if (line) {
        const levels = from.levels.map((each) =>
          each.id === id ? { ...each, ...text } : each,
        );
        const problem = levelLinesProblem(levels);
        if (problem) return refused(problem);
        const body: UpdateTreeLevelRequest = { ...treeView, ...text, others };
        return {
          next: { ...from, places, levels },
          path: `${levelsPath}/${id}`,
          options: { method: "PATCH", body: JSON.stringify(body) },
          done: `Changed to ${lineName(text)}.`,
        };
      }
      const { wanted } = lining as { wanted: number };
      const { forward, problem } = placeForLine(
        text,
        wanted,
        ...aroundLine(from),
      );
      if (forward === null) return refused(problem!);
      const body: AddTreeLevelRequest = {
        ...treeView,
        ...text,
        forward,
        others,
      };
      return {
        next: {
          ...from,
          places,
          levels: inOrder([...from.levels, { id, forward, ...text }]),
        },
        path: levelsPath,
        options: { method: "POST", body: JSON.stringify(body) },
        done: `Added ${lineName(text)}.`,
      };
    };
    const now = plan(layout!);
    if (!now.next) return now.notice!.text;
    changeLayout(plan, line ? "change the line" : "add the line");
    setLining(null);
    return null;
  };

  const removeLevel = (line: TreeLevel) => {
    setLining(null);
    changeLayout(
      (from) => ({
        next: {
          ...from,
          levels: from.levels.filter(({ id }) => id !== line.id),
        },
        path: treePath(slug, treeView, `/levels/${line.id}`),
        options: { method: "DELETE" },
        done: `Removed ${lineName(line)}.`,
      }),
      "remove the line",
    );
  };

  const chooseDirection = (next: TreeDirection) => {
    const body: TreeDirectionRequest = { ...treeView, direction: next };
    changeLayout(
      (from) => ({
        next: { ...from, direction: next },
        path: `/projects/${slug}/relationships/tree/direction`,
        options: { method: "PUT", body: JSON.stringify(body) },
        done: `The tree now reads ${TREE_DIRECTION_LABELS[next].toLowerCase()}.`,
      }),
      "change the direction",
    );
  };

  /** Saves a new record with its line and place. */
  const addCard = (
    { card, newIs, x, y }: NewCard,
    entity: CreateEntityRequest,
  ): Promise<Entity> => {
    const { label, targetLabel } = MEANING_LABELS.needs;
    const { forward, side } = savedPlace(
      { entityId: card.entity.id, x, y },
      direction,
    );
    setNotice(null);
    return inTurn(async () => {
      const others = allPlaces(arrangementOf(chart, await savedLayout()));
      const body: CreateLinkedEntityRequest = {
        entity,
        otherEntitySlug: card.entity.slug,
        newEntityIs: newIs === "needing" ? "source" : "target",
        label,
        targetLabel,
        meaning: "needs",
        place: { ...treeView, forward, side, others },
      };
      const { data: created, historyEntryId } =
        await apiWithHistoryEntry<Entity>(
          `/projects/${slug}/relationships/new-entity`,
          { method: "POST", body: JSON.stringify(body) },
        ).catch((error: unknown) => {
          // The dialog says what went wrong.
          reload();
          throw error;
        });
      // The answer doesn't have the layout, which now has the new card.
      savedTree.current = null;
      const [needing, needed] =
        newIs === "needing" ? [created, card.entity] : [card.entity, created];
      report({
        kind: "done",
        text: `${meaningText("needs", needing.name, needed.name)}.`,
        historyEntryId,
      });
      return created;
    });
  };

  const saveIcon = async (
    { name, slug: entitySlug }: EntityListItem,
    icon: string,
  ) => {
    setPicturing(null);
    setNotice(null);
    try {
      const { historyEntryId } = await apiWithHistoryEntry<Entity>(
        `/projects/${slug}/entities/${entitySlug}`,
        { method: "PATCH", body: JSON.stringify({ icon: icon || null }) },
      );
      setNotice({
        kind: "done",
        text: icon ? `${name} has a new icon.` : `${name} has its type's icon.`,
        historyEntryId,
      });
      reload();
    } catch (error) {
      setNotice({
        kind: "failed",
        text: failureMessage(error, "save the icon"),
      });
    }
  };

  const undo = (historyEntryId: string) => {
    setNotice(null);
    void inTurn(async () => {
      try {
        await undoHistoryEntry(slug, historyEntryId);
      } catch (error) {
        report({
          kind: "failed",
          text: undoFailureText(error, "Couldn't undo it. "),
        });
      }
      reload();
    });
  };

  const newCardText = ({ card, newIs, x, y }: NewCard): string => {
    const { name } = card.entity;
    const { forward } = savedPlace({ entityId: "", x, y }, direction);
    const level = requirementText(requirementAt(forward, levels));
    if (newIs === "needing") {
      return level
        ? `It will need ${name} and ${level}.`
        : `It will need ${name}.`;
    }
    return level
      ? `It will need ${level}, and ${name} will need it.`
      : `${name} will need it.`;
  };

  // A new record belongs to the choice it is added to.
  const linkValue = link ? { [link.field]: link.entityId } : undefined;
  const typeItems = {
    [ALL]: "Everything connected",
    ...Object.fromEntries(types.map((t) => [t.slug, t.name])),
  };
  const linkItems = {
    [ALL]: "All",
    ...Object.fromEntries(
      links.map((l) => [
        `${l.field}:${l.entityId}`,
        `${l.fieldLabel}: ${l.name}`,
      ]),
    ),
  };
  const noun = type && singularTypeName(type.name);
  const buttons = !readOnly && (
    <>
      {type && (
        <Button variant="outline" onClick={() => setAdding("record")}>
          <Plus />
          New {noun}
        </Button>
      )}
      <Button onClick={() => setAdding("line")}>
        <Plus />
        New relationship
      </Button>
    </>
  );
  const openLine = readOnly ? undefined : setEditing;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 md:px-5 md:py-3">
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Back to ${type?.name ?? "relationships"}`}
          className="-ml-2"
          nativeButton={false}
          render={<Link href={typePath ?? `/projects/${slug}/relationships`} />}
        >
          <ArrowLeft />
        </Button>
        <h1 className="text-base md:text-[22px]">{name}</h1>
        <Select
          items={typeItems}
          value={type?.slug ?? ALL}
          onValueChange={(value) => chooseType(value ?? ALL)}
        >
          <SelectTrigger aria-label="Show">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(typeItems).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {links.length > 0 && (
          <Select
            items={linkItems}
            value={link ? `${link.field}:${link.entityId}` : ALL}
            onValueChange={(value) => chooseLink(value ?? ALL)}
          >
            <SelectTrigger aria-label="Only">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(linkItems).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!mobile && (
            <ToggleGroup
              aria-label="View"
              variant="outline"
              spacing={0}
              value={[view]}
              onValueChange={([next]) => {
                if (next) setView(next as typeof view);
              }}
            >
              <ToggleGroupItem value="flowchart">Flowchart</ToggleGroupItem>
              <ToggleGroupItem value="list">List</ToggleGroupItem>
            </ToggleGroup>
          )}
          {buttons}
        </div>
      </div>
      {circles.map((circle) => (
        <p
          key={circle.map((entity) => entity.id).join()}
          className="flex shrink-0 items-start gap-2 border-b px-4 py-2 text-sm text-signal-text md:px-5"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {listOfNames.format(circle.map((entity) => entity.name))} need each
          other, so nobody can ever get them. Remove one of these relationships.
        </p>
      ))}
      {loadError !== null && (
        <p
          role="alert"
          className="shrink-0 border-b px-4 py-2 text-sm text-destructive md:px-5"
        >
          {loadError}
        </p>
      )}
      <div className="relative min-h-0 flex-1">
        {chart.cards.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-24 text-center">
            <p className="text-lg font-medium">
              {type
                ? `No ${type.name.toLowerCase()} yet`
                : "Nothing connected yet"}
            </p>
            {!readOnly && (
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                {type
                  ? "Create a few, then connect them to make a skill tree or tech tree."
                  : "Draw a skill tree or tech tree here. Choose a type above, or add a relationship."}
              </p>
            )}
          </div>
        ) : mobile || view === "list" ? (
          <div className="h-full overflow-y-auto p-4">
            <div className="mx-auto max-w-2xl">
              <ChartList
                projectSlug={slug}
                label={name}
                chart={chart}
                requirements={requirementOf}
                onOpenLine={openLine}
              />
            </div>
          </div>
        ) : !shownTree && treeError !== null ? (
          <LoadFailure message={treeError} onRetry={reload} />
        ) : !shownTree ? (
          <p className="py-24 text-center text-muted-foreground">Loading...</p>
        ) : (
          <ChartCanvas
            // Another choice fits its own cards into view.
            key={`${type?.slug} ${link?.entityId}`}
            projectSlug={slug}
            label={name}
            chart={chart}
            direction={direction}
            places={places}
            levels={levels}
            linePlaceFor={(line, wanted) =>
              placeForLine(line, wanted, ...aroundLine(layout!, line.id))
                .forward ?? line.forward
            }
            needs={needsMore}
            onAddLevel={(wanted) => setLining({ wanted })}
            onOpenLevel={(line) => !isUnsaved(line) && setLining(line)}
            canAddLevel={
              chart.cards.length <= TREE_LIMITS.cards &&
              levels.length < TREE_LIMITS.levels
            }
            onMoveLevel={moveLevel}
            onStepLevel={stepLevel}
            readOnly={readOnly}
            onOpenLine={setEditing}
            onMoveCards={moveCards}
            canTidy={canTidy}
            onTidyUp={tidyUp}
            onDirectionChange={chooseDirection}
            onAddLine={(line) => addLine(line)}
            onAddCard={setAddingTo}
            onChoosePicture={setPicturing}
          />
        )}
        {notice && (
          <div
            role={notice.kind === "failed" ? "alert" : "status"}
            className="absolute left-1/2 top-4 z-10 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-xl border bg-card py-1.5 pl-4 pr-1.5 text-sm shadow-lg"
          >
            <span
              className={
                notice.kind === "failed" ? "text-destructive" : undefined
              }
            >
              {notice.text}
            </span>
            {notice.kind === "done" && notice.historyEntryId !== null && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => undo(notice.historyEntryId!)}
              >
                Undo
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss"
              onClick={() => setNotice(null)}
            >
              <X />
            </Button>
          </div>
        )}
      </div>
      {type && (
        <CreateEntityDialog
          key={`${type.id} ${link?.entityId}`}
          open={adding === "record"}
          onOpenChange={(open) => !open && setAdding(null)}
          projectSlug={slug}
          defaultType="ITEM"
          itemTypeId={type.id}
          initialFields={linkValue}
          onCreated={() => {
            setAdding(null);
            reload();
          }}
        />
      )}
      {addingTo && (
        <CreateEntityDialog
          open
          onOpenChange={(open) => !open && setAddingTo(null)}
          projectSlug={slug}
          description={newCardText(addingTo)}
          defaultType={type ? "ITEM" : addingTo.card.entity.type}
          itemTypeId={type?.id ?? addingTo.card.entity.item?.itemType?.id}
          initialFields={linkValue}
          create={(entity) => addCard(addingTo, entity)}
          onCreated={() => {
            setAddingTo(null);
            reload();
          }}
        />
      )}
      {lining && (
        <LevelLineDialog
          line={"id" in lining ? lining : null}
          onSave={saveLevel}
          onRemove={() => "id" in lining && removeLevel(lining)}
          onClose={() => setLining(null)}
        />
      )}
      {picturing?.choosing === "icon" && (
        <RecordIconDialog
          entity={picturing.entity}
          onChoose={(icon) => void saveIcon(picturing.entity, icon)}
          onClose={() => setPicturing(null)}
        />
      )}
      {picturing?.choosing === "image" && (
        <RecordImageDialog
          projectSlug={slug}
          entity={picturing.entity}
          onChanged={reload}
          onClose={() => setPicturing(null)}
        />
      )}
      <CreateRelationshipDialog
        open={adding === "line"}
        onOpenChange={(open) => !open && setAdding(null)}
        projectSlug={slug}
        initialMeaning="needs"
        onCreated={() => {
          setAdding(null);
          reload();
        }}
      />
      <EditRelationshipDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        projectSlug={slug}
        relationship={editing}
        onUpdated={reload}
        onDeleted={reload}
      />
    </div>
  );
}
