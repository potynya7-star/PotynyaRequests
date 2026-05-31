import "dotenv/config";

import express from "express";
import pino from "pino";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";

import {
  buildTrackRequest,
  extractFirstUrl,
  makeTrackId,
  resolveTrack,
  resolveTrackFromQuery,
} from "./providers.js";
import { TrackQueue } from "./queue.js";
import {
  isFreshTimestamp,
  readEventSubHeaders,
  verifyEventSubSignature,
} from "./twitch.js";
import type { QueueState, TrackRequest } from "./types.js";

const logger = pino({ name: "twitch-music-requests" });

const envSchema = z.object({
  PORT: z.coerce.number().default(8787),
  TWITCH_EVENTSUB_SECRET: z.string().default(""),
  EVENTSUB_ENABLED: z.coerce.boolean().default(true),
  CHAT_ENABLED: z.coerce.boolean().default(false),
  TWITCH_CHAT_CHANNEL: z.string().default(""),
  CHAT_COMMAND: z.string().default("!заказать"),
  REWARD_ID_FILTER: z.string().default(""),
  REWARD_TITLE_FILTER: z.string().default("music"),
  ADMIN_SKIP_TOKEN: z.string().min(8),
  MAX_QUEUE_SIZE: z.coerce.number().int().positive().default(20),
  REQUEST_COOLDOWN_SEC: z.coerce.number().int().nonnegative().default(45),
});

const parsedEnv = envSchema.safeParse(process.env);
if (!parsedEnv.success) {
  logger.error(parsedEnv.error.flatten(), "Invalid environment variables");
  process.exit(1);
}
const env = parsedEnv.data;

const app = express();
const port = env.PORT;
const rewardFilter = env.REWARD_TITLE_FILTER.toLowerCase();
const chatCommandNormalized = env.CHAT_COMMAND.trim().toLowerCase();
const rewardIdFilterSet = new Set(
  env.REWARD_ID_FILTER.split(",")
    .map((value) => value.trim())
    .filter(Boolean)
);
const userCooldownMs = env.REQUEST_COOLDOWN_SEC * 1000;

let latestState: QueueState = {
  nowPlaying: null,
  queue: [],
  isPaused: false,
  volume: 100,
};

const lastAcceptedRequestByUser = new Map<string, number>();

const server = app.listen(port, () => {
  logger.info({ port }, "Server started");
});

const wss = new WebSocketServer({ server, path: "/ws" });

function broadcastState(state: QueueState): void {
  latestState = state;
  const payload = JSON.stringify({ type: "state", data: state });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

const trackQueue = new TrackQueue((state) => {
  broadcastState(state);
});

function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return url.trim();
  }
}

function isAllowedReward(rewardId: string, rewardTitle: string): boolean {
  if (rewardIdFilterSet.size > 0) {
    return rewardIdFilterSet.has(rewardId);
  }
  return rewardTitle.toLowerCase().includes(rewardFilter);
}

function hasDuplicateTrack(candidateUrl: string, state: QueueState): boolean {
  const normalizedCandidate = normalizeUrl(candidateUrl);
  const allTracks: TrackRequest[] = state.nowPlaying
    ? [state.nowPlaying, ...state.queue]
    : state.queue;
  return allTracks.some((track) => normalizeUrl(track.sourceUrl) === normalizedCandidate);
}

function isAdminRequest(token: string | undefined): boolean {
  return Boolean(token && token === env.ADMIN_SKIP_TOKEN);
}

async function processIncomingRequest(params: {
  requester: string;
  userInput: string;
  source: "eventsub" | "chat";
}): Promise<void> {
  const requester = params.requester || "viewer";
  const input = params.userInput.trim();
  const url = extractFirstUrl(input);

  const resolved = url
    ? await resolveTrack(url)
    : params.source === "chat"
      ? await resolveTrackFromQuery(input)
      : null;

  if (!resolved) {
    logger.info(
      { userInput: params.userInput, requester, source: params.source },
      "No URL found and title search returned no results"
    );
    return;
  }

  const stateBeforeEnqueue = trackQueue.getState();
  if (stateBeforeEnqueue.queue.length >= env.MAX_QUEUE_SIZE) {
    logger.info(
      {
        requester,
        source: params.source,
        maxQueueSize: env.MAX_QUEUE_SIZE,
      },
      "Rejected by max queue size"
    );
    return;
  }

  const requesterKey = requester.toLowerCase();
  const now = Date.now();
  const lastRequestAt = lastAcceptedRequestByUser.get(requesterKey) ?? 0;
  if (now - lastRequestAt < userCooldownMs) {
    logger.info(
      {
        requester,
        source: params.source,
        cooldownSec: env.REQUEST_COOLDOWN_SEC,
      },
      "Rejected by cooldown"
    );
    return;
  }

  if (hasDuplicateTrack(resolved.sourceUrl, stateBeforeEnqueue)) {
    logger.info(
      { requester, source: params.source, sourceUrl: resolved.sourceUrl },
      "Rejected duplicate track request"
    );
    return;
  }

  const track = buildTrackRequest({
    id: makeTrackId(requester),
    sourceUrl: resolved.sourceUrl,
    provider: resolved.provider,
    title: resolved.title,
    requestedBy: requester,
    durationSec: resolved.durationSec,
  });

  const state = trackQueue.enqueue(track);
  lastAcceptedRequestByUser.set(requesterKey, now);
  logger.info(
    {
      source: params.source,
      title: track.title,
      requester: track.requestedBy,
      provider: track.provider,
      queueSize: state.queue.length,
    },
    "Track enqueued"
  );
}

interface ParsedPrivmsg {
  username: string;
  message: string;
  tags: Record<string, string>;
}

function parseIrcTags(raw: string): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const entry of raw.split(";")) {
    const [key, value = ""] = entry.split("=", 2);
    tags[key] = value;
  }
  return tags;
}

function parsePrivmsg(line: string): ParsedPrivmsg | null {
  const match = line.match(/^(?:@([^ ]+) )?:([^!]+)![^ ]+ PRIVMSG #[^ ]+ :(.*)$/);
  if (!match) return null;
  return {
    tags: parseIrcTags(match[1] ?? ""),
    username: match[2] ?? "viewer",
    message: match[3] ?? "",
  };
}

function isChatModerator(parsed: ParsedPrivmsg, channel: string): boolean {
  if (parsed.username.toLowerCase() === channel) {
    return true;
  }

  if (parsed.tags.mod === "1") {
    return true;
  }

  const badges = parsed.tags.badges ?? "";
  return badges.includes("broadcaster/1") || badges.includes("moderator/1");
}

function tryHandleModeratorChatCommand(parsed: ParsedPrivmsg, channel: string): boolean {
  if (!isChatModerator(parsed, channel)) {
    return false;
  }

  const trimmed = parsed.message.trim();
  if (!trimmed.startsWith("!")) {
    return false;
  }

  const [commandRaw, argRaw = ""] = trimmed.split(/\s+/, 2);
  const command = commandRaw.toLowerCase();

  if (command === "!скип" || command === "!skip") {
    trackQueue.skipCurrent();
    logger.info({ username: parsed.username, command }, "Moderator command executed");
    return true;
  }

  if (command === "!пауза" || command === "!pause") {
    trackQueue.pauseCurrent();
    logger.info({ username: parsed.username, command }, "Moderator command executed");
    return true;
  }

  if (command === "!продолжить" || command === "!resume") {
    trackQueue.resumeCurrent();
    logger.info({ username: parsed.username, command }, "Moderator command executed");
    return true;
  }

  if (command === "!громкость" || command === "!volume") {
    const parsedVolume = Number(argRaw);
    if (!Number.isFinite(parsedVolume)) {
      logger.info({ username: parsed.username, argRaw }, "Moderator volume command ignored: bad argument");
      return true;
    }

    trackQueue.setVolume(parsedVolume);
    logger.info({ username: parsed.username, command, volume: parsedVolume }, "Moderator command executed");
    return true;
  }

  return false;
}

function startChatListener(): void {
  if (!env.CHAT_ENABLED) {
    return;
  }

  const channel = env.TWITCH_CHAT_CHANNEL.trim().toLowerCase();
  if (!channel) {
    logger.warn("CHAT_ENABLED=true but TWITCH_CHAT_CHANNEL is empty, chat listener disabled");
    return;
  }

  if (!chatCommandNormalized) {
    logger.warn("CHAT_COMMAND is empty, chat listener disabled");
    return;
  }

  let shouldReconnect = true;

  const connect = async (): Promise<void> => {
    while (shouldReconnect) {
      const anonNick = `justinfan${Math.floor(Math.random() * 90000) + 10000}`;
      logger.info({ channel, command: env.CHAT_COMMAND, nick: anonNick }, "Connecting Twitch IRC chat listener");

      const irc = new WebSocket("wss://irc-ws.chat.twitch.tv:443");

      irc.on("open", () => {
        irc.send("CAP REQ :twitch.tv/commands twitch.tv/tags");
        irc.send("PASS SCHMOOPIIE");
        irc.send(`NICK ${anonNick}`);
        irc.send(`JOIN #${channel}`);
      });

      irc.on("message", (raw) => {
        const lines = raw.toString().split("\r\n").filter(Boolean);
        for (const line of lines) {
          if (line.startsWith("PING")) {
            irc.send(line.replace("PING", "PONG"));
            continue;
          }

          const parsed = parsePrivmsg(line);
          if (!parsed) continue;

          if (tryHandleModeratorChatCommand(parsed, channel)) {
            continue;
          }

          const trimmed = parsed.message.trim();
          if (!trimmed.toLowerCase().startsWith(chatCommandNormalized)) {
            continue;
          }

          const requestBody = trimmed.slice(chatCommandNormalized.length).trim();
          void processIncomingRequest({
            requester: parsed.username,
            userInput: requestBody,
            source: "chat",
          });
        }
      });

      await new Promise<void>((resolve) => {
        irc.on("close", () => resolve());
        irc.on("error", (error) => {
          logger.warn({ error }, "Chat listener socket error");
        });
      });

      logger.warn("Chat listener disconnected, reconnecting in 5 seconds");
      await sleep(5000);
    }
  };

  void connect();

  process.on("SIGINT", () => {
    shouldReconnect = false;
  });
  process.on("SIGTERM", () => {
    shouldReconnect = false;
  });
}

wss.on("connection", (socket: WebSocket) => {
  socket.send(JSON.stringify({ type: "state", data: latestState }));
});

app.use(express.static("public"));
app.use("/api", express.json());

app.get("/health", (_req, res) => {
  res.json({ ok: true, nowPlaying: latestState.nowPlaying?.title ?? null });
});

app.get("/api/state", (_req, res) => {
  res.json(latestState);
});

app.post("/api/skip", (req, res) => {
  const token = req.header("x-admin-token");
  if (!isAdminRequest(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const state = trackQueue.skipCurrent();
  return res.json(state);
});

app.get("/api/admin/state", (req, res) => {
  const token = req.header("x-admin-token");
  if (!isAdminRequest(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return res.json(latestState);
});

app.post("/api/admin/skip", (req, res) => {
  const token = req.header("x-admin-token");
  if (!isAdminRequest(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return res.json(trackQueue.skipCurrent());
});

app.post("/api/admin/pause", (req, res) => {
  const token = req.header("x-admin-token");
  if (!isAdminRequest(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return res.json(trackQueue.pauseCurrent());
});

app.post("/api/admin/resume", (req, res) => {
  const token = req.header("x-admin-token");
  if (!isAdminRequest(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return res.json(trackQueue.resumeCurrent());
});

app.post("/api/admin/volume", (req, res) => {
  const token = req.header("x-admin-token");
  if (!isAdminRequest(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const bodySchema = z.object({
    volume: z.coerce.number().min(0).max(100),
  });

  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid body" });
  }

  return res.json(trackQueue.setVolume(parsed.data.volume));
});

app.post("/api/admin/remove", (req, res) => {
  const token = req.header("x-admin-token");
  if (!isAdminRequest(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const bodySchema = z.object({
    trackId: z.string().min(1),
  });

  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid body" });
  }

  return res.json(trackQueue.removeFromQueue(parsed.data.trackId));
});

app.post("/api/admin/clear", (req, res) => {
  const token = req.header("x-admin-token");
  if (!isAdminRequest(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return res.json(trackQueue.clearQueue());
});

app.post(
  "/webhook/twitch/eventsub",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    if (!env.EVENTSUB_ENABLED) {
      return res.status(204).end();
    }

    if (!env.TWITCH_EVENTSUB_SECRET || env.TWITCH_EVENTSUB_SECRET.length < 8) {
      logger.warn("EventSub webhook called but TWITCH_EVENTSUB_SECRET is missing/too short");
      return res.status(503).json({ error: "EventSub is not configured" });
    }

    const headers = readEventSubHeaders(req.headers as Record<string, string | string[] | undefined>);

    if (!headers.messageId || !headers.signature || !headers.timestamp || !headers.messageType) {
      return res.status(400).json({ error: "Missing EventSub headers" });
    }

    if (!isFreshTimestamp(headers.timestamp)) {
      return res.status(403).json({ error: "Stale message" });
    }

    const rawBody = req.body as Buffer;
    if (!verifyEventSubSignature({ secret: env.TWITCH_EVENTSUB_SECRET, headers, rawBody })) {
      return res.status(403).json({ error: "Invalid signature" });
    }

    const payload = JSON.parse(rawBody.toString("utf8")) as any;

    if (headers.messageType === "webhook_callback_verification") {
      logger.info("EventSub callback verified");
      return res.status(200).send(payload.challenge);
    }

    if (headers.messageType === "revocation") {
      logger.warn({ payload }, "EventSub subscription revoked");
      return res.status(204).end();
    }

    if (headers.messageType !== "notification") {
      return res.status(204).end();
    }

    const rewardId: string = payload?.event?.reward?.id ?? "";
    const rewardTitle: string = payload?.event?.reward?.title ?? "";
    const requester: string = payload?.event?.user_name ?? "viewer";
    const userInput: string = payload?.event?.user_input ?? "";

    if (!isAllowedReward(rewardId, rewardTitle)) {
      logger.info({ rewardId, rewardTitle }, "Ignored reward by configured filter");
      return res.status(204).end();
    }

    await processIncomingRequest({
      requester,
      userInput,
      source: "eventsub",
    });

    return res.status(204).end();
  }
);

startChatListener();
