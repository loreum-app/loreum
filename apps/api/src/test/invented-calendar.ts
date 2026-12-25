import type { WorldCalendar } from "@loreum/references";

const month = (id: string, name: string, days: number) =>
  ({ id, kind: "month", name, days, inWeek: true }) as const;

/**
 * A calendar for tests, with a year of 100 days, so that a position is easy
 * to read: 1 Thaw 1182 is 1182, 1 Harvest 1182 is 1182.4, and 1 Frostfall
 * 1182 is 1182.7. Winter, from Frostfall, ends in the next year.
 */
export const TEST_CALENDAR: WorldCalendar = {
  version: 1,
  nextId: 10,
  parts: [
    month("m1", "Thaw", 40),
    month("m2", "Harvest", 30),
    month("m3", "Frostfall", 30),
  ],
  leap: [],
  week: null,
  seasons: [
    { id: "s4", name: "Summer", start: { partId: "m1", day: 21 } },
    { id: "s5", name: "Winter", start: { partId: "m3", day: 1 } },
  ],
  moons: [],
};
