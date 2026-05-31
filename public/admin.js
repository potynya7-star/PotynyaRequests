const npTitleEl = document.getElementById("npTitle");
const npMetaEl = document.getElementById("npMeta");
const queueListEl = document.getElementById("queueList");
const adminTokenInput = document.getElementById("adminToken");
const saveTokenBtn = document.getElementById("saveTokenBtn");
const skipBtn = document.getElementById("skipBtn");
const pauseBtn = document.getElementById("pauseBtn");
const resumeBtn = document.getElementById("resumeBtn");
const clearBtn = document.getElementById("clearBtn");
const volumeRange = document.getElementById("volumeRange");
const volumeValue = document.getElementById("volumeValue");
const applyVolumeBtn = document.getElementById("applyVolumeBtn");
const statusEl = document.getElementById("status");

const TOKEN_STORAGE_KEY = "music-requests-admin-token";

let latestState = { nowPlaying: null, queue: [], isPaused: false, volume: 100 };

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.style.color = isError ? "#b63a32" : "#46513f";
}

function getToken() {
  return adminTokenInput.value.trim();
}

function applyState(state) {
  latestState = state;

  if (state.nowPlaying) {
    npTitleEl.textContent = state.nowPlaying.title;
    const pauseLabel = state.isPaused ? "PAUSED" : "PLAYING";
    npMetaEl.textContent = `${state.nowPlaying.requestedBy} • ${state.nowPlaying.provider} • ${pauseLabel}`;
  } else {
    npTitleEl.textContent = "Nothing is playing";
    npMetaEl.textContent = "-";
  }

  volumeRange.value = String(state.volume ?? 100);
  volumeValue.textContent = String(state.volume ?? 100);
  pauseBtn.disabled = !state.nowPlaying || state.isPaused;
  resumeBtn.disabled = !state.nowPlaying || !state.isPaused;

  if (!state.queue.length) {
    queueListEl.innerHTML = "<li>Queue is empty</li>";
    return;
  }

  queueListEl.innerHTML = state.queue
    .map(
      (track) => `
      <li>
        <div class="queue-track">
          <span class="queue-title">${track.title}</span>
          <span class="queue-meta">${track.requestedBy} • ${track.provider}</span>
        </div>
        <button type="button" data-remove-id="${track.id}" class="danger">Remove</button>
      </li>
    `
    )
    .join("");
}

async function api(path, options = {}) {
  const token = getToken();
  if (!token) {
    throw new Error("Set admin token first");
  }

  const response = await fetch(path, {
    method: "GET",
    ...options,
    headers: {
      "x-admin-token": token,
      "content-type": "application/json",
      ...(options.headers ?? {}),
    },
  });

  if (!response.ok) {
    if (response.status === 401) {
      throw new Error("Unauthorized token");
    }
    throw new Error(`API error ${response.status}`);
  }

  return response.json();
}

async function refreshState() {
  try {
    const state = await api("/api/admin/state");
    applyState(state);
    setStatus(`Updated at ${new Date().toLocaleTimeString()}`);
  } catch (error) {
    setStatus(String(error.message ?? error), true);
  }
}

saveTokenBtn.addEventListener("click", () => {
  const token = getToken();
  if (!token) {
    setStatus("Enter token before saving", true);
    return;
  }
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  setStatus("Token saved locally");
  refreshState();
});

skipBtn.addEventListener("click", async () => {
  try {
    const state = await api("/api/admin/skip", { method: "POST" });
    applyState(state);
    setStatus("Skipped current track");
  } catch (error) {
    setStatus(String(error.message ?? error), true);
  }
});

pauseBtn.addEventListener("click", async () => {
  try {
    const state = await api("/api/admin/pause", { method: "POST" });
    applyState(state);
    setStatus("Paused playback");
  } catch (error) {
    setStatus(String(error.message ?? error), true);
  }
});

resumeBtn.addEventListener("click", async () => {
  try {
    const state = await api("/api/admin/resume", { method: "POST" });
    applyState(state);
    setStatus("Resumed playback");
  } catch (error) {
    setStatus(String(error.message ?? error), true);
  }
});

clearBtn.addEventListener("click", async () => {
  try {
    const state = await api("/api/admin/clear", { method: "POST" });
    applyState(state);
    setStatus("Queue cleared");
  } catch (error) {
    setStatus(String(error.message ?? error), true);
  }
});

volumeRange.addEventListener("input", () => {
  volumeValue.textContent = volumeRange.value;
});

applyVolumeBtn.addEventListener("click", async () => {
  try {
    const state = await api("/api/admin/volume", {
      method: "POST",
      body: JSON.stringify({ volume: Number(volumeRange.value) }),
    });
    applyState(state);
    setStatus("Volume updated");
  } catch (error) {
    setStatus(String(error.message ?? error), true);
  }
});

queueListEl.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;

  const removeId = target.getAttribute("data-remove-id");
  if (!removeId) return;

  try {
    const state = await api("/api/admin/remove", {
      method: "POST",
      body: JSON.stringify({ trackId: removeId }),
    });
    applyState(state);
    setStatus("Removed track from queue");
  } catch (error) {
    setStatus(String(error.message ?? error), true);
  }
});

function bootstrap() {
  const saved = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (saved) {
    adminTokenInput.value = saved;
  }

  refreshState();
  setInterval(refreshState, 2500);

  const wsProtocol = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${wsProtocol}://${location.host}/ws`);
  ws.onmessage = (event) => {
    const payload = JSON.parse(event.data);
    if (payload.type === "state") {
      applyState(payload.data);
    }
  };
}

bootstrap();
