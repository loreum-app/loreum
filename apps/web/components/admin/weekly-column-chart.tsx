"use client";

import { useState } from "react";
import type { WeeklyCount } from "@loreum/types";

const PLOT_HEIGHT = 160;

/**
 * Round tick values covering 0..max: about four steps of 1, 2, or 5 x 10^n.
 * The values are counts, so a step is never below 1.
 */
export function axisTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ??
      10 * magnitude,
  );
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const monthName = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
});

function weekDate(weekStart: string): Date {
  return new Date(`${weekStart}T00:00:00Z`);
}

/**
 * One series of weekly counts as columns, oldest on the left. The last week
 * is the current one, still filling, so it is drawn lighter and its tooltip
 * says so. Each column's whole slot is its hover target; with the chart
 * focused, the arrow keys move between weeks and show the same readout. The
 * latest week and the busiest week carry their values; a table below lists
 * every week.
 */
export function WeeklyColumnChart({
  title,
  weeks,
  unit,
}: {
  /** Names the chart for screen readers and the table caption. */
  title: string;
  weeks: WeeklyCount[];
  /** Describes one count, singular and plural, for tooltips: ["sign-up", "sign-ups"]. */
  unit: [string, string];
}) {
  const [active, setActive] = useState<number | null>(null);
  const ticks = axisTicks(Math.max(0, ...weeks.map((w) => w.count)));
  const top = ticks[ticks.length - 1] ?? 1;
  const last = weeks.length - 1;
  const peak = weeks.reduce(
    (best, week, i) => (week.count > (weeks[best]?.count ?? 0) ? i : best),
    0,
  );

  const describe = (index: number) => {
    const week = weeks[index];
    if (!week) return "";
    const count = `${week.count.toLocaleString("en-US")} ${week.count === 1 ? unit[0] : unit[1]}`;
    const when =
      index === last
        ? `This week so far, from ${shortDate.format(weekDate(week.weekStart))}`
        : `Week of ${shortDate.format(weekDate(week.weekStart))}`;
    return `${count}. ${when}`;
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const step = event.key === "ArrowLeft" ? -1 : 1;
      setActive((current) =>
        Math.min(
          last,
          Math.max(0, (current ?? last) + (current === null ? 0 : step)),
        ),
      );
    }
  };

  const activeWeek = active === null ? null : weeks[active];

  return (
    <div className="admin-viz">
      <div className="flex gap-3">
        {/* y-axis tick labels */}
        <div
          aria-hidden
          className="relative w-8 shrink-0 text-right font-mono text-[10px] tabular-nums text-muted-foreground"
          style={{ height: PLOT_HEIGHT }}
        >
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 -translate-y-1/2"
              style={{ bottom: `${(tick / top) * 100}%` }}
            >
              {tick.toLocaleString("en-US")}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div
            role="group"
            aria-label={`${title}, by week. Use the arrow keys to read each week.`}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onFocus={() => setActive((current) => current ?? last)}
            onBlur={() => setActive(null)}
            onPointerLeave={() => setActive(null)}
            className="relative rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            style={{ height: PLOT_HEIGHT }}
          >
            {ticks.map((tick) => (
              <div
                key={tick}
                aria-hidden
                className={
                  tick === 0
                    ? "absolute inset-x-0 h-px bg-input/60"
                    : "absolute inset-x-0 h-px bg-border"
                }
                style={{ bottom: `${(tick / top) * 100}%` }}
              />
            ))}

            <div className="absolute inset-0 flex items-end gap-[2px]">
              {weeks.map((week, index) => {
                const labelled =
                  week.count > 0 && (index === last || index === peak);
                return (
                  <div
                    key={week.weekStart}
                    aria-hidden
                    data-testid="week-column"
                    onPointerEnter={() => setActive(index)}
                    className="relative flex h-full min-w-0 flex-1 items-end justify-center"
                  >
                    <div
                      className="relative w-full max-w-6 rounded-t-[4px] bg-(--viz-series) transition-[filter]"
                      style={{
                        height: `${(week.count / top) * 100}%`,
                        opacity: index === last ? 0.55 : 1,
                        filter:
                          active === index ? "brightness(1.12)" : undefined,
                      }}
                    >
                      {labelled && (
                        <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap text-[11px] font-medium tabular-nums text-foreground">
                          {week.count.toLocaleString("en-US")}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {activeWeek && active !== null && (
              <div
                className="pointer-events-none absolute top-0 z-10 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
                style={{
                  left: `${((active + 0.5) / weeks.length) * 100}%`,
                  // Centered over its column, except near the ends, where
                  // the panel would clip it.
                  transform: `translateX(${active < 3 ? "-10%" : active > last - 3 ? "-90%" : "-50%"})`,
                }}
              >
                <p className="font-semibold tabular-nums">
                  {activeWeek.count.toLocaleString("en-US")}{" "}
                  <span className="font-normal text-muted-foreground">
                    {activeWeek.count === 1 ? unit[0] : unit[1]}
                  </span>
                </p>
                <p className="whitespace-nowrap text-muted-foreground">
                  {active === last
                    ? "This week so far"
                    : `Week of ${shortDate.format(weekDate(activeWeek.weekStart))}`}
                </p>
              </div>
            )}
            <span className="sr-only" aria-live="polite">
              {active === null ? "" : describe(active)}
            </span>
          </div>

          {/* x-axis: a month name under the first week that starts in it */}
          <div
            aria-hidden
            className="mt-2 flex gap-[2px] font-mono text-[10px] text-muted-foreground"
          >
            {weeks.map((week, index) => {
              const date = weekDate(week.weekStart);
              const previous = weeks[index - 1];
              const newMonth =
                !previous ||
                weekDate(previous.weekStart).getUTCMonth() !==
                  date.getUTCMonth();
              return (
                <span
                  key={week.weekStart}
                  className="min-w-0 flex-1 overflow-visible whitespace-nowrap"
                >
                  {newMonth && index > 0 ? monthName.format(date) : ""}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      <details className="mt-4 text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Show as a table
        </summary>
        <table className="mt-2 w-full text-left">
          <caption className="sr-only">{title}, by week</caption>
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 font-normal">
                Week starting
              </th>
              <th scope="col" className="py-1 text-right font-normal">
                {unit[1].charAt(0).toUpperCase() + unit[1].slice(1)}
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {[...weeks].reverse().map((week, reversedIndex) => (
              <tr key={week.weekStart} className="border-t">
                <td className="py-1">
                  {shortDate.format(weekDate(week.weekStart))}
                  {reversedIndex === 0 && (
                    <span className="text-muted-foreground"> (so far)</span>
                  )}
                </td>
                <td className="py-1 text-right">
                  {week.count.toLocaleString("en-US")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
