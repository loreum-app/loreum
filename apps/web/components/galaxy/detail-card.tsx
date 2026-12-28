"use client";

import { useId, useMemo, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Cable,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { ageText } from "@loreum/references";
import type { GalaxyEntity } from "@loreum/types";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@loreum/ui/breadcrumb";
import { Button, buttonVariants } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import {
  OTHER_CONNECTIONS,
  relationshipSentence,
  type SideRow,
} from "@/components/relationships/relationship-text";
import { byConnections } from "@/lib/galaxy/browse";
import { connectionState, type GalaxyModel } from "@/lib/galaxy/model";
import { nodeColor } from "@/lib/galaxy/scene-style";
import {
  galaxySteps,
  type GalaxyAction,
  type GalaxyState,
} from "@/lib/galaxy/state";
import { eventsAt, lifeLine, statusLine } from "@/lib/galaxy/time";
import { entityTypeLabel } from "@/lib/entity-label";
import { namePeriod } from "@/lib/entity-names";
import { sceneTheme, type SceneTheme } from "@/lib/themes/scene";
import { useProjectTheme } from "@/lib/themes/use-project-theme";
import { duringSliderTime } from "@/lib/story-steps";
import { formatEraBound } from "@/lib/timeline-dates";
import { cn } from "@/lib/utils";
import { EntityPortrait } from "./entity-portrait";
import { useEntityHighlight } from "./use-entity-highlight";

/** The page's relationship dialogs; given only in the workspace. */
export interface GalaxyEditing {
  /** Opens the create dialog from the source, and the target when one was picked. */
  onAdd: (sourceSlug: string, targetSlug?: string) => void;
  onEdit: (relationshipId: string) => void;
  onDelete: (relationshipId: string) => void;
}

export interface DetailCardProps {
  model: GalaxyModel;
  state: GalaxyState;
  dispatch: (action: GalaxyAction) => void;
  entityHref: (entity: GalaxyEntity) => string;
  editing?: GalaxyEditing;
}

/** The overview lists at most this many of the most connected entities. */
const MOST_CONNECTED = 6;
/** The breadcrumb shows at most this many earlier focuses. */
const CRUMBS = 3;

const otherNameList = new Intl.ListFormat("en", {
  style: "long",
  type: "conjunction",
});

const STATE_TEXT = { active: null, ended: "Ended", later: "Later" } as const;

// Touch screens get 44 px targets.
const rowButton =
  "flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-1 py-1.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50";

export function relationshipCount(count: number): string {
  return `${count} relationship${count === 1 ? "" : "s"}`;
}

/**
 * The galaxy's details panel: the focused entity with its connections and
 * events at the slider year, or the world overview when nothing is focused.
 */
export function DetailCard(props: DetailCardProps) {
  const { model, state } = props;
  const { theme, mode } = useProjectTheme();
  const scene = sceneTheme(theme, mode);
  const focus =
    state.focusId === null ? null : (model.byId.get(state.focusId) ?? null);
  if (focus === null) return <WorldOverview {...props} scene={scene} />;
  return <FocusDetails {...props} focus={focus} scene={scene} />;
}

function FocusDetails({
  model,
  state,
  dispatch,
  entityHref,
  editing,
  focus,
  scene,
}: DetailCardProps & { focus: GalaxyEntity; scene: SceneTheme }) {
  const { year } = state;
  const { calendar } = model.payload;
  const step = galaxySteps(model).small;
  const status = statusLine(focus, year, calendar, step);
  const age = lifeLine(focus, year, calendar, step);
  const identity = [focus.gender, focus.pronouns]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  const connecting = state.connect !== null;

  return (
    <div className="space-y-4 p-4">
      <FocusCrumbs
        model={model}
        state={state}
        dispatch={dispatch}
        focus={focus}
      />

      <div className="flex gap-3">
        <EntityPortrait
          entity={focus}
          color={nodeColor(scene, focus)}
          size="large"
        />
        <div className="min-w-0 space-y-1">
          <p data-detail-field="type" className="text-xs text-signal-text">
            {entityTypeLabel({
              type: focus.type,
              item: { itemType: focus.itemType },
            })}
          </p>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h2 className="font-display text-xl leading-tight font-semibold">
              {focus.name}
            </h2>
            {identity && (
              <span
                data-detail-field="genderAndPronouns"
                className="text-sm text-muted-foreground"
              >
                {identity}
              </span>
            )}
          </div>
          {focus.otherNames.length > 0 && (
            <p data-detail-field="otherNames" className="text-sm">
              Also known as {otherNameList.format(focus.otherNames)}
            </p>
          )}
          {status && (
            <p data-detail-field="status" className="text-sm">
              {status}
            </p>
          )}
          {age && (
            <p
              data-detail-field="age"
              className="text-sm text-muted-foreground"
            >
              {age}
            </p>
          )}
          <Link
            href={entityHref(focus)}
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "mt-1 pointer-coarse:h-11",
            )}
          >
            <ArrowUpRight aria-hidden />
            Open page
          </Link>
        </div>
      </div>

      {editing && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11"
            onClick={() => editing.onAdd(focus.slug)}
          >
            <Plus aria-hidden />
            Add relationship
          </Button>
          {/* Connect mode's status and Cancel show in the map's top bar. */}
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11"
            aria-pressed={connecting}
            onClick={() => dispatch({ type: "startConnect" })}
          >
            <Cable aria-hidden />
            Connect
          </Button>
        </div>
      )}

      {focus.summary && (
        <p className="text-sm text-muted-foreground">{focus.summary}</p>
      )}

      <Connections
        model={model}
        year={year}
        dispatch={dispatch}
        editing={editing}
        focus={focus}
        scene={scene}
      />
      <FocusEvents
        model={model}
        year={year}
        dispatch={dispatch}
        focus={focus}
      />
    </div>
  );
}

/** The focus history as a breadcrumb, with a Back button for the latest. */
function FocusCrumbs({
  model,
  state,
  dispatch,
  focus,
}: {
  model: GalaxyModel;
  state: GalaxyState;
  dispatch: (action: GalaxyAction) => void;
  focus: GalaxyEntity;
}) {
  const { history } = state;
  const first = Math.max(0, history.length - CRUMBS);
  const crumbs = history.slice(first).map((id, offset) => ({
    index: first + offset,
    entity: model.byId.get(id),
  }));
  const previous = model.byId.get(history.at(-1) ?? "");
  const crumbButton = <button type="button" />;
  const crumbClass =
    "max-w-28 cursor-pointer truncate pointer-coarse:min-h-11 pointer-coarse:px-1";

  return (
    <div className="flex items-center gap-1">
      {previous && (
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 pointer-coarse:size-11"
          aria-label={`Back to ${previous.name}`}
          onClick={() => dispatch({ type: "back" })}
        >
          <ArrowLeft />
        </Button>
      )}
      <Breadcrumb aria-label="Focus history" className="min-w-0">
        <BreadcrumbList className="text-xs">
          <BreadcrumbItem>
            <BreadcrumbLink
              render={crumbButton}
              className="cursor-pointer pointer-coarse:min-h-11 pointer-coarse:px-1"
              onClick={() => dispatch({ type: "crumb", index: -1 })}
            >
              All
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          {crumbs.map(
            ({ index, entity }) =>
              entity && (
                <CrumbItem key={entity.id}>
                  <BreadcrumbLink
                    render={crumbButton}
                    className={crumbClass}
                    onClick={() => dispatch({ type: "crumb", index })}
                  >
                    {entity.name}
                  </BreadcrumbLink>
                </CrumbItem>
              ),
          )}
          <BreadcrumbItem>
            <BreadcrumbPage className="max-w-40 truncate">
              {focus.name}
            </BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
}

function CrumbItem({ children }: { children: ReactNode }) {
  return (
    <>
      <BreadcrumbItem>{children}</BreadcrumbItem>
      <BreadcrumbSeparator />
    </>
  );
}

interface ConnectionRow {
  row: SideRow<GalaxyEntity>;
  state: "active" | "ended" | "later";
}

interface ConnectionGroupData {
  heading: string;
  /** Whether this is the group of connections without the focus's label. */
  other: boolean;
  entries: ConnectionRow[];
}

/**
 * The focus's connections at the slider year, grouped by the label on the
 * focus's side. Groups with an active connection come first, then by label.
 * Connections where the focus has no label of its own come last, in one
 * group headed OTHER_CONNECTIONS.
 */
function groupConnections(
  model: GalaxyModel,
  focusId: string,
  year: number,
): ConnectionGroupData[] {
  const byLabel = new Map<string, ConnectionRow[]>();
  const others: ConnectionRow[] = [];
  for (const row of model.rowsOf.get(focusId) ?? []) {
    const rel = model.relationshipById.get(row.id)!;
    const entry = { row, state: connectionState(model, rel, year) };
    if (row.oneWay) {
      others.push(entry);
      continue;
    }
    const group = byLabel.get(row.label);
    if (group) group.push(entry);
    else byLabel.set(row.label, [entry]);
  }
  const hasActive = (rows: ConnectionRow[]) =>
    rows.some((entry) => entry.state === "active");
  const groups = [...byLabel]
    .sort(
      ([aLabel, aRows], [bLabel, bRows]) =>
        Number(hasActive(bRows)) - Number(hasActive(aRows)) ||
        aLabel.localeCompare(bLabel),
    )
    .map(([heading, entries]) => ({ heading, other: false, entries }));
  return others.length > 0
    ? [...groups, { heading: OTHER_CONNECTIONS, other: true, entries: others }]
    : groups;
}

function Connections({
  model,
  year,
  dispatch,
  editing,
  focus,
  scene,
}: {
  model: GalaxyModel;
  year: number;
  dispatch: (action: GalaxyAction) => void;
  editing?: GalaxyEditing;
  focus: GalaxyEntity;
  scene: SceneTheme;
}) {
  const headingId = useId();
  const groups = groupConnections(model, focus.id, year);
  const rows = groups.flatMap(({ entries }) => entries);
  const active = rows.filter((entry) => entry.state === "active").length;
  const highlight = useEntityHighlight(
    dispatch,
    new Set(rows.map(({ row }) => row.other.id)),
  );

  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <SectionHeading
        id={headingId}
        meta={
          rows.length > 0 && model.range
            ? `${active} of ${rows.length} active ${duringSliderTime(year, galaxySteps(model).small, model.payload.calendar)}`
            : null
        }
      >
        Connections
      </SectionHeading>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No relationships recorded yet.
        </p>
      ) : (
        groups.map(({ heading, other, entries }) => (
          <ConnectionGroup
            key={other ? "other" : `label:${heading}`}
            label={heading}
            entries={entries}
            dispatch={dispatch}
            highlight={highlight}
            editing={editing}
            scene={scene}
          />
        ))
      )}
    </section>
  );
}

function ConnectionGroup({
  label,
  entries,
  dispatch,
  highlight,
  editing,
  scene,
}: {
  label: string;
  entries: ConnectionRow[];
  dispatch: (action: GalaxyAction) => void;
  highlight: ReturnType<typeof useEntityHighlight>;
  editing?: GalaxyEditing;
  scene: SceneTheme;
}) {
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId}>
      <h4 id={labelId} className="text-xs font-medium text-link">
        {label}
      </h4>
      <ul className="-mx-1">
        {entries.map(({ row, state }) => {
          // A row under one of the focus's labels shows the other entity's
          // name; the group's heading is its label. A row without the focus's
          // label reads "<source> → <label> → <target>".
          const text = row.oneWay
            ? relationshipSentence(row, { period: false, age: false })
            : row.other.name;
          const details = [
            namePeriod(row),
            row.age ? ageText(row.age) : null,
            STATE_TEXT[state],
          ]
            .filter((detail) => detail !== null)
            .join(" · ");
          return (
            <li key={row.id} className="flex items-center gap-0.5 pr-1">
              <button
                type="button"
                data-connection
                className={cn(rowButton, state !== "active" && "opacity-60")}
                onClick={() => dispatch({ type: "focus", id: row.other.id })}
                {...highlight(row.other.id)}
              >
                <EntityPortrait
                  entity={row.other}
                  color={nodeColor(scene, row.other)}
                />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{text}</span>
                  {details && (
                    <>
                      {" "}
                      <span className="text-muted-foreground">· {details}</span>
                    </>
                  )}
                </span>
              </button>
              {editing && (
                <ConnectionMenu
                  title={relationshipSentence(row, {
                    period: false,
                    age: false,
                  })}
                  relationshipId={row.id}
                  editing={editing}
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ConnectionMenu({
  title,
  relationshipId,
  editing,
}: {
  title: string;
  relationshipId: string;
  editing: GalaxyEditing;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 pointer-coarse:size-11"
            aria-label={`Actions for ${title}`}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={() => editing.onEdit(relationshipId)}>
          <Pencil />
          Edit relationship
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          onClick={() => editing.onDelete(relationshipId)}
        >
          <Trash2 />
          Delete relationship
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The focus's events; choosing one moves the slider to its start. */
function FocusEvents({
  model,
  year,
  dispatch,
  focus,
}: {
  model: GalaxyModel;
  year: number;
  dispatch: (action: GalaxyAction) => void;
  focus: GalaxyEntity;
}) {
  const headingId = useId();
  const events = model.eventsOf.get(focus.id) ?? [];
  if (events.length === 0) return null;
  const { calendar } = model.payload;
  const nowIds = new Set(
    eventsAt(events, year, galaxySteps(model).small, calendar).map(
      (event) => event.id,
    ),
  );

  return (
    <section aria-labelledby={headingId} className="space-y-1">
      <SectionHeading
        id={headingId}
        meta={`${events.length} event${events.length === 1 ? "" : "s"}`}
      >
        On the timeline
      </SectionHeading>
      <ul className="-mx-1">
        {events.map((event) => (
          <li key={event.id}>
            <button
              type="button"
              aria-current={nowIds.has(event.id) ? "time" : undefined}
              className={cn(
                rowButton,
                "w-full gap-2 text-sm aria-[current=time]:bg-muted",
              )}
              onClick={() => dispatch({ type: "setYear", year: event.start })}
            >
              <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                {formatEraBound(event.start, calendar, event.startWritten)}
              </span>{" "}
              <span className="min-w-0 flex-1">{event.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The world's name, description, and counts, with its most connected entities. */
function WorldOverview({
  model,
  dispatch,
  scene,
}: DetailCardProps & { scene: SceneTheme }) {
  const headingId = useId();
  const { world, entities, relationships, events } = model.payload;
  const mostConnected = useMemo(
    () =>
      entities
        .filter((entity) => (model.degree.get(entity.id) ?? 0) > 0)
        .sort(byConnections(model))
        .slice(0, MOST_CONNECTED),
    [entities, model],
  );
  const stats = [
    { count: entities.length, one: "Entity", many: "Entities" },
    { count: relationships.length, one: "Relationship", many: "Relationships" },
    { count: events.length, one: "Event", many: "Events" },
  ];

  return (
    <div className="space-y-4 p-4">
      <div className="space-y-1">
        <p className="text-xs text-signal-text">World</p>
        <h2 className="font-display text-xl leading-tight font-semibold">
          {world.name}
        </h2>
        {world.description && (
          <p className="text-sm text-muted-foreground">{world.description}</p>
        )}
      </div>
      <ul data-world-stats className="grid grid-cols-3 gap-2">
        {stats.map(({ count, one, many }) => (
          <li key={many} className="rounded-lg border px-2 py-1.5">
            <span className="block font-mono text-lg tabular-nums">
              {count}
            </span>{" "}
            <span className="text-xs text-muted-foreground">
              {count === 1 ? one : many}
            </span>
          </li>
        ))}
      </ul>
      {mostConnected.length > 0 && (
        <section aria-labelledby={headingId} className="space-y-1">
          <SectionHeading id={headingId}>Most connected</SectionHeading>
          <ul className="-mx-1">
            {mostConnected.map((entity) => (
              <li key={entity.id}>
                <button
                  type="button"
                  className={cn(rowButton, "w-full")}
                  onClick={() => dispatch({ type: "focus", id: entity.id })}
                >
                  <EntityPortrait
                    entity={entity}
                    color={nodeColor(scene, entity)}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">
                      {entity.name}
                    </span>{" "}
                    <span className="text-xs text-muted-foreground">
                      {relationshipCount(model.degree.get(entity.id) ?? 0)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function SectionHeading({
  id,
  meta,
  children,
}: {
  id: string;
  meta?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h3 id={id} className="text-xs font-medium tracking-wide uppercase">
        {children}
      </h3>
      {meta && (
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {meta}
        </span>
      )}
    </div>
  );
}
