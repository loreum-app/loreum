import { within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderServer } from "@/lib/testing/render-server";
import { wikiGet } from "@/lib/wiki-api";
import PlotlinePage from "./page";

vi.mock("next/navigation", () => ({ notFound: vi.fn() }));

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
}));

const point = (sequenceNumber: number, title: string, label: string) => ({
  id: `point-${sequenceNumber}`,
  sequenceNumber,
  title,
  label,
  description: null,
  entities: [],
  location: null,
  scene: null,
  timelineEvent: null,
});

it("shows a plot point's label only when it differs from the title", async () => {
  const plotline = {
    id: "plotline-1",
    name: "The Missing Bell",
    slug: "the-missing-bell",
    description: null,
    thematicStatement: null,
    parentPlotline: null,
    childPlotlines: [],
    scenes: [],
    plotPoints: [
      point(1, "Midpoint", "Midpoint"),
      point(2, "Ilsa finds the bell", "Finale"),
    ],
  };
  vi.mocked(wikiGet).mockImplementation((async (path: string) =>
    path === "/worlds/reach"
      ? { name: "Reach", types: [] }
      : plotline) as typeof wikiGet);

  const page = await renderServer(
    await PlotlinePage({
      params: Promise.resolve({
        slug: "reach",
        plotlineSlug: "the-missing-bell",
      }),
    }),
  );

  expect(
    within(page)
      .getAllByRole("listitem")
      .map((item) => item.textContent)
      .filter((text) => /^0[12]/.test(text ?? "")),
  ).toEqual(["01Midpoint", "02Ilsa finds the bellFinale"]);
});
