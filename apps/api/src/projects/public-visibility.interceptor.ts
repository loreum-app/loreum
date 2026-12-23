import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { catchError, from, mergeMap, throwError, type Observable } from "rxjs";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { readerNotFound, Visibility } from "../world-access/visibility";

/**
 * Passes every response of the routes it guards through the public reader's
 * Visibility (see visibility.ts), the same rules players read under: secret
 * records, names, status changes, and `secrets` are left out, along with
 * what the story cutoff hides, and every entity carries the name and
 * address it goes by at the cutoff. The route's own read uses explicit
 * allow-list selects as well. Routes under /worlds/:slug only.
 */
@Injectable()
export class PublicVisibilityInterceptor implements NestInterceptor {
  constructor(private prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const slug = request.params?.slug;
    return next.handle().pipe(
      mergeMap((body: unknown) =>
        from(
          (async () => {
            if (typeof slug !== "string") return body;
            const project = await this.prisma.project.findUnique({
              where: { slug },
              select: { id: true },
            });
            if (!project) return body;
            const visibility = await Visibility.load(this.prisma, project.id, {
              audience: "public",
            });
            return visibility.redact(body);
          })(),
        ),
      ),
      // One "not found" for hidden and missing records alike.
      catchError((error: unknown) => throwError(() => readerNotFound(error))),
    );
  }
}
