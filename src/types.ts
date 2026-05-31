export type Provider = "youtube" | "spotify" | "soundcloud" | "unknown";

export interface TrackRequest {
  id: string;
  sourceUrl: string;
  provider: Provider;
  title: string;
  requestedBy: string;
  durationSec: number;
  startedAt: number | null;
  createdAt: number;
}

export interface QueueState {
  nowPlaying: TrackRequest | null;
  queue: TrackRequest[];
  isPaused: boolean;
  volume: number;
}
