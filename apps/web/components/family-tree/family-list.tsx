import Link from "next/link";
import { Lock, PanelRight } from "lucide-react";
import type { FamilyPerson } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { EntityThumb } from "@/components/wiki/entity-image";
import {
  childNote,
  generations,
  lifeText,
  otherFamilies,
  relativeGroups,
} from "@/lib/family-tree/describe";
import type { FamilyGraph } from "@/lib/family-tree/graph";
import { countOf } from "@/lib/family-tree/words";
import { cn } from "@/lib/utils";

/** How many of each kind of relative an entry names. */
const NAMED = 12;

const entryId = (person: FamilyPerson) => `family-${person.slug}`;

/**
 * The family in words: everyone connected to the person at the center, by
 * generation, each with their close relatives. The names lead to each
 * other's entries, so the list works without JavaScript.
 */
export function FamilyList({
  graph,
  focus,
  selected,
  personHref,
  centerHref,
  onCenter,
  onSelect,
}: {
  graph: FamilyGraph;
  focus: string;
  selected: string | null;
  personHref: (person: FamilyPerson) => string;
  /** The address of the tree around someone. */
  centerHref: (person: FamilyPerson) => string;
  onCenter: (id: string) => void;
  onSelect: (id: string, opener: HTMLElement) => void;
}) {
  const others = otherFamilies(graph, focus);
  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      {generations(graph, focus).map(({ title, ids }, index) => (
        <section
          key={title}
          aria-labelledby={`family-generation-${index}`}
          className="mb-8"
        >
          <h2
            id={`family-generation-${index}`}
            className="mb-3 text-sm font-medium text-muted-foreground"
          >
            {title}
          </h2>
          <ul className="divide-y rounded-xl border">
            {ids.map((id) => (
              <Entry
                key={id}
                graph={graph}
                person={graph.people.get(id)!}
                isFocus={id === focus}
                selected={id === selected}
                personHref={personHref}
                onSelect={onSelect}
              />
            ))}
          </ul>
        </section>
      ))}
      {others.length > 0 && (
        <section aria-labelledby="other-families">
          <h2
            id="other-families"
            className="mb-3 text-sm font-medium text-muted-foreground"
          >
            Other families
          </h2>
          <ul className="divide-y rounded-xl border">
            {others.map(({ id, size }) => {
              const person = graph.people.get(id)!;
              return (
                <li
                  key={id}
                  className="flex items-baseline justify-between gap-3 px-4 py-3 text-sm"
                >
                  <a
                    href={centerHref(person)}
                    onClick={(event) => {
                      // Another tab still opens the address.
                      if (event.ctrlKey || event.metaKey || event.shiftKey) {
                        return;
                      }
                      event.preventDefault();
                      onCenter(id);
                    }}
                    className="font-medium underline decoration-border underline-offset-4 hover:decoration-signal"
                  >
                    Family of {person.name}
                  </a>
                  <span className="shrink-0 text-muted-foreground">
                    {countOf(size, "person", "people")}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function Entry({
  graph,
  person,
  isFocus,
  selected,
  personHref,
  onSelect,
}: {
  graph: FamilyGraph;
  person: FamilyPerson;
  isFocus: boolean;
  selected: boolean;
  personHref: (person: FamilyPerson) => string;
  onSelect: (id: string, opener: HTMLElement) => void;
}) {
  const groups = relativeGroups(graph, person.id, NAMED).filter(
    ({ rows }) => rows.length > 0,
  );
  const details = [lifeText(person), childNote(graph, person.id)].filter(
    (text) => text !== null,
  );
  return (
    <li
      id={entryId(person)}
      aria-current={isFocus || undefined}
      className={cn(
        "flex scroll-mt-4 gap-3 px-4 py-3 text-sm target:bg-accent",
        selected && "bg-accent",
      )}
    >
      <EntityThumb
        imageUrl={person.imageUrl}
        imageCrop={person.imageCrop}
        type="CHARACTER"
      />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p>
          <Link
            href={personHref(person)}
            className="font-medium underline decoration-border underline-offset-4 hover:decoration-signal"
          >
            {person.name}
          </Link>
          {person.secret && (
            <Lock
              aria-label="Secret"
              className="ml-1.5 inline size-3 text-muted-foreground"
            />
          )}
          {details.length > 0 && (
            <span className="text-muted-foreground">
              {" "}
              {details.join(" · ")}
            </span>
          )}
        </p>
        <dl className="mt-1 space-y-0.5 text-[13px]">
          {groups.map(({ title, rows, total }) => (
            <div key={title} className="flex flex-wrap gap-x-1.5">
              <dt className="text-muted-foreground">{title}:</dt>
              {rows.map(({ id, note, secret }, index) => {
                const relative = graph.people.get(id)!;
                return (
                  <dd key={id}>
                    <a
                      href={`#${entryId(relative)}`}
                      className="underline decoration-border underline-offset-2 hover:decoration-signal"
                    >
                      {relative.name}
                    </a>
                    {note && (
                      <span className="text-muted-foreground">
                        {" "}
                        ({lowerFirst(note)})
                      </span>
                    )}
                    {secret && (
                      <Lock
                        aria-label="Secret relationship"
                        className="ml-1 inline size-3 text-muted-foreground"
                      />
                    )}
                    {index < total - 1 && ","}
                  </dd>
                );
              })}
              {total > rows.length && (
                <dd>
                  <button
                    type="button"
                    className="underline decoration-border underline-offset-2 hover:decoration-signal"
                    onClick={(event) =>
                      onSelect(person.id, event.currentTarget)
                    }
                  >
                    and {(total - rows.length).toLocaleString("en")} more{" "}
                    <span className="sr-only">
                      {title.toLowerCase()} of {person.name}
                    </span>
                  </button>
                </dd>
              )}
            </div>
          ))}
        </dl>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0 pointer-coarse:size-11"
        aria-label={`Open the family of ${person.name}`}
        onClick={(event) => onSelect(person.id, event.currentTarget)}
      >
        <PanelRight />
      </Button>
    </li>
  );
}

const lowerFirst = (text: string) =>
  text.charAt(0).toLowerCase() + text.slice(1);
