"use client";

import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { buttonVariants } from "@loreum/ui/button";
import { designerPath } from "@/lib/sheet-designer";
import { useWorldReadOnly } from "@/lib/project-context";

/**
 * "Edit fields and sheet" at the foot of a record's facts, opening the
 * designer of the record's type: a built-in type's custom fields or a custom
 * type's fields. Used by every record page, so adding a field works the same
 * for characters, locations, organizations, and custom types. Hidden in a
 * read-only world, where the API refuses schema changes.
 */
export function AddFieldButton({
  projectSlug,
  typeSlug,
}: {
  projectSlug: string;
  /** "characters", "locations", "organizations", or a custom type's slug. */
  typeSlug: string;
}) {
  const readOnly = useWorldReadOnly();
  if (readOnly) return null;
  return (
    <div className="px-2 pb-2">
      <Link
        href={designerPath(projectSlug, typeSlug)}
        className={buttonVariants({
          variant: "ghost",
          size: "sm",
          className: "w-full justify-start text-muted-foreground",
        })}
      >
        <SlidersHorizontal />
        Edit fields and sheet
      </Link>
    </div>
  );
}
