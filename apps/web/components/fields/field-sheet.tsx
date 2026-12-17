import type { FieldDefinition } from "@loreum/types";
import {
  abilityModifierLabel,
  readFieldValue,
  sheetCellKind,
  sheetSections,
  type FieldValues,
} from "@/lib/field-values";
import { cn } from "@/lib/utils";

/*
 * The read view of a record's sheet fields, shared by the workspace and the
 * public wiki: each section's ability scores as a row of score boxes, then
 * its other short values as a grid of cells, then its long text as blocks.
 * It has no hooks, so server components render it too.
 */

/** A value the sheet shows as not filled in. */
function EmptyValue() {
  return (
    <>
      <span aria-hidden className="text-muted-foreground/70">
        —
      </span>
      <span className="sr-only">Not filled in</span>
    </>
  );
}

function ScoreBox({
  field,
  raw,
  rendered,
}: {
  field: FieldDefinition;
  raw: unknown;
  /** The value as the caller shows it, for a stored value that isn't a number. */
  rendered: React.ReactNode;
}) {
  const { value } = readFieldValue(field, raw);
  const score = typeof value === "number" ? value : null;
  return (
    <div className="flex min-w-0 flex-col items-center rounded-lg border bg-card px-2 pb-3 pt-2 text-center">
      <dt
        title={field.label}
        className="w-full truncate text-[0.6875rem] font-medium uppercase tracking-wider text-muted-foreground"
      >
        {field.label}
      </dt>
      <dd className="mt-1.5 font-display text-3xl font-semibold leading-none tabular-nums tracking-[-0.02em]">
        {score !== null ? (
          <>
            {score.toLocaleString("en-US", { maximumFractionDigits: 6 })}
            {field.unit && (
              <span className="ml-1 text-sm font-normal text-muted-foreground">
                {field.unit}
              </span>
            )}
          </>
        ) : (
          (rendered ?? <EmptyValue />)
        )}
      </dd>
      {score !== null && (
        <dd className="mt-2 rounded-full border border-signal/50 px-2 py-px font-mono text-xs tabular-nums">
          <span className="sr-only">Modifier </span>
          {abilityModifierLabel(score)}
        </dd>
      )}
    </div>
  );
}

/**
 * Sheet fields laid out by type. `renderValue` returns a field's value as the
 * caller shows it (with links for references and URLs), or null when it is
 * empty, which the sheet shows as a muted dash. The caller decides which
 * fields to pass: the workspace passes every sheet field, the wiki only
 * filled ones.
 */
export function FieldSheet({
  schema,
  values,
  renderValue,
}: {
  schema: FieldDefinition[];
  /** Stored values keyed by field key; ability scores read their number here. */
  values: FieldValues;
  renderValue: (field: FieldDefinition) => React.ReactNode | null;
}) {
  return (
    <div className="@container space-y-6">
      {sheetSections(schema).map((section) => (
        <div key={section.name ?? ""}>
          {section.name && (
            <h3 className="eyebrow mb-2 text-muted-foreground">
              {section.name}
            </h3>
          )}
          <div className="space-y-2">
            {section.scores.length > 0 && (
              <dl className="grid grid-cols-2 gap-2 @xs:grid-cols-3 @2xl:grid-cols-6">
                {section.scores.map((field) => (
                  <ScoreBox
                    key={field.key}
                    field={field}
                    raw={values[field.key]}
                    rendered={renderValue(field)}
                  />
                ))}
              </dl>
            )}
            {section.cells.length > 0 && (
              <dl className="grid grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:grid-cols-4">
                {section.cells.map((field) => (
                  <div
                    key={field.key}
                    className={cn(
                      "min-w-0 rounded-lg border bg-card px-3 py-2",
                      sheetCellKind(field) === "wide" && "col-span-2",
                    )}
                  >
                    <dt className="break-words text-xs text-muted-foreground">
                      {field.label}
                    </dt>
                    <dd className="mt-0.5 break-words font-medium tabular-nums">
                      {renderValue(field) ?? <EmptyValue />}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {section.blocks.length > 0 && (
              <dl className="space-y-2">
                {section.blocks.map((field) => (
                  <div
                    key={field.key}
                    className="rounded-lg border bg-card px-4 py-3"
                  >
                    <dt className="text-xs text-muted-foreground">
                      {field.label}
                    </dt>
                    <dd className="mt-1 whitespace-pre-line break-words text-sm">
                      {renderValue(field) ?? <EmptyValue />}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
