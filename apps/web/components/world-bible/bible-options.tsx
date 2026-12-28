"use client";

import type {
  WorldBible,
  WorldBibleAudience,
  WorldBibleDetail,
  WorldBiblePictures,
  WorldKind,
} from "@loreum/types";
import { Checkbox } from "@loreum/ui/checkbox";
import { audienceLabel } from "@/lib/members";
import type { BibleChoices } from "@/lib/world-bible";

const DETAILS: { key: WorldBibleDetail; title: string }[] = [
  { key: "facts", title: "Facts and fields" },
  { key: "backstory", title: "Backstory" },
  { key: "notes", title: "Notes" },
  { key: "relationships", title: "Relationships" },
];

const PICTURES: { value: WorldBiblePictures; title: string }[] = [
  { value: "main", title: "One for each record" },
  { value: "all", title: "Every picture" },
  { value: "none", title: "None" },
];

function audiences(
  kind: WorldKind,
): { value: WorldBibleAudience; title: string; holds: string }[] {
  const players = audienceLabel(kind);
  return [
    {
      value: "players",
      title: players.charAt(0).toUpperCase() + players.slice(1),
      holds: `What all your ${players} can read. No secrets.`,
    },
    {
      value: "public",
      title: "The public",
      holds:
        "What the public wiki shows, up to the world's cutoff if it has one. No secrets.",
    },
    {
      value: "authors",
      title: "Authors",
      holds: "Everything, with every secret.",
    },
  ];
}

const CARD =
  "flex cursor-pointer gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-sm transition-colors hover:border-foreground/20 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";

export function BibleOptions({
  kind,
  available,
  choices,
  onChange,
}: {
  kind: WorldKind;
  available: WorldBible["available"];
  choices: BibleChoices;
  onChange: (choices: BibleChoices) => void;
}) {
  const toggle = (key: string, included: boolean) =>
    onChange({
      ...choices,
      without: included
        ? choices.without.filter((other) => other !== key)
        : [...choices.without, key],
    });
  const checkbox = (key: string, title: string, count?: number) => {
    const id = `bible-include-${key.replace(/\W/g, "-")}`;
    return (
      <label
        key={key}
        htmlFor={id}
        className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"
      >
        <Checkbox
          id={id}
          checked={!choices.without.includes(key)}
          onCheckedChange={(checked) => toggle(key, checked)}
        />
        <span className="min-w-0 truncate">{title}</span>
        {count !== undefined && (
          <span className="text-xs text-muted-foreground">{count}</span>
        )}
      </label>
    );
  };

  return (
    <div className="space-y-6">
      {choices.audience && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Who it is for</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {audiences(kind).map(({ value, title, holds }) => (
              <label key={value} className={CARD}>
                <input
                  type="radio"
                  name="bible-audience"
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                  checked={choices.audience === value}
                  onChange={() => onChange({ ...choices, audience: value })}
                  aria-label={title}
                  aria-describedby={`bible-audience-${value}`}
                />
                <span>
                  <span className="font-medium">{title}</span>
                  <span
                    id={`bible-audience-${value}`}
                    className="mt-0.5 block text-xs text-muted-foreground"
                  >
                    {holds}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {available.length > 0 && (
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Contents</legend>
          <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3 lg:grid-cols-4">
            {available.map(({ key, title, count }) =>
              checkbox(key, title, count),
            )}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend className="mb-1 text-sm font-medium">In each record</legend>
        <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3 lg:grid-cols-4">
          {DETAILS.filter(
            // Notes are the authors' own, so no other copy has them.
            ({ key }) => key !== "notes" || choices.audience === "authors",
          ).map(({ key, title }) => checkbox(key, title))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Pictures</legend>
        <div className="flex flex-wrap gap-x-6">
          {PICTURES.map(({ value, title }) => (
            <label
              key={value}
              className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"
            >
              <input
                type="radio"
                name="bible-pictures"
                className="h-4 w-4 accent-primary"
                checked={choices.pictures === value}
                onChange={() => onChange({ ...choices, pictures: value })}
              />
              {title}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
