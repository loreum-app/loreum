import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateProjectDto } from "../projects/dto/create-project.dto";
import { TemplatesService } from "./templates.service";
import { findTemplate, summarize, WORLD_TEMPLATES } from "./world-templates";

@ApiTags("Templates")
@Controller("templates")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class TemplatesController {
  constructor(private templates: TemplatesService) {}

  @Get()
  @ApiOperation({ summary: "List the world templates" })
  findAll() {
    return WORLD_TEMPLATES.map(summarize);
  }

  @Get(":key")
  @ApiOperation({
    summary:
      "Get a world template: its types, fields, tags, relationships, and calendar",
  })
  findOne(@Param("key") key: string) {
    return findTemplate(key);
  }

  @Post(":key/worlds")
  @ApiOperation({
    summary:
      "Create a world set up from a template. The setup is one history entry, and undoing it removes what the template added.",
  })
  createWorld(
    @User() user: AuthUser,
    @Param("key") key: string,
    @Body() dto: CreateProjectDto,
  ) {
    return this.templates.createWorld(
      user.id,
      key,
      dto,
      auditContextFromUser(user),
    );
  }
}
