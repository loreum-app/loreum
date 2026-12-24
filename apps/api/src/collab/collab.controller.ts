import {
  BadRequestException,
  Body,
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
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";
import {
  COLLAB_MODELS,
  type CollabModel,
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
import { type Room, roomName, textFieldsOf } from "./room";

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
}

/**
 * Tickets for joining rooms. Signed-in sessions only. Players are refused by
 * their role before the record is looked at, so the answer says nothing about
 * it or its secret sections.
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
    if (!(await this.gateway.accepts())) {
      throw new ServiceUnavailableException("Try again in a moment.");
    }
    const room: Room = { projectId: viewer.project.id, model, id, field };
    if (!(await this.access.recordExists(room))) {
      throw new NotFoundException("Record not found");
    }
    const ticket = this.tickets.issue({
      userId: user.id,
      sessionId: user.sessionId,
      projectId: room.projectId,
      room,
    });
    return {
      room: roomName(room),
      ticket,
      mode: this.access.modeOf(viewer),
    };
  }
}
