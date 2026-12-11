/**
 * The real-time channel to the backend.
 *
 * While signed in, one WebSocket rides `/api/ws`; every `{ type: "update" }`
 * the server pushes refreshes the local snapshot, so changes made on another
 * device show up without a pull. The socket reconnects with a growing delay
 * after a drop, and `disconnect()` (on sign-out) silences it for good.
 */

import { connect as wsConnect } from "websocket";
import type { WebSocketConnection } from "websocket";
import { reload } from "./store";
import { token } from "./api";

const WS_URL = "ws://127.0.0.1:8787/api/ws";

let socket: WebSocketConnection | null = null;
/** Set once the user signs out: no reconnects after that. */
let manualClose = false;
let retryTimer: number | undefined;
let attempts = 0;

function log(...args: unknown[]) {
  console.log("[ws]", ...args);
}

/** Opens the socket (no-op while one is open or while signed out). */
export async function connect(): Promise<void> {
  if (socket !== null) return;
  const bearer = token();
  if (bearer === null) return;
  manualClose = false;
  attempts = 0;
  try {
    const s = await wsConnect(
      `${WS_URL}?token=${encodeURIComponent(bearer)}`,
    );
    if (manualClose) {
      s.dispose();
      return;
    }
    socket = s;
    log("connected");
    void readLoop();
  } catch (e) {
    log("connect failed:", e);
    scheduleReconnect();
  }
}

/** Reads until the socket ends, then reconnects unless signed out. */
async function readLoop(): Promise<void> {
  const s = socket;
  if (!s) return;
  try {
    for (;;) {
      const chunk = await s.read();
      if (chunk === null) break;
      const text =
        typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
      handle(text);
    }
  } catch (e) {
    log("read failed:", e);
  }
  socket = null;
  if (!manualClose) scheduleReconnect();
}

function handle(text: string): void {
  let msg: { type?: string; event?: string; data?: unknown };
  try {
    msg = JSON.parse(text) as typeof msg;
  } catch {
    return; // Not JSON: ignore frames we do not understand.
  }
  if (msg.type === "connected") {
    log("server says connected");
  } else if (msg.type === "update") {
    // Any change the server pushes: pull the fresh snapshot.
    void reload();
  }
}

/** Doubles the wait each failure, capped at 30s. */
function scheduleReconnect(): void {
  if (manualClose || retryTimer !== undefined) return;
  attempts += 1;
  const delay = Math.min(1000 * 2 ** (attempts - 1), 30_000);
  log(`reconnecting in ${delay}ms`);
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void connect();
  }, delay) as unknown as number;
}

/** Signs out: closes the socket and stops the reconnect loop. */
export function disconnect(): void {
  manualClose = true;
  if (retryTimer !== undefined) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  const s = socket;
  socket = null;
  if (!s) return;
  s.close().catch(() => {}).finally(() => s.dispose());
}
