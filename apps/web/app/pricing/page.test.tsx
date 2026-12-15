import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import PricingPage from "./page";

/** The text of a plan's card above its description: price and yearly price. */
function cardPrices(plan: string): string {
  const heading = screen.getByRole("heading", { level: 2, name: plan });
  const card = heading.closest("div.flex.h-full") as HTMLElement;
  const lines = [...card.children].slice(1);
  const description = lines.findIndex((line) =>
    line.classList.contains("leading-relaxed"),
  );
  return lines
    .slice(0, description)
    .map((line) => line.textContent)
    .join(" | ");
}

describe("Pricing page", () => {
  it("shows each plan's monthly price and, for paid plans, the yearly price", () => {
    render(<PricingPage />);

    expect({
      Free: cardPrices("Free"),
      Pro: cardPrices("Pro"),
      Team: cardPrices("Team"),
    }).toEqual({
      Free: "$0forever",
      Pro: "$8/month | or $80 a year, two months free",
      Team: "$12/seat/month | or $120 per seat a year, two months free",
    });
  });

  it("says once that prices are in USD before sales tax or VAT", () => {
    render(<PricingPage />);

    expect(screen.getAllByText(/sales tax or VAT/i)).toHaveLength(1);
    expect(
      screen.getByText(
        "Prices in USD. Sales tax or VAT is added at checkout where applicable.",
      ),
    ).toBeInTheDocument();
  });

  it("prices storage add-ons for Pro and Team only", () => {
    render(<PricingPage />);

    const row = screen.getByRole("row", { name: /Storage add-ons/ });
    expect(
      within(row)
        .getAllByRole("cell")
        .map(
          (cell) =>
            cell.textContent ||
            cell.querySelector("[aria-label]")?.getAttribute("aria-label"),
        ),
    ).toEqual([
      "Storage add-ons",
      "Not included",
      "$2/month per 10 GB",
      "$2/month per 10 GB",
    ]);
  });

  it("works out the Team price for a team of five", () => {
    render(<PricingPage />);

    expect(
      screen.getByText("How does Team pricing work?").nextElementSibling,
    ).toHaveTextContent(
      "$12 per seat a month, or $120 per seat a year, which gives two months free. A team of five is $60 a month, or $600 a year. Each seat adds 25 GB of image storage to the team's shared pool.",
    );
  });

  it("offers no way to buy a paid plan yet", () => {
    render(<PricingPage />);

    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["Get started free"],
    );
  });
});
