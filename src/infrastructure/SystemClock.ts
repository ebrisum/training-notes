import type { Clock } from "../contracts";
export class SystemClock implements Clock {
  now(): string {
    return new Date().toISOString();
  }
}
