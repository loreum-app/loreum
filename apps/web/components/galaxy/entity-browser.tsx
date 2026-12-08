"use client";

import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronRight, Crosshair, Search } from "lucide-react";
import type { EntityType, GalaxyEntity } from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@loreum/ui/collapsible";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@loreum/ui/input-group";
import { Switch } from "@loreum/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import {
  allTags,
  browseEntities,
  filterCount,
  typeCounts,
  type GalaxyFilters,
  type GalaxySort,
} from "@/lib/galaxy/browse";
import { GALAXY_SCENE_LIMIT } from "@/lib/galaxy/depth";
import { activeDegree, type GalaxyModel } from "@/lib/galaxy/model";
import { nodeColor } from "@/lib/galaxy/scene-style";
import type { GalaxyAction, GalaxyState } from "@/lib/galaxy/state";
import { entityTypeLabel } from "@/lib/entity-label";
import { sceneTheme, type SceneTheme } from "@/lib/themes/scene";
import { useProjectTheme } from "@/lib/themes/use-project-theme";
import { cn } from "@/lib/utils";
import { DepthControl } from "./depth-control";
import { EntityPortrait } from "./entity-portrait";

/** The browser's search field carries this attribute; the view's `/` focuses it. */
export const GALAXY_SEARCH_ATTRIBUTE = "data-galaxy-search";
const SEARCH_MARKER = { [GALAXY_SEARCH_ATTRIBUTE]: "" };

const TYPE_CHIPS: { type: EntityType; label: string }[] = [
  { type: "CHARACTER", label: "Characters" },
  { type: "LOCATION", label: "Locations" },
  { type: "ORGANIZATION", label: "Organizations" },
  { type: "ITEM", label: "Items" },
];

const SORTS: { sort: GalaxySort; label: string }[] = [
  { sort: "connections", label: "Connections" },
  { sort: "name", label: "Name" },
  { sort: "first", label: "First appearance" },
];

function isEntityType(value: unknown): value is EntityType {
  return TYPE_CHIPS.some((chip) => chip.type === value);
}

function isSort(value: unknown): value is GalaxySort {
  return SORTS.some((option) => option.sort === value);
}

/**
 * The list shows this many cards, and this many more on each request, so a
 * large world doesn't render thousands of cards on every keystroke.
 */
export const CARD_PAGE_SIZE = 100;

// Touch screens get 44 px targets.
const iconButton = "size-8 pointer-coarse:size-11";
const chipItem = "pointer-coarse:h-11";

/**
 * The parts of the galaxy state the browser shows. The view passes the year
 * rounded to the slider's small step, so the browser redraws once per step
 * while the timeline plays rather than on every frame.
 */
export type EntityBrowserState = Pick<
  GalaxyState,
  "filters" | "sort" | "year" | "depth" | "focusId"
>;

export interface EntityBrowserProps {
  model: GalaxyModel;
  state: EntityBrowserState;
  dispatch: (action: GalaxyAction) => void;
  entityHref: (entity: GalaxyEntity) => string;
  /** The phone drawer's layout: filters fold behind a Filters button. */
  compact?: boolean;
  /**
   * Set when the reader asked for the search, such as with `/`. The browser
   * focuses its search once it is shown, which on a phone is after the
   * drawer opens, and then calls onSearchFocused.
   */
  searchFocusRequested?: boolean;
  onSearchFocused?: () => void;
}

/**
 * The galaxy's entity browser: search, filters, sort, and a card for each
 * matching entity. Clicking a card picks the entity the way a click in the
 * scene does, so connect mode takes it as the target. Filtered-out entities
 * fade in the scene, which the view handles.
 */
export const EntityBrowser = memo(function EntityBrowser({
  model,
  state,
  dispatch,
  entityHref,
  compact = false,
  searchFocusRequested = false,
  onSearchFocused,
}: EntityBrowserProps) {
  const { filters, sort, year } = state;
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!searchFocusRequested || !search.current) return;
    search.current.focus();
    onSearchFocused?.();
  }, [searchFocusRequested, onSearchFocused]);
  const entities = useMemo(
    () => browseEntities(model, filters, sort, year),
    [model, filters, sort, year],
  );
  const activeFilters = filterCount(filters);
  const setFilters = (change: Partial<GalaxyFilters>) =>
    dispatch({ type: "setFilters", filters: { ...filters, ...change } });

  const clearFilters = activeFilters > 0 && (
    <Button
      variant="ghost"
      size="sm"
      className="pointer-coarse:h-11"
      onClick={() => dispatch({ type: "clearFilters" })}
    >
      Clear filters ({activeFilters})
    </Button>
  );
  const controls = (
    <FilterControls
      model={model}
      state={state}
      setFilters={setFilters}
      dispatch={dispatch}
    />
  );
  // The search stays in view, so the compact count leaves it out.
  const foldedFilters = activeFilters - (filters.query.trim() ? 1 : 0);
  // The reader's own choices reset the paging. The year is left out, so
  // playing the timeline or moving the slider keeps the cards shown.
  const listKey = JSON.stringify([filters, sort]);

  return (
    <div className="space-y-3 p-3">
      <InputGroup className="pointer-coarse:h-11">
        <InputGroupAddon>
          <Search aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          ref={search}
          {...SEARCH_MARKER}
          type="text"
          aria-label="Search entities"
          placeholder="Search names"
          autoComplete="off"
          value={filters.query}
          onChange={(event) => setFilters({ query: event.target.value })}
          onKeyDown={(event) => {
            // Escape clears the search first; the map's own Escape, which
            // clears the focus, waits for the next press.
            if (event.key === "Escape" && filters.query !== "") {
              event.preventDefault();
              setFilters({ query: "" });
            }
          }}
        />
        {!compact && (
          <InputGroupAddon align="inline-end">
            <kbd
              aria-hidden
              className="rounded border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground"
            >
              /
            </kbd>
          </InputGroupAddon>
        )}
      </InputGroup>

      {compact ? (
        <Collapsible>
          <div className="flex flex-wrap items-center gap-2">
            <CollapsibleTrigger
              render={<Button variant="outline" size="sm" className="h-11" />}
            >
              Filters{foldedFilters > 0 ? ` (${foldedFilters})` : ""}
            </CollapsibleTrigger>
            {clearFilters}
          </div>
          <CollapsibleContent className="pt-3">{controls}</CollapsibleContent>
        </Collapsible>
      ) : (
        <>
          {controls}
          {clearFilters}
        </>
      )}

      <EntityCards
        listKey={listKey}
        model={model}
        state={state}
        entities={entities}
        dispatch={dispatch}
        entityHref={entityHref}
      />
    </div>
  );
});

function FilterControls({
  model,
  state,
  setFilters,
  dispatch,
}: {
  model: GalaxyModel;
  state: EntityBrowserState;
  setFilters: (change: Partial<GalaxyFilters>) => void;
  dispatch: (action: GalaxyAction) => void;
}) {
  const { filters } = state;
  const counts = useMemo(() => typeCounts(model), [model]);
  const tags = useMemo(() => allTags(model), [model]);
  const connectedId = useId();
  // A chosen type stays visible after a reload removes its last entity, so
  // the filter can still be turned off.
  const chips = TYPE_CHIPS.filter(
    ({ type }) => counts[type] > 0 || filters.types.includes(type),
  );

  return (
    <div className="space-y-3">
      <ToggleGroup
        aria-label="Types"
        multiple
        variant="outline"
        size="sm"
        className="w-full flex-wrap"
        value={filters.types}
        onValueChange={(value: unknown[]) =>
          setFilters({ types: value.filter(isEntityType) })
        }
      >
        {chips.map(({ type, label }) => (
          <ToggleGroupItem key={type} value={type} className={chipItem}>
            {label}{" "}
            <span className="font-mono text-muted-foreground tabular-nums">
              {counts[type]}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {tags.length > 0 && (
        <Collapsible defaultOpen={filters.tags.length > 0}>
          <CollapsibleTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 pointer-coarse:h-11"
              />
            }
          >
            <ChevronRight
              aria-hidden
              className="transition-transform in-data-panel-open:rotate-90 motion-reduce:transition-none"
            />
            Tags{filters.tags.length > 0 ? ` (${filters.tags.length})` : ""}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ToggleGroup
              aria-label="Tags"
              multiple
              variant="outline"
              size="sm"
              className="w-full flex-wrap pt-2"
              value={filters.tags}
              onValueChange={(value: unknown[]) =>
                setFilters({
                  tags: value.filter(
                    (tag): tag is string => typeof tag === "string",
                  ),
                })
              }
            >
              {tags.map((tag) => (
                <ToggleGroupItem key={tag} value={tag} className={chipItem}>
                  {tag}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </CollapsibleContent>
        </Collapsible>
      )}

      <div className="flex min-h-8 items-center justify-between gap-3 pointer-coarse:min-h-11">
        <span id={connectedId} className="text-sm">
          Connected now
        </span>
        <Switch
          aria-labelledby={connectedId}
          checked={filters.connectedNow}
          onCheckedChange={(checked) => setFilters({ connectedNow: checked })}
        />
      </div>

      <div className="space-y-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          Sort by
        </span>
        <ToggleGroup
          aria-label="Sort by"
          variant="outline"
          size="sm"
          className="w-full flex-wrap"
          value={[state.sort]}
          onValueChange={(value: unknown[]) => {
            const next = value[0];
            // A pressed item stays pressed; the group never empties.
            if (isSort(next)) dispatch({ type: "setSort", sort: next });
          }}
        >
          {SORTS.map(({ sort, label }) => (
            <ToggleGroupItem key={sort} value={sort} className={chipItem}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {model.payload.entities.length > GALAXY_SCENE_LIMIT && (
        <DepthControl
          value={state.depth}
          onChange={(depth) => dispatch({ type: "setDepth", depth })}
        />
      )}
    </div>
  );
}

function EntityCards({
  listKey,
  model,
  state,
  entities,
  dispatch,
  entityHref,
}: {
  /**
   * Changes with the reader's filters, search, or sort, which start again
   * from the first page. A list shorter than the page count shows every card
   * and keeps the count.
   */
  listKey: string;
  model: GalaxyModel;
  state: EntityBrowserState;
  entities: GalaxyEntity[];
  dispatch: (action: GalaxyAction) => void;
  entityHref: (entity: GalaxyEntity) => string;
}) {
  const { theme, mode } = useProjectTheme();
  const scene = sceneTheme(theme, mode);
  const [paging, setPaging] = useState({ listKey, shown: CARD_PAGE_SIZE });
  // A new key stores the reset, so returning to an earlier search or filter
  // doesn't bring back the cards shown before it.
  if (paging.listKey !== listKey) {
    setPaging({ listKey, shown: CARD_PAGE_SIZE });
  }
  const shown = paging.listKey === listKey ? paging.shown : CARD_PAGE_SIZE;

  const page = entities.slice(0, shown);
  // A focused entity further down the list is shown after the page, so the
  // reader can always see which card is focused.
  const focusIndex = entities.findIndex(
    (entity) => entity.id === state.focusId,
  );
  const pinned = focusIndex >= shown ? entities[focusIndex]! : null;

  // A card leaving the list doesn't fire pointerleave, so the highlight of
  // the card under the pointer is cleared here when it is filtered out or
  // the browser closes. Event handlers set the ref; effects read it.
  const pointerOn = useRef<string | null>(null);
  const renderedIds = new Set(page.map((entity) => entity.id));
  if (pinned) renderedIds.add(pinned.id);
  useEffect(() => {
    const id = pointerOn.current;
    if (id === null || renderedIds.has(id)) return;
    pointerOn.current = null;
    dispatch({ type: "hover", id: null });
  });
  const latestDispatch = useRef(dispatch);
  useLayoutEffect(() => {
    latestDispatch.current = dispatch;
  });
  useEffect(
    () => () => {
      if (pointerOn.current !== null) {
        latestDispatch.current({ type: "hover", id: null });
      }
    },
    [],
  );

  if (entities.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No entities match these filters.
      </p>
    );
  }
  const more = Math.min(CARD_PAGE_SIZE, entities.length - shown);
  const card = (entity: GalaxyEntity, className?: string) => (
    <EntityCard
      key={entity.id}
      entity={entity}
      model={model}
      state={state}
      scene={scene}
      dispatch={dispatch}
      entityHref={entityHref}
      onPointerChange={(id) => {
        pointerOn.current = id;
      }}
      className={className}
    />
  );
  return (
    <>
      <ul aria-label="Entities" className="-mx-1 space-y-0.5">
        {page.map((entity) => card(entity))}
        {pinned && card(pinned, "mt-1 border-t pt-1")}
      </ul>
      {more > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="w-full pointer-coarse:h-11"
          onClick={() => setPaging({ listKey, shown: shown + CARD_PAGE_SIZE })}
        >
          Show {more} more
        </Button>
      )}
    </>
  );
}

function EntityCard({
  entity,
  model,
  state,
  scene,
  dispatch,
  entityHref,
  onPointerChange,
  className,
}: {
  entity: GalaxyEntity;
  model: GalaxyModel;
  state: EntityBrowserState;
  scene: SceneTheme;
  dispatch: (action: GalaxyAction) => void;
  entityHref: (entity: GalaxyEntity) => string;
  /** The card under a mouse or pen, or null when it leaves. */
  onPointerChange: (id: string | null) => void;
  className?: string;
}) {
  const active = activeDegree(model, entity.id, state.year);
  const total = model.degree.get(entity.id) ?? 0;
  const focused = entity.id === state.focusId;
  return (
    <li
      className={cn(
        "flex items-center gap-0.5 rounded-lg pr-1 hover:bg-muted/60",
        focused && "bg-muted",
        className,
      )}
    >
      <button
        type="button"
        data-entity-card
        aria-current={focused ? "true" : undefined}
        className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-1 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onClick={() => dispatch({ type: "pick", id: entity.id })}
        onPointerEnter={(event) => {
          // Touch has no hover; a tap picks instead.
          if (event.pointerType !== "touch") {
            onPointerChange(entity.id);
            dispatch({ type: "hover", id: entity.id });
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") {
            onPointerChange(null);
            dispatch({ type: "hover", id: null });
          }
        }}
      >
        <EntityPortrait entity={entity} color={nodeColor(scene, entity)} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{entity.name}</span>{" "}
          <span className="truncate text-xs text-muted-foreground">
            {entityTypeLabel({
              type: entity.type,
              item: { itemType: entity.itemType },
            })}
          </span>
        </span>{" "}
        <span
          title={`${active} of ${total} relationships active at this year`}
          className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
        >
          {active}/{total}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon"
        className={iconButton}
        aria-label={`Locate ${entity.name}`}
        onClick={() => dispatch({ type: "locate", id: entity.id })}
      >
        <Crosshair />
      </Button>
      <Link
        href={entityHref(entity)}
        aria-label={`Open ${entity.name}`}
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          iconButton,
        )}
      >
        <ArrowUpRight aria-hidden />
      </Link>
    </li>
  );
}
