import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EntityName } from "@loreum/types";
import { NamesSection } from "./names-section";

const vader: EntityName = {
  id: "n1",
  name: "Darth Vader",
  secret: false,
  start: {
    eventId: "fall",
    eventName: "Fall of the Jedi",
    eventDate: "0019-05-01",
    date: null,
    dateValue: null,
  },
  end: {
    eventId: null,
    eventName: null,
    eventDate: null,
    date: "0023-12-31",
    dateValue: null,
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
            }
          : [],
      ),
    ),
  );
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("NamesSection", () => {
  it("lists other names with their periods and marks secret ones", () => {
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[vader, ani]}
        publicFormerSlugs={[]}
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
        publicFormerSlugs={[]}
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

  it("asks for text before saving an empty name", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[]}
        publicFormerSlugs={[]}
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
        publicFormerSlugs={["masked-killer"]}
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

  it("shows no old-address note when no old address leads to the page", async () => {
    render(
      <NamesSection
        projectSlug="galaxy"
        names={[ani]}
        publicFormerSlugs={[]}
        draftKey="galaxy/anakin/names"
        onSave={async () => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit other names" }));

    await screen.findByRole("listitem");
    expect(screen.queryByText(/still leads to this page/)).toBeNull();
  });
});
