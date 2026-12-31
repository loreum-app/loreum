"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Plus, TriangleAlert, X } from "lucide-react";
import type {
  CreateEntityRequest,
  CreateLinkedEntityRequest,
  CreateRelationshipRequest,
  Entity,
  Relationship,
} from "@loreum/types";
import { meaningText } from "@loreum/references";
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
  NewCard,
  NewLine,
  PictureChoice,
} from "@/components/relationships/chart/chart-canvas";
import {
  RecordIconDialog,
  RecordImageDialog,
} from "@/components/relationships/picture-dialogs";
import { ChartList } from "@/components/relationships/chart-list";
import { useIsMobile } from "@/hooks/use-mobile";
import { api, apiWithHistoryEntry } from "@/lib/api";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { undoHistoryEntry } from "@/lib/history";
import { useLivePage } from "@/lib/live/live-page";
import { storedMapChoice } from "@/lib/maps/stored-choice";
import { failureMessage } from "@/lib/quests/api";
import {
  chartHref,
  linkChoices,
  needCircles,
  relationshipChart,
  TREE_DIRECTIONS,
  treeName,
  usualDirection,
  type TreeDirection,
} from "@/lib/relationship-chart";
import { MEANING_LABELS } from "@/lib/relationship-meaning";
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
  entities: Entity[];
  relationships: Relationship[];
}

/** The direction a reader chose for a tree; null for the usual one. */
const useStoredDirection = storedMapChoice<TreeDirection | null>(
  "loreum:tree-direction:",
  (stored) =>
    TREE_DIRECTIONS.find((value) => JSON.stringify(value) === stored) ?? null,
  null,
);

/** The outcome of the last change, shown over the tree. */
type Notice =
  | { kind: "done"; text: string; historyEntryId: string | null }
  | { kind: "failed"; text: string };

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
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<"flowchart" | "list">("flowchart");
  const [editing, setEditing] = useState<Relationship | null>(null);
  const [adding, setAdding] = useState<"record" | "line" | null>(null);
  /** The card a new record was drawn from, while its dialog is open. */
  const [addingTo, setAddingTo] = useState<NewCard | null>(null);
  const [picturing, setPicturing] = useState<PictureChoice | null>(null);
  const [reveal, setReveal] = useState<readonly string[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const { project } = useProject();

  const readWorld = useCallback(async (): Promise<World> => {
    const [entities, relationships] = await Promise.all([
      api<Entity[]>(`/projects/${slug}/entities`),
      api<Relationship[]>(`/projects/${slug}/relationships?meaning=any`),
    ]);
    return { entities, relationships };
  }, [slug]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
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
  useLivePage({
    page: { kind: "Relationships" },
    shown: world,
    load: readWorld,
    show: setWorld,
  });

  // The address keeps the choice, so a tree can be opened and shared by link.
  const type = types?.find((t) => t.slug === search.get("type")) ?? null;
  const name = treeName(type);
  useBreadcrumbLabel(name);
  const [chosenDirection, setDirection] = useStoredDirection(
    `${project.id}/${type?.id ?? "all"}`,
  );
  const direction = chosenDirection ?? usualDirection(type);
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
  const circles = useMemo(
    () =>
      world && chart
        ? needCircles(world.entities, world.relationships, chart)
        : [],
    [world, chart],
  );

  if (loadError !== null && !world) {
    return <LoadFailure message={loadError} onRetry={reload} />;
  }
  if (types === null && typesError !== null) {
    return <LoadFailure message={typesError} onRetry={reloadTypes} />;
  }
  if (!chart || types === null) {
    return (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    );
  }

  const chooseType = (typeSlug: string) =>
    router.replace(chartHref(slug, typeSlug || undefined), { scroll: false });
  const chooseLink = (value: string) =>
    router.replace(
      `${chartHref(slug, type!.slug)}${value && `&link=${encodeURIComponent(value)}`}`,
      { scroll: false },
    );

  const addLine = async ({ meaning, source, target }: NewLine) => {
    const text = meaningText(meaning, source.entity.name, target.entity.name);
    const body: CreateRelationshipRequest = {
      sourceEntitySlug: source.entity.slug,
      targetEntitySlug: target.entity.slug,
      meaning,
      ...MEANING_LABELS[meaning],
    };
    setNotice(null);
    try {
      const { historyEntryId } = await apiWithHistoryEntry<Relationship>(
        `/projects/${slug}/relationships`,
        { method: "POST", body: JSON.stringify(body) },
      );
      setNotice({ kind: "done", text: `${text}.`, historyEntryId });
      reload();
    } catch (error) {
      setNotice({
        kind: "failed",
        text: failureMessage(error, "save the line"),
      });
    }
  };

  /** Saves a new record with its line to the card it was drawn from. */
  const addCard = async (
    { card, newIs }: NewCard,
    entity: CreateEntityRequest,
  ): Promise<Entity> => {
    const { label, targetLabel } = MEANING_LABELS.needs;
    const body: CreateLinkedEntityRequest = {
      entity,
      otherEntitySlug: card.entity.slug,
      newEntityIs: newIs === "needing" ? "source" : "target",
      label,
      targetLabel,
      meaning: "needs",
    };
    const { data: created, historyEntryId } = await apiWithHistoryEntry<Entity>(
      `/projects/${slug}/relationships/new-entity`,
      { method: "POST", body: JSON.stringify(body) },
    );
    const [needing, needed] =
      newIs === "needing" ? [created, card.entity] : [card.entity, created];
    setNotice({
      kind: "done",
      text: `${meaningText("needs", needing.name, needed.name)}.`,
      historyEntryId,
    });
    setReveal([card.entity.id, created.id]);
    return created;
  };

  const saveIcon = async ({ name, slug: entitySlug }: Entity, icon: string) => {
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

  const undo = async (historyEntryId: string) => {
    setNotice(null);
    try {
      await undoHistoryEntry(slug, historyEntryId);
      reload();
    } catch (error) {
      setNotice({
        kind: "failed",
        text: undoFailureText(error, "Couldn't undo it. "),
      });
    }
  };

  // A new record belongs to the choice it is added to.
  const linkValue = link ? { [link.field]: link.entityId } : undefined;
  const typeItems = {
    [ALL]: "Everything with a line",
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
        New line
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
          aria-label="Back to relationships"
          className="-ml-2"
          nativeButton={false}
          render={<Link href={`/projects/${slug}/relationships`} />}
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
          other, so nobody can ever get them. Remove one of the lines.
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
              {type ? `No ${type.name.toLowerCase()} yet` : "No lines yet"}
            </p>
            {!readOnly && (
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                {type
                  ? "Create a few, then draw lines between them to make a skill tree or tech tree."
                  : "Draw a skill tree or tech tree here. Choose a type above, or add a line."}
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
                onOpenLine={openLine}
              />
            </div>
          </div>
        ) : (
          <ChartCanvas
            // Another choice fits its own cards into view.
            key={`${type?.slug} ${link?.entityId}`}
            projectSlug={slug}
            label={name}
            chart={chart}
            direction={direction}
            reveal={reveal}
            readOnly={readOnly}
            onOpenLine={setEditing}
            onDirectionChange={setDirection}
            onAddLine={(line) => void addLine(line)}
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
                onClick={() => void undo(notice.historyEntryId!)}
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
          description={
            addingTo.newIs === "needing"
              ? `It will need ${addingTo.card.entity.name}.`
              : `${addingTo.card.entity.name} will need it.`
          }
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
