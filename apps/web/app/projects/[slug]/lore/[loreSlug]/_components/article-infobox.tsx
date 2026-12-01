"use client";

import { Plus, X } from "lucide-react";
import type { LoreInfoboxField } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";

const MAX_FIELDS = 30;
const row = "flex items-baseline justify-between gap-4 px-4 py-2.5";

/**
 * The article's infobox facts as label/value rows, followed by rows about
 * the article itself (category, parent, last edit), which are edited
 * elsewhere on the page.
 */
export function InfoboxRows({
  projectSlug,
  fields,
  extraRows,
}: {
  projectSlug: string;
  fields: LoreInfoboxField[];
  extraRows: { label: string; value: React.ReactNode }[];
}) {
  return (
    <dl className="divide-y text-sm">
      {fields.map((field, index) => (
        <div key={`${field.label}-${index}`} className={row}>
          <dt className="text-muted-foreground">{field.label}</dt>
          <dd className="text-right font-medium">
            <ProjectReferenceMarkdown projectSlug={projectSlug} inline>
              {field.value}
            </ProjectReferenceMarkdown>
          </dd>
        </div>
      ))}
      {extraRows.map((extra) => (
        <div key={extra.label} className={row}>
          <dt className="text-muted-foreground">{extra.label}</dt>
          <dd className="text-right font-medium">{extra.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Editable label/value pairs; rows left blank are dropped on save. */
export function InfoboxEditor({
  fields,
  onChange,
}: {
  fields: LoreInfoboxField[];
  onChange: (fields: LoreInfoboxField[]) => void;
}) {
  const update = (index: number, patch: Partial<LoreInfoboxField>) =>
    onChange(fields.map((f, i) => (i === index ? { ...f, ...patch } : f)));

  return (
    <div className="space-y-2">
      {fields.map((field, index) => (
        <div key={index} className="flex items-center gap-1.5">
          <Input
            aria-label={`Fact ${index + 1} label`}
            value={field.label}
            onChange={(e) => update(index, { label: e.target.value })}
            placeholder="Founded"
            maxLength={60}
            className="w-2/5"
          />
          <Input
            aria-label={`Fact ${index + 1} value`}
            value={field.value}
            onChange={(e) => update(index, { value: e.target.value })}
            placeholder="Year 412, or [[Saltmere]]"
            maxLength={500}
            className="flex-1"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove fact ${index + 1}`}
            onClick={() => onChange(fields.filter((_, i) => i !== index))}
          >
            <X />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={fields.length >= MAX_FIELDS}
        onClick={() => onChange([...fields, { label: "", value: "" }])}
      >
        <Plus />
        Add fact
      </Button>
    </div>
  );
}
