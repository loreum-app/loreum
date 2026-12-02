import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotIn,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type {
  ProfileAvatarStyle,
  ProfileLink,
  UpdateMyProfileRequest,
} from "@loreum/types";
import {
  BIO_MAX,
  HTTP_URL,
  trimToNull,
  DISPLAY_NAME_MAX,
  HANDLE_MAX,
  HANDLE_MIN,
  HANDLE_PATTERN,
  LINK_LABEL_MAX,
  LINKS_MAX,
  normalizeHandle,
  RESERVED_HANDLES,
  URL_MAX,
} from "../profile-rules";

const AVATAR_STYLES = ["NONE", "INITIALS", "IMAGE"] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

export class ProfileLinkDto implements ProfileLink {
  @ApiProperty({ example: "Newsletter" })
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: "Add a label" })
  @MaxLength(LINK_LABEL_MAX)
  label!: string;

  @ApiProperty({ example: "https://example.com" })
  @Transform(trim)
  @IsString()
  @MaxLength(URL_MAX)
  @IsUrl(HTTP_URL, { message: "Use an http or https URL" })
  url!: string;
}

export class UpdateProfileDto implements UpdateMyProfileRequest {
  @ApiProperty({ example: "ada", nullable: true, type: String })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? normalizeHandle(value) || null : value,
  )
  @ValidateIf((dto: UpdateProfileDto) => dto.handle !== null)
  @IsString()
  @MinLength(HANDLE_MIN, {
    message: `Handles are ${HANDLE_MIN} to ${HANDLE_MAX} characters`,
  })
  @MaxLength(HANDLE_MAX, {
    message: `Handles are ${HANDLE_MIN} to ${HANDLE_MAX} characters`,
  })
  @Matches(HANDLE_PATTERN, {
    message:
      "Handles use letters, numbers, hyphens, and underscores, and start and end with a letter or number",
  })
  @IsNotIn(RESERVED_HANDLES, { message: "That handle is reserved" })
  handle!: string | null;

  @ApiProperty({ example: "Ada Lovelace", nullable: true, type: String })
  @Transform(trimToNull)
  @ValidateIf((dto: UpdateProfileDto) => dto.displayName !== null)
  @IsString()
  @MaxLength(DISPLAY_NAME_MAX)
  displayName!: string | null;

  @ApiProperty({ nullable: true, type: String })
  @Transform(trimToNull)
  @ValidateIf((dto: UpdateProfileDto) => dto.bio !== null)
  @IsString()
  @MaxLength(BIO_MAX)
  bio!: string | null;

  @ApiProperty({ type: [ProfileLinkDto] })
  @IsArray()
  @ArrayMaxSize(LINKS_MAX, { message: `At most ${LINKS_MAX} links` })
  @ValidateNested({ each: true })
  @Type(() => ProfileLinkDto)
  links!: ProfileLinkDto[];

  @ApiProperty({ enum: AVATAR_STYLES })
  @IsEnum(AVATAR_STYLES)
  avatarStyle!: ProfileAvatarStyle;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "An image uploaded with POST /me/images. Required for the IMAGE style and ignored otherwise.",
  })
  @ValidateIf(
    (dto: UpdateProfileDto) =>
      dto.avatarStyle === "IMAGE" || dto.avatarImageId != null,
  )
  @IsString({ message: "Upload an image to use it as your avatar" })
  @MaxLength(64)
  avatarImageId!: string | null;

  @ApiProperty()
  @IsBoolean()
  published!: boolean;
}
