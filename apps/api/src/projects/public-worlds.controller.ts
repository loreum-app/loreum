import { Controller, Get, Query } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import type { PublicWorldPage } from "@loreum/types";
import { ListPublicWorldsQueryDto } from "./dto/list-public-worlds.dto";
import { PublicWorldsService } from "./public-worlds.service";

@ApiTags("Public Wiki")
@Controller("worlds")
export class PublicWorldsController {
  constructor(private worlds: PublicWorldsService) {}

  @Get()
  @ApiOperation({
    summary: "List public worlds, searched, sorted, and a page at a time",
  })
  listPublicWorlds(
    @Query() query: ListPublicWorldsQueryDto,
  ): Promise<PublicWorldPage> {
    return this.worlds.list(query);
  }
}
