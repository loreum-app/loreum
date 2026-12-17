import { Injectable, OnApplicationBootstrap, Type } from "@nestjs/common";
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from "@nestjs/common/constants";
import { DiscoveryService } from "@nestjs/core";
import { WORLD_ACCESS, type WorldRouteAccess } from "./world-access.decorator";
import { WorldAccessGuard } from "./world-access.guard";
import { isWorldAccessLevel } from "./world-viewer";

/** A path segment that names a world. */
const WORLD_PARAM = /:(projectSlug|slug)(?!\w)/;

function paths(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" ? [value] : [""];
}

function guardsOf(target: object): unknown[] {
  return (Reflect.getMetadata(GUARDS_METADATA, target) as unknown[]) ?? [];
}

/**
 * Lists every route whose world access isn't declared correctly. A route
 * names a world when its path has `:projectSlug` or `:slug`; it needs
 * @WorldAccess, and an access level needs WorldAccessGuard while "public"
 * and "mcp" must not have it.
 */
export function worldRouteProblems(controllers: Type[]): string[] {
  const problems: string[] = [];
  for (const controller of controllers) {
    const prefixes = paths(Reflect.getMetadata(PATH_METADATA, controller));
    const classAccess = Reflect.getMetadata(WORLD_ACCESS, controller) as
      WorldRouteAccess | undefined;
    const prototype = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const handler = prototype[name];
      if (name === "constructor" || typeof handler !== "function") continue;
      if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;

      const routePaths = prefixes.flatMap((prefix) =>
        paths(Reflect.getMetadata(PATH_METADATA, handler)).map((path) =>
          [prefix, path]
            .map((part) => part.replace(/^\/+|\/+$/g, ""))
            .filter(Boolean)
            .join("/"),
        ),
      );
      const isWorldRoute = routePaths.some((path) => WORLD_PARAM.test(path));
      const access =
        (Reflect.getMetadata(WORLD_ACCESS, handler) as
          WorldRouteAccess | undefined) ?? classAccess;
      const hasGuard = [...guardsOf(controller), ...guardsOf(handler)].includes(
        WorldAccessGuard,
      );
      const route = `${controller.name}.${name} (${routePaths.join(", ")})`;

      if (!isWorldRoute) {
        if (access)
          problems.push(`${route} declares world access but names no world`);
      } else if (!access) {
        problems.push(`${route} names a world but has no @WorldAccess`);
      } else if (isWorldAccessLevel(access) && !hasGuard) {
        problems.push(
          `${route} declares "${access}" but lacks WorldAccessGuard`,
        );
      } else if (!isWorldAccessLevel(access) && hasGuard) {
        problems.push(
          `${route} declares "${access}" but uses WorldAccessGuard`,
        );
      }
    }
  }
  return problems;
}

/**
 * Refuses to start the app while a world route's access is undeclared, so a
 * new route can't skip the viewer by being forgotten.
 */
@Injectable()
export class WorldRouteCheck implements OnApplicationBootstrap {
  constructor(private discovery: DiscoveryService) {}

  onApplicationBootstrap(): void {
    const controllers = this.discovery
      .getControllers()
      .map((wrapper) => wrapper.metatype)
      .filter((metatype): metatype is Type => typeof metatype === "function");
    const problems = worldRouteProblems(controllers);
    if (problems.length > 0) {
      throw new Error(
        `World routes with missing or wrong access declarations:\n- ${problems.join("\n- ")}`,
      );
    }
  }
}
