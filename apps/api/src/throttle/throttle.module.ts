import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { RedisThrottlerStorage } from "./redis-throttler-storage";
import { DEFAULT_THROTTLERS } from "./throttle-tiers";

@Module({
  providers: [RedisThrottlerStorage],
  exports: [RedisThrottlerStorage],
})
class ThrottleStorageModule {}

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      imports: [ThrottleStorageModule],
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        throttlers: DEFAULT_THROTTLERS,
        storage,
      }),
    }),
  ],
})
export class ThrottleModule {}
