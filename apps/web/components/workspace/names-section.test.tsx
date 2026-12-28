import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EntityName } from "@loreum/types";
import { nameDrafts, nameInputs, NamesSection } from "./names-section";

const vader: EntityName = {
  id: "n1",
  name: "Darth Vader",
  secret: false,
  start: {
    eventId: "fall",
    eventName: "Fall of the Jedi",
    eventDate: "0019-05-01",
    eventDateWritten: null,
    date: null,
    dateValue: null,
    dateWritten: null,
  },
  end: {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date: "0023-12-31",
    dateValue: null,
    dateWritten: null,
  },
};

const ani: EntityName = {
  id: "n2",
  name: "Ani",
  secret: true,
  start: null,
  end: null,
};

beforeEach(() => {
  // The editor loads the timeline and its calendar mode for the period fields.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/timeline-config")
          ? {
              timelineMode: "standard",
              timelineStart: null,
              timelineEnd: null,
              timelineLabelPrefix: null,
              timelineLabelSuffix: null,
              timelineBeforeZeroPrefix: null,
              timelineBeforeZeroSuffix: null,
              timelineZeroSide: "after",
              timelineCalendar: null,
            }
          : url.includes("/knowledge/")
            ? { secret: true, grants: [] }
            : [],
      ),
    ),
  );
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The Until date field, once the calendar has loaded and it takes typing. */
async function untilDateField(): Promise<HTMLElement> {
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Until date" })).toBeEnabled(),
  );
  return screen.getByRole("textbox", { name: "Until date" });
}

describe("NamesSection", () => {
  it("lists other names with their periods and marks secret ones", () => {
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[vader, ani]}
        formerSlugs={[]}
        draftKey="galaxy/anakin/names"
        onSave={async () => {}}
      />,
    );

    expect(screen.getByText(/Also known as/).closest("p")).toHaveTextContent(
      "Also known as Darth Vader (from Fall of the Jedi to 0023-12-31), AniSecret",
    );
  });

  it("saves the names in their new order with their ids and periods", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[vader, ani]}
        formerSlugs={[]}
        draftKey="galaxy/anakin/names"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Move other name Ani up" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        { id: "n2", name: "Ani", secret: true, start: null, end: null },
        {
          id: "n1",
          name: "Darth Vader",
          secret: false,
          start: { eventId: "fall" },
          end: { date: "0023-12-31" },
        },
      ]),
    );
  });

  it("sends who knows a stored and a new name with each of them", () => {
    const allPlayers = {
      audience: "ALL_PLAYERS" as const,
      character: null,
      member: null,
    };
    const [stored] = nameDrafts([ani]);
    const inputs = nameInputs(
      [
        { ...stored!, grants: { set: [], remove: [allPlayers] } },
        {
          ...stored!,
          rowId: "new-1",
          name: "Lord Vader",
          grants: {
            set: [{ ...allPlayers, from: null, note: null }],
            remove: [],
          },
        },
      ],
      "standard",
    );

    const period = { secret: true, start: null, end: null };
    expect(inputs).toEqual([
      {
        ...period,
        id: "n2",
        name: "Ani",
        knowledge: { set: [], remove: [{ audience: "ALL_PLAYERS" }] },
      },
      {
        ...period,
        name: "Lord Vader",
        knowledge: {
          set: [{ audience: "ALL_PLAYERS", from: null, note: null }],
          remove: [],
        },
      },
    ]);
  });

  it("asks for text before saving an empty name", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[]}
        formerSlugs={[]}
        draftKey="galaxy/anakin/names"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));
    fireEvent.click(screen.getByRole("button", { name: "Add name" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter each other name, or remove the empty row.",
    );
    expect(onSave).not.toHaveBeenCalled();
  });
  it("notes on a secret name each old address that still leads to the page", async () => {
    const maskedKiller: EntityName = {
      id: "n3",
      name: "The Masked Killer",
      secret: true,
      start: null,
      end: null,
    };
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[vader, maskedKiller]}
        formerSlugs={[
          { slug: "masked-killer", name: "Masked Killer", public: true },
        ]}
        draftKey="galaxy/john-smith/names"
        onSave={async () => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));

    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => row.querySelectorAll("p").length)).toEqual([0, 1]);
    expect(rows[1]!.querySelector("p")).toHaveTextContent(
      "The old address /masked-killer still leads to this page.",
    );
  });

  it("stops noting an old address once its old name is marked secret in the editor", async () => {
    const maskedKiller: EntityName = {
      id: "n3",
      name: "masked  killer",
      secret: false,
      start: null,
      end: null,
    };
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[ani, maskedKiller]}
        formerSlugs={[
          { slug: "masked-killer", name: "Masked Killer", public: true },
        ]}
        draftKey="galaxy/john-smith/names"
        onSave={async () => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));
    expect(
      await screen.findByText(
        "The old address /masked-killer still leads to this page.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /^Who knows masked\s+killer\?/ }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Secret" }));

    expect(screen.queryByText(/still leads to this page/)).toBeNull();
  });

  it("notes an old address once its old name is no longer secret in the editor", async () => {
    const lordVader: EntityName = {
      id: "n4",
      name: "Lord Vader",
      secret: true,
      start: null,
      end: null,
    };
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[ani, lordVader]}
        formerSlugs={[
          { slug: "lord-vader", name: "Lord Vader", public: false },
        ]}
        draftKey="galaxy/anakin/names"
        onSave={async () => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));
    const rows = await screen.findAllByRole("listitem");
    expect(screen.queryByText(/still leads to this page/)).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: /^Who knows Lord Vader\?/ }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));

    expect(rows.map((row) => row.querySelectorAll("p").length)).toEqual([1, 0]);
    expect(rows[0]!.querySelector("p")).toHaveTextContent(
      "The old address /lord-vader still leads to this page.",
    );
  });

  it("keeps the saved answer for an old address the edited names do not affect", async () => {
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[ani]}
        formerSlugs={[
          { slug: "darth-vader", name: null, public: false },
          { slug: "skywalker", name: "Skywalker", public: true },
        ]}
        draftKey="galaxy/anakin/names"
        onSave={async () => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));

    await screen.findByRole("listitem");
    expect(
      screen.getAllByText(/still leads to this page/).map((p) => p.textContent),
    ).toEqual(["The old address /skywalker still leads to this page."]);
  });

  it("shows no old-address note when no old address leads to the page", async () => {
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[ani]}
        formerSlugs={[]}
        draftKey="galaxy/anakin/names"
        onSave={async () => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));

    await screen.findByRole("listitem");
    expect(screen.queryByText(/still leads to this page/)).toBeNull();
  });

  it("edits a custom-calendar period date as years and a side of zero, as the timeline does", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        Response.json(
          url.endsWith("/timeline-config")
            ? {
                timelineMode: "custom",
                timelineStart: -40,
                timelineEnd: 40,
                timelineLabelPrefix: null,
                timelineLabelSuffix: " ABY",
                timelineBeforeZeroPrefix: null,
                timelineBeforeZeroSuffix: " BBY",
                timelineZeroSide: "after",
                timelineCalendar: null,
              }
            : [],
        ),
      ),
    );
    const onSave = vi.fn(async () => {});
    const vaderFrom19Bby: EntityName = {
      ...vader,
      start: {
        eventId: null,
        eventName: null,
        eventDate: null,
        eventDateWritten: null,
        date: "19 BBY",
        dateValue: -19,
        dateWritten: null,
      },
      end: null,
    };
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[vaderFrom19Bby]}
        formerSlugs={[]}
        draftKey="galaxy/anakin/names"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));
    const from = await screen.findByRole("spinbutton", { name: "From date" });

    expect(from).toHaveValue(19);
    expect(
      screen.getByRole("combobox", { name: "From date side of zero" }),
    ).toHaveTextContent("BBY");

    fireEvent.change(from, { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        {
          id: "n1",
          name: "Darth Vader",
          secret: false,
          start: { dateValue: -20 },
          end: null,
        },
      ]),
    );
  });
  it("saves a period date typed into the field when Ctrl+S is pressed before leaving it", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[vader]}
        formerSlugs={[]}
        draftKey="galaxy/anakin/names"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));
    const until = await untilDateField();
    fireEvent.change(until, { target: { value: "4 May 24" } });
    fireEvent.keyDown(until, { key: "s", ctrlKey: true });

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        {
          id: "n1",
          name: "Darth Vader",
          secret: false,
          start: { eventId: "fall" },
          end: { date: "0024-05-04" },
        },
      ]),
    );
  });

  it("refuses to save a period date that is not a date, and says so beside it", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[vader]}
        formerSlugs={[]}
        draftKey="galaxy/anakin/names"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));
    const until = await untilDateField();
    fireEvent.change(until, { target: { value: "31 June 24" } });
    fireEvent.keyDown(until, { key: "s", ctrlKey: true });

    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      "The until date isn't a date. Type a date like 2 March 1492, March 1492, or 1492.",
      "The until date isn't a date. Type a date like 2 March 1492, March 1492, or 1492.",
    ]);
    expect(onSave).not.toHaveBeenCalled();
    expect(until).toHaveValue("31 June 24");
  });
});
