"use client";

import { useId } from "react";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import { X } from "lucide-react";

/**
 * A list of chosen records as removable chips, with a picker that adds one.
 * The order is kept: a list whose first entry is the main one shows it first.
 */
export function ChipPicker({
  id,
  label,
  hint,
  selected,
  options,
  exclude = [],
  chipAction,
  onChange,
  addLabel,
  searchLabel,
  createLabel,
  onCreate,
}: {
  /** The picker's id, for a caller that refers to it. */
  id?: string;
  label: React.ReactNode;
  hint?: string;
  selected: string[];
  /**
   * Records the picker offers, and the names of chosen ones. A chosen slug
   * with no option shows as the slug.
   */
  options: { slug: string; name: string; sublabel?: string }[];
  /** Slugs the picker doesn't offer. */
  exclude?: string[];
  /** A control shown on a chosen record's chip. */
  chipAction?: (chosen: { slug: string; name: string }) => React.ReactNode;
  onChange: (slugs: string[]) => void;
  addLabel: string;
  searchLabel: string;
  createLabel?: string;
  /** Adds a create row that makes a record named by the search text. */
  onCreate?: (name: string, add: (slug: string) => void) => void;
}) {
  const ownId = useId();
  const pickerId = id ?? ownId;
  const add = (slug: string) =>
    slug && !selected.includes(slug) && onChange([...selected, slug]);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={pickerId}>{label}</Label>
      <div className="flex flex-wrap items-center gap-1.5">
        {selected.map((slug) => {
          const name = options.find((o) => o.slug === slug)?.name ?? slug;
          return (
            <span
              key={slug}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs"
            >
              {name}
              {chipAction?.({ slug, name })}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => onChange(selected.filter((s) => s !== slug))}
              >
                <X aria-hidden className="size-3" />
              </button>
            </span>
          );
        })}
        <Combobox
          id={pickerId}
          options={options
            .filter(
              (o) => !selected.includes(o.slug) && !exclude.includes(o.slug),
            )
            .map((o) => ({
              value: o.slug,
              label: o.name,
              sublabel: o.sublabel,
            }))}
          value=""
          onValueChange={add}
          placeholder={addLabel}
          searchPlaceholder={searchLabel}
          createLabel={createLabel}
          onCreate={onCreate && ((name) => onCreate(name, add))}
        />
      </div>
      {hint && selected.length > 1 && (
        <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}
