import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadStripe } from "@stripe/stripe-js/pure";
import {
  checkoutPath,
  choiceFrom,
  STRIPE_SCRIPT_URL,
  unfinishedCheckout,
} from "./checkout";

describe("the checkout page's address", () => {
  it("names the choice, and reads back as the same one", () => {
    const team = {
      plan: "TEAM",
      interval: "year",
      seats: 3,
      returnTo: "/projects/new?template=5e-campaign",
    } as const;
    const path = checkoutPath(team);

    expect(path).toBe(
      "/checkout?plan=team&seats=3&interval=year&return_to=%2Fprojects%2Fnew%3Ftemplate%3D5e-campaign",
    );
    expect(
      choiceFrom(new URL(path, "https://loreum.test").searchParams),
    ).toEqual(team);
  });

  it("drops a page to return to that is on another site", () => {
    expect(
      choiceFrom(
        new URLSearchParams(
          "plan=pro&interval=month&return_to=//evil.example/pay",
        ),
      ),
    ).toEqual({ plan: "PRO", interval: "month", seats: 1, returnTo: null });
  });
});

describe("the checkout this browser left", () => {
  beforeEach(() => window.localStorage.clear());
  const store = (value: object) =>
    window.localStorage.setItem("loreum:checkout", JSON.stringify(value));

  it("is forgotten after a day, when Stripe has closed it", () => {
    const path = "/checkout?plan=pro&interval=month";
    store({ sessionId: "cs_1", path, openedAt: Date.now() - 25 * 3_600_000 });
    expect(unfinishedCheckout()).toBeNull();
  });

  it("is ignored when it leads anywhere but to the checkout", () => {
    store({ sessionId: "cs_1", path: "/account", openedAt: Date.now() });
    expect(unfinishedCheckout()).toBeNull();
  });
});

it("fetches ahead of time the script that Stripe's loader loads", () => {
  const appended = vi
    .spyOn(document.head, "appendChild")
    .mockImplementation((node) => node);
  void loadStripe("pk_test_1").catch(() => {});

  expect((appended.mock.calls[0]![0] as HTMLScriptElement).src).toBe(
    STRIPE_SCRIPT_URL,
  );
  appended.mockRestore();
});
