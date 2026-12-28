import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Header,
  NotFoundException,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import {
  ApiCookieAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from "@nestjs/swagger";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import {
  COLLAB_MODELS,
  COLLAB_PAGES,
  COLLAB_SCHEMA_VERSION,
  type CollabModel,
  type CollabPageKind,
  type CollabPageTicketRequest,
  type CollabTextRefusal,
  type CollabTicket,
  type CollabTicketRequest,
} from "@loreum/types";
import { User } from "../auth/decorators/user.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import type { AuthUser } from "../auth/types/jwt.types";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { CoEditingEnabledGuard } from "./co-editing.guard";
import { CollabAccess } from "./collab-access";
import { CollabGateway } from "./collab-gateway";
import { CollabTickets } from "./collab-tickets.service";
import { PageViews } from "./page-views";
import {
  type AuthorsRoom,
  isTextRoom,
  type Page,
  type PageRoom,
  roomName,
  textFieldsOf,
  type TextRoom,
} from "./room";
import {
  RoomDocuments,
  RoomGone,
  TextBusy,
  TextFromLaterRelease,
  TextTooComplex,
} from "./room-documents";

export class CollabTicketDto implements CollabTicketRequest {
  @ApiProperty({ enum: COLLAB_MODELS })
  @IsIn(COLLAB_MODELS)
  model!: CollabModel;

  @ApiProperty()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  id!: string;

  @ApiPropertyOptional({ description: "The text to edit together." })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  field?: string;

  @ApiPropertyOptional({
    description: `The version of the shared content that the page knows, now ${COLLAB_SCHEMA_VERSION}. Required with "field".`,
  })
  @IsOptional()
  @IsInt()
  schemaVersion?: number;
}

/** The pages that show the whole world's records of a kind, and need no id. */
const WORLD_PAGES: readonly CollabPageKind[] = [
  "Timeline",
  "Relationships",
  "Storyboard",
];

class CollabPageDto {
  @ApiProperty({ enum: COLLAB_PAGES })
  @IsIn(COLLAB_PAGES)
  kind!: CollabPageKind;

  @ApiPropertyOptional({
    description: "The record's id, for a page of one record.",
  })
  @ValidateIf(({ kind }: CollabPageDto) => !WORLD_PAGES.includes(kind))
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  id?: string;
}

export class CollabPageTicketDto implements CollabPageTicketRequest {
  @ApiPropertyOptional({
    description: "The page that is open. Required for a player.",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CollabPageDto)
  page?: CollabPageDto;
}

/**
 * Tickets for joining rooms. Signed-in sessions only. Players are refused the
 * rooms of texts and records by their role before the record is looked at, so
 * the answer says nothing about it or its secret sections.
 */
@ApiTags("Co-editing")
@Controller("projects/:projectSlug/collab")
@UseGuards(CoEditingEnabledGuard, JwtAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class CollabController {
  constructor(
    private readonly access: CollabAccess,
    private readonly tickets: CollabTickets,
    private readonly gateway: CollabGateway,
    private readonly documents: RoomDocuments,
    private readonly views: PageViews,
  ) {}

  @WorldAccess("read-all")
  @Post("tickets")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Get a ticket to join a text or a record on the co-editing socket",
  })
  async issue(
    @Viewer() viewer: WorldViewer,
    @User() user: AuthUser,
    @Body() dto: CollabTicketDto,
  ): Promise<CollabTicket> {
    const { model, id, field = null } = dto;
    if (field !== null && !textFieldsOf(model).includes(field)) {
      throw new BadRequestException(`${model} has no shared text "${field}"`);
    }
    if (field !== null) assertSameSchema(dto.schemaVersion);
    await this.assertAccepting();
    const room: AuthorsRoom = {
      projectId: viewer.project.id,
      model,
      id,
      field,
    };
    if (!(await this.access.recordExists(room))) {
      throw new NotFoundException("Record not found");
    }
    const epoch = isTextRoom(room) ? await this.openText(room, user.id) : null;
    const ticket = this.tickets.issue({
      userId: user.id,
      sessionId: user.sessionId,
      projectId: room.projectId,
      room,
      epoch,
    });
    return {
      room: roomName(room),
      ticket,
      userId: user.id,
      mode: this.access.modeOf(viewer),
      epoch,
    };
  }

  @WorldAccess("read")
  @Post("page-tickets")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Get a ticket for being told when an open page should load again",
  })
  async issueForPage(
    @Viewer() viewer: WorldViewer,
    @User() user: AuthUser,
    @Body() dto: CollabPageTicketDto,
  ): Promise<CollabTicket> {
    const page: Page | null = dto.page
      ? {
          kind: dto.page.kind,
          id: WORLD_PAGES.includes(dto.page.kind) ? null : dto.page.id!,
        }
      : null;
    if (viewer.role === "PLAYER") {
      if (!page) throw new BadRequestException("Send the page that is open.");
      // The same answer for a hidden record and one that doesn't exist.
      if ((await this.views.digestFor(viewer, page)) === null) {
        throw new NotFoundException("Not found");
      }
    }
    await this.assertAccepting();
    const room: PageRoom = {
      projectId: viewer.project.id,
      readerId: user.id,
      page,
    };
    const ticket = this.tickets.issue({
      userId: user.id,
      sessionId: user.sessionId,
      projectId: room.projectId,
      room,
      epoch: null,
    });
    return {
      room: roomName(room),
      ticket,
      userId: user.id,
      mode: this.access.modeOf(viewer),
      epoch: null,
    };
  }

  private async assertAccepting(): Promise<void> {
    if (await this.gateway.accepts()) return;
    throw new ServiceUnavailableException("Try again in a moment.");
  }

  private async openText(room: TextRoom, userId: string): Promise<string> {
    try {
      return await this.documents.open(room, userId);
    } catch (error) {
      if (error instanceof RoomGone) {
        throw new NotFoundException("Record not found");
      }
      if (error instanceof TextTooComplex) {
        throw textRefused(
          "too_complex",
          "This text is too complex to edit together.",
        );
      }
      if (error instanceof TextFromLaterRelease || error instanceof TextBusy) {
        throw new ServiceUnavailableException("Try again in a moment.");
      }
      throw error;
    }
  }
}

function assertSameSchema(version: number | undefined): void {
  if (version === undefined) {
    throw new BadRequestException("Send schemaVersion with field.");
  }
  if (version !== COLLAB_SCHEMA_VERSION) {
    throw textRefused(
      "schema_changed",
      "Loreum was updated. Reload the page to go on writing.",
    );
  }
}

function textRefused(
  error: CollabTextRefusal,
  message: string,
): ConflictException {
  return new ConflictException({ statusCode: 409, error, message });
}
