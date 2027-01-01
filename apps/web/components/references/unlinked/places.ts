import type {
  ReferenceTarget,
  RefusedName,
  TextRecordRef,
  UnlinkedNamePlaces,
} from "@loreum/types";

/** Records that one request links in, or that one reads again. */
export const RECORDS_AT_ONCE = 20;
/** The most records that an answer to "link all" names as left. */
export const MOST_LEFT = 1_000;

/** An answer that an author just gave, or took back. */
export interface RefusalChange {
  dismissed: boolean;
  by: "place" | "name";
  /** The names it is about, each of one record. */
  names: { target: ReferenceTarget; name: string }[];
  /** The places it covers, as far as they are known here. */
  places: number;
}

export const refusedKey = ({
  target,
  name,
}: {
  target: ReferenceTarget;
  name: string;
}) => `${target.model}:${target.id} ${name}`;

/** The refused names after a change, without another search of the world. */
export function refusedAfter(
  before: RefusedName[],
  { dismissed, by, names, places }: RefusalChange,
): RefusedName[] {
  const changed = new Set(names.map(refusedKey));
  const now = names.map(({ target, name }): RefusedName => {
    const old = before.find(
      (row) => refusedKey(row) === refusedKey({ target, name }),
    );
    const never = by === "name" ? dismissed : (old?.never ?? false);
    const refused = old?.places ?? 0;
    const left = dismissed
      ? refused + places
      : // Places of the name that were refused one by one aren't known here.
        by === "name"
        ? 0
        : Math.max(0, refused - places);
    return { target, name, never, places: left };
  });
  return [
    ...before.filter((row) => !changed.has(refusedKey(row))),
    ...now.filter(({ never, places: left }) => never || left > 0),
  ].sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      a.target.name.localeCompare(b.target.name),
  );
}

const keyOf = ({ model, id }: TextRecordRef) => `${model}:${id}`;

/** Items in groups that each touch no more records than a request takes. */
export function inGroups<T>(
  items: T[],
  recordOf: (item: T) => TextRecordRef,
): T[][] {
  const byRecord = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(recordOf(item));
    byRecord.set(key, [...(byRecord.get(key) ?? []), item]);
  }
  const records = [...byRecord.values()];
  const groups: T[][] = [];
  while (records.length) {
    groups.push(records.splice(0, RECORDS_AT_ONCE).flat());
  }
  return groups;
}

/**
 * The places after some records were read again, or null when that isn't
 * enough to know them: a record wasn't counted before, or places that were
 * left out of the list have to come up.
 */
export function withRecordsReadAgain(
  before: UnlinkedNamePlaces,
  records: TextRecordRef[],
  read: UnlinkedNamePlaces,
): UnlinkedNamePlaces | null {
  const changed = new Set(records.map(keyOf));
  const counted = before.byRecord.filter((record) =>
    changed.has(keyOf(record)),
  );
  if (counted.length < changed.size) return null;

  const first = before.places.findIndex(({ source }) =>
    changed.has(keyOf(source)),
  );
  const places = before.places.filter(
    ({ source }) => !changed.has(keyOf(source)),
  );
  places.splice(first === -1 ? places.length : first, 0, ...read.places);
  const none = { total: 0, linkable: 0, linkableFirsts: 0, dismissed: 0 };
  const now = counted.map(
    ({ model, id }) =>
      read.byRecord.find((record) => keyOf(record) === `${model}:${id}`) ?? {
        model,
        id,
        ...none,
      },
  );
  const sum = (count: keyof typeof none) =>
    before[count] +
    now.reduce((all, record) => all + record[count], 0) -
    counted.reduce((all, record) => all + record[count], 0);
  const withPlaces = (list: { total: number }[]) =>
    list.filter(({ total }) => total > 0).length;
  const total = sum("total");
  if (total > 0 && !places.length) return null;
  return {
    places,
    total,
    records: before.records + withPlaces(now) - withPlaces(counted),
    linkable: sum("linkable"),
    linkableFirsts: sum("linkableFirsts"),
    dismissed: sum("dismissed"),
    byRecord: [
      ...before.byRecord.filter((record) => !changed.has(keyOf(record))),
      ...now,
    ],
  };
}
