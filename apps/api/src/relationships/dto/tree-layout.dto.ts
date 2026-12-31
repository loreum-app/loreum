import { BadRequestException } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  TREE_DIRECTIONS,
  TREE_LIMITS,
  type ArrangeTreeRequest,
  type NewCardPlace,
  type TreeDirection,
  type TreeDirectionRequest,
  type TreePlace,
  type TreeView,
} from "@loreum/types";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

export class TreeLinkDto {
  @ApiProperty({ example: "school", description: "The type's link field" })
  @IsString()
  @MaxLength(200)
  field!: string;

  @ApiProperty({ description: "Id of the entity that the field holds" })
  @IsString()
  @MaxLength(64)
  entityId!: string;
}

export class TreeViewDto implements TreeView {
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: "spells",
    description: "Slug of a custom type; null for everything that has a line",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  type: string | null = null;

  @ApiPropertyOptional({ nullable: true, type: TreeLinkDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TreeLinkDto)
  link: TreeLinkDto | null = null;
}

export class TreeDirectionDto
  extends TreeViewDto
  implements TreeDirectionRequest
{
  @ApiProperty({ enum: TREE_DIRECTIONS })
  @IsIn(TREE_DIRECTIONS)
  direction!: TreeDirection;
}

export class TreePlaceDto implements TreePlace {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  entityId!: string;

  @ApiProperty({
    description:
      "How far the card is in the direction the tree reads, in pixels",
  })
  @IsInt()
  @Min(-TREE_LIMITS.position)
  @Max(TREE_LIMITS.position)
  forward!: number;

  @ApiProperty({
    description:
      "How far the card is to the right, or down in a tree that reads across, in pixels",
  })
  @IsInt()
  @Min(-TREE_LIMITS.position)
  @Max(TREE_LIMITS.position)
  side!: number;
}

export class ArrangeTreeDto extends TreeViewDto implements ArrangeTreeRequest {
  @ApiProperty({ type: [TreePlaceDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TREE_LIMITS.cards)
  @ValidateNested({ each: true })
  @Type(() => TreePlaceDto)
  moved!: TreePlaceDto[];

  @ApiProperty({
    type: [TreePlaceDto],
    description:
      "Where the other cards are shown. Those without a stored place keep this one",
  })
  @IsArray()
  @ArrayMaxSize(TREE_LIMITS.cards)
  @ValidateNested({ each: true })
  @Type(() => TreePlaceDto)
  others!: TreePlaceDto[];

  @ApiPropertyOptional({
    type: [TreePlaceDto],
    description:
      "Every stored place the change was worked out from. The answer is 409 when they have changed",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TREE_LIMITS.cards)
  @ValidateNested({ each: true })
  @Type(() => TreePlaceDto)
  seen?: TreePlaceDto[];
}

export class NewCardPlaceDto extends TreeViewDto implements NewCardPlace {
  @ApiProperty()
  @IsInt()
  @Min(-TREE_LIMITS.position)
  @Max(TREE_LIMITS.position)
  forward!: number;

  @ApiProperty()
  @IsInt()
  @Min(-TREE_LIMITS.position)
  @Max(TREE_LIMITS.position)
  side!: number;

  @ApiProperty({ type: [TreePlaceDto] })
  @IsArray()
  @ArrayMaxSize(TREE_LIMITS.cards)
  @ValidateNested({ each: true })
  @Type(() => TreePlaceDto)
  others!: TreePlaceDto[];
}

/** Names a tree in the address: a link needs both of its parts. */
export class TreeQueryDto {
  @ApiPropertyOptional({ description: "Slug of a custom type" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  type?: string;

  @ApiPropertyOptional({ description: "The type's link field" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  linkField?: string;

  @ApiPropertyOptional({ description: "Id of the entity the field holds" })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  linkEntityId?: string;
}

export function viewOfQuery(query: TreeQueryDto): TreeView {
  const { type, linkField, linkEntityId } = query;
  if (Boolean(linkField) !== Boolean(linkEntityId)) {
    throw new BadRequestException("Send linkField and linkEntityId together.");
  }
  return {
    type: type || null,
    link:
      linkField && linkEntityId
        ? { field: linkField, entityId: linkEntityId }
        : null,
  };
}
