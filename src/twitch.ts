import crypto from "node:crypto";

export interface EventSubHeaders {
  messageId: string;
  timestamp: string;
  signature: string;
  messageType: string;
}

export interface RedemptionNotification {
  event: {
    user_name: string;
    user_input: string;
    reward: {
      title: string;
      id: string;
    };
  };
  subscription: {
    type: string;
  };
}

export function readEventSubHeaders(rawHeaders: Record<string, string | string[] | undefined>): EventSubHeaders {
  const get = (name: string): string => {
    const value = rawHeaders[name.toLowerCase()];
    if (!value) return "";
    return Array.isArray(value) ? value[0] : value;
  };

  return {
    messageId: get("twitch-eventsub-message-id"),
    timestamp: get("twitch-eventsub-message-timestamp"),
    signature: get("twitch-eventsub-message-signature"),
    messageType: get("twitch-eventsub-message-type"),
  };
}

export function verifyEventSubSignature(params: {
  secret: string;
  headers: EventSubHeaders;
  rawBody: Buffer;
}): boolean {
  const payload = params.headers.messageId + params.headers.timestamp + params.rawBody.toString("utf8");
  const expected =
    "sha256=" + crypto.createHmac("sha256", params.secret).update(payload).digest("hex");

  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(params.headers.signature));
  } catch {
    return false;
  }
}

export function isFreshTimestamp(timestamp: string, maxAgeSeconds = 10 * 60): boolean {
  const unixMs = Date.parse(timestamp);
  if (!Number.isFinite(unixMs)) return false;
  const ageMs = Math.abs(Date.now() - unixMs);
  return ageMs <= maxAgeSeconds * 1000;
}
