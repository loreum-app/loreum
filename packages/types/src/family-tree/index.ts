import type { ImageCrop } from "../images";
import type {
  RelationshipBound,
  RelationshipFamily,
  TimelinePeriod,
} from "../relationships";

/** A character with a family relationship the reader may see. */
export interface FamilyPerson {
  id: string;
  slug: string;
  name: string;
  imageUrl: string | null;
  imageCrop: ImageCrop | null;
  gender: string | null;
  /** When their life starts and ends, as the world writes dates. */
  born: string | null;
  died: string | null;
  /** Where their birth falls on the timeline, to put siblings in order. */
  bornAt: number | null;
  /** Hidden from players and the public wiki; only authors receive it. */
  secret?: boolean;
}

/** A relationship that means family, to the reader. */
export interface FamilyTie {
  /** The relationship's id. */
  id: string;
  sourceEntityId: string;
  targetEntityId: string;
  /** What the source is to the target. */
  family: Exclude<RelationshipFamily, "none">;
  label: string;
  targetLabel: string | null;
  start: RelationshipBound | null;
  /** Null when it is open, or ends after the reader's story cutoff. */
  end: RelationshipBound | null;
  period: TimelinePeriod;
  /** Hidden from players and the public wiki; only authors receive it. */
  secret?: boolean;
}

export interface FamilyTreePayload {
  /** By name. Each has at least one of the ties. */
  people: FamilyPerson[];
  ties: FamilyTie[];
  /**
   * How many of the world's label pairs between characters are left out
   * until an author says whether they mean family. Only authors receive it.
   */
  unsettledLabels?: number;
}
