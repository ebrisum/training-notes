import type { RecordingState } from '../../contracts/recording';
import type { SessionMapRoute } from '../../domain/sessionMap';
import { recordingToSessionMap } from '../../domain/sessionStudio';

/** Recording GPS samples are append-only. Rehydration/clock ticks do not alter their geometry. */
export class RecordingMapCache {
  private key = '';
  private route: SessionMapRoute = { points: [], distanceMeters: null, elapsedSeconds: 0 };
  constructor(private readonly project: typeof recordingToSessionMap = recordingToSessionMap) {}
  read(state: Pick<RecordingState, 'id' | 'points'> | null): SessionMapRoute {
    const last = state?.points.at(-1);
    const key = state ? `${state.id}:${state.points.length}:${last?.timestamp ?? ''}:${last?.segment ?? ''}` : '';
    if (key !== this.key) {
      this.route = this.project({ points: state?.points ?? [] });
      this.key = key;
    }
    return this.route;
  }
}
