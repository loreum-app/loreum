import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { TimelineEvent } from "@loreum/types";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { EventCard } from "./event-card";

const yavin: TimelineEvent = {
  id: "yavin",
  projectId: "galaxy",
  name: "Battle of Yavin",
  description: null,
  date: "0019-09-01",
  dateValue: null,
  endDate: null,
  endDateValue: null,
  sortOrder: 0,
  periodStart: null,
  periodEnd: null,
  significance: "major",
  createdAt: "2026-12-03T00:00:00.000Z",
  era: null,
  entities: [
    {
      entityId: "anakin",
      role: null,
      entity: {
        id: "anakin",
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
        type: "CHARACTER",
        displayName: "Darth Vader",
      },
    },
    {
      entityId: "leia",
      role: null,
      entity: {
        id: "leia",
        name: "Leia Organa",
        slug: "leia-organa",
        type: "CHARACTER",
        displayName: null,
      },
    },
  ],
};

describe("EventCard", () => {
  it("lists an involved entity by the name it goes by at the event, with its main name beside it", () => {
    render(
      <EventCard
        event={yavin}
        placement={null}
        calendar={chartCalendar({
          timelineMode: "standard",
          timelineStart: null,
          timelineEnd: null,
          timelineLabelPrefix: null,
          timelineLabelSuffix: null,
          timelineBeforeZeroPrefix: null,
          timelineBeforeZeroSuffix: null,
        })}
        eras={[]}
        projectSlug="galaxy"
        previous={null}
        next={null}
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    const chips = screen.getByText("Involved").nextElementSibling!;
    expect([...chips.children].map((chip) => chip.textContent)).toEqual([
      "Darth Vader (Anakin Skywalker)",
      "Leia Organa",
    ]);
  });
});
