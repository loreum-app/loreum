import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { IMPORT_LIMITS } from "@loreum/types";
import { User } from "../auth/decorators/user.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import type { AuthUser } from "../auth/types/jwt.types";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { attachment } from "../projects/export/file-names";
import { XLSX } from "../script-sheets/xlsx";
import { CreateImportDto, ImportTemplateQueryDto } from "./dto";
import { ImportsEnabledGuard, ImportUploadGuard } from "./imports.guard";
import { ImportsService, type Upload } from "./imports.service";
import { parseChoices } from "./parse-choices";
import { DeleteUploads, UPLOAD_FOLDER } from "./upload-folder";

/**
 * Bringing files into a world. Signed-in sessions only. An import belongs to
 * the person who uploaded it, so its path names no world; the service checks
 * that they may write in the one it goes to.
 */
@ApiTags("Imports")
@Controller("me/imports")
@UseGuards(ImportsEnabledGuard, JwtAuthGuard)
@ApiCookieAuth("auth_token")
export class ImportsController {
  constructor(private imports: ImportsService) {}

  @Post()
  @Throttle(THROTTLE_TIERS.importUpload)
  @UseGuards(ImportUploadGuard)
  @UseInterceptors(
    DeleteUploads,
    FilesInterceptor("files", IMPORT_LIMITS.files, {
      dest: UPLOAD_FOLDER,
      // File names are UTF-8, which Multer doesn't assume.
      defParamCharset: "utf8",
      limits: {
        fileSize: IMPORT_LIMITS.bytes,
        files: IMPORT_LIMITS.files,
        fields: 5,
        fieldSize: 1_000,
      },
    }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        files: { type: "array", items: { type: "string", format: "binary" } },
        projectSlug: { type: "string" },
        worldName: { type: "string" },
      },
    },
  })
  @ApiOperation({
    summary:
      "Upload spreadsheets, Markdown notes, or a World Anvil export (at most 50 MB) to review and save into a world",
  })
  create(
    @User() user: AuthUser,
    @UploadedFiles() files: Upload[] = [],
    @Body() { projectSlug, worldName }: CreateImportDto,
  ) {
    const name = worldName?.trim();
    if (!projectSlug === !name) {
      throw new BadRequestException(
        "Name either the world to import into or a new one.",
      );
    }
    return this.imports.create(
      user.id,
      files,
      projectSlug ? { projectSlug } : { worldName: name! },
    );
  }

  @Get()
  @ApiOperation({ summary: "Your imports, newest first" })
  list(@User() user: AuthUser) {
    return this.imports.list(user.id);
  }

  @Get("template")
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary: "Download a blank spreadsheet to fill in and import, as .xlsx",
  })
  async template(
    @User() user: AuthUser,
    @Query() { projectSlug }: ImportTemplateQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.imports.template(user.id, projectSlug);
    res.setHeader("Content-Type", XLSX);
    // Without the world's name: one with a word such as "secret" in it would
    // hide every record once the file is imported.
    res.setHeader(
      "Content-Disposition",
      attachment("loreum-import", null, "xlsx"),
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.end(file);
  }

  @Get(":importId")
  @ApiOperation({ summary: "An import with its review or its result" })
  get(@User() user: AuthUser, @Param("importId") id: string) {
    return this.imports.get(user.id, id);
  }

  @Get(":importId/records/:key")
  @ApiOperation({ summary: "What one record will hold" })
  preview(
    @User() user: AuthUser,
    @Param("importId") id: string,
    @Param("key") key: string,
  ) {
    return this.imports.preview(user.id, id, key);
  }

  @Put(":importId/choices")
  @ApiOperation({
    summary: "Replace your choices: kinds, columns, clashes, names, secrets",
  })
  choose(
    @User() user: AuthUser,
    @Param("importId") id: string,
    @Body() choices: Record<string, unknown>,
  ) {
    return this.imports.choose(user.id, id, parseChoices(choices));
  }

  @Post(":importId/save")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Save the reviewed records into the world" })
  save(@User() user: AuthUser, @Param("importId") id: string) {
    return this.imports.save(user.id, id);
  }

  @Post(":importId/undo")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Take a saved import back out of the world" })
  undo(@User() user: AuthUser, @Param("importId") id: string) {
    return this.imports.undo(user.id, id);
  }

  @Delete(":importId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Cancel an import and delete its files" })
  async remove(@User() user: AuthUser, @Param("importId") id: string) {
    await this.imports.remove(user.id, id);
  }
}
