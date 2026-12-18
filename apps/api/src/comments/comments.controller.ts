import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { CollaborationEnabledGuard } from "../members/collaboration.guard";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { CommentsService } from "./comments.service";
import {
  CommentTargetQueryDto,
  CreateCommentDto,
  RecentCommentsQueryDto,
  UpdateCommentDto,
} from "./dto/comment.dto";

/**
 * Comments on records and wiki pages. The routes declare "member" because
 * comments are not world records: CommentsService checks the viewer's
 * audience, abilities, and whether they can read the commented record
 * (readableRecords) on every call.
 */
@ApiTags("Comments")
@Controller("projects/:projectSlug/comments")
@UseGuards(CollaborationEnabledGuard, ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class CommentsController {
  constructor(private comments: CommentsService) {}

  @WorldAccess("member")
  @Get()
  @ApiOperation({ summary: "The comments on a record, as threads" })
  threads(
    @Viewer() viewer: WorldViewer,
    @Query() query: CommentTargetQueryDto,
  ) {
    return this.comments.threads(viewer, {
      model: query.targetModel,
      id: query.targetId,
    });
  }

  @WorldAccess("member")
  @Get("recent")
  @ApiOperation({ summary: "The newest comments the caller can read" })
  recent(
    @Viewer() viewer: WorldViewer,
    @Query() query: RecentCommentsQueryDto,
  ) {
    return this.comments.recent(viewer, query.limit);
  }

  @WorldAccess("member")
  @Post()
  @ApiOperation({ summary: "Comment on a record, or reply to a comment" })
  create(@Viewer() viewer: WorldViewer, @Body() dto: CreateCommentDto) {
    return this.comments.create(viewer, dto);
  }

  @WorldAccess("member")
  @Patch(":commentId")
  @ApiOperation({ summary: "Edit your comment, or resolve a comment" })
  update(
    @Viewer() viewer: WorldViewer,
    @Param("commentId") commentId: string,
    @Body() dto: UpdateCommentDto,
  ) {
    return this.comments.update(viewer, commentId, dto);
  }

  @WorldAccess("member")
  @Delete(":commentId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete your comment; admins can delete any comment",
  })
  remove(@Viewer() viewer: WorldViewer, @Param("commentId") commentId: string) {
    return this.comments.remove(viewer, commentId);
  }
}
