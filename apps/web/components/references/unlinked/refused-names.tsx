"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { RefusedName } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { api } from "@/lib/api";
import { useWorldReadOnly } from "@/lib/project-context";
import { counted } from "./counted";
import { patiently } from "./in-turn";
import { NameRow } from "./name-row";
import {
  errorMessage,
  LEFT_UNLINKED_ID,
  recordLabel,
  UnlinkedPlaceList,
} from "./place-list";
import { refusedKey, type RefusalChange } from "./places";

/** The names that a world's authors said no to, to look at or take back. */
export function RefusedNames({
  projectSlug,
  refused,
  revisions,
  onRefusal,
}: {
  projectSlug: string;
  refused: RefusedName[];
  /** For each name's key, a number that goes up when its places changed. */
  revisions: Record<string, number>;
  onRefusal: (change: RefusalChange) => void;
}) {
  const section = useRef<HTMLElement>(null);
  // A link from another page arrives before the world's texts are searched.
  useEffect(() => {
    if (window.location.hash === `#${LEFT_UNLINKED_ID}`) {
      section.current?.scrollIntoView();
    }
  }, []);
  return (
    <section ref={section} id={LEFT_UNLINKED_ID} className="scroll-mt-20">
      <h2 className="mb-1 text-base font-semibold">Names left unlinked</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        The world&apos;s authors chose not to link these. Each choice counts for
        every author, and any author can take it back.
      </p>
      <ul className="divide-y rounded-lg border">
        {refused.map((name) => (
          <RefusedRow
            key={refusedKey(name)}
            projectSlug={projectSlug}
            refused={name}
            revision={revisions[refusedKey(name)] ?? 0}
            onRefusal={onRefusal}
          />
        ))}
      </ul>
    </section>
  );
}

function RefusedRow({
  projectSlug,
  refused: { target, name, never, places: counts },
  revision,
  onRefusal,
}: {
  projectSlug: string;
  refused: RefusedName;
  revision: number;
  onRefusal: (change: RefusalChange) => void;
}) {
  // What the opened list last found, which is newer than the count.
  const [last, setLast] = useState<{ total: number; revision: number } | null>(
    null,
  );
  const places = last?.revision === revision ? last.total : counts;
  return (
    <NameRow
      name={name}
      record={`for ${recordLabel(target)}`}
      note={
        never
          ? "Never suggested"
          : places > 0 && `${counted(places, "place")} refused`
      }
    >
      {never && places === 0 ? (
        <AllowAgain
          projectSlug={projectSlug}
          target={target}
          name={name}
          onAllowed={() =>
            onRefusal({
              dismissed: false,
              by: "name",
              names: [{ target, name }],
              places: 0,
            })
          }
        />
      ) : (
        <RefusedPlaces revision={revision}>
          <UnlinkedPlaceList
            projectSlug={projectSlug}
            query={{ target, refusedName: name }}
            onLoaded={({ total }) => setLast({ total, revision })}
            onRefusal={onRefusal}
          />
        </RefusedPlaces>
      )}
    </NameRow>
  );
}

/**
 * The places of an opened name. After a change from another list they are
 * searched for again when the author asks, and not after each refusal: each
 * search reads the whole world.
 */
function RefusedPlaces({
  revision,
  children,
}: {
  revision: number;
  children: React.ReactNode;
}) {
  const [shown, setShown] = useState(revision);
  if (shown === revision) return <Fragment key={shown}>{children}</Fragment>;
  return (
    <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      The refused places of this name have changed.
      <Button size="sm" variant="outline" onClick={() => setShown(revision)}>
        Show them
      </Button>
    </p>
  );
}

/** For a name that no text has at present, so there is no place to show. */
function AllowAgain({
  projectSlug,
  target,
  name,
  onAllowed,
}: Pick<RefusedName, "target" | "name"> & {
  projectSlug: string;
  onAllowed: () => void;
}) {
  const readOnly = useWorldReadOnly();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allow = async () => {
    setSaving(true);
    setError(null);
    try {
      await patiently(() =>
        api(`/projects/${projectSlug}/references/unlinked/dismissals`, {
          method: "PUT",
          body: JSON.stringify({
            targets: [{ model: target.model, id: target.id }],
            name,
            dismissed: false,
          }),
        }),
      );
      onAllowed();
    } catch (err) {
      setError(errorMessage(err, "Couldn't save your answer."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <p className="text-sm text-muted-foreground">
        No text has this name without a link at present.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!readOnly && (
        <Button
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => void allow()}
        >
          Offer &quot;{name}&quot; again everywhere
        </Button>
      )}
    </>
  );
}
