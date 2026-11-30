import { ItemType } from "./types";

export interface ItemTypeResponse extends ItemType {}

/** An entry of GET /projects/:slug/entity-types: the type plus how many items use it. */
export interface ItemTypeWithCount extends ItemType {
  _count: { items: number };
}

export interface ItemTypeListResponse {
  itemTypes: ItemType[];
}
