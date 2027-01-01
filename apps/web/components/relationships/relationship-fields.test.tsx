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
  meaning: null,
  family: null,
  description: "",
  start: { kind: "open" },
  end: { kind: "open" },
  secret: false,
  grants: null,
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

const SAME_BOTH_WAYS = "Same label both ways";

function sameBothWays(): HTMLElement {
  return screen.getByRole("checkbox", { name: SAME_BOTH_WAYS });
}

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
      projectSlug="galaxy"
      relationshipId={null}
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

  it("picking Needs or Strong against sets what a tree shows, and another suggestion takes it away", () => {
    const onDraft = vi.fn();
    const meaning = () =>
      (onDraft.mock.lastCall?.[0] as RelationshipDraft).meaning;
    render(<Fields source={VADER} target={LEIA} onDraft={onDraft} />);

    const seen = ["Needs", "Strong against", "Mentor of"].map((label) => {
      pickLabel("Label", label);
      return meaning();
    });

    expect(seen).toEqual(["needs", "strong_against", null]);
  });

  it("keeps a meaning the author chose when they write their own label", () => {
    const onDraft = vi.fn();
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{
          ...EMPTY,
          meaning: "needs",
          label: "Needs",
          targetLabel: "Needed by",
        }}
        onDraft={onDraft}
      />,
    );
    pickLabel("Label", "Mentor of");
    expect((onDraft.mock.lastCall?.[0] as RelationshipDraft).meaning).toBe(
      "needs",
    );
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
      "How Leia Organa relates to Anakin Skywalker. Required.",
    );
  });

  it("an untouched pre-fill follows a new pair", () => {
    render(<Fields source={VADER} target={LEIA} />);
    pickLabel("Label", "Father of");

    pickLabel("Label", "Mentor of");

    expect(labelValue("Other side's label")).toBe("Mentored by");
  });

  it("starts with Same label both ways checked when both labels match, showing one label field", () => {
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Allied with", targetLabel: "Allied with" }}
      />,
    );

    expect(sameBothWays()).toBeChecked();
    expect(
      screen.queryByLabelText("Other side's label"),
    ).not.toBeInTheDocument();
    expect(labelField("Label")).toHaveAccessibleDescription(
      "How Anakin Skywalker and Leia Organa relate to each other.",
    );
  });

  it("writes a new label to both sides while Same label both ways is checked", () => {
    const onDraft = vi.fn();
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Allied with", targetLabel: "Allied with" }}
        onDraft={onDraft}
      />,
    );

    typeLabel("Label", "Sworn to");

    const draft = onDraft.mock.lastCall?.[0] as RelationshipDraft;
    expect([draft.label, draft.targetLabel]).toEqual(["Sworn to", "Sworn to"]);
  });

  it("checking Same label both ways copies the label to the other side", () => {
    const onDraft = vi.fn();
    render(<Fields source={VADER} target={LEIA} onDraft={onDraft} />);
    typeLabel("Label", "Rival of");
    expect(sameBothWays()).not.toBeChecked();

    fireEvent.click(sameBothWays());

    const draft = onDraft.mock.lastCall?.[0] as RelationshipDraft;
    expect([draft.label, draft.targetLabel]).toEqual(["Rival of", "Rival of"]);
  });

  it("picking a pair whose two sides are the same word checks Same label both ways", () => {
    const onDraft = vi.fn();
    render(<Fields source={VADER} target={LEIA} onDraft={onDraft} />);

    pickLabel("Label", "Married to");

    expect(sameBothWays()).toBeChecked();
    const draft = onDraft.mock.lastCall?.[0] as RelationshipDraft;
    expect([draft.label, draft.targetLabel]).toEqual([
      "Married to",
      "Married to",
    ]);
  });

  it("unchecking Same label both ways pre-fills the pair's word for the other side", () => {
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Father of", targetLabel: "Father of" }}
      />,
    );

    fireEvent.click(sameBothWays());

    expect(labelValue("Other side's label")).toBe("Daughter of");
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

describe("the family tree choice", () => {
  const field = () =>
    screen.getByRole("combobox", { name: "In the family tree" });

  async function choose(word: string) {
    fireEvent.click(field());
    const option = await screen.findByRole("option", { name: word });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
  }

  it("shows what the built-in labels mean", () => {
    render(<Fields source={VADER} target={LEIA} />);
    expect(field()).toHaveTextContent("Not family");

    pickLabel("Label", "Father of");

    expect(field()).toHaveTextContent("Parent");
    expect(
      screen.getByText(
        "What Anakin Skywalker is to Leia Organa. Everyone who can see this relationship can see this too.",
      ),
    ).toBeInTheDocument();
  });

  it("changes built-in labels to the ones for the chosen kind", async () => {
    const onDraft = vi.fn();
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{ ...EMPTY, label: "Father of", targetLabel: "Daughter of" }}
        onDraft={onDraft}
      />,
    );

    await choose("Adoptive parent");

    expect(onDraft.mock.lastCall?.[0]).toEqual({
      ...EMPTY,
      label: "Adoptive father of",
      targetLabel: "Adopted daughter of",
    });
  });

  it("keeps labels the author wrote and stores the choice beside them", async () => {
    const onDraft = vi.fn();
    const own = { ...EMPTY, label: "Sire of", targetLabel: "Scion of" };
    render(
      <Fields source={VADER} target={LEIA} initial={own} onDraft={onDraft} />,
    );

    await choose("Parent");
    expect(onDraft.mock.lastCall?.[0]).toEqual({ ...own, family: "parent" });
    await choose("Not family");
    expect(onDraft.mock.lastCall?.[0]).toEqual(own);
  });

  it("asks for a choice when the two labels disagree", () => {
    render(
      <Fields
        source={VADER}
        target={LEIA}
        initial={{
          ...EMPTY,
          label: "Father of",
          targetLabel: "Adopted daughter of",
        }}
      />,
    );

    expect(field()).toHaveTextContent("Not family");
    expect(
      screen.getByText(/The two labels name different kinds of family/),
    ).toBeInTheDocument();
  });

  it("is offered only between two characters", () => {
    render(<Fields source={VADER} target={REBELLION} />);

    expect(
      screen.queryByRole("combobox", { name: "In the family tree" }),
    ).not.toBeInTheDocument();
  });
});

describe("relationshipBody", () => {
  it("relationshipBody sends a custom-calendar start by value and an open end as null", () => {
    const body = relationshipBody(
      {
        label: "Member of",
        targetLabel: "Has member",
        kind: "membership",
        meaning: null,
        family: null,
        description: "  ",
        start: { kind: "date", date: "", dateValue: "-19" },
        end: { kind: "open" },
        secret: false,
        grants: null,
      },
      "custom",
    );

    expect(body).toEqual({
      label: "Member of",
      targetLabel: "Has member",
      kind: "membership",
      meaning: null,
      family: null,
      description: null,
      start: { dateValue: -19 },
      end: null,
      secret: false,
    });
  });

  it("trims both labels and the description, and sends a standard date, an event, and the secret flag as given", () => {
    const body = relationshipBody(
      {
        label: " Mentor of ",
        targetLabel: " Mentored by ",
        kind: "general",
        meaning: null,
        family: null,
        description: " Taught her the tides. ",
        start: { kind: "event", eventId: "event-1" },
        end: { kind: "date", date: " 0004-05-04 ", dateValue: "" },
        secret: true,
        grants: null,
      },
      "standard",
    );

    expect(body).toEqual({
      label: "Mentor of",
      targetLabel: "Mentored by",
      kind: "general",
      meaning: null,
      family: null,
      description: "Taught her the tides.",
      start: { eventId: "event-1" },
      end: { date: "0004-05-04" },
      secret: true,
    });
  });
});

describe("placing a relationship in a skill or tech tree", () => {
  const BLAZE: RelationshipParty = {
    name: "Blaze",
    type: "ITEM",
    gender: null,
  };
  const EMBER: RelationshipParty = {
    name: "Ember",
    type: "ITEM",
    gender: null,
  };

  const choose = async (option: string) => {
    fireEvent.click(
      screen.getByRole("combobox", { name: "In a skill or tech tree" }),
    );
    const item = await screen.findByRole("option", { name: option });
    // The list takes a mouse click only when it began on the option.
    fireEvent.pointerDown(item);
    fireEvent.click(item);
  };

  it("writes the labels of the chosen meaning, and changes them with it", async () => {
    render(<Fields source={BLAZE} target={EMBER} />);

    await choose("Blaze needs Ember");
    expect([labelValue("Label"), labelValue("Other side's label")]).toEqual([
      "Needs",
      "Needed by",
    ]);

    await choose("Blaze is strong against Ember");
    expect([labelValue("Label"), labelValue("Other side's label")]).toEqual([
      "Strong against",
      "Weak against",
    ]);
  });

  it("keeps labels the author wrote", async () => {
    let saved: RelationshipDraft | undefined;
    render(
      <Fields
        source={BLAZE}
        target={EMBER}
        initial={{ ...EMPTY, label: "Grows from", targetLabel: "Grows into" }}
        onDraft={(draft) => (saved = draft)}
      />,
    );

    await choose("Blaze needs Ember");

    expect(saved).toMatchObject({
      meaning: "needs",
      label: "Grows from",
      targetLabel: "Grows into",
    });
  });

  it("isn't offered between two characters", () => {
    render(<Fields source={VADER} target={LEIA} />);
    expect(
      screen.queryByRole("combobox", { name: "In a skill or tech tree" }),
    ).toBeNull();
  });
});
