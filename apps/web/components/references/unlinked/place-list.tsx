"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type {
  LinkUnlinkedNamesRequest,
  LinkUnlinkedNamesResult,
  ReferenceTargetModel,
  UnlinkedNameCandidate,
  UnlinkedNamePlace,
  UnlinkedNamePlaces,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { api, ApiError } from "@/lib/api";
import { useWorldReadOnly } from "@/lib/project-context";
import { appHrefForSource } from "@/lib/references";
import { fieldLabel, sourceLabel } from "@/components/references/source-labels";
import { counted } from "./counted";

/** The places of a record's names, or the names in a record's texts. */
export type PlacesQuery =
  | {
      target: { model: ReferenceTargetModel; id: string; name: string };
      /** A name several records have, taken to mean the target. */
      sharedName?: string;
    }
  | { source: { model: string; id: string } };

const targetKey = ({ target }: UnlinkedNameCandidate) =>
  `${target.model}:${target.id}`;

const message = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

function searchOf(query: PlacesQuery, dismissed: boolean): string {
  const search = new URLSearchParams(
    "target" in query
      ? { targetModel: query.target.model, targetId: query.target.id }
      : { sourceModel: query.source.model, sourceId: query.source.id },
  );
  if ("target" in query && query.sharedName) {
    search.set("sharedName", query.sharedName);
  }
  if (dismissed) search.set("dismissed", "true");
  return search.toString();
}

/**
 * Places where a name is written without a link, to link or to say no to.
 * `onChanged` runs after texts changed, so a page can read its record again.
 */
export function UnlinkedPlaceList({
  projectSlug,
  query,
  onLoaded,
  onChanged,
}: {
  projectSlug: string;
  query: PlacesQuery;
  onLoaded?: (found: UnlinkedNamePlaces) => void;
  onChanged?: () => void;
}) {
  const readOnly = useWorldReadOnly();
  const base = `/projects/${projectSlug}/references/unlinked`;
  const [showDismissed, setShowDismissed] = useState(false);
  const [reload, setReload] = useState(0);
  const search = searchOf(query, showDismissed);
  const [found, setFound] = useState<{
    search: string;
    data: UnlinkedNamePlaces;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** The record chosen for a place that several may be meant by. */
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [done, setDone] = useState<{
    text: string;
    historyEntryId: string | null;
  } | null>(null);

  useEffect(() => {
    let stale = false;
    api<UnlinkedNamePlaces>(`${base}/places?${search}`)
      .then((data) => {
        if (stale) return;
        setFound({ search, data });
        setSelected(new Set());
        setError(null);
        if (!showDismissed) onLoaded?.(data);
      })
      .catch((err: unknown) => {
        if (!stale) setError(message(err, "Couldn't search the texts."));
      });
    return () => {
      stale = true;
    };
    // onLoaded is told of each answer once, whichever function it is by then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, search, reload]);

  const act = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await work();
      setReload((n) => n + 1);
    } catch (err) {
      setError(message(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const link = (request: LinkUnlinkedNamesRequest) =>
    act(async () => {
      const result = await api<LinkUnlinkedNamesResult>(`${base}/link`, {
        method: "POST",
        body: JSON.stringify(request),
      });
      setDone({
        text: linkedText(result),
        historyEntryId: result.historyEntryId,
      });
      if (result.linked) onChanged?.();
    }, "Couldn't add the links.");

  const undo = (entryId: string) =>
    act(async () => {
      await api(`/projects/${projectSlug}/history/${entryId}/undo`, {
        method: "POST",
      });
      setDone({ text: "The links were taken back.", historyEntryId: null });
      onChanged?.();
    }, "Couldn't undo the links.");

  const dismiss = (
    place: UnlinkedNamePlace,
    dismissed: boolean,
    name?: string,
  ) =>
    act(async () => {
      const candidates = name
        ? place.candidates.filter((candidate) => candidate.name === name)
        : place.candidates;
      // A name that was refused everywhere is offered again everywhere.
      const byName = dismissed
        ? name
        : candidates.find((c) => c.dismissed === "name")?.name;
      await api(`${base}/dismissals`, {
        method: "PUT",
        body: JSON.stringify({
          targets: candidates.map(({ target: { model, id } }) => ({
            model,
            id,
          })),
          ...(byName ? { name: byName } : { place: place.id }),
          dismissed,
        }),
      });
    }, "Couldn't save your answer.");

  const target = "target" in query ? query.target : null;
  const sharedName = "target" in query ? query.sharedName : undefined;
  const data = found?.search === search ? found.data : null;

  /** The candidate a place would be linked to, once that is clear. */
  const meantBy = (place: UnlinkedNamePlace) => {
    const asked = target && `${target.model}:${target.id}`;
    const key = chosen[place.id] ?? asked;
    return place.candidates.length === 1
      ? place.candidates[0]
      : place.candidates.find((candidate) => targetKey(candidate) === key);
  };
  const refOf = ({ target: { model, id } }: UnlinkedNameCandidate) => ({
    model,
    id,
  });
  const linkSelected = () => {
    const places = (data?.places ?? []).flatMap((place) => {
      const candidate = meantBy(place);
      return selected.has(place.id) && candidate
        ? [{ id: place.id, target: refOf(candidate) }]
        : [];
    });
    return link({ places });
  };
  const all = target
    ? { target: { model: target.model, id: target.id }, sharedName }
    : { source: (query as { source: { model: string; id: string } }).source };

  return (
    <div className="space-y-4">
      {done && (
        <p role="status" className="flex flex-wrap items-center gap-3 text-sm">
          {done.text}
          {done.historyEntryId && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void undo(done.historyEntryId!)}
            >
              Undo
            </Button>
          )}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-3 text-sm text-destructive"
        >
          {error}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >
            Search again
          </Button>
        </p>
      )}
      {!data && !error && (
        <p className="text-sm text-muted-foreground">Searching the texts...</p>
      )}
      {data && (
        <>
          {!readOnly && !showDismissed && data.total > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {data.linkable > 0 && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void link({ all })}
                >
                  {sharedName
                    ? `Link all ${data.linkable} to this record`
                    : `Link all ${data.linkable}`}
                </Button>
              )}
              {target && data.linkable > 1 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void link({ all: { ...all, firstInEachText: true } })
                  }
                >
                  Link the first in each text
                </Button>
              )}
              {selected.size > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void linkSelected()}
                >
                  Link {selected.size} selected
                </Button>
              )}
              {data.linkable > 0 && data.linkable < data.total && (
                <span className="text-xs text-muted-foreground">
                  Link all leaves out shared names, less sure places, and those
                  with a warning.
                </span>
              )}
            </div>
          )}
          {data.total === 0 && (
            <p className="text-sm text-muted-foreground">
              {showDismissed
                ? "You haven't said no to any place here."
                : "No names without a link here."}
            </p>
          )}
          <PlaceGroup
            places={data.places.filter(({ sure }) => sure)}
            render={renderPlace}
          />
          <PlaceGroup
            title="Less sure"
            places={data.places.filter(({ sure }) => !sure)}
            render={renderPlace}
          />
          {data.total > data.places.length && (
            <p className="text-sm text-muted-foreground">
              These are the first {data.places.length} of {data.total}. The
              others follow once these are linked or dismissed.
            </p>
          )}
          {(showDismissed || data.dismissed > 0) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowDismissed((shown) => !shown)}
            >
              {showDismissed
                ? "Back to the places on offer"
                : `Show ${counted(data.dismissed, "place")} you said no to`}
            </Button>
          )}
        </>
      )}
    </div>
  );

  function renderPlace(place: UnlinkedNamePlace) {
    const candidate = meantBy(place);
    const canLink = !readOnly && !showDismissed && !!candidate?.link;
    const warned = !!candidate?.warning;
    return (
      <li key={place.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
        {!readOnly && !showDismissed && (
          <Checkbox
            className="mt-0.5"
            aria-label={`Select "${place.words}" in ${place.source.title}`}
            // A place with a warning is linked on its own, beside the warning.
            disabled={busy || !canLink || warned}
            checked={selected.has(place.id)}
            onCheckedChange={(checked) =>
              setSelected((before) => {
                const next = new Set(before);
                if (checked) next.add(place.id);
                else next.delete(place.id);
                return next;
              })
            }
          />
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
            <Link
              href={appHrefForSource(projectSlug, place.source)}
              className="text-sm font-medium text-foreground hover:underline"
            >
              {place.source.title}
            </Link>
            {sourceLabel(place.source)}
            {place.source.parent ? ` in ${place.source.parent.title}` : ""}
            {" · "}
            {fieldLabel(place.field)}
            {place.inSection ? ", secret section" : ""}
            {target && (
              <Link
                href={`/projects/${projectSlug}/unlinked?in=${place.source.model}:${place.source.id}`}
                className="hover:text-foreground hover:underline"
              >
                All names in this text
              </Link>
            )}
          </p>
          <p className="text-sm break-words">
            {place.before}
            <mark className="rounded-sm bg-primary/20 px-0.5 text-foreground">
              {place.words}
            </mark>
            {place.after}
          </p>
          {place.candidates.length > 1 ? (
            <CandidateChoice
              place={place}
              value={candidate ? targetKey(candidate) : null}
              disabled={busy || readOnly}
              onChoose={(key) =>
                setChosen((before) => ({ ...before, [place.id]: key }))
              }
            />
          ) : (
            candidate &&
            candidate.target.name !== place.words && (
              <p className="text-xs text-muted-foreground">
                Means {recordLabel(candidate.target)}
              </p>
            )
          )}
          {candidate && !candidate.link && (
            <p className="text-xs text-muted-foreground">
              Another record of the same type has this name. Give{" "}
              {candidate.target.name} another name to link it.
            </p>
          )}
          {candidate?.warning && !showDismissed && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {warningText(candidate)}
            </p>
          )}
          {!readOnly && (
            <div className="flex flex-wrap gap-1">
              {showDismissed ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void dismiss(place, false)}
                >
                  {place.candidates.some((c) => c.dismissed === "name")
                    ? `Offer "${place.candidates[0]!.name}" again everywhere`
                    : "Offer again"}
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !canLink}
                    onClick={() =>
                      void link({
                        places: [{ id: place.id, target: refOf(candidate!) }],
                        warningsSeen: warned,
                      })
                    }
                  >
                    {warned ? "Link anyway" : "Link"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void dismiss(place, true)}
                  >
                    Not this one
                  </Button>
                  {candidate && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void dismiss(place, true, candidate.name)}
                    >
                      Never &quot;{candidate.name}&quot;
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </li>
    );
  }
}

function PlaceGroup({
  title,
  places,
  render,
}: {
  title?: string;
  places: UnlinkedNamePlace[];
  render: (place: UnlinkedNamePlace) => React.ReactNode;
}) {
  if (!places.length) return null;
  return (
    <div>
      {title && (
        <h3 className="mb-3 text-sm font-medium text-muted-foreground">
          {title}
        </h3>
      )}
      <ul className="divide-y">{places.map(render)}</ul>
    </div>
  );
}

function CandidateChoice({
  place,
  value,
  disabled,
  onChoose,
}: {
  place: UnlinkedNamePlace;
  value: string | null;
  disabled: boolean;
  onChoose: (key: string) => void;
}) {
  const items = place.candidates.map((candidate) => ({
    value: targetKey(candidate),
    label: recordLabel(candidate.target),
  }));
  return (
    <Select
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(key) => key && onChoose(key)}
    >
      <SelectTrigger
        size="sm"
        className="max-w-full"
        aria-label={`Which record "${place.words}" means`}
      >
        <SelectValue placeholder="Choose which one" />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A record's name with its type, for records that share a name. */
export function recordLabel({
  name,
  kind,
  itemTypeName,
}: UnlinkedNameCandidate["target"]): string {
  const type = itemTypeName ?? kind[0] + kind.slice(1).toLowerCase();
  return `${name} (${type})`;
}

function linkedText({ linked, gone, remaining }: LinkUnlinkedNamesResult) {
  return [
    linked ? `Linked ${counted(linked, "place")}.` : "Nothing was linked.",
    gone
      ? `${counted(gone, "place")} had changed since, so ${gone === 1 ? "it was" : "they were"} left alone.`
      : "",
    remaining
      ? `${counted(remaining, "place")} are left, because one action changes a limited number of texts. Link all again to go on.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function warningText({ warning, target, name }: UnlinkedNameCandidate) {
  const who = {
    public: "Readers of the public wiki",
    players: "Players",
  };
  const readers = warning!.readers.map((reader, i) =>
    i ? who[reader].toLowerCase() : who[reader],
  );
  const hidden =
    warning!.hidden === "record"
      ? `${target.name} is hidden from them`
      : `the name "${name}" is hidden from them`;
  return `${readers.join(" and ")} may be able to read this text, and ${hidden}. A link could give that away.`;
}
