# Using Xecutioner in React Native

`@xecutioner/react-native` connects to `@xecutioner/server` over WebSocket, exposes a semantic UI surface to the agent, and executes tap / scroll / input / navigate commands. You keep your app UI, navigation, and agent loop.

**Preferred API:** `Xecutioner.init` + `ExecutionerActions`  
**Low-level API:** `createUiClient` + `HostHooks` (demos, conformance, custom hosts)

Package: [`packages/react-native`](../packages/react-native)  
Demo: [`examples/rn-chat-demo`](../examples/rn-chat-demo)

## Install

```bash
pnpm add @xecutioner/react-native
# workspace:
# "@xecutioner/react-native": "workspace:*"
```

`react` / `react-native` are optional peer dependencies so unit tests can run without a native runtime.

## End-to-end flow

```
Your agent (Node)  --tools-->  @xecutioner/server (WS :8787/xecutioner)
                                      |
                               same sessionId
                                      |
                               Xecutioner.init in the RN app
                                      |
                    ExecutionerActions + NavigationAdapter + policy
```

## Minimal integration (preferred)

```ts
import { AppState, type AppStateStatus } from "react-native";
import {
  createReactNavigationAdapter,
  ExecutionerActions,
  Xecutioner,
  XecutionerPolicy,
} from "@xecutioner/react-native";

const actions = new ExecutionerActions();

function registerActions() {
  actions.onInput("email-input", {
    label: "Email",
    getValue: () => email,
    setValue: (text) => setEmail(text),
  });
  actions.onTap("submit-order", {
    label: "Submit order",
    onTap: () => submitOrder(),
  });
}

async function startXecutioner(sessionId: string) {
  registerActions();

  return Xecutioner.init({
    url: "ws://127.0.0.1:8787/xecutioner", // use wss:// in production
    sessionId,
    app: { name: "Shop", description: "Orders and checkout" },
    navigation: createReactNavigationAdapter({
      getRef: () => navigationRef,
    }),
    screens: [
      {
        id: "orders",
        title: "Orders",
        description: "List of past orders",
      },
      {
        id: "order_detail",
        title: "Order detail",
        description: "One order: items, status, tracking",
        params: { orderId: "string" },
        reachableFrom: ["orders"],
      },
      {
        id: "checkout",
        title: "Checkout",
        description: "Enter email and submit the order",
        reachableFrom: ["order_detail"],
      },
    ],
    actions,
    policy: new XecutionerPolicy({
      approvalElementPatterns: ["submit-order"],
      redactElementPatterns: ["*-password", "*-cvv"],
    }),
    subscribeAppResume: (handler) => {
      const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
        if (state === "active") handler();
      });
      return () => sub.remove();
    },
    onApprovalRequest: async () => {
      // Prompt the user; return false to block
      return true;
    },
    onAiActing: (acting) => setBanner(acting),
  });
}
```

## ExecutionerActions

Register interactive elements once. The registry builds snapshot nodes and dispatches commands — no per-app `performAction` switch required.

```ts
actions.onInput("search-input", {
  label: "Search query",
  visibleGetter: () => isSearchScreen,
  getValue: () => searchQuery,
  setValue: (text) => setSearchQuery(text),
});

actions.onTap("search-submit", {
  label: "Search",
  visibleGetter: () => isSearchScreen,
  onTap: () => performSearch(),
});

actions.onTap("terms-checkbox", {
  role: "checkbox",
  label: "I accept terms",
  checkedGetter: () => termsAccepted,
  onTap: () => setTermsAccepted((v) => !v),
});

actions.onScroll("feed-list", {
  label: "Activity feed",
  onScroll: async ({ direction, amount }) => {
    // Scroll your list ref
  },
});

// Sensitive fields are redacted in snapshots
actions.onInput("login-password", {
  label: "Password",
  sensitive: true,
  getValue: () => password,
  setValue: (text) => setPassword(text),
});
```

Escape hatches on `Xecutioner.init` config:

- `getRootNode` — fully custom host tree (registry still used for dispatch)
- `performAction` — fallback when the registry cannot handle an element/action

## Navigation

### Declared screen map

Register screens via `screens` so `ui_get_context` / `ui_navigate` work. Use stable `id` values.

### React Navigation adapter

```ts
createReactNavigationAdapter({
  getRef: () => navigationRef,
});
```

Helpers also exported: `collectRouteNames`, `extractTabNames`, `parseReactNavigationState`.

### Custom adapter

```ts
const navigation = {
  getState: () => ({ screenId: "orders", stack: ["orders"] }),
  getKnownRoutes: () => ["orders", "checkout"],
  navigate: async (screenId, params) => {
    /* navigationRef.navigate(...) */
  },
  back: async () => {
    /* navigationRef.goBack() */
  },
};
```

## Client policy (`XecutionerPolicy`)

Declarative wildcards (`*`, `?`) evaluated on the client before handlers run:

```ts
new XecutionerPolicy({
  approvalElementPatterns: ["payment-confirm-button", "delete-account-button", "transfer-funds-*"],
  denyElementPatterns: ["root-admin-*"],
  redactElementPatterns: ["*-card-cvv", "*-ssn"],
  approvalScreens: ["/payment"],
  denyScreens: ["/admin"],
});
```

Deny wins over approval. Backend policy still authorizes tool dispatch; client policy adds host-side guardrails and redaction.

## Observability

```ts
const unsubLog = xecutioner.logs.subscribe((msg) => console.log(msg));
const unsubConn = xecutioner.connectionStatus.subscribe((online) => {
  /* … */
});
const unsubActing = xecutioner.acting.subscribe((isActing) => {
  /* banner */
});
```

Log prefixes: `[WS]`, `[CMD]`, `[ACTION]`, `[POLICY]`.

## Session binding

- Prefer a backend-minted `sessionId`.
- Pass the **same** id to `Xecutioner.init` and to adapter tool binders / agent runners.
- Do not rely on client auto-generated `xec_*` ids unless the backend waits on `waitForClient` / `onSessionConnected` first.

## Lifecycle

| Call / stream                      | When                                                |
| ---------------------------------- | --------------------------------------------------- |
| `Xecutioner.init(config)`          | After navigation / actions are ready                |
| `connectOnInit` / `connect()`      | Connect to `url` (failures fall back to local mode) |
| `autoReconnect`                    | Reconnect on network loss                           |
| `subscribeAppResume`               | Reconnect when app returns to foreground            |
| `isConnected` / `connectionStatus` | Gate UI that depends on AI control                  |
| `dispose()`                        | On logout or tear-down                              |
| `executeLocal` / `tap` / `input`   | Tests and offline demos without a live server       |

## Low-level client (`createUiClient`)

For demos, conformance, or fully custom hosts:

```ts
const client = createUiClient({
  url: "ws://127.0.0.1:8787/xecutioner",
  sessionId,
  hooks: {
    getRootNode: buildHostTree,
    contextReader,
    performAction: onPerformAction,
  },
});
await client.connect();
```

Manual `HostUiNode` trees use stable `testID`s. Mark sensitive nodes with `xecutionerRedact: true`. See `examples/rn-chat-demo/src/integration.snippet.tsx` for a thin bridge pattern.

## Scripted E2E demo

```bash
pnpm --filter @xecutioner/rn-chat-demo start
```

Starts `@xecutioner/server`, connects a mock host over WebSocket, and runs a **scripted** multi-screen task (no model API key).

## What not to put in the RN client

- Model API keys
- Agent planning / chat UI
- Business logic that belongs on your server

Backend owns tools, server policy, and session routing. See [backend.md](./backend.md).
