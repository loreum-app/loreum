import type {
  ReferenceSource,
  ReferenceTarget,
  ReferenceTargetModel,
} from "./types";

/**
 * The most records that a place offers for its name, and that one answer says
 * no to, so an author can refuse all that a place offers.
 */
export const MAX_NAME_CANDIDATES = 50;

/** A record whose name is written somewhere without a link. */
export interface UnlinkedRecordRef {
  model: ReferenceTargetModel;
  id: string;
}

/** A record with texts that names are looked for in. */
export interface TextRecordRef {
  model: string;
  id: string;
}

/** The readers a link would tell something new. */
export type UnlinkedNameReader = "public" | "players";

export interface UnlinkedNameWarning {
  /** What they can't see: the record itself, or the name the link uses. */
  hidden: "record" | "name";
  /** Who can read the text. */
  readers: UnlinkedNameReader[];
}

/** One record that a place may name. */
export interface UnlinkedNameCandidate {
  target: ReferenceTarget;
  /** The record's name that was found, as the record has it. */
  name: string;
  /** What would be written, or null (see noLink). */
  link: string | null;
  /**
   * Why no link can be written: other records have the same names ("shared"),
   * the name or the words have brackets that break a link ("brackets"), or a
   * link would say whose secret name the words are ("hidden").
   */
  noLink: "shared" | "brackets" | "hidden" | null;
  warning: UnlinkedNameWarning | null;
  /** Set when an author said no: to this place, or to the name everywhere. */
  dismissed: "place" | "name" | null;
}

/** A place where a name is written without a link. */
export interface UnlinkedNamePlace {
  /** Valid until the words around the place change. */
  id: string;
  source: ReferenceSource;
  /** See ReferenceMention.field. */
  field: string;
  /** The place is in a secret section of the field. */
  inSection: boolean;
  before: string;
  words: string;
  after: string;
  sure: boolean;
  /**
   * How many places of the text read the same, this one among them. Saying no
   * to one says no to all of them.
   */
  alike: number;
  /**
   * More than one when records share the name; the first MAX_NAME_CANDIDATES,
   * the record that was asked about always among them.
   */
  candidates: UnlinkedNameCandidate[];
  /** Records with the name that `candidates` leaves out. */
  moreCandidates: number;
}

interface PlaceCounts {
  /** The places that "link all" would link. */
  linkable: number;
  /** The places that "link all" with `firstInEachText` would link. */
  linkableFirsts: number;
  /** Places left out because an author said no to them. */
  dismissed: number;
}

/** Response of GET .../references/unlinked/places. */
export interface UnlinkedNamePlaces extends PlaceCounts {
  /** The first places; `total` counts them all. */
  places: UnlinkedNamePlace[];
  total: number;
  /** How many records' texts they are in. */
  records: number;
  /**
   * The share of each record that has some of `places`, so a client can put
   * new counts in for a record that it reads again.
   */
  byRecord: (TextRecordRef & PlaceCounts & { total: number })[];
}

export interface UnlinkedNameCounts {
  places: number;
  records: number;
  linkable: number;
}

/** A record's name that authors said no to. */
export interface RefusedName {
  target: ReferenceTarget;
  name: string;
  /** No place of the name is suggested; otherwise only some were refused. */
  never: boolean;
  /**
   * The places left out because of it at present. It can be 0 only for a name
   * that is never suggested.
   */
  places: number;
}

/** Response of GET .../references/unlinked: the whole world, most places first. */
export interface UnlinkedNamesSummary {
  named: (UnlinkedNameCounts & { target: ReferenceTarget })[];
  /** Names that several records have, with the records to choose from. */
  shared: (UnlinkedNameCounts & {
    name: string;
    candidates: ReferenceTarget[];
  })[];
  /** Records and shared names in all; the two lists may hold fewer. */
  total: number;
  /**
   * Every name with a refusal that still applies, by name. A refusal of a
   * name that its record no longer has, or of a sentence that has changed,
   * applies to nothing and isn't listed.
   */
  refused: RefusedName[];
}

/**
 * The list of places that an author has open, as GET .../places was asked for
 * it. The answer to a change then brings the list up to date, so no other
 * search is needed.
 */
export interface ShownUnlinkedPlaces {
  target?: UnlinkedRecordRef;
  sharedName?: string;
  name?: string;
  dismissed?: boolean;
}

/** Body of POST .../references/unlinked/link: chosen places, or all of a kind. */
export interface LinkUnlinkedNamesRequest {
  places?: { id: string; target: UnlinkedRecordRef }[];
  /** The author saw the warnings of the chosen places. */
  warningsSeen?: boolean;
  /** Sure places without a warning. */
  all?: {
    /** Only places that name this record. */
    target?: UnlinkedRecordRef;
    /** Only places in these records' texts, at most 20 records. */
    sources?: TextRecordRef[];
    /** A shared name that means the target wherever it is written. */
    sharedName?: string;
    /** One place in each text that has no link to the record yet. */
    firstInEachText?: boolean;
  };
  shown?: ShownUnlinkedPlaces;
}

export interface LinkUnlinkedNamesResult {
  linked: number;
  /** Chosen places that were no longer there. */
  gone: number;
  /** Places of the same kind left for other requests. */
  remaining: number;
  /** The records they are in, for the next requests' `sources`; the first 1,000. */
  left: TextRecordRef[];
  /** The records whose texts changed. */
  changed: TextRecordRef[];
  /** The history entry whose undo takes everything back; null for no change. */
  historyEntryId: string | null;
  /**
   * What the texts of the `changed` records have of the `shown` list now. Null
   * without `shown`, or when the links were saved but this couldn't be read.
   */
  places: UnlinkedNamePlaces | null;
}

/** Body of PUT .../references/unlinked/dismissals. Send `place` or `name`. */
export interface DismissUnlinkedNameRequest {
  /** At most MAX_NAME_CANDIDATES. */
  targets: UnlinkedRecordRef[];
  /** A place's id. */
  place?: string;
  /** A candidate's name, to say no to it wherever it is written. */
  name?: string;
  dismissed: boolean;
  /** With the records, at most 20, whose share of the list is wanted. */
  shown?: ShownUnlinkedPlaces & { sources: TextRecordRef[] };
}

export interface DismissUnlinkedNameResult {
  /** See LinkUnlinkedNamesResult.places; of the `shown.sources`. */
  places: UnlinkedNamePlaces | null;
}
