import { ArrayMaxSize, ArrayMinSize, IsArray, IsString } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type {
  ReorderChaptersRequest,
  ReorderPlotPointsRequest,
  ReorderScenesRequest,
} from "@loreum/types";

// Far above any real work's chapter or scene count; bounds the request.
const MAX_ITEMS = 5000;

export class ReorderChaptersDto implements ReorderChaptersRequest {
  @ApiProperty({
    type: [String],
    description: "Every chapter of the work, in the new order",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @IsString({ each: true })
  chapterIds!: string[];
}

export class ReorderScenesDto implements ReorderScenesRequest {
  @ApiProperty({
    type: [String],
    description:
      "Every scene of the chapter in the new order. Scenes from other chapters of the same work move into this chapter.",
  })
  @IsArray()
  @ArrayMaxSize(MAX_ITEMS)
  @IsString({ each: true })
  sceneIds!: string[];
}

export class ReorderPlotPointsDto implements ReorderPlotPointsRequest {
  @ApiProperty({
    type: [String],
    description: "Every plot point of the plotline, in the new order",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @IsString({ each: true })
  plotPointIds!: string[];
}
