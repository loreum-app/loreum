import { CanActivate, Injectable, NotFoundException } from "@nestjs/common";
import { AppConfig } from "../config/app.config";

/** Hides the routes until every running release waits for a restore. */
@Injectable()
export class WorldRestoreEnabledGuard implements CanActivate {
  constructor(private config: AppConfig) {}

  canActivate(): boolean {
    if (!this.config.worldRestore.enabled) throw new NotFoundException();
    return true;
  }
}
