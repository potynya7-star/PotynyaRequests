const titleEl = document.getElementById("title");
const requesterEl = document.getElementById("requester");
const providerEl = document.getElementById("provider");
const playbackStatusEl = document.getElementById("playbackStatus");
const elapsedEl = document.getElementById("elapsed");
const remainingEl = document.getElementById("remaining");
const progressEl = document.getElementById("progress");
const embedEl = document.getElementById("embed");

let latestState = { nowPlaying: null, queue: [], isPaused: false, volume: 100 };
let timer = null;
let currentEmbedProvider = null;
let currentEmbedFrame = null;

function formatSec(sec) {
  const total = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function toYouTubeEmbed(url) {
  try {
    const u = new URL(url);
    const origin = encodeURIComponent(location.origin);
    if (u.hostname.includes("youtu.be")) {
      const id = u.pathname.replace("/", "");
      return `https://www.youtube.com/embed/${id}?autoplay=1&controls=1&enablejsapi=1&origin=${origin}`;
    }
    const id = u.searchParams.get("v");
    if (!id) return null;
    return `https://www.youtube.com/embed/${id}?autoplay=1&controls=1&enablejsapi=1&origin=${origin}`;
  } catch {
    return null;
  }
}

function toSpotifyEmbed(url) {
  try {
    const u = new URL(url);
    return `https://open.spotify.com/embed${u.pathname}`;
  } catch {
    return null;
  }
}

function toSoundCloudEmbed(url) {
  return `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&auto_play=true&visual=false`;
}

function postToYouTube(func, args = []) {
  if (!currentEmbedFrame || currentEmbedProvider !== "youtube") return;
  currentEmbedFrame.contentWindow?.postMessage(
    JSON.stringify({
      event: "command",
      func,
      args,
    }),
    "*"
  );
}

function applyPlaybackToEmbed() {
  if (!latestState.nowPlaying) return;

  if (currentEmbedProvider === "youtube") {
    postToYouTube(latestState.isPaused ? "pauseVideo" : "playVideo");
    postToYouTube("setVolume", [latestState.volume ?? 100]);
  }
}

function renderEmbed(track) {
  if (!track) {
    currentEmbedProvider = null;
    currentEmbedFrame = null;
    embedEl.classList.add("empty");
    embedEl.innerHTML = "Нет активного трека";
    return;
  }

  if (track.provider === "spotify") {
    currentEmbedProvider = null;
    currentEmbedFrame = null;
    embedEl.classList.add("empty");
    embedEl.innerHTML = "Spotify в OBS часто блокирует autoplay. Трек в очереди активен, но плеер может не стартовать автоматически.";
    return;
  }

  let embedUrl = null;
  if (track.provider === "youtube") embedUrl = toYouTubeEmbed(track.sourceUrl);
  if (track.provider === "spotify") embedUrl = toSpotifyEmbed(track.sourceUrl);
  if (track.provider === "soundcloud") embedUrl = toSoundCloudEmbed(track.sourceUrl);

  if (!embedUrl) {
    currentEmbedProvider = null;
    currentEmbedFrame = null;
    embedEl.classList.add("empty");
    embedEl.innerHTML = "Источник не поддерживает встраивание";
    return;
  }

  currentEmbedProvider = track.provider;
  embedEl.classList.remove("empty");
  embedEl.innerHTML = `<iframe src="${embedUrl}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
  currentEmbedFrame = embedEl.querySelector("iframe");
  if (currentEmbedProvider === "youtube" && currentEmbedFrame) {
    currentEmbedFrame.addEventListener("load", () => {
      setTimeout(applyPlaybackToEmbed, 400);
    });
  }
}

function renderNowPlaying(track) {
  if (!track) {
    titleEl.textContent = "Жду следующий реквест...";
    requesterEl.textContent = "Заказал: -";
    providerEl.textContent = "-";
    playbackStatusEl.textContent = "IDLE";
    playbackStatusEl.classList.remove("paused");
    elapsedEl.textContent = "00:00";
    remainingEl.textContent = "-00:00";
    progressEl.style.width = "0%";
    renderEmbed(null);
    return;
  }

  titleEl.textContent = track.title;
  requesterEl.textContent = `Заказал: ${track.requestedBy}`;
  providerEl.textContent = track.provider;
  renderEmbed(track);
  applyPlaybackState();
  updateTimer();
}

function applyPlaybackState() {
  const paused = Boolean(latestState.isPaused);
  playbackStatusEl.textContent = paused ? "PAUSED" : "PLAYING";
  playbackStatusEl.classList.toggle("paused", paused);
  applyPlaybackToEmbed();
}

function updateTimer() {
  const track = latestState.nowPlaying;
  if (!track || !track.startedAt) return;

  if (latestState.isPaused) {
    return;
  }

  const elapsed = (Date.now() - track.startedAt) / 1000;
  const remaining = Math.max(0, track.durationSec - elapsed);
  const progress = Math.min(100, (elapsed / track.durationSec) * 100);

  elapsedEl.textContent = formatSec(elapsed);
  remainingEl.textContent = `-${formatSec(remaining)}`;
  progressEl.style.width = `${progress}%`;
}

function applyState(state) {
  const prevTrackId = latestState.nowPlaying?.id ?? null;
  const nextTrackId = state.nowPlaying?.id ?? null;

  latestState = state;

  if (prevTrackId !== nextTrackId) {
    renderNowPlaying(state.nowPlaying);
  }
  applyPlaybackState();

  if (timer) clearInterval(timer);
  timer = setInterval(updateTimer, 500);
  updateTimer();
}

async function bootstrap() {
  const state = await fetch("/api/state").then((r) => r.json());
  applyState(state);

  const wsProtocol = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${wsProtocol}://${location.host}/ws`);
  ws.onmessage = (event) => {
    const payload = JSON.parse(event.data);
    if (payload.type === "state") applyState(payload.data);
  };
}

bootstrap().catch((err) => {
  titleEl.textContent = "Ошибка подключения";
  requesterEl.textContent = String(err?.message ?? err);
});
