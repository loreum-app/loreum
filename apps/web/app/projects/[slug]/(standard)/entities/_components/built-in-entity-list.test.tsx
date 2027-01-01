import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Users } from "lucide-react";
import type { BuiltInTypeAppearance, Entity } from "@loreum/types";
import { api } from "@/lib/api";
import { BuiltInTypeColorsProvider } from "@/lib/built-in-type-colors-context";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { BuiltInEntityList } from "./built-in-entity-list";
import LocationsPage from "../locations/page";

const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(address.query),
  useParams: () => ({ slug: "reach" }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/projects/reach/entities/characters",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mara = {
  id: "e1",
  name: "Mara Vell",
  slug: "mara-vell",
  type: "CHARACTER",
  summary: "A tide-reader.",
  imageUrl: null,
} as Entity;

const storedColors: BuiltInTypeAppearance[] = [
  { entityType: "CHARACTER", color: "#ef4444" },
  { entityType: "LOCATION", color: null },
  { entityType: "ORGANIZATION", color: null },
];

/** The API as the page sees it; a PUT answers with the saved color. */
function serve(url: string, init?: RequestInit): Promise<unknown> {
  if (init?.method === "PUT") {
    const body = JSON.parse(String(init.body)) as { color: string | null };
    return Promise.resolve({ entityType: "CHARACTER", color: body.color });
  }
  if (url === "/projects/reach/built-in-types") {
    return Promise.resolve(storedColors);
  }
  if (url === "/projects/reach/entities?type=CHARACTER") {
    return Promise.resolve([mara]);
  }
  return Promise.reject(new Error(`unexpected request ${url}`));
}

function renderCharacters() {
  const noCustomTypes = {
    types: [],
    error: null,
    reload: () => {},
    upsert: () => {},
    remove: () => {},
  };
  return render(
    <CustomTypesValueProvider value={noCustomTypes}>
      <BuiltInTypeColorsProvider projectSlug="reach">
        <BuiltInEntityList
          type="CHARACTER"
          title="Characters"
          singular="character"
          description="The people in your world."
          emptyHint="Create your first character."
          icon={Users}
          facts={() => []}
        />
      </BuiltInTypeColorsProvider>
    </CustomTypesValueProvider>,
  );
}

/** The colors of the Characters icons: the page header's, then each row's. */
function characterIconColors(container: HTMLElement) {
  return [...container.querySelectorAll("svg.lucide-users")].map(
    (icon) => (icon as SVGElement).style.color,
  );
}

describe("BuiltInEntityList", () => {
  beforeEach(() => {
    address.query = "";
    vi.mocked(api).mockReset();
    vi.mocked(api).mockImplementation(serve as unknown as typeof api);
  });

  it("draws the Characters icon in the color chosen for the type", async () => {
    const { container } = renderCharacters();

    await screen.findByText("Mara Vell");
    await waitFor(() =>
      expect(characterIconColors(container)).toEqual([
        "rgb(239, 68, 68)",
        "rgb(239, 68, 68)",
      ]),
    );
  });

  it("restores the default look everywhere after the color is reset", async () => {
    const { container } = renderCharacters();
    await screen.findByText("Mara Vell");
    await waitFor(() =>
      expect(characterIconColors(container)[0]).toBe("rgb(239, 68, 68)"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit type" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Use default color" }),
    );

    await waitFor(() =>
      expect(characterIconColors(container)).toEqual(["", ""]),
    );
    expect(api).toHaveBeenCalledWith(
      "/projects/reach/built-in-types/CHARACTER",
      {
        method: "PUT",
        body: JSON.stringify({ color: null }),
      },
    );
  });

  it("counts an entity once though its other name has a row of its own", async () => {
    const maraWithOtherName = {
      ...mara,
      names: [
        { id: "n1", name: "The Tide", secret: false, start: null, end: null },
      ],
    };
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      url === "/projects/reach/entities?type=CHARACTER"
        ? Promise.resolve([maraWithOtherName])
        : serve(url, init)) as unknown as typeof api);
    renderCharacters();

    await screen.findByText("See Mara Vell");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Characters1$/,
    );
  });

  it("shows only the entities without a description when the address asks for them", async () => {
    address.query = "missing=description";
    const described = {
      ...mara,
      id: "e2",
      name: "Odo Fenn",
      slug: "odo-fenn",
      hasDescription: true,
    };
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      url === "/projects/reach/entities?type=CHARACTER"
        ? Promise.resolve([{ ...mara, hasDescription: false }, described])
        : serve(url, init)) as unknown as typeof api);
    renderCharacters();

    expect(await screen.findByText("Mara Vell")).toBeInTheDocument();
    expect(screen.queryByText("Odo Fenn")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Show all characters" }),
    ).toHaveAttribute("href", "/projects/reach/entities/characters");
  });

  it("filters the list by kind and shows each entity's kind", async () => {
    const droid = {
      ...mara,
      id: "e2",
      name: "R2-D2",
      slug: "r2-d2",
      kind: "Droid",
    };
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      url === "/projects/reach/entities?type=CHARACTER"
        ? Promise.resolve([mara, droid])
        : serve(url, init)) as unknown as typeof api);
    renderCharacters();

    fireEvent.click(await screen.findByRole("button", { name: "Droid" }));

    expect(screen.getByRole("link", { name: /R2-D2/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Mara Vell/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "No kind" }));

    expect(screen.getByRole("link", { name: /Mara Vell/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /R2-D2/ })).toBeNull();
  });

  it("leaves waypoints out of the locations until Show waypoints is on", async () => {
    const place = (name: string, slug: string, waypoint: boolean) =>
      ({
        id: slug,
        name,
        slug,
        type: "LOCATION",
        summary: null,
        imageUrl: null,
        location: { region: null, condition: null, mapId: null, waypoint },
      }) as Entity;
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      url === "/projects/reach/entities?type=LOCATION"
        ? Promise.resolve([
            place("Ford camp", "ford-camp", true),
            place("The Harbor", "the-harbor", false),
          ])
        : serve(url, init)) as unknown as typeof api);
    render(
      <CustomTypesValueProvider
        value={{
          types: [],
          error: null,
          reload: () => {},
          upsert: () => {},
          remove: () => {},
        }}
      >
        <BuiltInTypeColorsProvider projectSlug="reach">
          <LocationsPage />
        </BuiltInTypeColorsProvider>
      </CustomTypesValueProvider>,
    );

    expect(
      await screen.findByRole("link", { name: /The Harbor/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Ford camp/ })).toBeNull();

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Show waypoints (1)" }),
    );

    expect(screen.getByRole("link", { name: /Ford camp/ })).toBeInTheDocument();
    expect(screen.getByText("Waypoint")).toBeInTheDocument();
  });
});
