import { BadRequestException } from "@nestjs/common";
import type { AppConfig } from "../config/app.config";

/**
 * The `secret` flag to write. Marking a record secret is refused while
 * collaboration is off; `false` is accepted, so forms that always send the
 * flag keep working. A release
 * older than 0.13.0 serves the public wiki without reading the flag, so
 * records can be marked secret only once COLLABORATION_ENABLED is on, which
 * the deploy turns on after the previous color has drained (see
 * docs/DEPLOYMENT.md).
 */
export function secretFlag(
  config: AppConfig,
  value: boolean | undefined,
): boolean | undefined {
  if (value === true && !config.collaboration.enabled) {
    throw new BadRequestException(
      "Records can't be marked secret on this server yet.",
    );
  }
  return value;
}
