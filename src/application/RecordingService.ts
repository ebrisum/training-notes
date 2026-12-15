import type { IdGenerator } from "../contracts";
import type { RecordingSetup } from "../contracts/sessionStudio";
import { validateRecordingSetup } from "../domain/sessionSetup";
import type {
  RecordingClock,
  RecordingFinishOptions,
  RecordingLocationPort,
  RecordingMode,
  RecordingPort,
  RecordingSink,
  RecordingState,
  RecordingStore,
} from "../contracts/recording";
import {
  finishRecordingAt,
  parseRecordingState,
  pauseInterruptedRecording,
  pauseRecordingAt,
  withRecordingEvent,
  recordingActiveMs,
  reopenFinishedRecording,
  RECORDING_LIMITS,
} from "../domain/recording";

/** Persists lifecycle boundaries before native side effects; the store also serializes samples. */
export class RecordingService implements RecordingPort {
  private queue: Promise<unknown> = Promise.resolve();
  private completedId: string | undefined;
  private lastFinished: { readonly entryId: string; readonly state: RecordingState } | undefined;
  constructor(
    private readonly store: RecordingStore,
    private readonly clock: RecordingClock,
    private readonly ids: IdGenerator,
    private readonly location: RecordingLocationPort,
    private readonly sink: RecordingSink,
    private readonly discard?: (entryId: string, reopenedRecordingId: string) => Promise<void>,
  ) {}

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.queue.then(work);
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  get(): Promise<RecordingState | null> {
    return this.serialize(async () => {
      let state = await this.store.read();
      if (
        state?.mode === "outdoor" &&
        state.status === "recording" &&
        this.location.isRunning &&
        (await this.location.isRunning()) === false
      ) {
        const snapshot = state;
        state = await this.store.update((current) => {
          if (
            !current ||
            current.id !== snapshot.id ||
            current.segment !== snapshot.segment ||
            current.activeSince !== snapshot.activeSince ||
            current.status !== "recording"
          )
            return current;
          return pauseInterruptedRecording(current);
        });
      }
      return state ? parseRecordingState(state) : null;
    });
  }

  start(mode: RecordingMode, setup?: RecordingSetup): Promise<void> {
    const chosen = setup === undefined ? undefined : JSON.parse(JSON.stringify(setup)) as RecordingSetup;
    return this.serialize(async () => {
      if (mode !== "outdoor" && mode !== "indoor")
        throw new Error("Select an indoor or outdoor recording");
      if (await this.store.read())
        throw new Error("Finish the current recording before starting another");
      if (chosen !== undefined) validateRecordingSetup(chosen, mode);
      if (mode === "outdoor") await this.location.prepare?.();
      const now = this.clock.now();
      const state = parseRecordingState({
        id: this.ids.next(),
        mode,
        status: "recording",
        startedAt: now,
        timeZone: this.clock.timeZone?.() ?? "UTC",
        activeSince: now,
        activeMs: 0,
        segment: 0,
        points: [],
        laps: [],
        cutoff: null,
        ...(chosen ? { setup: chosen } : {}),
      });
      await this.store.update((current) => {
        if (current)
          throw new Error(
            "Finish the current recording before starting another",
          );
        return state;
      });
      this.completedId = undefined;
      if (mode === "outdoor") await this.startLocation(state.id);
    });
  }

  pause(): Promise<void> {
    return this.serialize(async () => {
      const now = this.clock.now();
      const state = await this.store.update((current) => {
        if (!current || current.status === "finishing")
          throw new Error("No active recording to pause");
        return pauseRecordingAt(current, now);
      });
      if (state?.mode === "outdoor") await this.location.stop();
    });
  }

  resume(): Promise<void> {
    return this.serialize(async () => {
      const previous = await this.store.read();
      if (!previous || previous.status === "finishing")
        throw new Error("No paused recording to resume");
      if (previous.points.length >= RECORDING_LIMITS.points)
        throw new Error(
          "Recording point limit reached; finish this session before starting another",
        );
      if (previous.mode === "outdoor" && previous.status === "paused")
        await this.location.prepare?.();
      const now = this.clock.now();
      const state = await this.store.update((current) => {
        if (
          !current ||
          current.id !== previous.id ||
          current.status === "finishing"
        )
          throw new Error("No paused recording to resume");
        if (current.points.length >= RECORDING_LIMITS.points)
          throw new Error(
            "Recording point limit reached; finish this session before starting another",
          );
        if (current.status === "recording") return current;
        if (
          now < current.startedAt + current.activeMs ||
          current.segment >= RECORDING_LIMITS.points
        )
          throw new Error(
            "Recording cannot resume with this clock or segment limit",
          );
        return parseRecordingState(withRecordingEvent({
          ...current,
          status: "recording",
          activeSince: now,
          segment: current.segment + 1,
        }, "resume", now));
      });
      if (state?.mode === "outdoor") await this.startLocation(state.id);
    });
  }

  lap(): Promise<void> {
    return this.serialize(async () => {
      const now = this.clock.now();
      await this.store.update((current) => {
        if (!current || current.status !== "recording")
          throw new Error("Lap requires an active recording");
        const lap = recordingActiveMs(current, now);
        if (current.laps.at(-1) === lap) return current;
        if (current.laps.length >= RECORDING_LIMITS.laps)
          throw new Error("Recording lap limit reached");
        return { ...current, laps: [...current.laps, lap] };
      });
    });
  }

  finish(options?: RecordingFinishOptions): Promise<string> {
    const reviewedOptions = options === undefined ? undefined : { ...options };
    return this.serialize(async () => {
      const now = this.clock.now();
      const state = await this.store.update((current) => {
        if (!current) {
          if (this.completedId) return null;
          throw new Error("No recording to finish");
        }
        if (current.status === "finishing") return current;
        return finishRecordingAt(current, now, reviewedOptions);
      });
      if (!state) return this.completedId!;
      if (state.mode === "outdoor") await this.location.stop();
      const id = await this.sink(parseRecordingState(state));
      await this.store.update((current) => {
        if (current?.id !== state.id || current.status !== "finishing")
          throw new Error("Recording changed while finishing");
        return null;
      });
      this.completedId = id;
      this.lastFinished = { entryId: id, state };
      return id;
    });
  }

  undoFinish(entryId: string): Promise<void> {
    return this.serialize(async () => {
      const finished = this.lastFinished;
      if (!this.discard || !finished || finished.entryId !== entryId)
        throw new Error("This session can no longer be undone. Remove it from the Journal instead.");
      if (await this.store.read()) throw new Error("Another recording is already open.");
      const reopened = reopenFinishedRecording(finished.state, this.ids.next());
      await this.store.update((current) => {
        if (current) throw new Error("Another recording is already open.");
        return reopened;
      });
      try {
        await this.discard(entryId, reopened.id);
      } catch (error) {
        await this.store.update((current) => current?.id === reopened.id ? null : current);
        throw error;
      }
      this.lastFinished = undefined;
      this.completedId = undefined;
    });
  }

  private async startLocation(id: string): Promise<void> {
    try {
      await this.location.start();
    } catch (error) {
      const now = this.clock.now();
      await this.store.update((current) =>
        current?.id === id && current.status === "recording"
          ? withRecordingEvent({
              ...current,
              status: "paused",
              activeMs:
                Number.isSafeInteger(now) && now >= current.activeSince!
                  ? recordingActiveMs(current, now)
                  : current.activeMs,
              activeSince: null,
            }, "pause", now)
          : current,
      );
      try {
        await this.location.stop();
      } catch {
        /* State is safely paused even if native cleanup must retry. */
      }
      throw error;
    }
  }
}
