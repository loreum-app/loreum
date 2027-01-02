import { BadRequestException, type PipeTransform } from "@nestjs/common";
import { EntityType } from "../../generated/prisma/client";

const TYPES = Object.values(EntityType);

/**
 * The `type` query parameter of the entity lists: one entity type, or every
 * type when it is missing or empty. Anything else answers 400.
 */
export class EntityTypeFilterPipe implements PipeTransform<
  unknown,
  EntityType | undefined
> {
  transform(value: unknown): EntityType | undefined {
    if (value === undefined || value === "") return undefined;
    const type = TYPES.find((known) => known === value);
    if (!type) {
      throw new BadRequestException(`type must be one of ${TYPES.join(", ")}`);
    }
    return type;
  }
}
