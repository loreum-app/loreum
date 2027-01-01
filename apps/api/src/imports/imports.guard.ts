import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from "@nestjs/common";
import { IMPORT_LIMITS } from "@loreum/types";
import type { Request } from "express";
import type { AuthUser } from "../auth/types/jwt.types";
import { AppConfig } from "../config/app.config";
import { ImportsService } from "./imports.service";

/**
 * Hides the import routes while secret records or secret sections are off:
 * what a file marks as secret could then only be saved open.
 */
@Injectable()
export class ImportsEnabledGuard implements CanActivate {
  constructor(private config: AppConfig) {}

  canActivate(): boolean {
    if (
      !this.config.collaboration.enabled ||
      !this.config.secretSections.enabled
    ) {
      throw new NotFoundException();
    }
    return true;
  }
}

/** Room for the multipart headers of the files and the other fields. */
const FORM_BYTES = 1024 * 1024;

/**
 * Refuses an upload by the size it states and by the person's unfinished
 * imports, before any of it is read. Multer can limit each file and not all of
 * them together. Node reads no more than the stated size.
 */
@Injectable()
export class ImportUploadGuard implements CanActivate {
  constructor(private imports: ImportsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user: AuthUser }>();
    const size = Number(request.headers["content-length"] ?? NaN);
    if (Number.isNaN(size)) {
      throw new HttpException(
        "Send the size of the upload with it.",
        HttpStatus.LENGTH_REQUIRED,
      );
    }
    if (size > IMPORT_LIMITS.bytes + FORM_BYTES) {
      throw new PayloadTooLargeException(
        "One import can be up to 50 MB. Split the files into smaller imports.",
      );
    }
    await this.imports.assertRoomForUpload(request.user.id);
    return true;
  }
}
