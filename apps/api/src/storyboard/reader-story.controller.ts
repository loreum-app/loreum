import { Controller, Get, Param, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { ReaderStoryService } from "./reader-story.service";

/**
 * The storyboard's pages for a world's players and readers. While the world
 * doesn't let them open it, every address here is not found.
 */
@ApiTags("Storyboard")
@Controller("projects/:projectSlug/storyboard/reader")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ReaderStoryController {
  constructor(private readonly story: ReaderStoryService) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({
    summary: "The storyboard as players and readers see it",
  })
  async overview(@Viewer() viewer: WorldViewer) {
    return this.story.overview(viewer.project.id, await viewer.visibility());
  }

  @WorldAccess("read")
  @Get("plotlines/:slug")
  @ApiOperation({ summary: "A plotline as players and readers see it" })
  async plotline(@Viewer() viewer: WorldViewer, @Param("slug") slug: string) {
    return this.story.plotline(
      viewer.project.id,
      { slug },
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get("works/:slug")
  @ApiOperation({
    summary:
      "A work as players and readers see it, with scene text only when the work publishes its manuscript",
  })
  async work(@Viewer() viewer: WorldViewer, @Param("slug") slug: string) {
    return this.story.work(
      viewer.project.id,
      { slug },
      await viewer.visibility(),
    );
  }
}
