import { CanActivate, Injectable, NotFoundException } from "@nestjs/common";
import { AppConfig } from "../config/app.config";

/**
 * Hides the quest and conversation routes while QUESTS_ENABLED is off: they
 * answer 404 as if they did not exist. Listed before the authentication
 * guards.
 */
@Injectable()
export class QuestsEnabledGuard implements CanActivate {
  constructor(private config: AppConfig) {}

  canActivate(): boolean {
    if (!this.config.quests.enabled) {
      throw new NotFoundException();
    }
    return true;
  }
}
