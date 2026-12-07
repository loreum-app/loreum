import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  RelationshipFields,
  relationshipBody,
  type RelationshipDraft,
  type RelationshipParty,
} from "./relationship-fields";

const EMPTY: RelationshipDraft = {
  label: "",
  targetLabel: "",
  kind: "general",
  description: "",
  start: { kind: "open" },
  end: { kind: "open" },
};

const VADER: RelationshipParty = {
  name: "Anakin Skywalker",
  type: "CHARACTER",
  gender: "Male",
};
const LEIA: RelationshipParty = {
  name: "Leia Organa",
  type: "CHARACTER",
  gender: "Female",
};
const REBELLION: RelationshipParty = {
  name: "Rebel Alliance",
  type: "ORGANIZATION",
  gender: null,
};

/** The fields with their draft held as a dialog holds it. */
function Fields({
  source,
  target,
  initial = EMPTY,
}: {
  source: RelationshipParty;
  target: RelationshipParty;
  initial?: RelationshipDraft;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <RelationshipFields
      draft={draft}
      onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
      source={source}
      target={target}
      events={[]}
      mode="standard"
    />
  );
}

function labelInput() {
  return screen.getByRole("combobox", { name: "Label" });
}

function otherSideInput() {
  return screen.getByRole("combobox", { name: "Other side's label" });
}

/** Picking from the datalist fires a change without a typing input type. */
function pick(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

/** Typing fires input events whose input type says they were typed. */
function type(input: HTMLElement, value: string) {
  fireEvent.input(input, { target: { value }, inputType: "insertText" });
}

describe("RelationshipFields", () => {
  it("picking Father of for a female target pre-fills Daughter of", () => {
    render(<Fields source={VADER} target={LEIA} />);

    pick(labelInput(), "Father of");

    expect(labelInput()).toHaveValue("Father of");
    expect(otherSideInput()).toHaveValue("Daughter of");
  });

  it("picking a pair word gives the source's gendered word", () => {
    render(<Fields source={LEIA} target={VADER} />);

    pick(labelInput(), "Father of");

    expect(labelInput()).toHaveValue("Mother of");
    expect(otherSideInput()).toHaveValue("Son of");
  });

  it("a pre-fill the author edited is kept when the source label changes", () => {
    render(<Fields source={VADER} target={LEIA} />);
    pick(labelInput(), "Father of");
    fireEvent.change(otherSideInput(), { target: { value: "Ward of" } });

    pick(labelInput(), "Mentor of");

    expect(labelInput()).toHaveValue("Mentor of");
    expect(otherSideInput()).toHaveValue("Ward of");
  });

  it("an untouched pre-fill follows a new pair", () => {
    render(<Fields source={VADER} target={LEIA} />);
    pick(labelInput(), "Father of");

    pick(labelInput(), "Mentor of");

    expect(otherSideInput()).toHaveValue("Mentored by");
  });

  it("a typed pair word keeps its spelling and pre-fills the other side on blur", () => {
    render(<Fields source={LEIA} target={VADER} />);

    type(labelInput(), "Father of");
    expect(otherSideInput()).toHaveValue("");
    fireEvent.blur(labelInput());

    expect(labelInput()).toHaveValue("Father of");
    expect(otherSideInput()).toHaveValue("Son of");
  });

  it("pre-fills again on blur after the author clears both labels and types the same pair word", () => {
    render(<Fields source={VADER} target={LEIA} />);
    pick(labelInput(), "Father of");
    type(labelInput(), "");
    fireEvent.change(otherSideInput(), { target: { value: "" } });

    type(labelInput(), "Father of");
    fireEvent.blur(labelInput());

    expect(otherSideInput()).toHaveValue("Daughter of");
  });

  it("leaving an unchanged label does not pre-fill the other side", () => {
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Father of" }}
      />,
    );

    fireEvent.focus(labelInput());
    fireEvent.blur(labelInput());

    expect(otherSideInput()).toHaveValue("");
  });

  it("keeps the other side in step while renaming a relationship whose labels matched, and says so", () => {
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Allied with", targetLabel: "Allied with" }}
      />,
    );
    expect(
      screen.getByText("This label follows the label above until you edit it."),
    ).toBeInTheDocument();

    type(labelInput(), "Sworn to");
    fireEvent.blur(labelInput());

    expect(otherSideInput()).toHaveValue("Sworn to");
  });

  it("stops keeping matching labels in step once the author edits the other side", () => {
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Allied with", targetLabel: "Allied with" }}
      />,
    );
    fireEvent.change(otherSideInput(), { target: { value: "Allied to" } });

    type(labelInput(), "Sworn to");

    expect(otherSideInput()).toHaveValue("Allied to");
    expect(
      screen.queryByText(
        "This label follows the label above until you edit it.",
      ),
    ).not.toBeInTheDocument();
  });

  it("the membership switch appears only between a character and an organization, and pre-fills Member of and Has member", () => {
    const { unmount } = render(<Fields source={VADER} target={LEIA} />);
    expect(
      screen.queryByRole("switch", { name: "Membership" }),
    ).not.toBeInTheDocument();
    unmount();

    render(<Fields source={LEIA} target={REBELLION} />);
    fireEvent.click(screen.getByRole("switch", { name: "Membership" }));

    expect(screen.getByRole("switch", { name: "Membership" })).toBeChecked();
    expect(labelInput()).toHaveValue("Member of");
    expect(otherSideInput()).toHaveValue("Has member");
  });

  it("pre-fills membership labels from the organization's side when it is the source", () => {
    render(<Fields source={REBELLION} target={LEIA} />);

    fireEvent.click(screen.getByRole("switch", { name: "Membership" }));

    expect(labelInput()).toHaveValue("Has member");
    expect(otherSideInput()).toHaveValue("Member of");
  });

  it("turning membership on keeps labels the author already wrote", () => {
    render(<Fields source={LEIA} target={REBELLION} />);
    type(labelInput(), "General of");
    fireEvent.blur(labelInput());

    fireEvent.click(screen.getByRole("switch", { name: "Membership" }));

    expect(labelInput()).toHaveValue("General of");
    expect(otherSideInput()).toHaveValue("");
  });
});

describe("relationshipBody", () => {
  it("relationshipBody sends a custom-calendar start by value and an open end as null", () => {
    const body = relationshipBody(
      {
        label: "Member of",
        targetLabel: "Has member",
        kind: "membership",
        description: "  ",
        start: { kind: "date", date: "", dateValue: "-19" },
        end: { kind: "open" },
      },
      "custom",
    );

    expect(body).toEqual({
      label: "Member of",
      targetLabel: "Has member",
      kind: "membership",
      description: null,
      start: { dateValue: -19 },
      end: null,
    });
  });

  it("sends an empty other-side label as null for a one-way relationship, and a standard date and an event as given", () => {
    const body = relationshipBody(
      {
        label: " Mentor of ",
        targetLabel: " ",
        kind: "general",
        description: " Taught her the tides. ",
        start: { kind: "event", eventId: "event-1" },
        end: { kind: "date", date: " 0004-05-04 ", dateValue: "" },
      },
      "standard",
    );

    expect(body).toEqual({
      label: "Mentor of",
      targetLabel: null,
      kind: "general",
      description: "Taught her the tides.",
      start: { eventId: "event-1" },
      end: { date: "0004-05-04" },
    });
  });
});
