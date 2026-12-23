import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import FeaturesPage from "./page";
import FeaturePage, {
  generateMetadata,
  generateStaticParams,
} from "./[slug]/page";

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

const mapsParams = { params: Promise.resolve({ slug: "maps" }) };

describe("the features index", () => {
  it("links to the maps feature page", () => {
    render(<FeaturesPage />);
    expect(
      screen.getByRole("link", { name: /Maps and journeys/ }),
    ).toHaveAttribute("href", "/features/maps");
  });
});

describe("the maps feature page", () => {
  it("is built at /features/maps", () => {
    expect(generateStaticParams()).toContainEqual({ slug: "maps" });
  });

  it("shows its headline, capabilities, and related features", async () => {
    render(await FeaturePage(mapsParams));

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "See where everyone was at any point in the story.",
      }),
    ).toBeInTheDocument();
    for (const capability of [
      "Your own map images",
      "Who was where, and when",
      "Routes between places",
      "Journeys",
      "Waypoints",
      "Scale and distances",
      "Choose what the map shows",
      "Shared and safe to change",
      "Readable by AI",
    ]) {
      expect(
        screen.getByRole("heading", { level: 3, name: capability }),
      ).toBeInTheDocument();
    }
    const related = screen
      .getAllByRole("link")
      .filter((link) => link.closest("ul") !== null)
      .map((link) => link.getAttribute("href"));
    expect(related).toEqual([
      "/features/timeline",
      "/features/entities",
      "/features/public-wiki",
    ]);
  });

  it("links to the maps guide in the docs", async () => {
    render(await FeaturePage(mapsParams));
    const docs = screen.getByText("Documentation").parentElement!;
    expect(within(docs).getByRole("link")).toHaveAttribute(
      "href",
      "/docs/maps",
    );
    expect(within(docs).getByText("Maps and journeys")).toBeInTheDocument();
  });

  it("describes itself in its title and description", async () => {
    const metadata = await generateMetadata(mapsParams);
    expect(metadata.title).toBe("Maps and journeys · Loreum");
    expect(metadata.description).toMatch(/^You can upload a map of your world/);
  });
});

describe("a feature page with a guide", () => {
  it("links to its documentation", async () => {
    render(
      await FeaturePage({ params: Promise.resolve({ slug: "timeline" }) }),
    );
    const docs = screen.getByText("Documentation").parentElement!;
    expect(within(docs).getByRole("link")).toHaveAttribute(
      "href",
      "/docs/timeline",
    );
  });
});
