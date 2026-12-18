import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type {
  CommentAudience,
  CommentTargetModel,
  CreateCommentRequest,
  UpdateCommentRequest,
} from "@loreum/types";
import { RECORD_MODELS } from "../../world-access/readable-records";
import { RECENT_COMMENTS_MAX } from "../comments.service";

/** The longest comment, in characters: a few pages of text. */
export const COMMENT_MAX = 10_000;

/** Text with at least one character that isn't white space. */
const NOT_BLANK = /\S/;

export class CommentTargetQueryDto {
  @ApiProperty({ enum: RECORD_MODELS })
  @IsIn(RECORD_MODELS)
  targetModel!: CommentTargetModel;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  targetId!: string;
}

export class RecentCommentsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: RECENT_COMMENTS_MAX })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(RECENT_COMMENTS_MAX)
  limit?: number;
}

export class CreateCommentDto
  extends CommentTargetQueryDto
  implements CreateCommentRequest
{
  @ApiProperty({ description: "Markdown, with [[links]]." })
  @IsString()
  @Matches(NOT_BLANK, { message: "Write something in the comment." })
  @MaxLength(COMMENT_MAX)
  body!: string;

  @ApiPropertyOptional({
    enum: ["TABLE", "AUTHORS"],
    description:
      "TABLE: everyone who can read the record. AUTHORS: the GM only. A reply takes its comment's audience.",
  })
  @IsOptional()
  @IsIn(["TABLE", "AUTHORS"])
  audience?: CommentAudience;

  @ApiPropertyOptional({ description: "Replies: the comment answered." })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  parentId?: string;
}

export class UpdateCommentDto implements UpdateCommentRequest {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(NOT_BLANK, { message: "Write something in the comment." })
  @MaxLength(COMMENT_MAX)
  body?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  resolved?: boolean;
}
