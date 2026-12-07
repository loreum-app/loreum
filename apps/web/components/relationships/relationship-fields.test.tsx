import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChartCalendar } from "@/lib/timeline-chart/calendar";
import {
  enterLabel,
  labelField,
  labelValue,
  pickLabel,
  typeLabel,
} from "./label-field-actions";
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

/** A custom calendar that writes years before zero as BBY. */
const GALACTIC: ChartCalendar = {
  mode: "custom",
  labels: {
    timelineLabelPrefix: null,
    timelineLabelSuffix: " ABY",
    timelineBeforeZeroPrefix: null,
    timelineBeforeZeroSuffix: " BBY",
    timelineZeroSide: "after",
  },
};

const FOLLOWS_HINT = "This label follows the label above until you edit it.";

/** The fields with their draft held as a dialog holds it. */
function Fields({
  source,
  target,
  initial = EMPTY,
  calendar,
  membershipUnavailable,
  onDraft,
}: {
  source: RelationshipParty;
  target: RelationshipParty;
  initial?: RelationshipDraft;
  calendar?: ChartCalendar;
  membershipUnavailable?: string;
  onDraft?: (draft: RelationshipDraft) => void;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <RelationshipFields
      draft={draft}
      onChange={(patch) =>
        setDraft((d) => {
          const next = { ...d, ...patch };
          onDraft?.(next);
          return next;
        })
      }
      source={source}
      target={target}
      events={[]}
      mode={calendar?.mode ?? "standard"}
      calendar={calendar}
      membershipUnavailable={membershipUnavailable}
    />
  );
}

describe("RelationshipFields", () => {
  it("picking Father of for a female target pre-fills Daughter of", () => {
    render(<Fields source={VADER} target={LEIA} />);

    pickLabel("Label", "Father of");

    expect(labelValue("Label")).toBe("Father of");
    expect(labelValue("Other side's label")).toBe("Daughter of");
  });

  it("picking a pair word gives the source's gendered word", () => {
    render(<Fields source={LEIA} target={VADER} />);

    pickLabel("Label", "Father of");

    expect(labelValue("Label")).toBe("Mother of");
    expect(labelValue("Other side's label")).toBe("Son of");
  });

  it("a typed pair word keeps the author's spelling and pre-fills the other side", () => {
    render(<Fields source={LEIA} target={VADER} />);

    typeLabel("Label", "father of");

    expect(labelValue("Label")).toBe("father of");
    expect(labelValue("Other side's label")).toBe("Son of");
  });

  it("a typed label outside the pair table leaves the other side empty", () => {
    render(<Fields source={VADER} target={LEIA} />);

    typeLabel("Label", "Rival of");

    expect(labelValue("Label")).toBe("Rival of");
    expect(labelValue("Other side's label")).toBe("");
  });

  it("a pre-fill the author edited is kept when the source label changes", () => {
    render(<Fields source={VADER} target={LEIA} />);
    pickLabel("Label", "Father of");
    typeLabel("Other side's label", "Ward of");

    pickLabel("Label", "Mentor of");

    expect(labelValue("Label")).toBe("Mentor of");
    expect(labelValue("Other side's label")).toBe("Ward of");
  });

  it("a pre-fill the author picked again on the other side is kept when the source label changes", () => {
    render(<Fields source={VADER} target={LEIA} />);
    pickLabel("Label", "Father of");
    expect(labelValue("Other side's label")).toBe("Daughter of");
    pickLabel("Other side's label", "Daughter of");

    pickLabel("Label", "Mentor of");

    expect(labelValue("Other side's label")).toBe("Daughter of");
  });

  it("uses typed text on Enter in the label search", () => {
    render(<Fields source={LEIA} target={VADER} />);

    enterLabel("Label", "father of");

    expect(labelValue("Label")).toBe("father of");
    expect(labelValue("Other side's label")).toBe("Son of");
  });

  it("describes each label field with its hint", () => {
    render(<Fields source={VADER} target={LEIA} />);

    expect(labelField("Label")).toHaveAccessibleDescription(
      "How Anakin Skywalker relates to Leia Organa.",
    );
    expect(labelField("Other side's label")).toHaveAccessibleDescription(
      "How Leia Organa relates to Anakin Skywalker. Leave it empty for a one-way relationship.",
    );
  });

  it("an untouched pre-fill follows a new pair", () => {
    render(<Fields source={VADER} target={LEIA} />);
    pickLabel("Label", "Father of");

    pickLabel("Label", "Mentor of");

    expect(labelValue("Other side's label")).toBe("Mentored by");
  });

  it("keeps the other side in step when renaming a relationship whose labels matched, and says so", () => {
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Allied with", targetLabel: "Allied with" }}
      />,
    );
    expect(screen.getByText(FOLLOWS_HINT)).toBeInTheDocument();

    typeLabel("Label", "Sworn to");

    expect(labelValue("Other side's label")).toBe("Sworn to");
  });

  it("stops keeping matching labels in step once the author edits the other side", () => {
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Allied with", targetLabel: "Allied with" }}
      />,
    );
    typeLabel("Other side's label", "Allied to");

    typeLabel("Label", "Sworn to");

    expect(labelValue("Other side's label")).toBe("Allied to");
    expect(screen.queryByText(FOLLOWS_HINT)).not.toBeInTheDocument();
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
    expect(labelValue("Label")).toBe("Member of");
    expect(labelValue("Other side's label")).toBe("Has member");
  });

  it("pre-fills membership labels from the organization's side when it is the source", () => {
    render(<Fields source={REBELLION} target={LEIA} />);

    fireEvent.click(screen.getByRole("switch", { name: "Membership" }));

    expect(labelValue("Label")).toBe("Has member");
    expect(labelValue("Other side's label")).toBe("Member of");
  });

  it("turning membership on keeps labels the author already wrote", () => {
    render(<Fields source={LEIA} target={REBELLION} />);
    typeLabel("Label", "General of");

    fireEvent.click(screen.getByRole("switch", { name: "Membership" }));

    expect(labelValue("Label")).toBe("General of");
    expect(labelValue("Other side's label")).toBe("");
  });

  it("disables the membership switch with the reason as its hint when membership is unavailable", () => {
    const reason =
      "A membership runs from the character to the organization. Create it from Leia Organa's side to make it a membership.";
    render(
      <Fields
        source={REBELLION}
        target={LEIA}
        membershipUnavailable={reason}
      />,
    );

    const membership = screen.getByRole("switch", { name: "Membership" });
    expect(membership).toHaveAttribute("aria-disabled", "true");
    expect(membership).toHaveAccessibleDescription(reason);
  });

  it("shows a custom-calendar start of -19 as 19 BBY and round-trips it to -19", () => {
    const onDraft = vi.fn();
    render(
      <Fields
        source={LEIA}
        target={REBELLION}
        calendar={GALACTIC}
        initial={{
          ...EMPTY,
          label: "Member of",
          start: { kind: "date", date: "", dateValue: "-19" },
        }}
        onDraft={onDraft}
      />,
    );

    const year = screen.getByRole("spinbutton", { name: "From date" });
    expect(year).toHaveValue(19);
    expect(
      screen.getByRole("combobox", { name: "From date side of zero" }),
    ).toHaveTextContent("BBY");

    fireEvent.change(year, { target: { value: "20" } });
    const edited = onDraft.mock.lastCall?.[0] as RelationshipDraft;
    expect(relationshipBody(edited, "custom").start).toEqual({
      dateValue: -20,
    });

    fireEvent.change(year, { target: { value: "19" } });
    const restored = onDraft.mock.lastCall?.[0] as RelationshipDraft;
    expect(restored.start).toEqual({
      kind: "date",
      date: "",
      dateValue: "-19",
    });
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
