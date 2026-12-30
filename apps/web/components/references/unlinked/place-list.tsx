"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type {
  DismissUnlinkedNameResult,
  LinkUnlinkedNamesRequest,
  LinkUnlinkedNamesResult,
  ReferenceTargetModel,
  ShownUnlinkedPlaces,
  TextRecordRef,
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
import { atOnce, inTurn, patiently } from "./in-turn";
import {
  inGroups,
  MOST_LEFT,
  RECORDS_AT_ONCE,
  type RefusalChange,
  withRecordsReadAgain,
} from "./places";

/** The places of a record's names, or the names in a record's texts. */
export type PlacesQuery =
  | {
      target: { model: ReferenceTargetModel; id: string; name: string };
      /** A name several records have, taken to mean the target. */
      sharedName?: string;
      /** Only the places of this name of the target that authors refused. */
      refusedName?: string;
    }
  | { source: TextRecordRef };

const targetKey = ({ target }: UnlinkedNameCandidate) =>
  `${target.model}:${target.id}`;

const refOf = ({ target: { model, id } }: UnlinkedNameCandidate) => ({
  model,
  id,
});

const SEARCHING = "Searching the texts...";

/** Where the Unlinked names page lists what authors said no to. */
export const LEFT_UNLINKED_ID = "left-unlinked";

export const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

function searchOf(
  query: PlacesQuery,
  dismissed: boolean,
  records?: TextRecordRef[],
): string {
  const sources = records ?? ("source" in query ? [query.source] : []);
  const search = new URLSearchParams(
    "target" in query
      ? { targetModel: query.target.model, targetId: query.target.id }
      : {},
  );
  for (const { model, id } of sources)
    search.append("source", `${model}:${id}`);
  if ("target" in query && query.sharedName) {
    search.set("sharedName", query.sharedName);
  }
  if ("target" in query && query.refusedName) {
    search.set("name", query.refusedName);
  }
  if (dismissed) search.set("dismissed", "true");
  return search.toString();
}

/** Links that were added together, in one or more history entries. */
interface Linked {
  key: number;
  text: string;
  entryIds: string[];
  records: TextRecordRef[];
}

/**
 * Places where a name is written without a link, to link or to say no to.
 * `onChanged` runs after texts changed, so a page can read its record again,
 * and `onRefusal` after an author said no or took that back. Another
 * `revision` searches anew.
 */
export function UnlinkedPlaceList({
  projectSlug,
  query,
  revision = 0,
  onLoaded,
  onChanged,
  onRefusal,
}: {
  projectSlug: string;
  query: PlacesQuery;
  revision?: number;
  onLoaded?: (found: UnlinkedNamePlaces) => void;
  onChanged?: () => void;
  onRefusal?: (change: RefusalChange) => void;
}) {
  const refusedName = "target" in query ? query.refusedName : undefined;
  const readOnly = useWorldReadOnly();
  const base = `/projects/${projectSlug}/references/unlinked`;
  const [wantsDismissed, setWantsDismissed] = useState(!!refusedName);
  const [reload, setReload] = useState(0);
  const search = searchOf(query, wantsDismissed);
  const [found, setFound] = useState<{
    data: UnlinkedNamePlaces;
    dismissed: boolean;
  } | null>(null);
  /** The search that was answered last, whether well or not. */
  const [answered, setAnswered] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** What is being done, for as long as it takes. */
  const [working, setWorking] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** The record chosen for a place that several may be meant by. */
  const [chosen, setChosen] = useState<Record<string, string>>({});
  /** What was linked here, the last first. */
  const [linked, setLinked] = useState<Linked[]>([]);
  const nextKey = useRef(0);
  /** What an author just said no to, until something else is done. */
  const [saidNo, setSaidNo] = useState<string | null>(null);
  // The list stays in view while a new one is on its way, but can't be used.
  const searchKey = `${reload} ${revision} ${base} ${search}`;
  const busy = answered !== searchKey || working !== null;
  const isWholeWorld = !("source" in query);
  /** The search that the list shows, or that is on its way. */
  const currentSearch = useRef(searchKey);

  const show = (data: UnlinkedNamePlaces, dismissed: boolean) => {
    setFound({ data, dismissed });
    setSelected(new Set());
    if (!dismissed || refusedName) onLoaded?.(data);
  };

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    currentSearch.current = searchKey;
    const load = () =>
      api<UnlinkedNamePlaces>(`${base}/places?${search}`, { signal });
    (isWholeWorld ? inTurn(signal, load) : atOnce(load, signal))
      .then((data) => {
        if (signal.aborted) return;
        show(data, wantsDismissed);
        setError(null);
      })
      .catch((err: unknown) => {
        if (signal.aborted) return;
        setError(errorMessage(err, "Couldn't search the texts."));
      })
      .finally(() => {
        if (!signal.aborted) setAnswered(searchKey);
      });
    return () => request.abort();
    // onLoaded is told of each answer once, whichever function it is by then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, search, reload, revision]);

  /** The list as it is shown, for the API to answer a change with its share. */
  const shownList = (): ShownUnlinkedPlaces => ({
    ...("target" in query && {
      target: { model: query.target.model, id: query.target.id },
      sharedName: query.sharedName,
      name: query.refusedName,
    }),
    dismissed: found?.dismissed ?? false,
  });

  /**
   * Brings the list up to date after these records changed, with what the
   * answer to the change says they have now. Without that it reads only them
   * again when it can. It searches everything anew when other places have to
   * come up, or when the list was replaced meanwhile.
   */
  const update = async (
    records: TextRecordRef[],
    answer: UnlinkedNamePlaces | null = null,
  ) => {
    if (!found || !records.length) return;
    // Another search began since, and may have missed this change.
    const isReplaced = () => currentSearch.current !== searchKey;
    const { data, dismissed } = found;
    const readAgain = () => {
      setWorking(SEARCHING);
      return atOnce(() =>
        api<UnlinkedNamePlaces>(
          `${base}/places?${searchOf(query, dismissed, records)}`,
        ),
      );
    };
    // A whole search that fails says so itself.
    const read =
      answer ??
      (records.length <= RECORDS_AT_ONCE && !isReplaced()
        ? await readAgain().catch(() => null)
        : null);
    const updated = read && withRecordsReadAgain(data, records, read);
    if (updated && !isReplaced()) show(updated, dismissed);
    else setReload((n) => n + 1);
  };

  const act = async (
    what: string,
    work: () => Promise<void>,
    fallback: string,
  ) => {
    setWorking(what);
    setError(null);
    setSaidNo(null);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err, fallback));
    } finally {
      setWorking(null);
    }
  };

  /** Sends link requests until `next` has none, as one thing to undo. */
  const link = (
    next: (last: LinkUnlinkedNamesResult | null) => {
      request: LinkUnlinkedNamesRequest;
      of: number;
    } | null,
  ) =>
    act(
      "Adding links...",
      async () => {
        const sum = { linked: 0, gone: 0 };
        const entryIds: string[] = [];
        const records: TextRecordRef[] = [];
        let last: LinkUnlinkedNamesResult | null = null;
        let steps = 0;
        try {
          for (let step = next(null); step; step = next(last)) {
            if (last) {
              setWorking(
                `Linked ${sum.linked} of ${counted(step.of, "place")}...`,
              );
            }
            const body = JSON.stringify(step.request);
            last = await patiently(() =>
              api<LinkUnlinkedNamesResult>(`${base}/link`, {
                method: "POST",
                body,
              }),
            );
            steps++;
            sum.linked += last.linked;
            sum.gone += last.gone;
            records.push(...last.changed);
            if (last.historyEntryId) entryIds.push(last.historyEntryId);
          }
        } finally {
          // What was linked before a failure can be undone as well.
          if (last) {
            const key = nextKey.current++;
            setLinked((before) => [
              { key, text: linkedText(sum), entryIds, records },
              ...before.filter((earlier) => earlier.entryIds.length),
            ]);
          }
          if (sum.linked) onChanged?.();
          if (sum.gone) setReload((n) => n + 1);
          else await update(records, steps === 1 ? last?.places : null);
        }
      },
      "Couldn't add the links.",
    );

  const linkPlaces = (
    places: { place: UnlinkedNamePlace; candidate: UnlinkedNameCandidate }[],
    warningsSeen: boolean,
  ) => {
    const groups = inGroups(places, ({ place }) => place.source);
    const shown = groups.length === 1 ? shownList() : undefined;
    return link(() => {
      const group = groups.shift();
      return group
        ? {
            of: places.length,
            request: {
              places: group.map(({ place, candidate }) => ({
                id: place.id,
                target: refOf(candidate),
              })),
              warningsSeen,
              shown,
            },
          }
        : null;
    });
  };

  const linkAll = (all: NonNullable<LinkUnlinkedNamesRequest["all"]>) => {
    let done = 0;
    let of = 0;
    let left: TextRecordRef[] = [];
    let leftAreAll = false;
    let isWhole = true;
    // More records take several steps, and a search at the end.
    const shown =
      found && found.data.byRecord.length <= RECORDS_AT_ONCE
        ? shownList()
        : undefined;
    return link((last) => {
      if (last) {
        done += last.linked;
        if (isWhole) {
          of = done + last.remaining;
          left = [...last.left];
          leftAreAll = left.length < MOST_LEFT;
        }
        if (!left.length && leftAreAll) return null;
      }
      isWhole = !left.length;
      const sources = left.splice(0, RECORDS_AT_ONCE);
      return {
        of,
        request: { all: isWhole ? all : { ...all, sources }, shown },
      };
    });
  };

  const undo = ({ key, entryIds, records }: Linked) =>
    act(
      "Taking the links back...",
      async () => {
        const open = [...entryIds];
        try {
          while (open.length) {
            await api(`/projects/${projectSlug}/history/${open.at(-1)}/undo`, {
              method: "POST",
            });
            open.pop();
          }
        } finally {
          setLinked((all) =>
            all.map((action) =>
              action.key !== key
                ? action
                : {
                    ...action,
                    entryIds: open,
                    text: open.length
                      ? action.text
                      : "The links were taken back.",
                  },
            ),
          );
          if (open.length < entryIds.length) {
            onChanged?.();
            await update(records);
          }
        }
      },
      "Couldn't undo the links.",
    );

  const dismiss = (
    place: UnlinkedNamePlace,
    dismissed: boolean,
    name?: string,
  ) =>
    act(
      "Saving your answer...",
      async () => {
        const { candidates, byName } = dismissed
          ? {
              candidates: name
                ? place.candidates.filter((c) => c.name === name)
                : place.candidates,
              byName: name,
            }
          : refusalOf(place);
        const { data } = found!;
        const isWhole = data.total <= data.places.length;
        /** The records whose places change; null when others must come up. */
        const changed = !byName
          ? [place.source]
          : isWhole
            ? data.byRecord
            : null;
        const sources =
          changed && changed.length <= RECORDS_AT_ONCE
            ? changed.map(({ model, id }) => ({ model, id }))
            : null;
        const answer = await patiently(() =>
          api<DismissUnlinkedNameResult>(`${base}/dismissals`, {
            method: "PUT",
            body: JSON.stringify({
              targets: candidates.map(refOf),
              ...(byName ? { name: byName } : { place: place.id }),
              dismissed,
              ...(sources && { shown: { ...shownList(), sources } }),
            }),
          }),
        );
        if (dismissed) {
          setSaidNo(saidNoText(place, candidates.length, byName));
        }
        onRefusal?.({
          dismissed,
          by: byName ? "name" : "place",
          names: candidates.map(({ target, name }) => ({ target, name })),
          places: byName
            ? data.places.filter((other) =>
                other.candidates.some((c) => c.name === byName),
              ).length
            : place.alike,
        });
        // Nothing is left of a refused name that was taken back.
        if (refusedName && byName) return;
        if (changed) await update(changed, answer.places);
        else setReload((n) => n + 1);
      },
      "Couldn't save your answer.",
    );

  const target = "target" in query ? query.target : null;
  const sharedName = "target" in query ? query.sharedName : undefined;
  const data = found?.data ?? null;
  const showDismissed = found?.dismissed ?? false;

  /** The refusal that hides a place, which "Offer again" takes back. */
  const refusalOf = (place: UnlinkedNamePlace) => {
    const asked = target && `${target.model}:${target.id}`;
    const first =
      place.candidates.find((candidate) => targetKey(candidate) === asked) ??
      place.candidates.find(({ dismissed }) => dismissed === "name") ??
      place.candidates[0]!;
    const byName = first.dismissed === "name" ? first.name : undefined;
    return {
      byName,
      // A list of one record's refusals takes back that record's alone.
      candidates: refusedName
        ? [first]
        : place.candidates.filter(
            ({ dismissed, name }) =>
              dismissed === first.dismissed && (!byName || name === byName),
          ),
    };
  };
  /** The candidate a place would be linked to, once that is clear. */
  const meantBy = (place: UnlinkedNamePlace) => {
    const asked = target && `${target.model}:${target.id}`;
    const key = chosen[place.id] ?? asked;
    return place.candidates.length === 1
      ? place.candidates[0]
      : place.candidates.find((candidate) => targetKey(candidate) === key);
  };
  const linkSelected = () =>
    linkPlaces(
      (data?.places ?? []).flatMap((place) => {
        const candidate = meantBy(place);
        return selected.has(place.id) && candidate
          ? [{ place, candidate }]
          : [];
      }),
      false,
    );
  const all = target
    ? { target: { model: target.model, id: target.id }, sharedName }
    : { sources: [(query as { source: TextRecordRef }).source] };

  return (
    <div className="space-y-4" aria-busy={busy}>
      <div role="status" className="space-y-2 text-sm empty:hidden">
        {linked.map((action) => (
          <p key={action.key} className="flex flex-wrap items-center gap-3">
            {action.text}
            {action.entryIds.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void undo(action)}
              >
                Undo
              </Button>
            )}
          </p>
        ))}
        {saidNo && (
          <p className="text-muted-foreground">
            {saidNo} You can change that under{" "}
            <Link
              href={`/projects/${projectSlug}/unlinked#${LEFT_UNLINKED_ID}`}
              className="underline underline-offset-4 hover:text-foreground"
            >
              Names left unlinked
            </Link>
            .
          </p>
        )}
        {busy && !error && (
          <p className="text-muted-foreground">{working ?? SEARCHING}</p>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-3 text-sm text-destructive"
        >
          {error}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setReload((n) => n + 1)}
          >
            Search again
          </Button>
        </p>
      )}
      {data && (
        <>
          {!readOnly && !showDismissed && data.total > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {data.linkable > 0 && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void linkAll(all)}
                >
                  {sharedName
                    ? `Link all ${data.linkable} to this record`
                    : `Link all ${data.linkable}`}
                </Button>
              )}
              {data.linkableFirsts > 0 &&
                data.linkableFirsts < data.linkable && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void linkAll({ ...all, firstInEachText: true })
                    }
                  >
                    Link only the first in each text ({data.linkableFirsts})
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
                  Link all leaves out shared and secret names, less sure places,
                  and those with a warning.
                </span>
              )}
            </div>
          )}
          {data.total === 0 && (
            <p className="text-sm text-muted-foreground">
              {showDismissed
                ? "No author said no to a place here."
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
          {!refusedName && (showDismissed || data.dismissed > 0) && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setWantsDismissed(!showDismissed)}
            >
              {showDismissed
                ? "Back to the places on offer"
                : `Show ${counted(data.dismissed, "place")} an author said no to`}
            </Button>
          )}
        </>
      )}
    </div>
  );

  function renderPlace(place: UnlinkedNamePlace) {
    const candidate = meantBy(place);
    const canLink = !readOnly && !showDismissed && !!candidate?.link;
    const warned = !!candidate?.link && !!candidate.warning;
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
                className="underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-foreground"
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
          {place.candidates.length > 1 && !refusedName ? (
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
          {place.moreCandidates > 0 && (
            <p className="text-xs text-muted-foreground">
              {counted(place.moreCandidates, "more record")} with this name{" "}
              {place.moreCandidates === 1 ? "isn't" : "aren't"} listed. To link
              one of them, search from its own page.
            </p>
          )}
          {candidate?.link && !showDismissed && (
            <p className="text-xs text-muted-foreground">
              The text will have{" "}
              <code className="break-all">{candidate.link}</code>
            </p>
          )}
          {candidate?.noLink && (
            <p className="text-xs text-muted-foreground">
              {noLinkText(candidate)}
            </p>
          )}
          {warned && !showDismissed && (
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
                  {refusalOf(place).byName
                    ? `Offer "${refusalOf(place).byName}" again everywhere`
                    : place.alike > 1
                      ? `Offer these ${place.alike} again`
                      : "Offer again"}
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !canLink}
                    onClick={() =>
                      void linkPlaces(
                        [{ place, candidate: candidate! }],
                        warned,
                      )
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
                    {place.alike > 1
                      ? `Not these ${place.alike}, which read the same`
                      : "Not this one"}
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

function linkedText({ linked, gone }: { linked: number; gone: number }) {
  return [
    linked ? `Linked ${counted(linked, "place")}.` : "Nothing was linked.",
    gone
      ? `${counted(gone, "place")} had changed since, so ${gone === 1 ? "it was" : "they were"} left alone.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** What a no covers: a place, or a name, of the records that were listed. */
function saidNoText(
  { alike, moreCandidates }: UnlinkedNamePlace,
  listed: number,
  name?: string,
) {
  if (moreCandidates) {
    const records = `${counted(listed, "record")} listed`;
    return name
      ? `"${name}" won't be suggested for the ${records}.`
      : `The ${records} won't be suggested here.`;
  }
  if (name) return `"${name}" won't be suggested anywhere.`;
  return alike > 1
    ? `These ${alike} places won't be suggested.`
    : "This place won't be suggested.";
}

function noLinkText({ noLink, target }: UnlinkedNameCandidate) {
  switch (noLink) {
    case "shared":
      return `Another record of the same type has this name. Give ${target.name} another name to link it.`;
    case "brackets":
      return "This name has brackets that would break a link. Give the record another name to link it.";
    case "hidden":
      return `People who can read this text can't see every name of ${target.name}, and a link would tell them who is meant.`;
  }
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
