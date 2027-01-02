import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Readable } from "node:stream";
import { auditContextFromUser } from "../audit/audit.types";
import { User } from "../auth/decorators/user.decorator";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import type { AuthUser } from "../auth/types/jwt.types";
import { CollaborationEnabledGuard } from "../members/collaboration.guard";
import { attachment } from "../projects/export/file-names";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import {
  AddNoteToWorldDto,
  CreateMemberNoteDto,
  ListMemberNotesQueryDto,
  UpdateMemberNoteDto,
} from "./dto/member-note.dto";
import { NotesService } from "./notes.service";

/**
 * Members' notes: private, to the GM, party, and session notes. The routes
 * declare "member" because notes are not world records: NotesService checks
 * each note's audience and the viewer's abilities on every call. Adding a
 * note to the world edits the world, so it needs author access.
 */
@ApiTags("Notes")
@Controller("projects/:projectSlug/notes")
@UseGuards(CollaborationEnabledGuard, ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class NotesController {
  constructor(private notes: NotesService) {}

  @WorldAccess("member")
  @Get()
  @ApiOperation({ summary: "The notes the caller can read" })
  list(@Viewer() viewer: WorldViewer, @Query() query: ListMemberNotesQueryDto) {
    return this.notes.list(viewer, query);
  }

  @WorldAccess("member")
  @Get("export")
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({ summary: "Download the notes the caller wrote, as JSON" })
  export(@Viewer() viewer: WorldViewer): StreamableFile {
    return new StreamableFile(Readable.from(this.notes.exportOwn(viewer)), {
      type: "application/json; charset=utf-8",
      disposition: attachment(viewer.project.slug, "notes", "json"),
    });
  }

  @WorldAccess("member")
  @Get(":noteId")
  @ApiOperation({ summary: "One note" })
  get(@Viewer() viewer: WorldViewer, @Param("noteId") noteId: string) {
    return this.notes.get(viewer, noteId);
  }

  @WorldAccess("member")
  @Post()
  @ApiOperation({ summary: "Write a note" })
  create(@Viewer() viewer: WorldViewer, @Body() dto: CreateMemberNoteDto) {
    return this.notes.create(viewer, dto);
  }

  @WorldAccess("member")
  @Patch(":noteId")
  @ApiOperation({ summary: "Change a note" })
  update(
    @Viewer() viewer: WorldViewer,
    @Param("noteId") noteId: string,
    @Body() dto: UpdateMemberNoteDto,
  ) {
    return this.notes.update(viewer, noteId, dto);
  }

  @WorldAccess("member")
  @Delete(":noteId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a note" })
  remove(@Viewer() viewer: WorldViewer, @Param("noteId") noteId: string) {
    return this.notes.remove(viewer, noteId);
  }

  @WorldAccess("author")
  @Post(":noteId/add-to-world")
  @ApiOperation({
    summary:
      "Copy a session note into its event's description or a new lore article",
  })
  addToWorld(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("noteId") noteId: string,
    @Body() dto: AddNoteToWorldDto,
  ) {
    return this.notes.addToWorld(
      viewer,
      noteId,
      dto.to,
      auditContextFromUser(user),
    );
  }
}
