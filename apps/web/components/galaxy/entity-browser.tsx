"use client";

import { useId, useMemo, useState } from "react";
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
import { initialOf, nodeColor } from "@/lib/galaxy/scene-style";
import type { GalaxyAction, GalaxyState } from "@/lib/galaxy/state";
import { entityTypeLabel } from "@/lib/entity-label";
import { cropStyle } from "@/lib/image-crop";
import { responsiveImage } from "@/lib/images";
import { sceneTheme } from "@/lib/themes/scene";
import { useProjectTheme } from "@/lib/themes/use-project-theme";
import { cn } from "@/lib/utils";
import { DepthControl } from "./depth-control";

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

export interface EntityBrowserProps {
  model: GalaxyModel;
  state: GalaxyState;
  dispatch: (action: GalaxyAction) => void;
  entityHref: (entity: GalaxyEntity) => string;
  /** The phone drawer's layout: filters fold behind a Filters button. */
  compact?: boolean;
}

/**
 * The galaxy's entity browser: search, filters, sort, and a card for each
 * matching entity. Clicking a card picks the entity the way a click in the
 * scene does, so connect mode takes it as the target. Filtered-out entities
 * fade in the scene, which the view handles.
 */
export function EntityBrowser({
  model,
  state,
  dispatch,
  entityHref,
  compact = false,
}: EntityBrowserProps) {
  const { filters, sort, year } = state;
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

  return (
    <div className="space-y-3 p-3">
      <InputGroup className="pointer-coarse:h-11">
        <InputGroupAddon>
          <Search aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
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
        // New filters or a new sort start again from the first page.
        key={JSON.stringify([filters, sort])}
        model={model}
        state={state}
        entities={entities}
        dispatch={dispatch}
        entityHref={entityHref}
      />
    </div>
  );
}

function FilterControls({
  model,
  state,
  setFilters,
  dispatch,
}: {
  model: GalaxyModel;
  state: GalaxyState;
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
  model,
  state,
  entities,
  dispatch,
  entityHref,
}: {
  model: GalaxyModel;
  state: GalaxyState;
  entities: GalaxyEntity[];
  dispatch: (action: GalaxyAction) => void;
  entityHref: (entity: GalaxyEntity) => string;
}) {
  const { theme, mode } = useProjectTheme();
  const scene = sceneTheme(theme, mode);
  const [shown, setShown] = useState(CARD_PAGE_SIZE);

  if (entities.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No entities match these filters.
      </p>
    );
  }
  const more = Math.min(CARD_PAGE_SIZE, entities.length - shown);
  return (
    <>
      <ul aria-label="Entities" className="-mx-1 space-y-0.5">
        {entities.slice(0, shown).map((entity) => {
          const active = activeDegree(model, entity.id, state.year);
          const total = model.degree.get(entity.id) ?? 0;
          return (
            <li
              key={entity.id}
              className={cn(
                "flex items-center gap-0.5 rounded-lg pr-1 hover:bg-muted/60",
                entity.id === state.focusId && "bg-muted",
              )}
            >
              <button
                type="button"
                data-entity-card
                aria-current={entity.id === state.focusId ? "true" : undefined}
                className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-1 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={() => dispatch({ type: "pick", id: entity.id })}
                onPointerEnter={(event) => {
                  // Touch has no hover; a tap picks instead.
                  if (event.pointerType !== "touch") {
                    dispatch({ type: "hover", id: entity.id });
                  }
                }}
                onPointerLeave={(event) => {
                  if (event.pointerType !== "touch") {
                    dispatch({ type: "hover", id: null });
                  }
                }}
              >
                <CardPortrait
                  entity={entity}
                  color={nodeColor(scene, entity)}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">
                    {entity.name}
                  </span>{" "}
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
        })}
      </ul>
      {more > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="w-full pointer-coarse:h-11"
          onClick={() => setShown((count) => count + CARD_PAGE_SIZE)}
        >
          Show {more} more
        </Button>
      )}
    </>
  );
}

/** The entity's portrait, or its initial in the type's scene color. */
function CardPortrait({
  entity,
  color,
}: {
  entity: GalaxyEntity;
  color: string;
}) {
  return (
    <span
      aria-hidden
      className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-full border-2 font-display text-sm font-semibold"
      style={{ borderColor: color, color }}
    >
      {entity.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage
        <img
          {...responsiveImage(entity.imageUrl, 160, "36px")}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          style={cropStyle(entity.imageCrop)}
        />
      ) : (
        initialOf(entity.name)
      )}
    </span>
  );
}
