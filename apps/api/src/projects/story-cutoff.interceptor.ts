import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { from, mergeMap, type Observable } from "rxjs";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { loadStoryCutoff, showAsOf } from "./story-cutoff";

/**
 * Applies a public world's story cutoff to every response of the routes it
 * guards (see showAsOf): entities born after the cutoff are left out, and
 * every entity carries the name and address it goes by at the cutoff. The
 * route's own read leaves out the rest of what the cutoff hides. Routes
 * under /worlds/:slug only.
 */
@Injectable()
export class StoryCutoffInterceptor implements NestInterceptor {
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
            return showAsOf(
              await loadStoryCutoff(this.prisma, project.id),
              body,
            );
          })(),
        ),
      ),
    );
  }
}
