import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { catchError, from, mergeMap, throwError, type Observable } from "rxjs";
import { PrismaService } from "../prisma/prisma.service";
import { readerNotFound } from "./visibility";
import { VIEWER_KEY, type RequestWithViewer } from "./world-access.decorator";

/**
 * Passes every workspace response through its viewer's Visibility, so a
 * player, or an author viewing the world as one, gets only what they may
 * see from any route, including routes added later. Routes without a viewer
 * (public, MCP, account routes) are left alone; the public wiki has its own
 * interceptor with the public rules, and MCP tools redact their results.
 * Registered globally; it runs after the guards, so the viewer is known.
 *
 * The answer to a player's write passes the visibility of the world as the
 * write left it (Visibility.refreshed). The viewer's own was loaded before
 * the write and would redact the answer by what the write replaced.
 */
@Injectable()
export class VisibilityInterceptor implements NestInterceptor {
  constructor(private prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const request = context
      .switchToHttp()
      .getRequest<RequestWithViewer & { method: string }>();
    const viewer = request[VIEWER_KEY];
    if (!viewer) return next.handle();
    // A player gets one "not found" for hidden and missing records alike.
    const restricted = viewer.role === "PLAYER";
    const wrote = !["GET", "HEAD"].includes(request.method);
    const visibility = async () => {
      const loaded = await viewer.visibility();
      return wrote ? loaded.refreshed(this.prisma) : loaded;
    };
    return next.handle().pipe(
      mergeMap((body: unknown) =>
        from(visibility().then((reader) => reader.redact(body))),
      ),
      catchError((error: unknown) =>
        throwError(() => (restricted ? readerNotFound(error) : error)),
      ),
    );
  }
}
