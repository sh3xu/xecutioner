import { afterEach, describe, expect, it } from "vitest";
import { createUiClient } from "./client.js";
import type { HostHooks } from "./types.js";

type Listener = (event?: { data?: string }) => void;

class FakeWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSED = 3;

  readyState = FakeWebSocket.CONNECTING;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(
    public url: string,
    public protocols?: string | string[],
  ) {
    setTimeout(() => {
      this.readyState = FakeWebSocket.OPEN;
      this.emit("open");
    }, 0);
  }

  addEventListener(type: string, listener: Listener): void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)?.add(listener);
  }

  send(data: string): void {
    const message = JSON.parse(data) as { type?: string };
    if (message.type === "handshake") {
      setTimeout(() => {
        this.emit("message", {
          data: JSON.stringify({ type: "handshake", protocolVersion: "0.1.0" }),
        });
      }, 0);
    }
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit("close");
  }

  /** Simulate unexpected remote close without going through client.disconnect. */
  remoteClose(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit("close");
  }

  private emit(type: string, event?: { data?: string }): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

const hooks: HostHooks = {
  getRootNode: () => null,
};

const sockets: FakeWebSocket[] = [];

afterEach(() => {
  sockets.length = 0;
});

function WebSocketImpl(url: string, protocols?: string | string[]) {
  const socket = new FakeWebSocket(url, protocols);
  sockets.push(socket);
  return socket as unknown as WebSocket;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("createUiClient auto-reconnect", () => {
  it("reconnects automatically after unexpected channel close", async () => {
    const statusChanges: boolean[] = [];

    const client = createUiClient({
      url: "ws://fake",
      sessionId: "test-session",
      hooks,
      autoReconnect: true,
      initialReconnectDelayMs: 20,
      maxReconnectDelayMs: 50,
      WebSocketImpl: WebSocketImpl as unknown as typeof WebSocket,
      onConnectionStatusChanged: (connected) => statusChanges.push(connected),
    });

    await client.connect();
    expect(client.isConnected()).toBe(true);
    expect(sockets).toHaveLength(1);
    expect(statusChanges).toEqual([true]);

    sockets[0]?.remoteClose();
    expect(client.isConnected()).toBe(false);
    expect(statusChanges).toEqual([true, false]);

    await delay(80);
    expect(sockets.length).toBeGreaterThanOrEqual(2);
    expect(client.isConnected()).toBe(true);
    expect(statusChanges).toEqual([true, false, true]);

    client.disconnect();
    expect(client.isConnected()).toBe(false);
  });

  it("reconnectNow triggers immediate reconnection", async () => {
    const client = createUiClient({
      url: "ws://fake",
      sessionId: "test-session",
      hooks,
      autoReconnect: true,
      initialReconnectDelayMs: 100_000,
      WebSocketImpl: WebSocketImpl as unknown as typeof WebSocket,
    });

    await client.connect();
    expect(sockets).toHaveLength(1);

    sockets[0]?.remoteClose();
    expect(client.isConnected()).toBe(false);

    await client.reconnectNow();
    await delay(20);

    expect(sockets.length).toBeGreaterThanOrEqual(2);
    expect(client.isConnected()).toBe(true);

    client.dispose();
  });
});
