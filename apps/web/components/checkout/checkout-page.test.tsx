import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { CheckoutResult, CheckoutStart } from "@loreum/types";
import { ApiError } from "@/lib/api";
import { unfinishedCheckout } from "@/lib/checkout";
import { onPlanNews } from "@/lib/plan-news";
import { CheckoutPage } from "./checkout-page";

const replace = vi.fn();
let searchParams = new URLSearchParams();
let user: { id: string } | null = { id: "u1" };
const api = vi.fn<(path: string, options?: RequestInit) => Promise<unknown>>();
const loadStripe = vi.fn();
const mount = vi.fn();
const destroy = vi.fn();
/** What Stripe calls once the payment went through. */
let complete: () => void;
/** Tells the page that the form's box changed its size. */
let resized: () => void;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => searchParams,
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false, failed: false }),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<object>()),
  api: (path: string, options?: RequestInit) => api(path, options),
}));
vi.mock("@stripe/stripe-js", () => ({
  loadStripe: (key: string) => loadStripe(key),
}));

const EMBEDDED: CheckoutStart = {
  sessionId: "cs_test_1",
  url: null,
  clientSecret: "cs_test_1_secret",
  publishableKey: "pk_test_1",
};
const ON_STRIPE: CheckoutStart = {
  ...EMBEDDED,
  url: "https://checkout.stripe.com/c/pay/cs_test_1",
  clientSecret: null,
};
const PRO: CheckoutResult = { status: "active", plan: "PRO", seats: 1 };

/** Answers each request by its path; a function gets the request's body. */
function serve(answers: Record<string, unknown>) {
  api.mockImplementation(async (path, options) => {
    if (!(path in answers)) throw new Error(`unexpected ${path}`);
    const answer = answers[path];
    return typeof answer === "function"
      ? answer(JSON.parse(String(options?.body ?? "{}")))
      : answer;
  });
}

const bodies = (path: string) =>
  api.mock.calls
    .filter(([called]) => called === path)
    .map(([, options]) => JSON.parse(String(options!.body)));

/** Stripe's frame takes another height: first its grey outline's. */
function frameHeight(value: number) {
  const box = mount.mock.calls[0]![0] as HTMLElement;
  Object.defineProperty(box, "offsetHeight", { value, configurable: true });
  act(() => resized());
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const assign = vi.fn();
const reload = vi.fn();
/** location.replace: leaves for a new document. */
const leave = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  window.localStorage.clear();
  user = { id: "u1" };
  searchParams = new URLSearchParams("plan=pro&interval=month");
  loadStripe.mockResolvedValue({
    createEmbeddedCheckoutPage: async (options: { onComplete: () => void }) => {
      complete = options.onComplete;
      return { mount, destroy };
    },
  });
  vi.stubGlobal("location", {
    ...window.location,
    assign,
    reload,
    replace: leave,
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the checkout page", () => {
  it("shows the plan and its price at once, and a placeholder until the form appears", async () => {
    searchParams = new URLSearchParams(
      "plan=team&seats=3&interval=year&return_to=/projects/saltmere/members",
    );
    serve({ "/billing/checkout": EMBEDDED });

    render(<CheckoutPage />);
    expect(
      screen.getByRole("heading", { name: "Get Team" }),
    ).toBeInTheDocument();
    expect(screen.getByText("3 seats, $360 a year, plus tax")).toBeVisible();
    await settle();

    expect(bodies("/billing/checkout")).toEqual([
      {
        interval: "year",
        plan: "TEAM",
        seats: 3,
        returnTo: "/projects/saltmere/members",
        embedded: true,
      },
    ]);
    expect(loadStripe).toHaveBeenCalledWith("pk_test_1");
    expect(screen.getByText("Loading the payment form...")).toBeVisible();

    frameHeight(620);
    expect(screen.getByText("Loading the payment form...")).toBeVisible();

    frameHeight(856);

    expect(screen.queryByText("Loading the payment form...")).toBeNull();
    expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute(
      "href",
      "/projects/saltmere/members",
    );
  });

  it("says so and offers Stripe's own page when a blocker stops the script", async () => {
    loadStripe.mockRejectedValue(new Error("Failed to load Stripe.js"));
    serve({
      "/billing/checkout": ({ embedded }: { embedded?: boolean }) =>
        embedded ? EMBEDDED : ON_STRIPE,
    });
    render(<CheckoutPage />);
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The payment form didn't load, probably because an ad blocker or a privacy setting such as Brave Shields stopped it. Nothing was charged.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Pay on Stripe's page" }),
    );
    await settle();
    expect(bodies("/billing/checkout").at(-1)).toEqual({ interval: "month" });
    expect(assign).toHaveBeenCalledExactlyOnceWith(ON_STRIPE.url);
  });

  it("says so when Stripe's frame is still a grey outline after 12 seconds, and shows it if it comes after all", async () => {
    serve({ "/billing/checkout": EMBEDDED });
    render(<CheckoutPage />);
    await settle();
    frameHeight(620);

    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(screen.queryByRole("alert")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^The payment form didn't load/,
    );

    frameHeight(856);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("lets someone back from Stripe's page go on there or pay here", async () => {
    serve({
      "/billing/checkout": ({ replace }: { replace?: boolean }) =>
        replace ? EMBEDDED : ON_STRIPE,
    });
    render(<CheckoutPage />);
    await settle();

    expect(screen.getByText(/^Nothing has been charged\./)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Pay here instead" }));
    await settle();

    expect(bodies("/billing/checkout").at(-1)).toEqual({
      interval: "month",
      embedded: true,
      replace: true,
    });
    expect(mount).toHaveBeenCalledTimes(1);
  });

  it("starts again when the browser brings the page back as it was left", async () => {
    const answers = [EMBEDDED, ON_STRIPE, ON_STRIPE];
    serve({ "/billing/checkout": () => answers.shift() });
    render(<CheckoutPage />);
    await settle();
    frameHeight(620);
    frameHeight(856);
    fireEvent.click(
      screen.getByRole("button", { name: "Pay on Stripe's page" }),
    );
    await settle();
    expect(assign).toHaveBeenCalledWith(ON_STRIPE.url);

    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });
    expect(destroy).toHaveBeenCalledTimes(1);
    await settle();

    expect(bodies("/billing/checkout")).toHaveLength(3);
    expect(
      screen.getByRole("button", { name: "Pay here instead" }),
    ).toBeEnabled();
  });

  it("shows why the API won't start a checkout", async () => {
    api.mockRejectedValue(
      new ApiError(409, null, "You already have a paid plan."),
    );
    render(<CheckoutPage />);
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "You already have a paid plan.",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("link", { name: "See your plan" })).toHaveAttribute(
      "href",
      "/account#plan",
    );
  });

  it("sends a signed-out visitor to sign in and back to the same checkout", () => {
    user = null;
    render(<CheckoutPage />);

    // A new document, so the sign-in page doesn't run with Stripe allowed in.
    expect(leave).toHaveBeenCalledExactlyOnceWith(
      `/auth/signin?return_to=${encodeURIComponent("/checkout?plan=pro&interval=month")}`,
    );
    expect(replace).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it("has links on it load a new document, in the page and around it, until it is left", () => {
    searchParams = new URLSearchParams();
    /** Like next/link, which moves without loading a document. */
    const moves = vi.fn((event: React.MouseEvent) => event.preventDefault());
    const page = (checkout: boolean) => (
      <>
        <a href="/worlds" onClick={moves}>
          <span>Worlds</span>
        </a>
        <a href="https://discord.example" target="_blank" onClick={moves}>
          Discord
        </a>
        {checkout && <CheckoutPage />}
      </>
    );
    const { rerender } = render(page(true));

    // True when nothing stopped the browser from following the link itself.
    expect(fireEvent.click(screen.getByText("Worlds"))).toBe(true);
    expect(moves).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Discord"));
    expect(moves).toHaveBeenCalledTimes(1);

    rerender(page(false));
    fireEvent.click(screen.getByText("Worlds"));
    expect(moves).toHaveBeenCalledTimes(2);
  });

  it("asks for a plan when the address names none", () => {
    searchParams = new URLSearchParams("plan=team&seats=500&interval=month");
    render(<CheckoutPage />);

    expect(
      screen.getByRole("heading", { name: "Choose a plan first" }),
    ).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });

  it("shows the new plan in place as soon as it is paid, and tells the other tabs", async () => {
    vi.useRealTimers();
    searchParams = new URLSearchParams(
      "plan=pro&interval=month&return_to=/projects/new",
    );
    serve({ "/billing/checkout": EMBEDDED, "/billing/checkout/confirm": PRO });
    const news = vi.fn();
    const stop = onPlanNews(news);
    render(<CheckoutPage />);
    await vi.waitFor(() => expect(mount).toHaveBeenCalled());
    expect(unfinishedCheckout()).toMatchObject({ sessionId: "cs_test_1" });

    act(() => complete());

    // The heading gets the focus just after it appears.
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "You're on Pro" }),
      ).toHaveFocus(),
    );
    expect(bodies("/billing/checkout/confirm")).toEqual([
      { sessionId: "cs_test_1" },
    ]);
    expect(
      screen.getByRole("link", { name: "Back to your new world" }),
    ).toHaveAttribute("href", "/projects/new");
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(unfinishedCheckout()).toBeNull();
    await vi.waitFor(() => expect(news).toHaveBeenCalledTimes(1));
    stop();
  });

  describe("right after the form says it is paid, while Stripe still has the checkout as open", () => {
    const OPEN: CheckoutResult = { status: "open", plan: "FREE", seats: 1 };

    it("keeps asking until the plan is there", async () => {
      const answers = [OPEN, OPEN, PRO];
      serve({
        "/billing/checkout": EMBEDDED,
        "/billing/checkout/confirm": () => answers.shift(),
      });
      render(<CheckoutPage />);
      await settle();
      await act(async () => complete());
      expect(screen.getByRole("heading", { name: "One moment" })).toBeVisible();

      await act(() => vi.advanceTimersByTimeAsync(4_000));

      expect(
        screen.getByRole("heading", { name: "You're on Pro" }),
      ).toBeVisible();
    });

    it("never says that nothing was charged, also after a reload", async () => {
      serve({
        "/billing/checkout": EMBEDDED,
        "/billing/checkout/confirm": OPEN,
      });
      const { unmount } = render(<CheckoutPage />);
      await settle();
      await act(async () => complete());
      // Nor do the pages that ask people to go on with their checkout.
      expect(unfinishedCheckout()).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(screen.getByRole("status")).toHaveTextContent(
        /You don't need to pay again/,
      );
      unmount();

      searchParams = new URLSearchParams(window.location.search);
      render(<CheckoutPage />);
      await settle();
      expect(screen.getByRole("heading", { name: "One moment" })).toBeVisible();
    });
  });
});

describe("coming back with a session", () => {
  beforeEach(() => {
    searchParams = new URLSearchParams("session_id=cs_test_1");
  });

  it("asks again while the payment is on its way, then shows the plan and its seats", async () => {
    const answers: CheckoutResult[] = [
      { status: "pending", plan: "FREE", seats: 1 },
      { status: "active", plan: "TEAM", seats: 3 },
    ];
    serve({ "/billing/checkout/confirm": () => answers.shift() });
    render(<CheckoutPage />);
    await settle();
    expect(screen.getByRole("heading", { name: "One moment" })).toBeVisible();

    await act(() => vi.advanceTimersByTimeAsync(2_000));

    expect(
      screen.getByRole("heading", { name: "You're on Team" }),
    ).toBeVisible();
    expect(
      screen.getByText(/You have 3 seats, and one of them is yours\./),
    ).toBeVisible();
  });

  it("stops asking after half a minute and says not to pay again", async () => {
    serve({
      "/billing/checkout/confirm": { ...PRO, status: "pending", plan: "FREE" },
    });
    render(<CheckoutPage />);
    await act(() => vi.advanceTimersByTimeAsync(120_000));

    expect(screen.getByRole("status")).toHaveTextContent(
      /You don't need to pay again/,
    );
    expect(bodies("/billing/checkout/confirm")).toHaveLength(15);
  });

  it.each(["open", "expired"] as const)(
    "says that nothing was charged for an %s checkout",
    async (status) => {
      serve({
        "/billing/checkout/confirm": { status, plan: "FREE", seats: 1 },
      });
      render(<CheckoutPage />);
      await settle();

      expect(
        screen.getByRole("heading", { name: "You haven't paid yet" }),
      ).toBeVisible();
      expect(screen.getByText(/^Nothing was charged\./)).toBeVisible();
    },
  );

  it("says that a second payment was refunded and the plan stays", async () => {
    serve({ "/billing/checkout/confirm": { ...PRO, status: "refunded" } });
    render(<CheckoutPage />);
    await settle();

    expect(
      screen.getByRole("heading", { name: "You're already on Pro" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "We refunded this second payment, and your plan stays the same.",
      ),
    ).toBeVisible();
  });

  it("doesn't show another account's checkout", async () => {
    api.mockRejectedValue(new ApiError(404, null, "Not found"));
    render(<CheckoutPage />);
    await settle();

    expect(
      screen.getByRole("heading", { name: "We can't find this checkout" }),
    ).toBeVisible();
  });
});
