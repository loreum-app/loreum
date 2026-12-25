import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import type { Request } from "express";
import { finalize, type Observable } from "rxjs";

/** Where uploads are written until they are in the image storage. */
export const UPLOAD_FOLDER = join(tmpdir(), "loreum-imports");

/** Longer than a request takes. */
const OLD_MS = 60 * 60_000;

/** Deletes a request's uploads from this server, whatever came of it. */
@Injectable()
export class DeleteUploads implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { files?: { path: string }[] }>();
    return next.handle().pipe(
      finalize(() => {
        // What can't be deleted now is deleted by deleteOldUploads.
        for (const { path } of request.files ?? []) {
          rm(path, { force: true }).catch(() => {});
        }
      }),
    );
  }
}

/** Deletes uploads that the API left behind when it was stopped. */
export async function deleteOldUploads(now: Date): Promise<void> {
  // The folder is made with the first upload.
  const names = await readdir(UPLOAD_FOLDER).catch(() => []);
  for (const name of names) {
    const path = join(UPLOAD_FOLDER, name);
    const file = await stat(path).catch(() => null);
    if (file?.isFile() && now.getTime() - file.mtimeMs > OLD_MS) {
      await rm(path, { force: true });
    }
  }
}
