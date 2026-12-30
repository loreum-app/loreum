import { Global, Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { CallLimits } from "./call-limits";
import { ClientIdentity } from "./client-identity";
import { LiveCredentials } from "./live-credentials";
import { RedisThrottlerStorage } from "./redis-throttler-storage";
import { DEFAULT_THROTTLERS } from "./throttle-tiers";

const TOO_QUICKLY =
  "You're doing that too quickly. Wait a moment and try again.";

@Module({
  providers: [RedisThrottlerStorage],
  exports: [RedisThrottlerStorage],
})
class ThrottleStorageModule {}

@Global()
@Module({
  providers: [CallLimits, ClientIdentity, LiveCredentials],
  // The storage is exported for limits that count something other than
  // requests (PlayerRenames).
  exports: [CallLimits, ClientIdentity, LiveCredentials, ThrottleStorageModule],
  imports: [
    ThrottleStorageModule,
    ThrottlerModule.forRootAsync({
      imports: [ThrottleStorageModule],
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        throttlers: DEFAULT_THROTTLERS,
        storage,
        // The web app shows this to people as it is.
        errorMessage: TOO_QUICKLY,
      }),
    }),
  ],
})
export class ThrottleModule {}
