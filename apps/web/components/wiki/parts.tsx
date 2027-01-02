import Link from "next/link";
import { hexColor } from "@/lib/hex-color";
import { referenceWords } from "@/lib/article-outline";
import type {
  CalculatedValues,
  EntityType,
  FieldDefinition,
  WikiEntityArticle,
  WikiEntityListItem,
  WikiTag,
  WikiTypeNav,
} from "@loreum/types";
import {
  fieldsPlacedIn,
  formatFieldValue,
  httpUrl,
  isBlockField,
  isEmptyFieldValue,
  orderFieldsBySection,
  retiredFieldKeys,
} from "@/lib/field-values";
import { FieldSheet } from "@/components/fields/field-sheet";
import { calculatedField, poolMax, tableRows } from "@/lib/sheet";
import { EntityLink } from "./entity-link";
import { cn } from "@/lib/utils";
import { SignalDot } from "@/components/signal-panel";
import { EntityThumb } from "./entity-image";
import { EntityNameLine } from "@/components/other-names";
import {
  CHARACTER_ROLE_OPTIONS,
  CHARACTER_SPECIES_OPTIONS,
  LOCATION_CONDITION_OPTIONS,
  optionLabel,
} from "@/lib/entity-options";

export const TYPE_SINGULAR: Record<EntityType, string> = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
};

const LEDE_CLASS =
  "mt-4 max-w-3xl text-lg leading-relaxed text-muted-foreground";

/** Top of every wiki page: trail, title, and an optional lede. */
export function WikiPageHeader({
  trail,
  title,
  subtitle,
  lede,
  children,
}: {
  trail: { label: string; href?: string }[];
  title: React.ReactNode;
  /** A line directly under the title, such as an entity's other names. */
  subtitle?: React.ReactNode;
  /** Plain text, or a block such as RichText for text with references. */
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
      {subtitle}
      {lede &&
        (typeof lede === "string" ? (
          <p className={LEDE_CLASS}>{lede}</p>
        ) : (
          <div className={LEDE_CLASS}>{lede}</div>
        ))}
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
  style,
}: {
  id: string;
  title: string;
  meta?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn("border-b py-10 last:border-b-0", className)}
      style={style}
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
      {tags.map((tag) => {
        const color = hexColor(tag.color);
        return (
          <li
            key={tag.id}
            className="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground"
          >
            <span
              aria-hidden
              className="size-1.5 rounded-full bg-muted-foreground/50"
              style={color ? { background: color } : undefined}
            />
            {tag.name}
          </li>
        );
      })}
    </ul>
  );
}

/** The two or three facts worth showing in a list row, by entity type. */
export function entityFacts(entity: WikiEntityListItem): string[] {
  const facts = [
    optionLabel(CHARACTER_ROLE_OPTIONS, entity.character?.role),
    optionLabel(CHARACTER_SPECIES_OPTIONS, entity.character?.species),
    entity.location?.region,
    optionLabel(LOCATION_CONDITION_OPTIONS, entity.location?.condition),
    entity.organization?.territory,
    entity.item?.itemType?.name,
  ];
  return facts.filter((fact): fact is string => Boolean(fact)).slice(0, 3);
}

/**
 * The colors chosen for the built-in types, by entity type, from the world's
 * type list. Custom types carry their own color on each item.
 */
export function builtInTypeColors(
  types: WikiTypeNav[],
): Partial<Record<EntityType, string | null>> {
  return Object.fromEntries(
    types
      .filter((t) => t.type !== "ITEM" && t.itemTypeSlug === null)
      .map((t) => [t.type, t.color]),
  );
}

const ROW_NAME =
  "font-medium group-hover:underline group-hover:decoration-signal group-hover:underline-offset-4";

export function EntityRow({
  worldSlug,
  entity,
  typeColors,
}: {
  worldSlug: string;
  entity: WikiEntityListItem;
  /** Built-in type colors, from builtInTypeColors. */
  typeColors: Partial<Record<EntityType, string | null>>;
}) {
  const facts = entityFacts(entity);
  return (
    <li>
      <Link
        href={`/worlds/${worldSlug}/entities/${entity.slug}`}
        className="group flex items-center gap-4 py-3.5 transition-colors"
      >
        <EntityThumb
          imageUrl={entity.imageUrl}
          imageCrop={entity.imageCrop}
          type={entity.type}
          itemType={entity.item?.itemType}
          builtInColor={typeColors[entity.type]}
        />
        <div className="min-w-0 flex-1">
          <EntityNameLine
            name={entity.name}
            names={entity.names}
            nameClassName={ROW_NAME}
          />
          {entity.summary && (
            <p className="truncate text-sm text-muted-foreground">
              {referenceWords(entity.summary)}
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

/**
 * A list entry for one of an entity's other names, under that name's initial:
 * "Darth Vader, see Anakin Skywalker". It shows the entity's image and opens
 * its article.
 */
export function OtherNameRow({
  worldSlug,
  name,
  entity,
  typeColors,
}: {
  worldSlug: string;
  /** The other name. */
  name: string;
  entity: WikiEntityListItem;
  /** Built-in type colors, from builtInTypeColors. */
  typeColors: Partial<Record<EntityType, string | null>>;
}) {
  return (
    <li>
      <Link
        href={`/worlds/${worldSlug}/entities/${entity.slug}`}
        className="group flex items-center gap-4 py-3.5 transition-colors"
      >
        <EntityThumb
          imageUrl={entity.imageUrl}
          imageCrop={entity.imageCrop}
          type={entity.type}
          itemType={entity.item?.itemType}
          builtInColor={typeColors[entity.type]}
        />
        <div className="min-w-0 flex-1">
          <p className={cn("truncate", ROW_NAME)}>{name}</p>
          <p className="truncate text-sm text-muted-foreground">
            See {entity.name}
          </p>
        </div>
      </Link>
    </li>
  );
}

/** Entity ids are cuids. */
const ENTITY_ID = /^c[a-z0-9]{24}$/;

/** One row of the infobox; rows that share a section are shown together. */
export interface InfoboxRow {
  label: string;
  value: React.ReactNode;
  section?: string;
  /** Long text, shown under its label across the infobox with line breaks. */
  block?: boolean;
}

function formatValue(
  definition: FieldDefinition | undefined,
  value: unknown,
  fieldEntities: WikiEntityArticle["fieldEntities"],
  calculated?: CalculatedValues,
): React.ReactNode {
  if (definition?.type === "calculated") {
    // A value that couldn't be computed reads as a dash on the wiki.
    const result = calculatedField(calculated, definition.key);
    return result?.display || (result?.error ? "\u2014" : null);
  }
  if (isEmptyFieldValue(value)) return null;
  if (definition?.type === "pool") {
    return (
      formatFieldValue(
        definition,
        value,
        poolMax(definition, value, calculated),
      ) || null
    );
  }
  if (definition?.type === "table") {
    return tableRows(value).length > 0 ? "" : null;
  }
  if (definition?.type === "entity_ref" && typeof value === "string") {
    const entity = fieldEntities.find((e) => e.id === value);
    // An id with no entity behind it points at a deleted entity and is
    // hidden; any other text is a name typed before references were ids.
    if (!entity) return ENTITY_ID.test(value) ? null : value;
    return (
      <EntityLink
        slug={entity.slug}
        className="underline decoration-signal/60 underline-offset-2"
      >
        {entity.name}
      </EntityLink>
    );
  }
  const href = definition?.type === "url" ? httpUrl(value) : null;
  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow ugc"
        className="underline decoration-signal/70 underline-offset-2"
      >
        {href.replace(/^https?:\/\//, "")}
      </a>
    );
  }
  if (typeof value === "object" && !Array.isArray(value)) return null;
  return formatFieldValue(definition, value);
}

/**
 * Summary field rows in display order (unsectioned fields, then each
 * section), then any stored values whose field has since left the schema,
 * still shown under their key. Numbers carry their unit, entity references
 * link to the entity. Sheet fields are left out; CustomFieldSheet shows them.
 */
export function customFieldRows(
  schema: FieldDefinition[],
  values: Record<string, unknown> | null | undefined,
  fieldEntities: WikiEntityArticle["fieldEntities"] = [],
  calculated?: CalculatedValues,
): InfoboxRow[] {
  if (!values) return [];
  const rows: InfoboxRow[] = [];
  for (const definition of orderFieldsBySection(
    fieldsPlacedIn(schema, "summary"),
  )) {
    const value = formatValue(
      definition,
      values[definition.key],
      fieldEntities,
      calculated,
    );
    if (value === null) continue;
    rows.push({
      label: definition.label,
      value,
      ...(definition.section && { section: definition.section }),
      ...(isBlockField(definition) && { block: true }),
    });
  }
  // With sections in play, retired values get their own group, so they
  // aren't read as part of the last section.
  const retiredSection = schema.some((f) => f.section) ? "Other" : undefined;
  for (const key of retiredFieldKeys(schema, values)) {
    const value = formatValue(undefined, values[key], fieldEntities);
    if (value === null) continue;
    rows.push({
      label: key,
      value,
      ...(retiredSection && { section: retiredSection }),
    });
  }
  return rows;
}

/**
 * The sheet fields that have a value, in schema order: calculated values
 * that could be computed, and tables with rows. Readers see no empty
 * fields, so an article whose sheet fields are all empty shows no sheet. A
 * calculated value shown inside a score box shows only with its box.
 */
export function filledSheetFields(
  schema: FieldDefinition[],
  values: Record<string, unknown> | null | undefined,
  fieldEntities: WikiEntityArticle["fieldEntities"] = [],
  calculated?: CalculatedValues,
): FieldDefinition[] {
  if (!values) return [];
  const filled = fieldsPlacedIn(schema, "sheet").filter(
    (field) =>
      formatValue(field, values[field.key], fieldEntities, calculated) !== null,
  );
  const shown = new Set(filled.map((f) => f.key));
  const notesOfHiddenBoxes = new Set(
    schema
      .filter((f) => f.display === "box" && f.boxNote && !shown.has(f.key))
      .map((f) => f.boxNote),
  );
  return filled.filter((f) => !notesOfHiddenBoxes.has(f.key));
}

/** The filled sheet fields from filledSheetFields, laid out as a sheet. */
export function CustomFieldSheet({
  fields,
  values,
  fieldEntities = [],
  calculated,
}: {
  fields: FieldDefinition[];
  values: Record<string, unknown>;
  fieldEntities?: WikiEntityArticle["fieldEntities"];
  calculated?: CalculatedValues;
}) {
  return (
    <FieldSheet
      schema={fields}
      values={values}
      calculated={calculated}
      renderValue={(field) =>
        formatValue(field, values[field.key], fieldEntities, calculated)
      }
      // A link to a record the reader can't see, or a deleted one, is a dash.
      renderLink={(id) => {
        const entity = fieldEntities.find((e) => e.id === id);
        return entity ? (
          <EntityLink
            slug={entity.slug}
            className="underline decoration-signal/60 underline-offset-2"
          >
            {entity.name}
          </EntityLink>
        ) : null;
      }}
    />
  );
}
