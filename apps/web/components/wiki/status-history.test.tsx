import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusHistory } from "./status-history";

describe("StatusHistory", () => {
  it("reads as each status with its date, in order, with each date linked to its event", () => {
    const { container } = render(
      <StatusHistory
        worldSlug="star-wars"
        statuses={[
          {
            id: "s1",
            status: "Alive",
            eventId: "birth",
            eventName: "Birth of Anakin",
            eventDate: "41 BBY",
            eventDateWritten: null,
            needsEvent: false,
          },
          {
            id: "s2",
            status: "Deceased",
            eventId: "endor",
            eventName: "Battle of Endor",
            eventDate: "4 ABY",
            eventDateWritten: null,
            needsEvent: false,
          },
        ]}
      />,
    );

    expect(container).toHaveTextContent("Alive 41 BBY → Deceased 4 ABY");
    expect(
      screen
        .getAllByRole("link")
        .map((link) => [
          link.textContent,
          link.getAttribute("href"),
          link.getAttribute("title"),
        ]),
    ).toEqual([
      ["41 BBY", "/worlds/star-wars/timeline#event-birth", "Birth of Anakin"],
      ["4 ABY", "/worlds/star-wars/timeline#event-endor", "Battle of Endor"],
    ]);
  });

  it("shows the kept date without a link for a status whose event was deleted", () => {
    const { container } = render(
      <StatusHistory
        worldSlug="star-wars"
        statuses={[
          {
            id: "s1",
            status: "Missing",
            eventId: null,
            eventName: null,
            eventDate: "19 BBY",
            eventDateWritten: null,
            needsEvent: true,
          },
        ]}
      />,
    );

    expect(container).toHaveTextContent("Missing 19 BBY");
    expect(screen.queryByRole("link")).toBeNull();
  });
});
