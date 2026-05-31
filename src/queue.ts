import type { QueueState, TrackRequest } from "./types.js";

export class TrackQueue {
  private nowPlaying: TrackRequest | null = null;
  private queue: TrackRequest[] = [];
  private timer: NodeJS.Timeout | null = null;
  private isPaused = false;
  private volume = 100;
  private remainingSec = 0;
  private playedSec = 0;

  constructor(private readonly onStateChange: (state: QueueState) => void) {}

  enqueue(track: TrackRequest): QueueState {
    this.queue.push(track);
    if (!this.nowPlaying) {
      this.startNext();
    } else {
      this.emit();
    }
    return this.getState();
  }

  skipCurrent(): QueueState {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.startNext();
    return this.getState();
  }

  pauseCurrent(): QueueState {
    if (!this.nowPlaying || this.isPaused) {
      return this.getState();
    }

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const startedAt = this.nowPlaying.startedAt ?? Date.now();
    const elapsedSec = (Date.now() - startedAt) / 1000;
    this.playedSec = Math.min(this.nowPlaying.durationSec, this.playedSec + elapsedSec);
    this.remainingSec = Math.max(0, this.nowPlaying.durationSec - this.playedSec);
    this.nowPlaying.startedAt = Date.now() - this.playedSec * 1000;
    this.isPaused = true;
    this.emit();
    return this.getState();
  }

  resumeCurrent(): QueueState {
    if (!this.nowPlaying || !this.isPaused) {
      return this.getState();
    }

    this.isPaused = false;
    this.nowPlaying.startedAt = Date.now() - this.playedSec * 1000;
    this.scheduleCurrentTimeout(this.remainingSec);
    this.emit();
    return this.getState();
  }

  setVolume(volume: number): QueueState {
    this.volume = Math.max(0, Math.min(100, Math.floor(volume)));
    this.emit();
    return this.getState();
  }

  removeFromQueue(trackId: string): QueueState {
    const before = this.queue.length;
    this.queue = this.queue.filter((track) => track.id !== trackId);
    if (this.queue.length !== before) {
      this.emit();
    }
    return this.getState();
  }

  clearQueue(): QueueState {
    if (this.queue.length === 0) {
      return this.getState();
    }
    this.queue = [];
    this.emit();
    return this.getState();
  }

  getState(): QueueState {
    return {
      nowPlaying: this.nowPlaying,
      queue: [...this.queue],
      isPaused: this.isPaused,
      volume: this.volume,
    };
  }

  private startNext(): void {
    this.nowPlaying = this.queue.shift() ?? null;
    this.isPaused = false;

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.nowPlaying) {
      this.playedSec = 0;
      this.remainingSec = this.nowPlaying.durationSec;
      this.nowPlaying.startedAt = Date.now();
      this.scheduleCurrentTimeout(this.remainingSec);
    } else {
      this.playedSec = 0;
      this.remainingSec = 0;
    }

    this.emit();
  }

  private scheduleCurrentTimeout(durationSec: number): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const timeoutMs = Math.max(0, durationSec * 1000);
    this.timer = setTimeout(() => {
      this.startNext();
    }, timeoutMs);
  }

  private emit(): void {
    this.onStateChange(this.getState());
  }
}
