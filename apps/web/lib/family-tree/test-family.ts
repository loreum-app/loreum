import type { FamilyPerson, FamilyTie, FamilyTreePayload } from "@loreum/types";

/** "Ada parent Cleo": what the first is to the second. */
export type TieLine = `${string} ${FamilyTie["family"]} ${string}`;

/**
 * A family from lines such as "Ada parent Cleo". Each person's id and slug
 * are their name in lowercase.
 */
export function familyOf(
  lines: readonly TieLine[],
  {
    born = {},
    ended = [],
  }: { born?: Record<string, number>; ended?: readonly TieLine[] } = {},
): FamilyTreePayload {
  const people = new Map<string, FamilyPerson>();
  const idOf = (name: string) => {
    const id = name.toLowerCase();
    people.set(id, {
      id,
      slug: id,
      name,
      imageUrl: null,
      imageCrop: null,
      gender: null,
      born: name in born ? String(born[name]) : null,
      died: null,
      bornAt: born[name] ?? null,
    });
    return id;
  };
  const ties = lines.map((line, index): FamilyTie => {
    const [source, family, target] = line.split(" ") as [
      string,
      FamilyTie["family"],
      string,
    ];
    const end = ended.includes(line);
    return {
      id: `tie-${index}`,
      sourceEntityId: idOf(source),
      targetEntityId: idOf(target),
      family,
      label: family,
      targetLabel: family,
      start: null,
      end: end
        ? {
            eventId: null,
            eventName: null,
            eventDate: null,
            eventDateWritten: null,
            date: "1230",
            dateValue: null,
            dateWritten: null,
            needsEvent: false,
          }
        : null,
      period: { start: null, end: end ? 1230 : null },
    };
  });
  return {
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ties,
  };
}
