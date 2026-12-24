import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Era, KnowledgeGrant, TimelineEvent } from "@loreum/types";
import { api } from "@/lib/api";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { EditEraSheet } from "./edit-era-sheet";
import { EditTimelineEventSheet } from "./edit-timeline-event-sheet";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const CONFIG: TimelineConfig = {
  timelineMode: "custom",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: "Year ",
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

const AGE_OF_SALT: Era = {
  secret: false,
  id: "era-1",
  name: "Age of Salt",
  slug: "age-of-salt",
  description: null,
  color: "#7a7a7a",
  startDate: 0,
  endDate: 200,
  sortOrder: 0,
};

const FOUNDING: TimelineEvent = {
  secret: false,
  id: "event-1",
  projectId: "project-1",
  name: "Founding of Saltmere",
  description: null,
  date: "Year 100",
  dateValue: 100,
  endDate: null,
  endDateValue: null,
  sortOrder: 1,
  periodStart: null,
  periodEnd: null,
  significance: "major",
  eraId: null,
  era: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  entities: [],
};

/** The world's entities, as the Involved picker lists them. */
const ENTITIES = [
  { id: "ilsa", name: "Ilsa", slug: "ilsa", type: "CHARACTER" },
  { id: "oren", name: "Oren", slug: "oren", type: "CHARACTER" },
  { id: "harbor", name: "The Harbor", slug: "the-harbor", type: "LOCATION" },
];

const ILSA_LINK: TimelineEvent["entities"][number] = {
  entityId: "ilsa",
  role: null,
  entity: { id: "ilsa", name: "Ilsa", slug: "ilsa", type: "CHARACTER" },
};

const KAEL_KNOWS: KnowledgeGrant = {
  id: "grant-kael",
  audience: "CHARACTER",
  character: { id: "kael", name: "Kael", slug: "kael" },
  member: null,
  from: null,
  active: true,
  note: null,
};

beforeEach(() => {
  vi.mocked(api).mockReset();
  // The event sheet loads eras, the calendar, entities, locations, and
  // backlinks; there are no eras, locations, or backlinks.
  vi.mocked(api).mockImplementation(async (path: string) =>
    path.endsWith("/timeline-config")
      ? CONFIG
      : path.endsWith("/entities")
        ? ENTITIES
        : path.endsWith("/timeline/eras") ||
            path.endsWith("/entities?type=LOCATION") ||
            path.includes("/backlinks?")
          ? []
          : {},
  );
});

/** The body of the sheet's PATCH request. */
function patchBody(): Record<string, unknown> {
  const patch = vi
    .mocked(api)
    .mock.calls.find(([, init]) => init?.method === "PATCH");
  return JSON.parse(String(patch?.[1]?.body));
}

function unload(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function answer(choice: "Stay" | "Discard") {
  const dialog = await screen.findByRole("dialog", {
    name: "Discard changes?",
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: choice }));
  });
}

describe("EditEraSheet", () => {
  function renderSheet() {
    const onOpenChange = vi.fn();
    render(
      <>
        <EditEraSheet
          era={AGE_OF_SALT}
          open
          onOpenChange={onOpenChange}
          projectSlug="reach"
          config={CONFIG}
          onUpdated={() => {}}
          onDeleted={() => {}}
        />
        <UnsavedChangesDialog />
      </>,
    );
    return { onOpenChange };
  }

  it("closes without asking when nothing changed", () => {
    const { onOpenChange } = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(unload()).toBe(false);
  });

  it("asks before closing with changes, and closes only on Discard", async () => {
    const { onOpenChange } = renderSheet();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Age of Brine" },
    });
    expect(unload()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await answer("Stay");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
      "Age of Brine",
    );

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await answer("Discard");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });
});

describe("EditTimelineEventSheet", () => {
  it("asks before closing with changes, and closes only on Discard", async () => {
    const onOpenChange = vi.fn();
    render(
      <>
        <EditTimelineEventSheet
          open
          onOpenChange={onOpenChange}
          projectSlug="reach"
          event={FOUNDING}
          onUpdated={() => {}}
          onDeleted={() => {}}
        />
        <UnsavedChangesDialog />
      </>,
    );
    expect(unload()).toBe(false);

    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Saltmere founded" },
    });
    expect(unload()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await answer("Stay");
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await answer("Discard");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it("shows a journey's places and sends its travelled-from place on save", async () => {
    const journey: TimelineEvent = {
      ...FOUNDING,
      name: "Journey to the woods",
      endDateValue: 104,
      location: { id: "woods", name: "The Woods", slug: "the-woods" },
      travelledFrom: { id: "village", name: "Village", slug: "village" },
    };
    render(
      <EditTimelineEventSheet
        open
        onOpenChange={() => {}}
        projectSlug="reach"
        event={journey}
        onUpdated={() => {}}
        onDeleted={() => {}}
      />,
    );

    expect(screen.getByText("Travelled from")).toBeTruthy();
    expect(screen.getByText("Arrives at")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    const patch = vi
      .mocked(api)
      .mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
      locationSlug: "the-woods",
      travelledFromSlug: "village",
    });
  });

  it("takes the event from a character in the same save as its new text", async () => {
    const answer = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path, init) =>
      path.includes("/knowledge/")
        ? { secret: true, grants: [KAEL_KNOWS] }
        : path.endsWith("/entities?type=CHARACTER") ||
            (path.endsWith("/timeline") && !init?.method)
          ? []
          : answer(path, init),
    );
    render(
      <EditTimelineEventSheet
        open
        onOpenChange={() => {}}
        projectSlug="reach"
        event={{ ...FOUNDING, secret: true }}
        onUpdated={() => {}}
        onDeleted={() => {}}
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Saltmere founded" },
    });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Who knows this? Known by Kael",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Remove Kael" }));
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Save", hidden: true }),
      );
    });

    expect(patchBody()).toMatchObject({
      name: "Saltmere founded",
      secret: true,
      knowledge: {
        set: [],
        remove: [{ audience: "CHARACTER", character: { id: "kael" } }],
      },
    });
    expect(
      vi.mocked(api).mock.calls.filter(([, init]) => init?.method),
    ).toHaveLength(1);
  });

  describe("with a secret section in the description", () => {
    const text = "Settled.\n\n<!-- loreum:section feast1 -->";
    const feast = {
      id: "feast1",
      field: "description",
      body: "By smugglers.",
      grantCount: 0,
    };

    async function saveRenamed(event: TimelineEvent) {
      render(
        <EditTimelineEventSheet
          open
          onOpenChange={() => {}}
          projectSlug="reach"
          event={event}
          onUpdated={() => {}}
          onDeleted={() => {}}
        />,
      );
      fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
        target: { value: "Saltmere founded" },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      });
      return patchBody();
    }

    it("sends the section with the description when another field changed", async () => {
      const event = { ...FOUNDING, description: text, sections: [feast] };
      expect(await saveRenamed(event)).toMatchObject({
        name: "Saltmere founded",
        description: text,
        sections: [
          { id: "feast1", field: "description", body: "By smugglers." },
        ],
      });
    });

    it("keeps the marker and sends no sections for an event loaded without them", async () => {
      const body = await saveRenamed({ ...FOUNDING, description: text });
      expect(body.description).toBe(text);
      expect(body).not.toHaveProperty("sections");
    });
  });

  describe("in a standard calendar", () => {
    const voyage: TimelineEvent = {
      ...FOUNDING,
      name: "The voyage",
      date: "1492-06-01",
      dateValue: null,
      endDate: "1492-06-10",
      endDateValue: null,
    };

    beforeEach(() => {
      vi.mocked(api).mockImplementation(async (path: string) =>
        path.endsWith("/timeline-config")
          ? { ...CONFIG, timelineMode: "standard" }
          : path.endsWith("/timeline/eras") ||
              path.endsWith("/entities") ||
              path.endsWith("/entities?type=LOCATION") ||
              path.includes("/backlinks?")
            ? []
            : voyage,
      );
    });

    function renderVoyage() {
      const onOpenChange = vi.fn();
      render(
        <EditTimelineEventSheet
          open
          onOpenChange={onOpenChange}
          projectSlug="reach"
          event={voyage}
          onUpdated={() => {}}
          onDeleted={() => {}}
        />,
      );
      return { onOpenChange };
    }

    it("refuses to save an end date that is not a date, and points at the field", async () => {
      const { onOpenChange } = renderVoyage();
      const end = await screen.findByRole("textbox", { name: /End date/ });
      fireEvent.change(end, { target: { value: "31 June 1492" } });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      });

      expect(
        vi.mocked(api).mock.calls.some(([, init]) => init?.method === "PATCH"),
      ).toBe(false);
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "The end date isn't a date. Type a date like 2 March 1492.",
      );
      expect(end).toHaveFocus();
      expect(unload()).toBe(true);
    });

    it("saves a typed end date the field has not yet shown in its own format", async () => {
      renderVoyage();
      const end = await screen.findByRole("textbox", { name: /End date/ });
      fireEvent.change(end, { target: { value: "1492-6-20" } });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      });

      const patch = vi
        .mocked(api)
        .mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
        date: "1492-06-01",
        endDate: "1492-06-20",
      });
    });
  });

  it("offers no travelled-from place for an ordinary event", () => {
    render(
      <EditTimelineEventSheet
        open
        onOpenChange={() => {}}
        projectSlug="reach"
        event={FOUNDING}
        onUpdated={() => {}}
        onDeleted={() => {}}
      />,
    );

    expect(screen.queryByText("Travelled from")).toBeNull();
  });

  it("removes the event's kept card edits when it is deleted", async () => {
    window.localStorage.clear();
    window.localStorage.setItem(
      "loreum:section-draft:project-1/event-1/timeline-card",
      JSON.stringify({ values: { name: "Saltmere founded" } }),
    );
    window.localStorage.setItem(
      "loreum:section-draft:project-1/event-2/timeline-card",
      JSON.stringify({ values: { name: "Another event" } }),
    );
    const onDeleted = vi.fn();
    render(
      <EditTimelineEventSheet
        open
        onOpenChange={() => {}}
        projectSlug="reach"
        event={FOUNDING}
        onUpdated={() => {}}
        onDeleted={onDeleted}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", {
      name: 'Delete "Founding of Saltmere"?',
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    });

    expect(onDeleted.mock.calls).toEqual([["event-1"]]);
    expect(Object.keys({ ...window.localStorage })).toEqual([
      "loreum:section-draft:project-1/event-2/timeline-card",
    ]);
  });

  describe("the entities involved", () => {
    function renderEvent(event: TimelineEvent) {
      const onUpdated = vi.fn();
      render(
        <EditTimelineEventSheet
          open
          onOpenChange={() => {}}
          projectSlug="reach"
          event={event}
          onUpdated={onUpdated}
          onDeleted={() => {}}
        />,
      );
      return { onUpdated };
    }

    async function save() {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      });
    }

    it("adds a picked entity to those already linked and saves the whole list", async () => {
      renderEvent({ ...FOUNDING, entities: [ILSA_LINK] });

      fireEvent.click(await screen.findByRole("button", { name: /^Involved/ }));
      fireEvent.click(await screen.findByRole("button", { name: /^Oren/ }));
      await save();

      expect(patchBody().entitySlugs).toEqual(["ilsa", "oren"]);
    });

    it("saves the list without an entity removed from it", async () => {
      renderEvent({ ...FOUNDING, entities: [ILSA_LINK] });

      fireEvent.click(screen.getByRole("button", { name: "Remove Ilsa" }));
      await save();

      expect(patchBody().entitySlugs).toEqual([]);
    });

    it("leaves the event's links out of a save that doesn't change them", async () => {
      renderEvent({ ...FOUNDING, entities: [ILSA_LINK] });

      fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
        target: { value: "Saltmere founded" },
      });
      await save();

      expect(patchBody()).toMatchObject({ name: "Saltmere founded" });
      expect(patchBody()).not.toHaveProperty("entitySlugs");
    });

    it("lists a journey's travelers and offers no locations to add", async () => {
      renderEvent({
        ...FOUNDING,
        endDateValue: 104,
        entities: [ILSA_LINK],
        location: { id: "woods", name: "The Woods", slug: "the-woods" },
        travelledFrom: { id: "village", name: "Village", slug: "village" },
      });

      expect(screen.getByRole("button", { name: "Remove Ilsa" })).toBeVisible();
      fireEvent.click(
        await screen.findByRole("button", { name: /^Travelers/ }),
      );
      expect(
        await screen.findByRole("button", { name: /^Oren/ }),
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: /^The Harbor/ }),
      ).not.toBeInTheDocument();
    });
  });
});
