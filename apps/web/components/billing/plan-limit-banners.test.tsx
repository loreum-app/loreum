import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { HistoryCutBanner, ReadOnlyMemberBanner } from "./plan-limit-banners";

describe("HistoryCutBanner", () => {
  it("says what history is deleted and when", () => {
    render(
      <HistoryCutBanner
        cut={{
          deleteAfter: "2027-01-31T12:00:00.000Z",
          keepsDays: 7,
          keepsChanges: 1_000,
        }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "On January 31, 2027, we delete change history older than 7 days. Each world keeps its last 1,000 changes. See your plan",
    );
  });
});

describe("ReadOnlyMemberBanner", () => {
  it("says whose plan made the member read-only, and offers only what works on every plan", () => {
    render(<ReadOnlyMemberBanner ownerName="Dana" />);

    expect(screen.getByRole("status")).toHaveTextContent(
      /^You can read this world but not change it, because Dana's plan doesn't cover you\. Only Dana can change that\.$/,
    );
  });
});
