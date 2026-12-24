import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlotlineRows, WorkRows } from "./rows";

describe("Storyboard rows", () => {
  it("counts each work's parts by its format", () => {
    const work = (id: string, format: string, chapters: number) =>
      ({
        id,
        title: id,
        slug: id,
        synopsis: null,
        status: "drafting",
        format,
        wordCount: 0,
        _count: { chapters },
      }) as Parameters<typeof WorkRows>[0]["works"][number];
    render(
      <WorkRows
        projectSlug="reach"
        works={[
          work("low-water", "NOVEL", 1),
          work("season-one", "TV_SEASON", 8),
          work("dead-reckoning", "GAME", 0),
        ]}
      />,
    );

    expect(screen.getByText("1 chapter")).toBeInTheDocument();
    expect(screen.getByText("8 episodes")).toBeInTheDocument();
    expect(screen.getByText("0 missions")).toBeInTheDocument();
  });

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
