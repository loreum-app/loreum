import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type {
  MyWorldMembership,
  Project,
  WorldCheckResult,
  WorldProblem,
} from "@loreum/types";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import { ConsistencySection } from "./consistency-section";

vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/saltmere/consistency",
}));

const vela = { model: "Entity", id: "e1", slug: "vela", title: "Vela" };
const afterDeath = {
  key: "p1",
  kind: "after-death",
  likely: true,
  message: "Vela died in 1200 and takes part in Festival in 1250.",
  records: [vela],
  dismissed: false,
} as WorldProblem;
const sharedName = {
  key: "p2",
  kind: "shared-name",
  likely: false,
  message: "Two characters are called Orrin.",
  records: [vela],
  dismissed: false,
} as WorldProblem;
const checked: WorldCheckResult = {
  problems: [sharedName, afterDeath],
  entityCount: 12,
  eventCount: 1,
  cutShort: false,
  unchecked: [],
};
let routes: Record<string, (body: unknown) => Response>;
let requests: { route: string; body: unknown }[];
const sent = (route: string) =>
  requests.filter((request) => request.route === route);

beforeEach(() => {
  requests = [];
  routes = {
    "GET /consistency": () => Response.json(checked),
    "POST /consistency/dismissals": () => new Response(null, { status: 204 }),
    "DELETE /consistency/dismissals/p1": () =>
      new Response(null, { status: 204 }),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname.replace(/^.*\/projects\/saltmere/, "");
    const route = `${init.method ?? "GET"} ${path}`;
    const body: unknown =
      typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    requests.push({ route, body });
    const handler = routes[route];
    if (!handler) throw new Error(`No answer for ${route}`);
    return handler(body);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function renderPage({ role = "OWNER" }: { role?: "OWNER" | "PLAYER" } = {}) {
  render(
    <MembershipProvider
      value={
        {
          role,
          status: "ACTIVE",
          viewingAs: null,
          characters: [],
        } as unknown as MyWorldMembership
      }
    >
      <ProjectProvider
        value={{
          project: {
            slug: "saltmere",
            kind: "STORY",
            readOnlySince: null,
          } as Project,
          setProject: () => {},
        }}
      >
        <ConsistencySection />
      </ProjectProvider>
    </MembershipProvider>,
  );
}
const group = (name: string) => screen.findByRole("region", { name });
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));

describe("The consistency page", () => {
  it("asks for nothing and shows nothing of the check to a player", () => {
    renderPage({ role: "PLAYER" });

    expect(
      screen.getByText("Only authors can check this world."),
    ).toBeVisible();
    expect(requests).toEqual([]);
  });

  it("groups problems by how sure they are, with links to the records", async () => {
    renderPage();

    const sure = within(await group("Problems"));
    expect(sure.getByText("After they died")).toBeVisible();
    expect(sure.getByText(afterDeath.message)).toBeVisible();
    expect(sure.queryByText(sharedName.message)).toBeNull();
    expect(sure.getByRole("link", { name: "Vela" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/projects\/saltmere\/.*vela$/),
    );
    const possible = within(await group("Possible problems"));
    expect(possible.getByText(sharedName.message)).toBeVisible();
    expect(
      screen.getByText(/dates, names, and links of 12 entities and 1 event\./),
    ).toBeVisible();
  });

  it("says what the check couldn't look at, next to what it found", async () => {
    routes["GET /consistency"] = () =>
      Response.json({ ...checked, unchecked: ["names-hidden"] });
    renderPage();

    expect(await screen.findByRole("note")).toHaveTextContent(
      "Loreum couldn't look for events that name something hidden, because other searches are running. Check again in a moment.",
    );
    expect(await group("Problems")).toBeInTheDocument();

    routes["GET /consistency"] = () => Response.json(checked);
    await press("Check again");

    await waitFor(() => expect(screen.queryByRole("note")).toBeNull());
  });

  it("asks someone who checks too often to wait, until a check goes through", async () => {
    routes["GET /consistency"] = () =>
      Response.json(
        { message: "ThrottlerException: Too Many Requests" },
        { status: 429 },
      );
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Too many requests in a short time\. Wait a minute and try again\.$/,
    );

    routes["GET /consistency"] = () => Response.json(checked);
    await press("Check again");

    expect(await group("Problems")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves a dismissed problem out of the list, and back", async () => {
    renderPage();

    await press(`Dismiss: ${afterDeath.message}`);
    await press("Dismissed (1)");
    expect(sent("POST /consistency/dismissals")).toEqual([
      { route: "POST /consistency/dismissals", body: { key: "p1" } },
    ]);
    expect(screen.queryByRole("region", { name: "Problems" })).toBeNull();

    await press(`Show again: ${afterDeath.message}`);
    expect(await group("Problems")).toBeVisible();
    expect(sent("DELETE /consistency/dismissals/p1")).toHaveLength(1);
  });

  it("keeps a problem in the list when dismissing it fails", async () => {
    routes["POST /consistency/dismissals"] = () =>
      Response.json({ message: "ThrottlerException" }, { status: 429 });
    renderPage();

    await press(`Dismiss: ${afterDeath.message}`);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many requests in a short time. Wait a minute and try again.",
    );
    expect(await group("Problems")).toBeVisible();
  });
});
