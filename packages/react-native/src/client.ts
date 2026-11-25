import {
  CLIENT_CAPABILITIES,
  type Command,
  type CommandResult,
  PROTOCOL_VERSION,
  type Snapshot,
  validateCommand,
  type WireMessage,
} from "@xecutioner/protocol";
import { executeCommand } from "./executors.js";
import type { HostHooks } from "./types.js";

export type UiClientOptions = {
  url: string;
  sessionId: string;
  hooks: HostHooks;
  /** NOTE: Inject WebSocket for tests / React Native polyfills. */
  WebSocketImpl?: typeof WebSocket;
  protocols?: string | string[];
  /** Extra handshake clientInfo fields merged with platform. */
  clientInfo?: Record<string, unknown>;
  /** Automatically reconnect with exponential backoff on connection loss. */
  autoReconnect?: boolean;
  /** Initial delay before the first reconnection attempt (ms). */
  initialReconnectDelayMs?: number;
  /** Maximum delay ceiling for exponential backoff (ms). */
  maxReconnectDelayMs?: number;
  /** Invoked whenever connection state changes. */
  onConnectionStatusChanged?: (connected: boolean) => void;
  /** Detailed networking and protocol execution logs. */
  onLog?: (message: string) => void;
};

export type UiClient = {
  connect: () => Promise<void>;
  disconnect: () => void;
  dispose: () => void;
  isConnected: () => boolean;
  getLastSnapshot: () => Snapshot | null;
  /** Execute locally without the network (useful for demos/tests). */
  executeLocal: (command: Command) => Promise<CommandResult>;
  /** Trigger an immediate reconnection attempt, bypassing backoff. */
  reconnectNow: () => Promise<void>;
};

/**
 * Thin React Native / JS client: handshake, receive commands, return results.
 */
export function createUiClient(options: UiClientOptions): UiClient {
  const WS = options.WebSocketImpl ?? WebSocket;
  const autoReconnect = options.autoReconnect !== false;
  const initialDelay = options.initialReconnectDelayMs ?? 1_000;
  const maxDelay = options.maxReconnectDelayMs ?? 30_000;

  let socket: WebSocket | null = null;
  let lastSnapshot: Snapshot | null = null;
  let connected = false;
  let manuallyDisconnected = false;
  let disposed = false;
  let currentDelay = initialDelay;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let handshakeResolve: (() => void) | null = null;
  let handshakeReject: ((error: Error) => void) | null = null;

  const ctx = {
    hooks: options.hooks,
    get lastSnapshot() {
      return lastSnapshot;
    },
    setLastSnapshot(snapshot: Snapshot) {
      lastSnapshot = snapshot;
    },
  };

  const log = (message: string) => {
    options.onLog?.(message);
  };

  const clearReconnectTimer = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const cleanupSocket = () => {
    if (!socket) {
      return;
    }
    const closing = socket;
    // NOTE: Detach before close so the close event does not re-enter handleDisconnect.
    socket = null;
    closing.onopen = null;
    closing.onmessage = null;
    closing.onerror = null;
    closing.onclose = null;
    try {
      closing.close();
    } catch {
      // ignore
    }
  };

  const isSocketOpen = (target: WebSocket | null): target is WebSocket => {
    if (!target) {
      return false;
    }
    const openState = (WS as typeof WebSocket).OPEN ?? 1;
    return target.readyState === openState;
  };

  const send = (message: WireMessage): void => {
    if (isSocketOpen(socket)) {
      socket.send(JSON.stringify(message));
    }
  };

  const handleCommand = async (command: Command): Promise<void> => {
    const started = Date.now();
    log(`[CMD] Received command "${command.action}" (callId=${command.callId})`);
    try {
      const result = await executeCommand(command, ctx);
      const elapsed = Date.now() - started;
      if (result.ok) {
        log(`[CMD] Executed "${command.action}" in ${elapsed}ms`);
      } else {
        log(
          `[CMD] Failed "${command.action}" in ${elapsed}ms | error [${result.errorCode}]: ${result.errorMessage}`,
        );
      }
      send({ type: "result", result });
    } catch (error) {
      log(`[CMD] Unhandled exception executing "${command.action}": ${String(error)}`);
      send({
        type: "result",
        result: {
          callId: command.callId,
          ok: false,
          errorCode: "internal_error",
          errorMessage: `Host exception: ${String(error)}`,
        },
      });
    }
  };

  const onMessage = (raw: string): void => {
    let message: WireMessage;
    try {
      message = JSON.parse(raw) as WireMessage;
    } catch {
      log(`[WS] Received malformed JSON from server`);
      return;
    }

    if (message.type === "ping") {
      send({ type: "pong" });
      return;
    }

    if (message.type === "command") {
      const validated = validateCommand(message.command);
      if (validated.ok) {
        void handleCommand(validated.value);
      } else {
        log(`[WS] Invalid command payload received from server`);
      }
    }
  };

  const scheduleReconnect = () => {
    if (!autoReconnect || manuallyDisconnected || disposed || connected) {
      return;
    }
    clearReconnectTimer();
    log(`[WS] Scheduling auto-reconnect in ${Math.round(currentDelay)}ms`);
    reconnectTimer = setTimeout(() => {
      if (!manuallyDisconnected && !disposed && !connected) {
        void attemptReconnect();
      }
    }, currentDelay);
    currentDelay = Math.min(Math.round(currentDelay * 1.5), maxDelay);
  };

  const handleDisconnect = (error?: unknown) => {
    const wasConnected = connected;
    connected = false;
    cleanupSocket();

    if (handshakeReject) {
      handshakeReject(new Error(`WebSocket connection failed${error ? `: ${String(error)}` : ""}`));
      handshakeResolve = null;
      handshakeReject = null;
    }

    if (wasConnected) {
      log("[WS] Connection lost");
      options.onConnectionStatusChanged?.(false);
    }

    if (autoReconnect && !manuallyDisconnected && !disposed) {
      scheduleReconnect();
    }
  };

  const setupSocket = () => {
    cleanupSocket();
    log(`[WS] Opening connection to ${options.url} (session: ${options.sessionId})`);
    const next = new WS(options.url, options.protocols);
    socket = next;

    next.addEventListener("open", () => {
      if (socket !== next) {
        return;
      }
      send({
        type: "handshake",
        protocolVersion: PROTOCOL_VERSION,
        sessionId: options.sessionId,
        capabilities: [...CLIENT_CAPABILITIES],
        clientInfo: { platform: "react-native", ...options.clientInfo },
      });
    });

    next.addEventListener("message", (event) => {
      if (socket !== next) {
        return;
      }
      const data = typeof event.data === "string" ? event.data : (event.data?.toString?.() ?? "");
      let message: WireMessage | null = null;
      try {
        message = JSON.parse(data) as WireMessage;
      } catch {
        return;
      }
      if (message.type === "handshake") {
        connected = true;
        currentDelay = initialDelay;
        log("[WS] Handshake successful");
        options.onConnectionStatusChanged?.(true);
        handshakeResolve?.();
        handshakeResolve = null;
        handshakeReject = null;
        return;
      }
      onMessage(data);
    });

    next.addEventListener("error", () => {
      if (socket !== next) {
        return;
      }
      if (!connected) {
        handleDisconnect(new Error("WebSocket connection failed"));
      }
    });

    next.addEventListener("close", () => {
      if (socket !== next) {
        return;
      }
      handleDisconnect();
    });
  };

  const attemptReconnect = async () => {
    if (manuallyDisconnected || disposed || connected) {
      return;
    }
    log("[WS] Attempting reconnection now");
    try {
      setupSocket();
    } catch (error) {
      log(`[WS] Reconnect attempt failed immediately: ${String(error)}`);
      scheduleReconnect();
    }
  };

  return {
    getLastSnapshot: () => lastSnapshot,

    executeLocal: (command) => executeCommand(command, ctx),

    isConnected: () => connected && isSocketOpen(socket),

    connect: () =>
      new Promise<void>((resolve, reject) => {
        manuallyDisconnected = false;
        clearReconnectTimer();
        currentDelay = initialDelay;
        handshakeResolve = resolve;
        handshakeReject = reject;
        try {
          setupSocket();
        } catch (error) {
          handshakeResolve = null;
          handshakeReject = null;
          if (autoReconnect && !manuallyDisconnected) {
            scheduleReconnect();
          }
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      }),

    reconnectNow: async () => {
      if (connected || manuallyDisconnected || disposed) {
        return;
      }
      log("[WS] Immediate reconnect requested (bypassing delay timer)");
      clearReconnectTimer();
      currentDelay = initialDelay;
      await attemptReconnect();
    },

    disconnect: () => {
      manuallyDisconnected = true;
      clearReconnectTimer();
      const wasConnected = connected;
      connected = false;
      cleanupSocket();
      log("[WS] Client disconnected manually");
      if (wasConnected) {
        options.onConnectionStatusChanged?.(false);
      }
    },

    dispose: () => {
      disposed = true;
      manuallyDisconnected = true;
      clearReconnectTimer();
      connected = false;
      cleanupSocket();
    },
  };
}
