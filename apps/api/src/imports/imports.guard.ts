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
import { AppConfig } from "../config/app.config";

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
 * Refuses an upload by the size it states, before any of it is read. Multer
 * can limit each file and not all of them together, and it keeps them in
 * memory. Node reads no more than the stated size.
 */
@Injectable()
export class ImportSizeGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const size = Number(request.headers["content-length"] ?? NaN);
    if (Number.isNaN(size)) {
      throw new HttpException(
        "Send the size of the upload with it.",
        HttpStatus.LENGTH_REQUIRED,
      );
    }
    if (size > IMPORT_LIMITS.bytes + FORM_BYTES) {
      throw new PayloadTooLargeException(
        "The files can have 50 MB together. Import them in parts.",
      );
    }
    return true;
  }
}
