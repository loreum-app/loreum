"use client";

import { Suspense, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type {
  ReferenceTarget,
  UnlinkedNameCounts,
  UnlinkedNamePlaces,
} from "@loreum/types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { LoadFailure } from "@/components/load-failure";
import { counted } from "@/components/references/unlinked/counted";
import { NameRow } from "@/components/references/unlinked/name-row";
import {
  recordLabel,
  UnlinkedPlaceList,
} from "@/components/references/unlinked/place-list";
import {
  refusedKey,
  type RefusalChange,
} from "@/components/references/unlinked/places";
import { RefusedNames } from "@/components/references/unlinked/refused-names";
import {
  namedKey,
  sharedKey,
  useUnlinkedSummary,
} from "@/components/references/unlinked/use-unlinked-summary";
import { useMembership } from "@/lib/membership-context";
import { useRouteParams } from "@/lib/use-route-params";

export default function UnlinkedNamesPage() {
  return (
    <Suspense>
      <UnlinkedNames />
    </Suspense>
  );
}

function UnlinkedNames() {
  const { slug } = useRouteParams<{ slug: string }>();
  // "?in=Scene:<id>" shows the names in one record's texts.
  const [model, id] = (useSearchParams().get("in") ?? "").split(":");
  const membership = useMembership();
  if (membership?.role === "PLAYER") {
    return (
      <p className="py-24 text-center text-muted-foreground">
        Only authors can look for unlinked names.
      </p>
    );
  }
  return (
    <>
      <h1>Unlinked names</h1>
      <p className="mt-1 mb-8 text-sm text-muted-foreground">
        {model && id
          ? "Names in this text that match a record and aren't linked to it yet."
          : "Names in your texts that match a record and aren't linked to it yet."}
      </p>
      {model && id ? (
        <>
          <UnlinkedPlaceList
            projectSlug={slug}
            query={{ source: { model, id } }}
          />
          <p className="mt-8 text-sm">
            <Link
              href={`/projects/${slug}/unlinked`}
              className="text-muted-foreground hover:text-foreground hover:underline"
            >
              See the whole world
            </Link>
          </p>
        </>
      ) : (
        <WholeWorld slug={slug} />
      )}
    </>
  );
}

function WholeWorld({ slug }: { slug: string }) {
  const { summary, error, searching, revisions, retry, applyRefusal } =
    useUnlinkedSummary(slug);
  /** Goes up for a refused name that changed outside its own list. */
  const [refusedRevisions, setRefusedRevisions] = useState<
    Record<string, number>
  >({});
  const [offeredAgain, setOfferedAgain] = useState<string | null>(null);
  const status = useRef<HTMLParagraphElement>(null);

  const onChange = (change: RefusalChange, isFromRefused: boolean) => {
    applyRefusal(change);
    if (!isFromRefused) {
      setRefusedRevisions((before) => {
        const next = { ...before };
        for (const name of change.names) {
          next[refusedKey(name)] = (next[refusedKey(name)] ?? 0) + 1;
        }
        return next;
      });
    }
    setOfferedAgain(
      change.dismissed ? null : `"${change.names[0]!.name}" is offered again.`,
    );
    // The row can be gone, and with it the button that had the focus.
    if (isFromRefused) status.current?.focus({ preventScroll: true });
  };

  if (error && !summary) {
    return <LoadFailure message={error} onRetry={retry} />;
  }
  if (!summary) {
    return (
      <p className="text-sm text-muted-foreground">
        Searching the world&apos;s texts...
      </p>
    );
  }
  const { named, shared, total, refused } = summary;
  const onRefusal = (change: RefusalChange) => onChange(change, false);
  return (
    <div className="space-y-10">
      {!total && (
        <p className="text-sm text-muted-foreground">
          {refused.length
            ? "No other names in your texts are waiting for a link."
            : "Every name in your texts that matches a record is linked."}
        </p>
      )}
      {named.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {named.map(({ target, ...counts }) => (
            <Group
              key={namedKey(target)}
              slug={slug}
              name={target.name}
              counts={counts}
              candidates={[target]}
              revision={revisions[namedKey(target)] ?? 0}
              onRefusal={onRefusal}
            />
          ))}
        </ul>
      )}
      {shared.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-semibold">
            Names several records have
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Choose which record is meant.
          </p>
          <ul className="divide-y rounded-lg border">
            {shared.map(({ name, candidates, ...counts }) => (
              <Group
                key={name}
                slug={slug}
                name={name}
                counts={counts}
                candidates={candidates}
                revision={revisions[sharedKey(name)] ?? 0}
                onRefusal={onRefusal}
              />
            ))}
          </ul>
        </section>
      )}
      {named.length + shared.length < total && (
        <p className="text-sm text-muted-foreground">
          These are the {named.length + shared.length} names with the most
          places, of {total} in all.
        </p>
      )}
      <div className="space-y-4">
        <p
          ref={status}
          role="status"
          tabIndex={-1}
          className="text-sm text-muted-foreground outline-none"
        >
          {offeredAgain}
          {searching && " Searching the world's texts again..."}
        </p>
        {error && <LoadFailure message={error} onRetry={retry} />}
        {refused.length > 0 && (
          <RefusedNames
            projectSlug={slug}
            refused={refused}
            revisions={refusedRevisions}
            onRefusal={(change) => onChange(change, true)}
          />
        )}
      </div>
    </div>
  );
}

/** One name of the list, which opens to its places. */
function Group({
  slug,
  name,
  counts,
  candidates,
  revision,
  onRefusal,
}: {
  slug: string;
  name: string;
  counts: UnlinkedNameCounts;
  candidates: ReferenceTarget[];
  revision: number;
  onRefusal: (change: RefusalChange) => void;
}) {
  const shared = candidates.length > 1;
  const [meant, setMeant] = useState(candidates[0]!.id);
  // What the opened list last found, which is newer than the summary it
  // belongs to.
  const [last, setLast] = useState<{
    found: UnlinkedNamePlaces;
    revision: number;
  } | null>(null);
  const found = last?.revision === revision ? last.found : null;
  // A new search of the world may not have the chosen record any more.
  const target = candidates.find(({ id }) => id === meant) ?? candidates[0]!;
  const places = found?.total ?? counts.places;
  const records = found?.records ?? counts.records;
  const items = candidates.map((candidate) => ({
    value: candidate.id,
    label: recordLabel(candidate),
  }));
  return (
    <NameRow
      name={name}
      note={
        places > 0 &&
        `${counted(places, "place")} in ${counted(records, "text")}`
      }
    >
      {shared && (
        <Select
          items={items}
          value={target.id}
          onValueChange={(id) => id && setMeant(id)}
        >
          <SelectTrigger aria-label={`Which record "${name}" means`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <UnlinkedPlaceList
        // A choice made for one record isn't one for the next.
        key={target.id}
        projectSlug={slug}
        query={{ target, sharedName: shared ? name : undefined }}
        revision={revision}
        onLoaded={(found) => setLast({ found, revision })}
        onRefusal={onRefusal}
      />
    </NameRow>
  );
}
