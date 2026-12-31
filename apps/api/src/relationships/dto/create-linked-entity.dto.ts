import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  RELATIONSHIP_MEANINGS,
  type CreateLinkedEntityRequest,
  type RelationshipMeaning,
} from "@loreum/types";
import { Type } from "class-transformer";
import {
  IsDefined,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from "class-validator";
import { CreateEntityDto } from "../../entities/dto/create-entity.dto";
import { NewCardPlaceDto } from "./tree-layout.dto";

export class CreateLinkedEntityDto implements CreateLinkedEntityRequest {
  @ApiProperty({ type: CreateEntityDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => CreateEntityDto)
  entity!: CreateEntityDto;

  @ApiProperty({
    example: "ember",
    description: "The entity that the new one is related to",
  })
  @IsString()
  otherEntitySlug!: string;

  @ApiProperty({
    enum: ["source", "target"],
    description: "Which end of the relationship the new entity is",
  })
  @IsIn(["source", "target"])
  newEntityIs!: "source" | "target";

  @ApiProperty({ example: "Needs" })
  @IsString()
  label!: string;

  @ApiProperty({
    example: "Needed by",
    description: "The label read from the target side",
  })
  @IsString()
  targetLabel!: string;

  @ApiPropertyOptional({ enum: RELATIONSHIP_MEANINGS })
  @IsOptional()
  @IsIn(RELATIONSHIP_MEANINGS)
  meaning?: RelationshipMeaning;

  @ApiPropertyOptional({
    type: NewCardPlaceDto,
    description: "Where its card goes in the tree it was added to",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NewCardPlaceDto)
  place?: NewCardPlaceDto;
}
