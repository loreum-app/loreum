import type { WorldCalendar } from "@loreum/references";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import type { TimelineConfig } from "@/lib/timeline-dates";

/**
 * A year of 100 days, so that a day is a hundredth: Thaw starts at .00,
 * Highsun at .30, Starday is .60, and Frostfall starts at .61.
 */
export const hundredDays: WorldCalendar = {
  version: 1,
  nextId: 8,
  parts: [
    { id: "m1", kind: "month", name: "Thaw", days: 30, inWeek: true },
    { id: "m2", kind: "month", name: "Highsun", days: 30, inWeek: true },
    { id: "x3", kind: "outside", name: "Starday", days: 1, inWeek: false },
    { id: "m4", kind: "month", name: "Frostfall", days: 39, inWeek: true },
  ],
  leap: [],
  week: {
    days: ["Plowday", "Forgeday", "Marketday", "Songday", "Restday"],
    restarts: "month",
    anchor: null,
  },
  seasons: [
    { id: "s5", name: "Summer", start: { partId: "m1", day: 1 } },
    { id: "s6", name: "Winter", start: { partId: "m4", day: 1 } },
  ],
  moons: [
    {
      id: "o7",
      name: "Selda",
      color: "#c0c8d8",
      cycleDays: 10,
      fullOn: "1182/m1/1",
    },
  ],
};

export const hundredDaysConfig: TimelineConfig = {
  timelineMode: "custom",
  timelineStart: 1100,
  timelineEnd: 1200,
  timelineLabelPrefix: null,
  timelineLabelSuffix: " AR",
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
  timelineCalendar: hundredDays,
};

export const hundredDaysChart = chartCalendar(hundredDaysConfig);
