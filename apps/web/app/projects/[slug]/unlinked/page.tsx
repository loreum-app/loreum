"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type {
  ReferenceTarget,
  UnlinkedNameCounts,
  UnlinkedNamePlaces,
  UnlinkedNamesSummary,
} from "@loreum/types";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@loreum/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { ChevronRight } from "lucide-react";
import { LoadFailure } from "@/components/load-failure";
import { counted } from "@/components/references/unlinked/counted";
import {
  recordLabel,
  UnlinkedPlaceList,
} from "@/components/references/unlinked/place-list";
import { api, ApiError } from "@/lib/api";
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
    <div className="mx-auto max-w-4xl px-4 py-10">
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
    </div>
  );
}

function WholeWorld({ slug }: { slug: string }) {
  const [summary, setSummary] = useState<UnlinkedNamesSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    api<UnlinkedNamesSummary>(`/projects/${slug}/references/unlinked`)
      .then((loaded) => {
        if (stale) return;
        setSummary(loaded);
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError ? err.message : "Couldn't search the texts.",
        );
      });
    return () => {
      stale = true;
    };
  }, [slug, attempt]);

  if (error) {
    return (
      <LoadFailure message={error} onRetry={() => setAttempt((n) => n + 1)} />
    );
  }
  if (!summary) {
    return (
      <p className="text-sm text-muted-foreground">
        Searching the world&apos;s texts...
      </p>
    );
  }
  const { named, shared, total } = summary;
  if (!total) {
    return (
      <p className="text-sm text-muted-foreground">
        Every name in your texts that matches a record is linked.
      </p>
    );
  }
  return (
    <div className="space-y-10">
      {named.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {named.map(({ target, ...counts }) => (
            <Group
              key={`${target.model}:${target.id}`}
              slug={slug}
              name={target.name}
              counts={counts}
              candidates={[target]}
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
    </div>
  );
}

/** One name of the list, which opens to its places. */
function Group({
  slug,
  name,
  counts,
  candidates,
}: {
  slug: string;
  name: string;
  counts: UnlinkedNameCounts;
  candidates: ReferenceTarget[];
}) {
  const shared = candidates.length > 1;
  const [open, setOpen] = useState(false);
  const [meant, setMeant] = useState(candidates[0]!.id);
  // What the opened list last found, which is newer than the summary.
  const [found, setFound] = useState<UnlinkedNamePlaces | null>(null);
  const target = candidates.find(({ id }) => id === meant)!;
  const places = found?.total ?? counts.places;
  const records = found?.records ?? counts.records;
  const items = candidates.map((candidate) => ({
    value: candidate.id,
    label: recordLabel(candidate),
  }));
  return (
    <li>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="group flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90"
          />
          <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
          {places > 0 && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {counted(places, "place")} in {counted(records, "text")}
            </span>
          )}
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 border-t px-4 py-4">
          {shared && (
            <Select
              items={items}
              value={meant}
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
            onLoaded={setFound}
          />
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
