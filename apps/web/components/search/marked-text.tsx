import { Fragment } from "react";
import type { SearchMark } from "@loreum/types";

/** Text with the parts that match a search marked. */
export function MarkedText({
  text,
  marks = [],
}: {
  text: string;
  /** In order and without overlaps, as the API returns them. */
  marks?: readonly SearchMark[];
}) {
  return (
    <>
      {marks.map(([start, end], i) => (
        <Fragment key={start}>
          {text.slice(marks[i - 1]?.[1] ?? 0, start)}
          <mark className="rounded-xs bg-signal/30 text-inherit">
            {text.slice(start, end)}
          </mark>
        </Fragment>
      ))}
      {text.slice(marks.at(-1)?.[1] ?? 0)}
    </>
  );
}
