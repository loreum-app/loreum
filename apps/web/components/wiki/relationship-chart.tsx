import { ageText } from "@loreum/references";
import {
  compareByStart,
  relationshipSentence,
  type SideRow,
} from "@/components/relationships/relationship-text";
import { boundLabel } from "@/lib/entity-names";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { axisTicks as timelineTicks } from "@/lib/timeline-chart/view";
import {
  cutToChart,
  formatEraBound,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";

// Horizontal positions are percentages of the chart's width, so the plot
// fills the article column at any width while text keeps its size. Vertical
// positions are pixels.
const ROW_HEIGHT = 60;
const LABEL_BASELINE = 14;
const BAR_TOP = 20;
const BAR_HEIGHT = 10;
const START_LABEL_BASELINE = 43;
const AXIS_HEIGHT = 28;
/** The narrowest bar, in percent, so a period that starts and ends together still shows. */
const MIN_BAR_WIDTH = 0.8;
/** The axis takes the smallest round step with at most this many intervals, for about five ticks. */
const MAX_TICK_INTERVALS = 5.5;
/** Room past the data for an open side when the world has no range: a share of the span, at least one unit. */
const OPEN_SIDE_ROOM = 0.1;
/** The width, in pixels, whose labels have room on a phone, where the chart is narrowest. */
const NARROWEST_WIDTH = 340;
const OPEN_START_FILL = "relationship-chart-open-start";
const OPEN_END_FILL = "relationship-chart-open-end";

const percent = (value: number) => `${value}%`;

/**
 * The chart's range, in the units of period positions (era years in standard
 * calendars, the world's values in custom ones). It covers every finite
 * position and, on each side where it's set, the world's timeline range. A
 * side without a world bound gets some room past the data when a bar is open
 * on that side, so the open bar still shows. A single position gets one unit
 * of room on each side.
 */
function chartRange(
  rows: SideRow[],
  world: { start: number | null; end: number | null },
): { min: number; max: number } {
  // `!= null` also covers a missing value: an overview cached from an API
  // older than the range fields has no start or end at all.
  const positions = rows
    .flatMap((row) => [row.period.start, row.period.end])
    .filter((value): value is number => value !== null);
  const dataMin = Math.min(...positions);
  const dataMax = Math.max(...positions);
  const room = Math.max((dataMax - dataMin) * OPEN_SIDE_ROOM, 1);
  const openStart = rows.some((row) => row.period.start === null);
  const openEnd = rows.some((row) => row.period.end === null);
  const min =
    world.start != null
      ? Math.min(dataMin, world.start)
      : dataMin - (openStart ? room : 0);
  const max =
    world.end != null
      ? Math.max(dataMax, world.end)
      : dataMax + (openEnd ? room : 0);
  return min === max ? { min: min - 1, max: max + 1 } : { min, max };
}

/**
 * Evenly spaced round values inside the range: steps of 1, 2, or 5 times a
 * power of ten. In a calendar with months, the ticks are the timeline's own:
 * whole years, or named months and days within a year.
 */
function axisTicks(
  min: number,
  max: number,
  config: TimelineConfig,
): { value: number; label: string }[] {
  const calendar = chartCalendar(config);
  if (calendar.mode === "custom" && calendar.months) {
    return timelineTicks({ start: min, end: max }, NARROWEST_WIDTH, calendar);
  }
  const rough = (max - min) / MAX_TICK_INTERVALS;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 5, 10]
      .map((factor) => factor * magnitude)
      .find((candidate) => candidate >= rough) ?? 10 * magnitude;
  const ticks: { value: number; label: string }[] = [];
  for (let i = Math.ceil(min / step); i * step <= max; i++) {
    // Rounding keeps steps such as 0.1 from drifting (0.30000000000000004).
    const value = Number((i * step).toPrecision(12)) || 0;
    ticks.push({ value, label: formatEraBound(value, config) });
  }
  return ticks;
}

function barFill(row: SideRow): string | undefined {
  if (row.period.start === null) return `url(#${OPEN_START_FILL})`;
  if (row.period.end === null) return `url(#${OPEN_END_FILL})`;
  return undefined;
}

/**
 * One entity's relationships on the world's timeline, one row per
 * relationship with a start or an end, labeled from this entity's side. Open
 * ends run to the chart's edge and fade out there. Plain SVG with links to
 * the other entities; it renders on the server and runs no script.
 */
export function RelationshipChart({
  rows,
  config,
  worldSlug,
}: {
  rows: SideRow[];
  /** The world's calendar: its labels, and its timeline range when set. */
  config: TimelineConfig;
  worldSlug: string;
}) {
  const cut = (position: number | null) =>
    position == null ? null : cutToChart(position, timelineMode(config));
  const charted = rows
    .filter((row) => row.period.start !== null || row.period.end !== null)
    .sort(compareByStart)
    .map((row) => ({
      ...row,
      period: { start: cut(row.period.start), end: cut(row.period.end) },
    }));
  if (charted.length === 0) return null;

  const { min, max } = chartRange(charted, {
    start: cut(config.timelineStart),
    end: cut(config.timelineEnd),
  });
  const x = (value: number) => ((value - min) / (max - min)) * 100;
  const rowsHeight = charted.length * ROW_HEIGHT;
  const ticks = axisTicks(min, max, config);

  return (
    <svg
      role="group"
      aria-label="Relationships over time"
      width="100%"
      height={rowsHeight + AXIS_HEIGHT}
      className="overflow-visible"
      fontSize={13}
    >
      <defs>
        <linearGradient id={OPEN_START_FILL}>
          <stop
            offset="0"
            style={{ stopColor: "var(--signal)", stopOpacity: 0.1 }}
          />
          <stop offset="0.35" style={{ stopColor: "var(--signal)" }} />
        </linearGradient>
        <linearGradient id={OPEN_END_FILL}>
          <stop offset="0.65" style={{ stopColor: "var(--signal)" }} />
          <stop
            offset="1"
            style={{ stopColor: "var(--signal)", stopOpacity: 0.1 }}
          />
        </linearGradient>
      </defs>

      {ticks.map(({ value }) => (
        <line
          key={`grid-${value}`}
          x1={percent(x(value))}
          x2={percent(x(value))}
          y1={0}
          y2={rowsHeight}
          className="stroke-border"
          strokeDasharray="2 4"
        />
      ))}

      {charted.map((row, index) => {
        const top = index * ROW_HEIGHT;
        const left = row.period.start === null ? 0 : x(row.period.start);
        const right = row.period.end === null ? 100 : x(row.period.end);
        const width = Math.max(right - left, MIN_BAR_WIDTH);
        const barX = Math.min(left, 100 - width);
        // The start as the list writes it (an event's name or a date), then
        // this entity's age there.
        const startLabel =
          row.period.start === null || row.start === null
            ? null
            : [boundLabel(row.start), row.age ? ageText(row.age) : null]
                .filter((part) => part !== null)
                .join(", ");
        // Past the middle, the start label ends at the start instead of beginning there.
        const anchorEnd = left > 55;
        const fill = barFill(row);
        return (
          <g key={row.id}>
            <a
              href={`/worlds/${worldSlug}/entities/${row.other.slug}`}
              className="group/link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-signal"
            >
              {/* SVG paints an underline with the fill of the element that
                  declares it, so the text carries the signal color for the
                  underline and the tspan carries the color of the words. */}
              <text
                x={0}
                y={top + LABEL_BASELINE}
                className="fill-signal/60 font-medium underline group-hover/link:fill-signal"
              >
                <tspan className="fill-foreground">
                  {relationshipSentence(row, { period: false, age: false })}
                </tspan>
              </text>
            </a>
            <rect
              data-bar
              x={percent(barX)}
              y={top + BAR_TOP}
              width={percent(width)}
              height={BAR_HEIGHT}
              rx={2}
              fill={fill}
              className={fill ? undefined : "fill-signal"}
            >
              <title>{relationshipSentence(row)}</title>
            </rect>
            {startLabel && (
              <>
                <line
                  x1={percent(left)}
                  x2={percent(left)}
                  y1={top + BAR_TOP}
                  y2={top + BAR_TOP + BAR_HEIGHT + 5}
                  className="stroke-foreground/60"
                />
                <text
                  data-start-label
                  x={percent(left)}
                  dx={anchorEnd ? -3 : 3}
                  y={top + START_LABEL_BASELINE}
                  textAnchor={anchorEnd ? "end" : "start"}
                  fontSize={11}
                  className="fill-muted-foreground"
                >
                  {startLabel}
                </text>
              </>
            )}
          </g>
        );
      })}

      <line
        x1="0%"
        x2="100%"
        y1={rowsHeight + 2}
        y2={rowsHeight + 2}
        className="stroke-border"
      />
      {ticks.map(({ value, label }) => {
        const tickX = x(value);
        // Labels at the edges stay inside the chart.
        const anchor = tickX < 6 ? "start" : tickX > 94 ? "end" : "middle";
        return (
          <g key={`tick-${value}`}>
            <line
              x1={percent(tickX)}
              x2={percent(tickX)}
              y1={rowsHeight + 2}
              y2={rowsHeight + 6}
              className="stroke-border"
            />
            <text
              data-axis-tick
              x={percent(tickX)}
              y={rowsHeight + 20}
              textAnchor={anchor}
              fontSize={11}
              className="fill-muted-foreground font-mono"
            >
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
