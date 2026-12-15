import { Injectable } from "@nestjs/common";

/**
 * The current time, as a provider, for code whose correctness depends on it
 * (such as the over-limit notice period). Tests replace `now` to move time.
 */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
