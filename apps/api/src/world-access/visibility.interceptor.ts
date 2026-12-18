import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { from, mergeMap, type Observable } from "rxjs";
import { VIEWER_KEY, type RequestWithViewer } from "./world-access.decorator";

/**
 * Passes every workspace response through its viewer's Visibility, so a
 * player, or an author viewing the world as one, gets only what they may
 * see from any route, including routes added later. Routes without a viewer
 * (public, MCP, account routes) are left alone; the public wiki has its own
 * interceptor with the public rules, and MCP tools redact their results.
 * Registered globally; it runs after the guards, so the viewer is known.
 */
@Injectable()
export class VisibilityInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const request = context.switchToHttp().getRequest<RequestWithViewer>();
    const viewer = request[VIEWER_KEY];
    if (!viewer) return next.handle();
    return next
      .handle()
      .pipe(
        mergeMap((body: unknown) =>
          from(
            viewer.visibility().then((visibility) => visibility.redact(body)),
          ),
        ),
      );
  }
}
