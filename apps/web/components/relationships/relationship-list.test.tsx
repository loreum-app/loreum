import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Relationship, RelationshipBound } from "@loreum/types";
import { RelationshipList } from "./relationship-list";

function dateBound(date: string, dateValue: number): RelationshipBound {
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date,
    dateValue,
    dateWritten: null,
    needsEvent: false,
  };
}

const anakin = {
  id: "anakin",
  name: "Anakin Skywalker",
  slug: "anakin-skywalker",
  type: "CHARACTER",
};
const luke = {
  id: "luke",
  name: "Luke Skywalker",
  slug: "luke-skywalker",
  type: "CHARACTER",
};
const alliance = {
  id: "alliance",
  name: "Rebel Alliance",
  slug: "rebel-alliance",
  type: "ORGANIZATION",
};

function relationship(
  fields: Partial<Relationship> &
    Pick<Relationship, "id" | "label" | "sourceEntity" | "targetEntity">,
): Relationship {
  return {
    secret: false,
    projectId: "project-1",
    sourceEntityId: fields.sourceEntity.id,
    targetEntityId: fields.targetEntity.id,
    kind: "general",
    meaning: null,
    targetLabel: null,
    bidirectional: false,
    family: null,
    description: null,
    metadata: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    start: null,
    end: null,
    period: { start: null, end: null },
    sourceAge: null,
    targetAge: null,
    ...fields,
  };
}

const fatherhood = relationship({
  id: "fatherhood",
  label: "Father of",
  targetLabel: "Son of",
  sourceEntity: anakin,
  targetEntity: luke,
  start: dateBound("19 BBY", -19),
  period: { start: -19, end: null },
});

/** The text of each row of the list. */
function rowTexts(): string[] {
  return within(screen.getByRole("list", { name: "Relationships" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

describe("RelationshipList", () => {
  it("shows both labels between the two entities, with the period", () => {
    render(<RelationshipList relationships={[fatherhood]} onEdit={vi.fn()} />);

    expect(rowTexts()).toEqual([
      "Anakin Skywalker → Father of / Son of → Luke Skywalker from 19 BBY",
    ]);
  });

  it("asks for the other side's label on a one-way relationship", () => {
    const mentor = relationship({
      id: "mentor",
      label: "Mentor of",
      sourceEntity: anakin,
      targetEntity: luke,
    });

    render(<RelationshipList relationships={[mentor]} onEdit={vi.fn()} />);

    expect(rowTexts()).toEqual([
      "Anakin Skywalker → Mentor of → Luke Skywalker Add the other side's label",
    ]);
  });

  it("flags a membership whose role is one word, and two memberships of one pair that overlap", () => {
    const leader = relationship({
      id: "leader",
      kind: "membership",
      label: "Leader",
      targetLabel: "Has member",
      sourceEntity: luke,
      targetEntity: alliance,
      start: dateBound("0 BBY", 0),
      end: dateBound("4 ABY", 4),
      period: { start: 0, end: 4 },
    });
    const member = relationship({
      id: "member",
      kind: "membership",
      label: "Member of",
      targetLabel: "Has member",
      sourceEntity: luke,
      targetEntity: alliance,
      start: dateBound("3 ABY", 3),
      period: { start: 3, end: null },
    });

    render(
      <RelationshipList relationships={[leader, member]} onEdit={vi.fn()} />,
    );

    expect(rowTexts()).toEqual([
      'Luke Skywalker → Leader / Has member → Rebel Alliance from 0 BBY to 4 ABY Edit the role into a phrase, such as "Leader of" Overlaps another membership of the same pair',
      "Luke Skywalker → Member of / Has member → Rebel Alliance from 3 ABY Overlaps another membership of the same pair",
    ]);
  });

  it("opens a relationship for editing when its row is clicked", () => {
    const onEdit = vi.fn();
    render(<RelationshipList relationships={[fatherhood]} onEdit={onEdit} />);

    fireEvent.click(screen.getByRole("button", { name: /Father of/ }));

    expect(onEdit.mock.calls).toEqual([[fatherhood]]);
  });
});
