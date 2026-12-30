import Link from "next/link";

/** Says that a list shows only the records that lack something. */
export function MissingFilterNotice({
  noun,
  missing,
  found,
  allHref,
}: {
  /** Plural, e.g. "characters". */
  noun: string;
  /** What they lack, e.g. "description". */
  missing: string;
  found: number;
  allHref: string;
}) {
  return (
    <p className="mb-4 text-sm text-muted-foreground">
      {found === 0
        ? `No ${noun} are without a ${missing}.`
        : `Showing ${noun} without a ${missing}.`}{" "}
      <Link
        href={allHref}
        className="text-link underline-offset-4 hover:underline"
      >
        Show all {noun}
      </Link>
    </p>
  );
}
