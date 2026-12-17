import { describe, expect, it } from "vitest";
import { Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { WorldAccess } from "./world-access.decorator";
import { WorldAccessGuard } from "./world-access.guard";
import { worldRouteProblems } from "./world-route-check";

describe("worldRouteProblems", () => {
  it("accepts declared world routes, public world routes, and routes with no world", () => {
    @Controller("projects/:projectSlug/things")
    @UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
    class ThingsController {
      @WorldAccess("read")
      @Get()
      list() {}

      @WorldAccess("author")
      @Post()
      create() {}
    }

    @Controller("worlds/:slug/things")
    @WorldAccess("public")
    class PublicThingsController {
      @Get()
      list() {}
    }

    @Controller("templates")
    class TemplatesController {
      @Get()
      list() {}
    }

    expect(
      worldRouteProblems([
        ThingsController,
        PublicThingsController,
        TemplatesController,
      ]),
    ).toEqual([]);
  });

  it("reports a world route without @WorldAccess", () => {
    @Controller("projects/:projectSlug/things")
    @UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
    class ThingsController {
      @Get(":id")
      findOne() {}
    }

    expect(worldRouteProblems([ThingsController])).toEqual([
      "ThingsController.findOne (projects/:projectSlug/things/:id) names a world but has no @WorldAccess",
    ]);
  });

  it("reports an access level on a route that doesn't use WorldAccessGuard", () => {
    @Controller("projects")
    @UseGuards(ApiKeyAuthGuard)
    class ProjectsController {
      @WorldAccess("owner")
      @Post(":slug/archive")
      archive() {}
    }

    expect(worldRouteProblems([ProjectsController])).toEqual([
      'ProjectsController.archive (projects/:slug/archive) declares "owner" but lacks WorldAccessGuard',
    ]);
  });

  it("reports a public route that resolves a viewer, and a declaration with no world", () => {
    @Controller("worlds/:slug")
    @UseGuards(WorldAccessGuard)
    class WikiController {
      @WorldAccess("public")
      @Get()
      home() {}
    }

    @Controller("templates")
    class TemplatesController {
      @WorldAccess("read")
      @Get()
      list() {}
    }

    expect(worldRouteProblems([WikiController, TemplatesController])).toEqual([
      'WikiController.home (worlds/:slug) declares "public" but uses WorldAccessGuard',
      "TemplatesController.list (templates) declares world access but names no world",
    ]);
  });
});
