import { ageText } from "@loreum/references";
import {
  compareByStart,
  relationshipSentence,
  type SideRow,
} from "@/components/relationships/relationship-text";
import {
  formatPosition,
  type ChartCalendar,
} from "@/lib/timeline-chart/calendar";
import { eraYearToValue } from "@/lib/timeline-dates";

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
const TARGET_TICKS = 5;
const OPEN_START_FILL = "relationship-chart-open-start";
const OPEN_END_FILL = "relationship-chart-open-end";

const percent = (value: number) => `${value}%`;

/**
 * The smallest and largest finite position of the rows' periods. A single
 * position gets a year (or one custom unit) of room on each side.
 */
function chartRange(rows: SideRow[]): { min: number; max: number } {
  const positions = rows
    .flatMap((row) => [row.period.start, row.period.end])
    .filter((value): value is number => value !== null);
  const min = Math.min(...positions);
  const max = Math.max(...positions);
  return min === max ? { min: min - 1, max: max + 1 } : { min, max };
}

/** About five evenly spaced round values inside the range: steps of 1, 2, or 5 times a power of ten. */
function axisTicks(min: number, max: number): number[] {
  const rough = (max - min) / TARGET_TICKS;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 5, 10]
      .map((factor) => factor * magnitude)
      .find((candidate) => candidate >= rough) ?? 10 * magnitude;
  const ticks: number[] = [];
  for (let i = Math.ceil(min / step); i * step <= max; i++) {
    // Rounding keeps steps such as 0.1 from drifting (0.30000000000000004).
    ticks.push(Number((i * step).toPrecision(12)) || 0);
  }
  return ticks;
}

/**
 * A relationship's period positions are era years in standard calendars and
 * the world's own values in custom ones; formatPosition takes chart positions.
 */
function dateLabel(value: number, calendar: ChartCalendar): string {
  return formatPosition(
    calendar.mode === "custom" ? value : eraYearToValue(value),
    calendar,
  );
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
  calendar,
  worldSlug,
}: {
  rows: SideRow[];
  calendar: ChartCalendar;
  worldSlug: string;
}) {
  const charted = rows
    .filter((row) => row.period.start !== null || row.period.end !== null)
    .sort(compareByStart);
  if (charted.length === 0) return null;

  const { min, max } = chartRange(charted);
  const x = (value: number) => ((value - min) / (max - min)) * 100;
  const rowsHeight = charted.length * ROW_HEIGHT;
  const ticks = axisTicks(min, max);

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

      {ticks.map((tick) => (
        <line
          key={`grid-${tick}`}
          x1={percent(x(tick))}
          x2={percent(x(tick))}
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
        const startLabel =
          row.period.start === null
            ? null
            : [
                dateLabel(row.period.start, calendar),
                row.age ? ageText(row.age) : null,
              ]
                .filter((part) => part !== null)
                .join(", ");
        // Past the middle, the start label ends at the start instead of beginning there.
        const anchorEnd = left > 55;
        const fill = barFill(row);
        return (
          <g key={row.id}>
            <a href={`/worlds/${worldSlug}/entities/${row.other.slug}`}>
              <text
                x={0}
                y={top + LABEL_BASELINE}
                className="fill-foreground font-medium underline decoration-signal/60 hover:decoration-signal"
              >
                {relationshipSentence(row, { period: false, age: false })}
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
      {ticks.map((tick) => {
        const tickX = x(tick);
        // Labels at the edges stay inside the chart.
        const anchor = tickX < 6 ? "start" : tickX > 94 ? "end" : "middle";
        return (
          <g key={`tick-${tick}`}>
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
              {dateLabel(tick, calendar)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
