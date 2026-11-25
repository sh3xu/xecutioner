import type { Command, CommandResult, Snapshot } from "@xecutioner/protocol";
import { createUiClient, type UiClient } from "../client.js";
import { type ExecuteContext, executeCommand } from "../executors.js";
import { createAppContextReader } from "../navigation/context-reader.js";
import type { AppInfo, NavigationAdapter, ScreenDefinition } from "../navigation/types.js";
import type { ApprovalRequest, HostHooks, HostUiNode, PerformActionRequest } from "../types.js";
import { ExecutionerActions } from "./actions.js";
import { XecutionerCommands } from "./commands.js";
import { Emitter, type Observable } from "./observable.js";
import { XecutionerPolicy } from "./policy.js";

export type XecutionerConfig = {
  /** App metadata sent in get_context. Defaults to a generic host app. */
  app?: AppInfo;
  /**
   * WebSocket URL of the Xecutioner server. When omitted the SDK runs in
   * local-only mode: executeLocal and convenience methods still work.
   */
  url?: string;
  /** Session id for the handshake. Auto-generated when omitted. */
  sessionId?: string;
  /** Framework navigation bridge (React Navigation / custom). */
  navigation?: NavigationAdapter;
  /** Developer-declared screen map. */
  screens?: ScreenDefinition[];
  /** Element registry. When omitted a fresh ExecutionerActions is created. */
  actions?: ExecutionerActions;
  /** Client-side allow / approval / deny / redact rules. */
  policy?: XecutionerPolicy;
  /**
   * Escape hatch: fully custom host tree. When set, the action registry is
   * still used for dispatch but not for snapshot nodes.
   */
  getRootNode?: () => HostUiNode | null | undefined;
  /**
   * Escape hatch: custom action dispatch when the registry cannot handle a
   * request (unknown element or unsupported action).
   */
  performAction?: (request: PerformActionRequest) => Promise<void>;
  /** User approval prompt hook for policy `approval` decisions. */
  onApprovalRequest?: (payload: ApprovalRequest) => Promise<boolean>;
  onAiActing?: (acting: boolean) => void;
  /** Connect to url during init. Failures are logged; SDK stays in local mode. */
  connectOnInit?: boolean;
  /** Extra handshake clientInfo fields (platform, version, ...). */
  clientInfo?: Record<string, unknown>;
  /** Automatically reconnect on network loss. Default true. */
  autoReconnect?: boolean;
  /** Initial backoff delay before reconnecting (ms). */
  initialReconnectDelayMs?: number;
  /** Maximum backoff delay between reconnection attempts (ms). */
  maxReconnectDelayMs?: number;
  /**
   * Optional resume subscription (e.g. React Native AppState). Returning to
   * the foreground triggers reconnect. Return an unsubscribe function.
   */
  subscribeAppResume?: (handler: () => void) => () => void;
  /** Inject WebSocket for tests / React Native polyfills. */
  WebSocketImpl?: typeof WebSocket;
};

function generateSessionId(): string {
  const now = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `xec_${now}_${rand}`;
}

/** Plug-and-play Xecutioner host SDK for React Native / JS. */
export class Xecutioner {
  readonly config: XecutionerConfig;
  /** Element registry backing snapshots and action dispatch. */
  readonly actions: ExecutionerActions;

  private readonly hooks: HostHooks;
  private readonly localCtx: ExecuteContext;
  private readonly logEmitter = new Emitter<string>();
  private readonly actingEmitter = new Emitter<boolean>();
  private readonly connectionEmitter = new Emitter<boolean>();

  private client: UiClient | null = null;
  private sessionIdValue: string | null = null;
  private disposed = false;
  private actingFlag = false;
  private unsubscribeAppResume: (() => void) | undefined;

  private constructor(config: XecutionerConfig) {
    this.config = config;
    this.actions = config.actions ?? new ExecutionerActions();
    this.hooks = this.buildHooks();

    let lastSnapshot: Snapshot | null = null;
    this.localCtx = {
      hooks: this.hooks,
      get lastSnapshot() {
        return lastSnapshot;
      },
      setLastSnapshot(snapshot) {
        lastSnapshot = snapshot;
      },
    };

    if (config.subscribeAppResume) {
      this.unsubscribeAppResume = config.subscribeAppResume(() => {
        this.handleAppResume();
      });
    }
  }

  /** Human-readable event log (connect, dispatch misses, policy decisions). */
  get logs(): Observable<string> {
    return this.logEmitter;
  }

  /** Emits whenever the host is executing an AI command. */
  get acting(): Observable<boolean> {
    return this.actingEmitter;
  }

  get isActing(): boolean {
    return this.actingFlag;
  }

  /** Emits connection state changes (`true` when connected). */
  get connectionStatus(): Observable<boolean> {
    return this.connectionEmitter;
  }

  /** The connected client, when a url was provided. */
  getClient(): UiClient | null {
    return this.client;
  }

  /** Session id used for the handshake (null until connect). */
  get sessionId(): string | null {
    return this.sessionIdValue;
  }

  /** Whether a remote client is currently connected. */
  get isConnected(): boolean {
    return this.client?.isConnected() ?? false;
  }

  static async init(config: XecutionerConfig = {}): Promise<Xecutioner> {
    const xecutioner = new Xecutioner(config);
    const connectOnInit = config.connectOnInit !== false;
    if (connectOnInit && config.url) {
      try {
        await xecutioner.connect();
      } catch (error) {
        xecutioner.log(`connect failed (${String(error)}); running in local mode`);
      }
    }
    return xecutioner;
  }

  /** (Re)connect to the configured server. Safe to call again. */
  async connect(): Promise<void> {
    const url = this.config.url;
    if (!url) {
      throw new Error("xecutioner: no server url configured");
    }
    this.sessionIdValue ??= this.config.sessionId ?? generateSessionId();
    this.client ??= createUiClient({
      url,
      sessionId: this.sessionIdValue,
      hooks: this.hooks,
      protocols: ["xecutioner"],
      clientInfo: this.config.clientInfo,
      autoReconnect: this.config.autoReconnect !== false,
      initialReconnectDelayMs: this.config.initialReconnectDelayMs ?? 1_000,
      maxReconnectDelayMs: this.config.maxReconnectDelayMs ?? 30_000,
      WebSocketImpl: this.config.WebSocketImpl,
      onLog: (msg) => this.log(msg),
      onConnectionStatusChanged: (connected) => {
        if (!this.disposed) {
          this.connectionEmitter.emit(connected);
          this.log(
            connected
              ? `[STATUS] Connected to ${url} (session ${this.sessionIdValue})`
              : "[STATUS] Connection lost; will attempt reconnect",
          );
        }
      },
    });
    await this.client.connect();
    this.log(`connected to ${url} (session ${this.sessionIdValue})`);
  }

  disconnect(): void {
    this.client?.disconnect();
    this.log("disconnected");
  }

  /** Trigger an immediate reconnection attempt. */
  async reconnect(): Promise<void> {
    if (this.client) {
      await this.client.reconnectNow();
    } else {
      await this.connect();
    }
  }

  /** Host-visible resume hook (wire via subscribeAppResume / AppState). */
  handleAppResume(): void {
    if (this.disposed || this.isConnected || this.config.autoReconnect === false) {
      return;
    }
    this.log("app resumed to foreground: triggering reconnect");
    void this.client?.reconnectNow();
  }

  /**
   * Execute a command locally — identical code path to remote commands,
   * without requiring a server connection.
   */
  executeLocal(command: Command): Promise<CommandResult> {
    return executeCommand(command, this.localCtx);
  }

  tap(elementId: string, options?: { snapshotId?: string }): Promise<CommandResult> {
    return this.executeLocal(XecutionerCommands.tap(elementId, options));
  }

  input(
    elementId: string,
    text: string,
    options?: { snapshotId?: string },
  ): Promise<CommandResult> {
    return this.executeLocal(XecutionerCommands.input(elementId, text, options));
  }

  scroll(
    elementId: string,
    options?: {
      direction?: "up" | "down" | "left" | "right";
      amount?: number;
      snapshotId?: string;
    },
  ): Promise<CommandResult> {
    return this.executeLocal(XecutionerCommands.scroll(elementId, options));
  }

  navigate(
    screenId: string,
    options?: { params?: Record<string, unknown> },
  ): Promise<CommandResult> {
    return this.executeLocal(XecutionerCommands.navigate(screenId, options));
  }

  back(): Promise<CommandResult> {
    return this.executeLocal(XecutionerCommands.back());
  }

  readScreen(): Promise<CommandResult> {
    return this.executeLocal(XecutionerCommands.readScreen());
  }

  getContext(options?: { maxDestinations?: number }): Promise<CommandResult> {
    return this.executeLocal(XecutionerCommands.getContext(options));
  }

  waitFor(options?: {
    elementId?: string;
    labelContains?: string;
    timeoutMs?: number;
  }): Promise<CommandResult> {
    return this.executeLocal(XecutionerCommands.waitFor(options));
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribeAppResume?.();
    this.unsubscribeAppResume = undefined;
    this.client?.dispose();
    this.client = null;
    this.actingEmitter.close();
    this.connectionEmitter.close();
    this.logEmitter.close();
  }

  private log(message: string): void {
    if (this.disposed) {
      return;
    }
    this.logEmitter.emit(`[xecutioner] ${message}`);
  }

  private buildHooks(): HostHooks {
    const app = this.config.app ?? {
      name: "app",
      description: "Host application",
    };
    const reader = createAppContextReader({
      app,
      navigation: this.config.navigation,
      screens: this.effectiveScreens(),
    });
    return {
      getRootNode: () => this.getRootNode(),
      performAction: (request) => this.performAction(request),
      getScreenMeta: () => this.getScreenMeta(),
      contextReader: reader,
      navigation: this.config.navigation,
      onAiActing: (next) => this.onAiActing(next),
      onApprovalRequest: (request) => this.onApprovalRequest(request),
    };
  }

  private effectiveScreens(): ScreenDefinition[] {
    const screens = this.config.screens ?? [];
    const policy = this.config.policy ?? XecutionerPolicy.permissive;
    return screens.map((screen) => {
      if (screen.policy) {
        return screen;
      }
      const decision = policy.checkScreen(screen.id);
      if (decision === "allow") {
        return screen;
      }
      return {
        ...screen,
        policy: decision === "deny" ? "deny" : "approval",
      };
    });
  }

  private getRootNode(): HostUiNode | null {
    const override = this.config.getRootNode;
    if (override) {
      return override() ?? null;
    }

    const nodes = this.actions.toHostUiNodes();
    this.applyRedaction(nodes);
    if (nodes.length === 0) {
      return null;
    }

    return {
      testID: "xecutioner-root",
      accessibilityLabel: "Xecutioner UI",
      accessibilityRole: "summary",
      props: { source: "xecutioner_registry" },
      children: nodes,
    };
  }

  private applyRedaction(nodes: HostUiNode[]): void {
    const policy = this.config.policy ?? XecutionerPolicy.permissive;
    const visit = (node: HostUiNode) => {
      const id = node.testID;
      if (id && policy.shouldRedact(id)) {
        node.xecutionerRedact = true;
      }
      node.children?.forEach(visit);
    };
    nodes.forEach(visit);
  }

  private getScreenMeta(): { screen?: string; route?: string } {
    const state = this.config.navigation?.getState();
    if (!state) {
      return {};
    }
    return {
      screen: state.screenId,
      route: state.stack.length > 0 ? state.stack[state.stack.length - 1] : state.screenId,
    };
  }

  private async performAction(request: PerformActionRequest): Promise<void> {
    this.log(
      `[ACTION] Dispatching "${request.action}" on "${request.elementId}"${
        request.text != null ? ` (text="${request.text}")` : ""
      }`,
    );
    try {
      await this.actions.dispatch(request);
      this.log(`[ACTION] Handled "${request.action}" on "${request.elementId}" successfully`);
    } catch (error) {
      const fallback = this.config.performAction;
      if (!fallback) {
        this.log(`[ACTION] Failed "${request.action}" on "${request.elementId}": ${String(error)}`);
        throw error;
      }
      this.log(
        `[ACTION] Registry miss for "${request.action}" on "${request.elementId}" (${String(error)}); delegating to host fallback performAction`,
      );
      await fallback(request);
      this.log("[ACTION] Handled by fallback performAction");
    }
  }

  private async onApprovalRequest(request: ApprovalRequest): Promise<boolean> {
    const policy = this.config.policy ?? XecutionerPolicy.permissive;
    const elementId = request.elementId;
    if (elementId) {
      const decision = policy.checkElement(elementId);
      if (decision === "deny") {
        this.log(`[POLICY] BLOCKED BY POLICY: element "${elementId}" is denied`);
        return false;
      }
      if (decision === "approval") {
        this.log(`[POLICY] USER APPROVAL REQUIRED for element "${elementId}"`);
        const handler = this.config.onApprovalRequest;
        if (handler) {
          const approved = await handler(request);
          this.log(
            `[POLICY] User approval result for "${elementId}": ${approved ? "ALLOWED" : "DENIED"}`,
          );
          return approved;
        }
        this.log(
          `[POLICY] No onApprovalRequest handler provided; allowing "${elementId}" by default`,
        );
        return true;
      }
    }

    const screenId = request.screenId;
    if (request.action === "navigate" && screenId) {
      const decision = policy.checkScreen(screenId);
      if (decision === "deny") {
        this.log(`[POLICY] BLOCKED BY POLICY: screen "${screenId}" is denied`);
        return false;
      }
      if (decision === "approval") {
        this.log(`[POLICY] USER APPROVAL REQUIRED for navigation to "${screenId}"`);
        const handler = this.config.onApprovalRequest;
        if (handler) {
          const approved = await handler(request);
          this.log(
            `[POLICY] User approval result for screen "${screenId}": ${approved ? "ALLOWED" : "DENIED"}`,
          );
          return approved;
        }
        this.log(
          `[POLICY] No onApprovalRequest handler provided; allowing screen "${screenId}" by default`,
        );
        return true;
      }
    }

    const handler = this.config.onApprovalRequest;
    if (handler) {
      return handler(request);
    }
    return true;
  }

  private onAiActing(next: boolean): void {
    this.actingFlag = next;
    this.actingEmitter.emit(next);
    this.config.onAiActing?.(next);
  }
}
