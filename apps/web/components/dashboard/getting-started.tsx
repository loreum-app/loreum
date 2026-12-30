"use client";

import Link from "next/link";
import { BookOpen, FileUp, MapPin, Users, type LucideIcon } from "lucide-react";
import { BUILT_IN_TYPE_DESCRIPTIONS } from "@/lib/entity-label";
import { useImportsAvailable } from "@/lib/use-imports-available";
import type { NewRecord } from "./create-record-dialog";

const tileClass =
  "flex h-full w-full cursor-pointer gap-4 rounded-lg border bg-card p-5 text-left transition-colors hover:border-foreground/20";

function TileText({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <>
      <Icon
        aria-hidden
        className="mt-0.5 size-5 shrink-0 text-muted-foreground"
      />
      <span>
        <span className="block font-medium">{title}</span>
        <span className="mt-1 block text-sm text-muted-foreground">
          {description}
        </span>
      </span>
    </>
  );
}

const FIRST_RECORDS: {
  icon: LucideIcon;
  title: string;
  description: string;
  record: NewRecord;
}[] = [
  {
    icon: Users,
    title: "Add a character",
    description: BUILT_IN_TYPE_DESCRIPTIONS.CHARACTER,
    record: { kind: "entity", type: "CHARACTER" },
  },
  {
    icon: MapPin,
    title: "Add a location",
    description: BUILT_IN_TYPE_DESCRIPTIONS.LOCATION,
    record: { kind: "entity", type: "LOCATION" },
  },
  {
    icon: BookOpen,
    title: "Start a work",
    description: "A novel, film, game, or campaign, with its scenes",
    record: { kind: "work" },
  },
];

/** What an author can do first in a world that has no records. */
export function GettingStarted({
  projectSlug,
  onNewRecord,
}: {
  projectSlug: string;
  onNewRecord: (record: NewRecord) => void;
}) {
  const canImport = useImportsAvailable();
  return (
    <section>
      <h2 className="text-base">Add your first records</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {FIRST_RECORDS.map(({ record, ...text }) => (
          <li key={text.title}>
            <button
              type="button"
              className={tileClass}
              onClick={() => onNewRecord(record)}
            >
              <TileText {...text} />
            </button>
          </li>
        ))}
        {canImport && (
          <li>
            <Link
              href={`/import?world=${encodeURIComponent(projectSlug)}`}
              className={tileClass}
            >
              <TileText
                icon={FileUp}
                title="Import files"
                description="Spreadsheets, Markdown notes, and World Anvil exports"
              />
            </Link>
          </li>
        )}
      </ul>
    </section>
  );
}
