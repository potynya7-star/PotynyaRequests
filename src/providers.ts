import { request } from "undici";
import yts from "yt-search";
import type { Provider, TrackRequest } from "./types.js";

const DEFAULT_DURATION_SEC = Number(process.env.DEFAULT_TRACK_DURATION_SEC ?? 180);

function detectProvider(url: string): Provider {
  const lower = url.toLowerCase();
  if (lower.includes("youtube.com") || lower.includes("youtu.be")) {
    return "youtube";
  }
  if (lower.includes("spotify.com")) {
    return "spotify";
  }
  if (lower.includes("soundcloud.com")) {
    return "soundcloud";
  }
  return "unknown";
}

async function fetchJson(url: string): Promise<any | null> {
  try {
    const { body, statusCode } = await request(url, { method: "GET" });
    if (statusCode < 200 || statusCode >= 300) {
      return null;
    }
    return await body.json();
  } catch {
    return null;
  }
}

function sanitizeTitle(raw: string | undefined, fallback: string): string {
  if (!raw || !raw.trim()) return fallback;
  return raw.replace(/<[^>]*>/g, "").trim();
}

function readYouTubeDurationFromUrl(inputUrl: string): number | null {
  try {
    const url = new URL(inputUrl);
    const t = url.searchParams.get("t") ?? url.searchParams.get("start");
    if (!t) return null;
    const parsed = Number(t.replace(/[^0-9]/g, ""));
    if (Number.isFinite(parsed) && parsed > 0) return Math.max(30, parsed);
    return null;
  } catch {
    return null;
  }
}

export interface ResolvedTrack {
  provider: Provider;
  title: string;
  durationSec: number;
  sourceUrl: string;
}

export async function resolveTrack(url: string): Promise<ResolvedTrack> {
  const provider = detectProvider(url);

  if (provider === "youtube") {
    const oembed = await fetchJson(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`
    );
    const title = sanitizeTitle(oembed?.title, "YouTube video");
    const durationFromUrl = readYouTubeDurationFromUrl(url);
    return {
      provider,
      title,
      durationSec: durationFromUrl ?? DEFAULT_DURATION_SEC,
      sourceUrl: url,
    };
  }

  if (provider === "spotify") {
    const oembed = await fetchJson(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`
    );
    const title = sanitizeTitle(oembed?.title, "Spotify track");
    return {
      provider,
      title,
      durationSec: DEFAULT_DURATION_SEC,
      sourceUrl: url,
    };
  }

  if (provider === "soundcloud") {
    const oembed = await fetchJson(
      `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`
    );
    const title = sanitizeTitle(oembed?.title, "SoundCloud track");
    return {
      provider,
      title,
      durationSec: DEFAULT_DURATION_SEC,
      sourceUrl: url,
    };
  }

  return {
    provider: "unknown",
    title: "Unknown source",
    durationSec: DEFAULT_DURATION_SEC,
    sourceUrl: url,
  };
}

export async function resolveTrackFromQuery(query: string): Promise<ResolvedTrack | null> {
  const normalized = query.trim();
  if (!normalized) return null;

  try {
    const result = await yts(normalized);
    const firstVideo = result.videos?.[0];
    if (!firstVideo?.url) {
      return null;
    }

    return {
      provider: "youtube",
      title: sanitizeTitle(firstVideo.title, normalized),
      durationSec:
        Number.isFinite(firstVideo.seconds) && firstVideo.seconds > 0
          ? Math.max(30, Math.floor(firstVideo.seconds))
          : DEFAULT_DURATION_SEC,
      sourceUrl: firstVideo.url,
    };
  } catch {
    return null;
  }
}

export function extractFirstUrl(input: string): string | null {
  const match = input.match(/https?:\/\/[^\s]+/i);
  return match ? match[0] : null;
}

export function makeTrackId(seed: string): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${seed.slice(0, 4)}`;
}

export function buildTrackRequest(params: {
  id: string;
  sourceUrl: string;
  provider: Provider;
  title: string;
  requestedBy: string;
  durationSec: number;
}): TrackRequest {
  return {
    id: params.id,
    sourceUrl: params.sourceUrl,
    provider: params.provider,
    title: params.title,
    requestedBy: params.requestedBy,
    durationSec: params.durationSec,
    startedAt: null,
    createdAt: Date.now(),
  };
}
