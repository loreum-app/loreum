import { Global, Module } from "@nestjs/common";
import { WikiRevalidationService } from "./wiki-revalidation.service";

@Global()
@Module({
  providers: [WikiRevalidationService],
  exports: [WikiRevalidationService],
})
export class WikiRevalidationModule {}
