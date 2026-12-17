import {
  authenticated,
  date,
  entity,
  set,
  text,
} from '@microsoft/rayfin-core';

/** Liveness of the runner notebook, so the app can tell whether work is picked up in seconds. */
@entity()
@authenticated(['read'])
export class RunnerHeartbeat {
  @text({ max: 60, unique: true }) runnerKey!: string;
  @set('idle', 'busy', 'stopped') state!: 'idle' | 'busy' | 'stopped';
  @date() lastSeenAt!: Date;
  @date({ optional: true }) startedAt?: Date;
  @date({ optional: true }) awakeUntil?: Date;
  @text({ optional: true, max: 64 }) currentRequestId?: string;
  @text({ optional: true, max: 1000 }) message?: string;
}
