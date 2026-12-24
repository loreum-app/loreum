import { CanActivate, Injectable, NotFoundException } from "@nestjs/common";
import { AppConfig } from "../config/app.config";

/**
 * Hides the co-editing routes while CO_EDITING_ENABLED is off: they answer
 * 404 as if they did not exist. Listed before the authentication guards.
 */
@Injectable()
export class CoEditingEnabledGuard implements CanActivate {
  constructor(private readonly config: AppConfig) {}

  canActivate(): boolean {
    if (!this.config.coEditing.enabled) throw new NotFoundException();
    return true;
  }
}
