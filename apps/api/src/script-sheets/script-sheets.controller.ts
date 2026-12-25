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
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import {
  SCRIPT_SHEET_LIMITS,
  type ScriptSheetSaved,
  type ScriptSheetSummary,
  type TranslationReview,
} from "@loreum/types";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { User } from "../auth/decorators/user.decorator";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { AuthUser } from "../auth/types/jwt.types";
import { attachment } from "../projects/export/file-names";
import { QuestsEnabledGuard } from "../quests/quests-enabled.guard";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import {
  MarkScriptSheetDto,
  SaveTranslationsDto,
  ScriptSheetFileQueryDto,
  ScriptSheetQueryDto,
} from "./dto/script-sheet.dto";
import { languageCode } from "./languages";
import {
  SHEET_TEXTS_HEADER,
  SHEET_VERSION_HEADER,
} from "./sheet-version-header";
import type { ReadFor } from "./read-xlsx";
import { ScriptSheetsService } from "./script-sheets.service";

const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Multer's own limits stop reading at the cap, so an oversized upload is
// refused (413) without being held in memory.
const SheetUpload = () =>
  UseInterceptors(
    FileInterceptor("file", {
      limits: {
        fileSize: SCRIPT_SHEET_LIMITS.uploadBytes,
        files: 1,
        fields: 2,
        fieldSize: 1024,
        fieldNameSize: 100,
        parts: 3,
        headerPairs: 20,
      },
    }),
  );

function uploaded(file: { buffer: Buffer } | undefined): Buffer {
  if (!file) {
    throw new BadRequestException("Choose the .xlsx file of the filled sheet.");
  }
  return file.buffer;
}

/** Whose upload is read. The signal aborts when the request closes. */
function readFor(user: AuthUser, res: Response): ReadFor {
  const closed = new AbortController();
  res.once("close", () => closed.abort());
  if (res.destroyed) closed.abort();
  return { userId: user.id, signal: closed.signal };
}

/** Sheets hold the whole story, so only authors read them. */
@ApiTags("Voice scripts and translations")
@Controller("projects/:projectSlug/script-sheets")
@UseGuards(QuestsEnabledGuard, ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ScriptSheetsController {
  constructor(private sheets: ScriptSheetsService) {}

  @WorldAccess("author")
  @Get()
  @Throttle(THROTTLE_TIERS.scriptSheets)
  @ApiOperation({
    summary:
      "What a voice script or translation sheet would hold, and how many texts changed since they were last recorded or sent",
  })
  summary(
    @Viewer() viewer: WorldViewer,
    @Query() query: ScriptSheetQueryDto,
  ): Promise<ScriptSheetSummary> {
    return this.sheets.summary(viewer.project.id, query);
  }

  @WorldAccess("author")
  @Get("file")
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary: "Download a voice script or translation sheet as an .xlsx file",
  })
  async file(
    @Viewer() viewer: WorldViewer,
    @Query() query: ScriptSheetFileQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { rows, secrets, ...options } = query;
    const { id, slug } = viewer.project;
    const { file, version, textsVersion } = await this.sheets.sheet(id, {
      ...options,
      changesOnly: rows === "changes",
      secrets: secrets !== "omit",
    });
    const suffix = query.language
      ? `translation-${query.language}`
      : "voice-script";
    res.setHeader("Content-Type", XLSX);
    res.setHeader("Content-Disposition", attachment(slug, suffix, "xlsx"));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader(SHEET_VERSION_HEADER, version);
    res.setHeader(SHEET_TEXTS_HEADER, textsVersion);
    res.end(file);
  }

  @WorldAccess("author")
  @Post("marks")
  @HttpCode(HttpStatus.OK)
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary:
      "Mark texts as recorded, or as sent to translators, so later sheets show what changed since",
  })
  async mark(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: MarkScriptSheetDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ScriptSheetSaved> {
    return this.saved(
      res,
      this.sheets.mark(viewer.project.id, dto, auditContextFromUser(user)),
    );
  }

  @WorldAccess("author")
  @Post("translations/review")
  @HttpCode(HttpStatus.OK)
  @Throttle(THROTTLE_TIERS.export)
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: { file: { type: "string", format: "binary" } },
    },
  })
  @ApiOperation({
    summary:
      "What saving a filled translation sheet would do; changes nothing (at most 10 MB)",
  })
  @SheetUpload()
  review(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TranslationReview> {
    return this.sheets.review(
      viewer.project.id,
      uploaded(file),
      readFor(user, res),
    );
  }

  @WorldAccess("author")
  @Post("translations")
  @HttpCode(HttpStatus.OK)
  @Throttle(THROTTLE_TIERS.export)
  @ApiConsumes("multipart/form-data")
  @ApiOperation({
    summary: "Save the translations of a filled sheet, as its review showed",
  })
  @SheetUpload()
  async saveTranslations(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Body() dto: SaveTranslationsDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ScriptSheetSaved> {
    return this.saved(
      res,
      this.sheets.saveTranslations(
        viewer.project.id,
        uploaded(file),
        { version: dto.version, mismatched: dto.mismatched === "include" },
        readFor(user, res),
        auditContextFromUser(user),
      ),
    );
  }

  @WorldAccess("author")
  @Delete("recorded")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Forget what was marked as recorded" })
  async forgetRecorded(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.saved(
      res,
      this.sheets.forget(viewer.project.id, "", auditContextFromUser(user)),
    );
  }

  @WorldAccess("author")
  @Delete("languages/:language")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a language with all its translations" })
  async forgetLanguage(
    @Param("language") value: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const language = languageCode(value);
    if (!language) {
      throw new BadRequestException(
        "language must be a language code such as fr or pt-BR",
      );
    }
    await this.saved(
      res,
      this.sheets.forget(
        viewer.project.id,
        language,
        auditContextFromUser(user),
      ),
    );
  }

  private async saved(
    res: Response,
    change: Promise<ScriptSheetSaved & { historyEntryId: string | null }>,
  ): Promise<ScriptSheetSaved> {
    const { saved, historyEntryId } = await change;
    setHistoryEntryHeader(res, historyEntryId);
    return { saved };
  }
}
