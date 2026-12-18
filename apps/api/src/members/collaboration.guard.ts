import { CanActivate, Injectable, NotFoundException } from "@nestjs/common";
import { AppConfig } from "../config/app.config";

/**
 * Hides the members routes while COLLABORATION_ENABLED is off: they answer
 * 404 as if they did not exist. Listed before the authentication guards.
 */
@Injectable()
export class CollaborationEnabledGuard implements CanActivate {
  constructor(private config: AppConfig) {}

  canActivate(): boolean {
    if (!this.config.collaboration.enabled) {
      throw new NotFoundException();
    }
    return true;
  }
}
