import { Module } from "@nestjs/common";
import { SearchTurns } from "./search-turns";
import { SearchService } from "./search.service";

@Module({
  providers: [SearchService, SearchTurns],
  exports: [SearchService],
})
export class SearchModule {}
