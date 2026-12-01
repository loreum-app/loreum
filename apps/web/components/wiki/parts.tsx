import Link from "next/link";
import type {
  EntityType,
  FieldDefinition,
  WikiEntityListItem,
  WikiTag,
} from "@loreum/types";
import { cn } from "@/lib/utils";
import { SignalDot } from "@/components/signal-panel";
import { EntityThumb } from "./entity-image";

export const TYPE_SINGULAR: Record<EntityType, string> = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
};

/** Top of every wiki page: trail, title, and an optional lede. */
export function WikiPageHeader({
  trail,
  title,
  lede,
  children,
}: {
  trail: { label: string; href?: string }[];
  title: React.ReactNode;
  lede?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="border-b pb-8">
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {trail.map((crumb, index) => (
            <li
              key={`${crumb.label}-${index}`}
              className="flex items-center gap-2"
            >
              {index === 0 && <SignalDot />}
              {crumb.href ? (
                <Link href={crumb.href} className="hover:text-foreground">
                  {crumb.label}
                </Link>
              ) : (
                <span>{crumb.label}</span>
              )}
              {index < trail.length - 1 && <span aria-hidden>/</span>}
            </li>
          ))}
        </ol>
      </nav>
      <h1 className="mt-4 text-[clamp(2rem,4vw,3rem)] leading-[1.05] tracking-[-0.04em]">
        {title}
      </h1>
      {lede && (
        <p className="mt-4 max-w-3xl text-lg leading-relaxed text-muted-foreground">
          {lede}
        </p>
      )}
      {children}
    </header>
  );
}

/** A section heading that "On this page" picks up. */
export function WikiSection({
  id,
  title,
  meta,
  children,
  className,
}: {
  id: string;
  title: string;
  meta?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn("border-b py-10 last:border-b-0", className)}
    >
      <div className="mb-5 flex items-baseline justify-between gap-4">
        <h2 id={id} className="scroll-mt-28 text-xl tracking-[-0.025em]">
          {title}
        </h2>
        {meta && <span className="text-sm text-muted-foreground">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

export function TagList({ tags }: { tags: WikiTag[] }) {
  if (tags.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {tags.map((tag) => (
        <li
          key={tag.id}
          className="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground"
        >
          <span
            aria-hidden
            className="size-1.5 rounded-full bg-muted-foreground/50"
            style={tag.color ? { background: tag.color } : undefined}
          />
          {tag.name}
        </li>
      ))}
    </ul>
  );
}

/** The two or three facts worth showing in a list row, by entity type. */
export function entityFacts(entity: WikiEntityListItem): string[] {
  const facts = [
    entity.character?.role,
    entity.character?.species,
    entity.character?.status,
    entity.location?.region,
    entity.location?.condition,
    entity.organization?.territory,
    entity.organization?.status,
    entity.item?.itemType?.name,
  ];
  return facts.filter((fact): fact is string => Boolean(fact)).slice(0, 3);
}

export function EntityRow({
  worldSlug,
  entity,
}: {
  worldSlug: string;
  entity: WikiEntityListItem;
}) {
  const facts = entityFacts(entity);
  return (
    <li>
      <Link
        href={`/worlds/${worldSlug}/entities/${entity.slug}`}
        className="group flex items-center gap-4 py-3.5 transition-colors"
      >
        <EntityThumb imageUrl={entity.imageUrl} type={entity.type} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium group-hover:underline group-hover:decoration-signal group-hover:underline-offset-4">
            {entity.name}
          </p>
          {entity.summary && (
            <p className="truncate text-sm text-muted-foreground">
              {entity.summary}
            </p>
          )}
        </div>
        {facts.length > 0 && (
          <ul className="hidden shrink-0 items-center gap-1.5 md:flex">
            {facts.map((fact) => (
              <li
                key={fact}
                className="max-w-40 truncate rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
              >
                {fact}
              </li>
            ))}
          </ul>
        )}
      </Link>
    </li>
  );
}

function formatValue(definition: FieldDefinition | undefined, value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (definition?.type === "url" && typeof value === "string") {
    return (
      <a
        href={value}
        target="_blank"
        rel="noopener noreferrer"
        className="underline decoration-signal/70 underline-offset-2"
      >
        {value.replace(/^https?:\/\//, "")}
      </a>
    );
  }
  if (typeof value === "object") return null;
  return String(value);
}

/**
 * Custom field rows in schema order, then any stored values whose field has
 * since left the schema (still shown, under their key).
 */
export function customFieldRows(
  schema: FieldDefinition[],
  values: Record<string, unknown> | null | undefined,
): { label: string; value: React.ReactNode }[] {
  if (!values) return [];
  const rows: { label: string; value: React.ReactNode }[] = [];
  const seen = new Set<string>();
  for (const definition of schema) {
    seen.add(definition.key);
    const value = formatValue(definition, values[definition.key]);
    if (value !== null) rows.push({ label: definition.label, value });
  }
  for (const [key, raw] of Object.entries(values)) {
    if (seen.has(key)) continue;
    const value = formatValue(undefined, raw);
    if (value !== null) rows.push({ label: key, value });
  }
  return rows;
}
