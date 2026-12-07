import { IsString, IsOptional, ValidateNested } from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { EntityNameBoundDto } from "./entity-name.dto";

export class AddOrgMemberDto {
  @ApiProperty({ description: "Slug of the character entity to add" })
  @IsString()
  characterSlug!: string;

  @ApiPropertyOptional({
    description:
      'Role within the organization, stored as the membership\'s label as typed; "Member of" when empty',
  })
  @IsOptional()
  @IsString()
  role?: string;

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description: "Where the membership starts: an event or a date",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  start?: EntityNameBoundDto | null;

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description: "Where the membership ends: an event or a date",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  end?: EntityNameBoundDto | null;
}
