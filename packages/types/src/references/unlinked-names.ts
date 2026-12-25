import type {
  ReferenceSource,
  ReferenceTarget,
  ReferenceTargetModel,
} from "./types";

/** A record whose name is written somewhere without a link. */
export interface UnlinkedRecordRef {
  model: ReferenceTargetModel;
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
  /** What would be written; null when no link can name this record alone. */
  link: string | null;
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
  /** More than one when records share the name. */
  candidates: UnlinkedNameCandidate[];
}

/** Response of GET .../references/unlinked/places. */
export interface UnlinkedNamePlaces {
  /** The first places; `total` counts them all. */
  places: UnlinkedNamePlace[];
  total: number;
  /** How many records' texts they are in. */
  records: number;
  /** The places that "link all" would link. */
  linkable: number;
  /** Places left out because an author said no to them. */
  dismissed: number;
}

export interface UnlinkedNameCounts {
  places: number;
  records: number;
  linkable: number;
}

/** Response of GET .../references/unlinked: the whole world, most places first. */
export interface UnlinkedNamesSummary {
  named: (UnlinkedNameCounts & { target: ReferenceTarget })[];
  /** Names that several records have, with the records to choose from. */
  shared: (UnlinkedNameCounts & {
    name: string;
    candidates: ReferenceTarget[];
  })[];
  /** Records and shared names in all; the lists may hold fewer. */
  total: number;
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
    /** Only places in this record's texts. */
    source?: { model: string; id: string };
    /** A shared name that means the target wherever it is written. */
    sharedName?: string;
    /** One place in each text that has no link to the record yet. */
    firstInEachText?: boolean;
  };
}

export interface LinkUnlinkedNamesResult {
  linked: number;
  /** Chosen places that were no longer there. */
  gone: number;
  /** Places of the same kind left for another request. */
  remaining: number;
  /** The history entry whose undo takes everything back; null for no change. */
  historyEntryId: string | null;
}

/** Body of PUT .../references/unlinked/dismissals. Send `place` or `name`. */
export interface DismissUnlinkedNameRequest {
  targets: UnlinkedRecordRef[];
  /** A place's id. */
  place?: string;
  /** A candidate's name, to say no to it wherever it is written. */
  name?: string;
  dismissed: boolean;
}
