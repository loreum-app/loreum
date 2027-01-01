import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty } from "@nestjs/swagger";
import {
  MAX_FAMILY_CHANGES,
  RELATIONSHIP_FAMILIES,
  type RelationshipFamily,
  type SetRelationshipFamiliesRequest,
} from "@loreum/types";

class RelationshipFamilyChangeDto {
  @ApiProperty()
  @IsString()
  id!: string;

  @ApiProperty({
    enum: RELATIONSHIP_FAMILIES,
    nullable: true,
    description:
      "What the source is to the target. Null leaves it to the labels.",
  })
  @ValidateIf((_, value) => value !== null)
  @IsIn(RELATIONSHIP_FAMILIES)
  family!: RelationshipFamily | null;
}

export class SetRelationshipFamiliesDto implements SetRelationshipFamiliesRequest {
  @ApiProperty({ type: [RelationshipFamilyChangeDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_FAMILY_CHANGES)
  @ValidateNested({ each: true })
  @Type(() => RelationshipFamilyChangeDto)
  changes!: RelationshipFamilyChangeDto[];
}
