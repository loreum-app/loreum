"use client";

import type { ReactNode } from "react";
import type {
  ReferenceTarget,
  Relationship,
  WorldBible,
  WorldBibleChapter,
  WorldBibleEntry,
  WorldBibleFact,
  WorldBibleGroup,
  WorldBiblePicture,
  WorldBiblePictures,
  WorldBibleRecord,
  WorldBibleTable,
  WorldBibleValue,
} from "@loreum/types";
import { ReferenceMarkdown } from "@/components/references/reference-markdown";
import {
  sentenceParts,
  sideRows,
} from "@/components/relationships/relationship-text";
import { namePeriod } from "@/lib/entity-names";
import { eventDateText } from "@/lib/timeline-dates";
import { imageSrc, sizedImageUrl } from "@/lib/images";
import { QUEST_STATUS_LABELS } from "@/lib/quests/list";
import { cn } from "@/lib/utils";
import { bibleAnchor } from "@/lib/world-bible";
import "./world-bible.css";

/*
 * One part of a world bible as the page that is printed. The API has already
 * decided what is in it (see world-bible.service.ts); everything it sends is
 * shown.
 */

/** What the texts and links of a part are drawn with. */
interface Page {
  references: WorldBible["references"];
  /** The records in this part, which links can lead to. */
  printed: ReadonlySet<string>;
  /** Pictures inside texts are left out along with the others. */
  showsPictures: boolean;
}

/** A chapter with more records than this starts on a new page. */
const SHORT_CHAPTER = 3;

/** Two chapters can share a title, as custom types can. */
const chapterAnchor = (index: number) => `bible-chapter-${index + 1}`;

export function BibleDocument({
  bible,
  pictures,
  statement,
  date,
}: {
  bible: WorldBible;
  pictures: WorldBiblePictures;
  /** Whose copy this is, for the first page. */
  statement: string;
  date: string;
}) {
  const secrets = bible.audience === "authors";
  const page: Page = {
    references: bible.references,
    printed: new Set(
      bible.chapters.flatMap((chapter) =>
        chapter.records.map((record) => record.id),
      ),
    ),
    showsPictures: pictures !== "none",
  };
  return (
    <article
      aria-label="World bible"
      data-project-theme="loreum"
      data-preview-mode="light"
      data-secrets={secrets || undefined}
      data-no-pictures={!page.showsPictures || undefined}
      className="world-bible rounded-lg font-sans border bg-white px-5 py-8 text-sm text-foreground shadow-sm sm:px-12 sm:py-12"
    >
      <header className="border-b-4 border-primary pb-6">
        <p className="text-sm font-medium text-muted-foreground">World bible</p>
        <h2 className="mt-1 text-4xl [overflow-wrap:anywhere]">
          {bible.world.name}
        </h2>
        {bible.world.description && (
          <p className="mt-3 max-w-prose whitespace-pre-line">
            {bible.world.description}
          </p>
        )}
        <p
          className={
            secrets
              ? "mt-5 border-l-4 border-destructive pl-3 font-medium"
              : "mt-5 text-muted-foreground"
          }
        >
          {statement}
        </p>
        <p className="mt-1 text-muted-foreground">
          {date}
          {bible.parts > 1 && `. Part ${bible.part} of ${bible.parts}`}
        </p>
      </header>

      <Contents bible={bible} />

      {bible.chapters.map((chapter, index) => (
        <section
          key={chapterAnchor(index)}
          className={cn(
            "mt-12",
            (index === 0 || chapter.records.length > SHORT_CHAPTER) &&
              "bible-chapter-page",
          )}
        >
          <h2
            id={chapterAnchor(index)}
            className="mb-6 border-b pb-2 text-3xl [overflow-wrap:anywhere]"
          >
            {chapter.title}
          </h2>
          <div className="space-y-8">
            {chapter.records.map((record) => (
              <Record key={record.id} record={record} page={page} />
            ))}
          </div>
        </section>
      ))}
    </article>
  );
}

/** This part's records as links, after which part holds what. */
function Contents({ bible }: { bible: WorldBible }) {
  return (
    <nav aria-label="Table of contents" className="mt-8">
      <h2 className="text-xl">Contents</h2>
      {bible.parts > 1 && (
        <div className="bible-keep mt-4">
          <h3 className="text-base">All parts</h3>
          <ul className="mt-1">
            {bible.outline.map(({ title, firstPart, lastPart }, index) => (
              <li key={index}>
                {title}:{" "}
                {firstPart === lastPart
                  ? `part ${firstPart}`
                  : `parts ${firstPart} to ${lastPart}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {bible.chapters.map((chapter, index) => (
        <ChapterContents
          key={chapterAnchor(index)}
          chapter={chapter}
          anchor={chapterAnchor(index)}
        />
      ))}
    </nav>
  );
}

function ChapterContents({
  chapter,
  anchor,
}: {
  chapter: WorldBibleChapter;
  anchor: string;
}) {
  return (
    <div className="mt-4 print:mt-2.5">
      <h3 className="text-base">
        <a href={`#${anchor}`} className="hover:underline">
          {chapter.title}
        </a>
      </h3>
      <ul className="mt-1 gap-6 sm:columns-2 print:mt-0 print:columns-3 print:text-[9pt] print:leading-snug">
        {chapter.records.map((record) => (
          <li key={record.id} className="bible-keep [overflow-wrap:anywhere]">
            <a href={`#${bibleAnchor(record.id)}`} className="hover:underline">
              {record.name}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A record's name, which leads to it when it is in this part. */
function RecordLink({
  id,
  name,
  page,
}: {
  id: string;
  name: string;
  page: Page;
}) {
  return page.printed.has(id) ? (
    <a
      href={`#${bibleAnchor(id)}`}
      className="underline decoration-primary/60 underline-offset-[3px]"
    >
      {name}
    </a>
  ) : (
    <>{name}</>
  );
}

function Value({ value, page }: { value: WorldBibleValue; page: Page }) {
  if (typeof value === "string") {
    return <span className="whitespace-pre-line">{value}</span>;
  }
  return value.map((link, index) => (
    <span key={link.id}>
      {index > 0 && ", "}
      <RecordLink {...link} page={page} />
    </span>
  ));
}

const hrefFor = (target: ReferenceTarget) => `#${bibleAnchor(target.id)}`;
const NO_PICTURE = () => "";

function Text({
  children,
  page,
  sections,
  inline,
}: {
  children: string;
  page: Page;
  sections?: WorldBibleRecord["sections"];
  inline?: boolean;
}) {
  return (
    <ReferenceMarkdown
      resolutions={page.references}
      hrefFor={hrefFor}
      resolveImageSrc={page.showsPictures ? printedImage : NO_PICTURE}
      lazyImages
      inline={inline}
      sections={
        sections && {
          list: sections,
          render: (_, content) => <SecretBlock>{content}</SecretBlock>,
        }
      }
    >
      {children}
    </ReferenceMarkdown>
  );
}

const printedImage = (id: string) => imageSrc(id, 1600);

function SecretLabel() {
  return (
    <span className="rounded border border-destructive px-1.5 py-0.5 text-xs font-medium text-destructive">
      Secret
    </span>
  );
}

function SecretBlock({ children }: { children: ReactNode }) {
  return (
    <div className="my-3 border-l-4 border-destructive pl-3">
      <p className="text-xs font-medium text-destructive">Secret</p>
      {children}
    </div>
  );
}

function Record({ record, page }: { record: WorldBibleRecord; page: Page }) {
  const [main, ...others] = record.pictures ?? [];
  const line = [
    record.line,
    record.questStatus && QUEST_STATUS_LABELS[record.questStatus],
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <section
      id={bibleAnchor(record.id)}
      className="bible-record [overflow-wrap:anywhere]"
    >
      <h3 className="flex flex-wrap items-center gap-2 text-xl">
        {record.name}
        {record.secret && <SecretLabel />}
      </h3>
      {line && <p className="bible-lead text-muted-foreground">{line}</p>}
      {record.pins ? (
        main && <MapPicture picture={main} pins={record.pins} />
      ) : (
        <>{main && <MainPicture picture={main} name={record.name} />}</>
      )}
      {record.summary && (
        <p className="bible-lead mt-2 font-medium">
          <Text page={page} inline>
            {record.summary}
          </Text>
        </p>
      )}
      <Facts facts={factsOf(record)} page={page} />
      {record.pins && <PinList pins={record.pins} page={page} />}
      {record.texts.map((text) => {
        const body = (
          <Text page={page} sections={record.sections}>
            {text.text}
          </Text>
        );
        return (
          <div key={text.field} className="mt-3">
            {text.label && <h4 className="mb-1 text-base">{text.label}</h4>}
            {text.secret ? <SecretBlock>{body}</SecretBlock> : body}
          </div>
        );
      })}
      {record.tables?.map((table, index) => (
        <Table key={index} table={table} page={page} />
      ))}
      {record.relationships && record.relationships.length > 0 && (
        <Relationships
          record={record}
          relationships={record.relationships}
          page={page}
        />
      )}
      {record.groups?.map((group) => (
        <Group key={group.id} group={group} page={page} />
      ))}
      {others.length > 0 && <Gallery pictures={others} />}
    </section>
  );
}

/** The record's facts, led by its other names and what became of it. */
function factsOf(record: WorldBibleRecord): WorldBibleFact[] {
  const secret = (row: { secret?: boolean }) => (row.secret ? " (secret)" : "");
  const names = record.names?.map((name) => {
    const period = namePeriod(name);
    return `${name.name}${period ? `, ${period}` : ""}${secret(name)}`;
  });
  const statuses = record.statuses?.map((change) => {
    const when = change.eventName ?? eventDateText(change);
    return `${change.status}${when ? `, ${when}` : ""}${secret(change)}`;
  });
  return [
    ...(names?.length
      ? [{ label: "Also known as", value: names.join("\n") }]
      : []),
    ...(statuses?.length
      ? [{ label: "Status", value: statuses.join("\n") }]
      : []),
    ...record.facts.filter((fact) => fact.value.length > 0),
  ];
}

function Facts({ facts, page }: { facts: WorldBibleFact[]; page: Page }) {
  if (!facts.length) return null;
  return (
    <dl className="mt-3 space-y-1">
      {facts.map((fact, index) => (
        <div key={`${fact.label}-${index}`}>
          <dt className="inline font-medium">{fact.label}: </dt>
          <dd className="inline">
            {fact.markdown && typeof fact.value === "string" ? (
              <Text page={page} inline>
                {fact.value}
              </Text>
            ) : (
              <Value value={fact.value} page={page} />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Drawn beside the text where there is room for both. */
function MainPicture({
  picture,
  name,
}: {
  picture: WorldBiblePicture;
  name: string;
}) {
  return (
    <figure className="bible-main-picture bible-keep my-3 sm:float-right sm:my-1 sm:ml-6 sm:w-48 print:float-right print:my-1 print:ml-[8mm] print:w-[52mm]">
      {/* eslint-disable-next-line @next/next/no-img-element -- sized by the API, and printed */}
      <img
        loading="lazy"
        src={sizedImageUrl(picture.url, 640)}
        alt={picture.caption ?? name}
        width={picture.width ?? undefined}
        height={picture.height ?? undefined}
        className="h-auto max-h-80 w-auto max-w-full rounded-md sm:ml-auto print:max-h-[80mm]"
      />
      {picture.caption && <Caption>{picture.caption}</Caption>}
    </figure>
  );
}

function Caption({ children }: { children: ReactNode }) {
  return (
    <figcaption className="mt-1 text-xs text-muted-foreground">
      {children}
    </figcaption>
  );
}

function Gallery({ pictures }: { pictures: WorldBiblePicture[] }) {
  return (
    <div className="clear-both mt-4 grid grid-cols-2 items-start gap-4 sm:grid-cols-3 print:grid-cols-3">
      {pictures.map((picture, index) => (
        <figure key={`${picture.url}-${index}`} className="bible-keep">
          {/* eslint-disable-next-line @next/next/no-img-element -- sized by the API, and printed */}
          <img
            loading="lazy"
            src={sizedImageUrl(picture.url, 640)}
            alt={picture.caption ?? ""}
            width={picture.width ?? undefined}
            height={picture.height ?? undefined}
            className="h-auto max-h-72 w-auto max-w-full rounded-md print:max-h-[80mm]"
          />
          {picture.caption && <Caption>{picture.caption}</Caption>}
        </figure>
      ))}
    </div>
  );
}

type Pins = NonNullable<WorldBibleRecord["pins"]>;

/** A map no taller than a page, with the numbers its list of places gives. */
function MapPicture({
  picture,
  pins,
}: {
  picture: WorldBiblePicture;
  pins: Pins;
}) {
  const shape =
    picture.width && picture.height ? picture.width / picture.height : 1;
  return (
    <div
      className="bible-keep relative mt-3"
      style={{ width: `min(100%, ${(170 * shape).toFixed(1)}mm)` }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- sized by the API, and printed */}
      <img
        loading="lazy"
        src={sizedImageUrl(picture.url, 1600)}
        alt=""
        width={picture.width ?? undefined}
        height={picture.height ?? undefined}
        className="h-auto w-full rounded-md"
      />
      {pins.map((pin, index) => (
        <span
          key={pin.id}
          aria-hidden
          className="absolute flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white bg-primary text-[10px] leading-none font-semibold text-primary-foreground"
          style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
        >
          {index + 1}
        </span>
      ))}
    </div>
  );
}

function PinList({ pins, page }: { pins: Pins; page: Page }) {
  if (!pins.length) return null;
  return (
    <ol className="mt-3 list-inside list-decimal gap-6 sm:columns-2 print:columns-3">
      {pins.map(({ id, name }) => (
        <li key={id} className="bible-keep">
          <RecordLink id={id} name={name} page={page} />
        </li>
      ))}
    </ol>
  );
}

function Table({ table, page }: { table: WorldBibleTable; page: Page }) {
  return (
    <div className="bible-table clear-both mt-4 overflow-x-auto">
      <h4 className="mb-1 text-base">{table.label}</h4>
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr>
            {table.columns.map((column, index) => (
              <th
                key={index}
                className="border bg-muted px-2 py-1 text-left font-medium"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.id}>
              {row.cells.map((cell, index) => (
                <td key={index} className="border px-2 py-1 align-top">
                  <Value value={cell} page={page} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Relationships({
  record,
  relationships,
  page,
}: {
  record: WorldBibleRecord;
  relationships: Relationship[];
  page: Page;
}) {
  const rows = sideRows({
    name: record.name,
    sourceRelationships: relationships.filter(
      (relationship) => relationship.sourceEntityId === record.id,
    ),
    targetRelationships: relationships.filter(
      (relationship) => relationship.targetEntityId === record.id,
    ),
  });
  const secret = new Set(
    relationships.filter((row) => row.secret).map((row) => row.id),
  );
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-base">Relationships</h4>
      <ul className="list-disc space-y-1 pl-5">
        {rows.map((row) => {
          const { before, after } = sentenceParts(row);
          return (
            <li key={row.id}>
              {before}
              <RecordLink id={row.other.id} name={row.other.name} page={page} />
              {after}
              {secret.has(row.id) && " (secret)"}
              {row.description && (
                <span className="block text-muted-foreground">
                  {row.description}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Group({ group, page }: { group: WorldBibleGroup; page: Page }) {
  return (
    <div className="mt-4">
      {group.name && <h4 className="text-lg">{group.name}</h4>}
      {group.notes && (
        <div className="mt-1">
          <Text page={page}>{group.notes}</Text>
        </div>
      )}
      <ol className="mt-2 list-decimal space-y-3 pl-6">
        {group.entries.map((entry) => (
          <Entry key={entry.id} entry={entry} page={page} />
        ))}
      </ol>
    </div>
  );
}

function Entry({ entry, page }: { entry: WorldBibleEntry; page: Page }) {
  return (
    <li>
      <p className="bible-lead font-medium">{entry.name}</p>
      {entry.text && (
        <div className="mt-1">
          <Text page={page}>{entry.text}</Text>
        </div>
      )}
      <Facts facts={entry.facts} page={page} />
    </li>
  );
}
