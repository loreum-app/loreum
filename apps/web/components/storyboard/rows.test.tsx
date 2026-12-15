import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlotlineRows } from "./rows";

describe("Storyboard rows", () => {
  it("shows references in a plotline's description as their words, since the row is a link", () => {
    render(
      <PlotlineRows
        projectSlug="galaxy"
        plotlines={[
          {
            id: "plotline-1",
            name: "The Fall",
            slug: "the-fall",
            description:
              "Sworn by [[Yoda]] before [[Event:Order 66|the purge]].",
            _count: { plotPoints: 0 },
          } as Parameters<typeof PlotlineRows>[0]["plotlines"][number],
        ]}
      />,
    );

    expect(
      screen.getByText("Sworn by Yoda before the purge."),
    ).toBeInTheDocument();
  });
});
