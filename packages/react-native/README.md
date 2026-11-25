# @xecutioner/react-native

React Native / JS client for Xecutioner in-app UI control.

**Preferred API:** `Xecutioner.init` + `ExecutionerActions`  
**Usage guide:** [docs/react-native.md](../../docs/react-native.md) · Backend: [docs/backend.md](../../docs/backend.md)  
**Low-level:** `createUiClient` + `HostHooks` (demos / custom hosts)

## Quickstart

```ts
import { AppState, type AppStateStatus } from "react-native";
import {
  createReactNavigationAdapter,
  ExecutionerActions,
  Xecutioner,
  XecutionerPolicy,
} from "@xecutioner/react-native";

const actions = new ExecutionerActions();
actions.onTap("submit-order", {
  label: "Submit order",
  onTap: () => submitOrder(),
});
actions.onInput("email-input", {
  label: "Email",
  getValue: () => email,
  setValue: (text) => setEmail(text),
});

const xecutioner = await Xecutioner.init({
  url: "ws://localhost:8787/xecutioner",
  sessionId,
  app: { name: "Shop", description: "Orders and checkout" },
  navigation: createReactNavigationAdapter({ getRef: () => navigationRef }),
  screens: [{ id: "orders", title: "Orders", description: "List of past orders" }],
  actions,
  policy: new XecutionerPolicy({
    approvalElementPatterns: ["submit-order"],
    redactElementPatterns: ["*-password"],
  }),
  subscribeAppResume: (handler) => {
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state === "active") handler();
    });
    return () => sub.remove();
  },
  onAiActing: (acting) => setBanner(acting),
});
```

## API

| Export                                                    | Purpose                                               |
| --------------------------------------------------------- | ----------------------------------------------------- |
| `Xecutioner.init`                                         | Preferred SDK facade: connect, policy, local helpers  |
| `ExecutionerActions`                                      | Element registry (`onTap` / `onInput` / `onScroll`)   |
| `XecutionerPolicy`                                        | Client-side allow / approval / deny / redact patterns |
| `XecutionerCommands`                                      | Wire command builders for tests                       |
| `createUiClient`                                          | Low-level WebSocket client                            |
| `createAppContextReader` / `createReactNavigationAdapter` | Navigation context                                    |

Streams (subscribe / unsubscribe): `xecutioner.logs`, `xecutioner.acting`, `xecutioner.connectionStatus`.

Local helpers: `tap`, `input`, `scroll`, `navigate`, `back`, `readScreen`, `getContext`, `waitFor`, `executeLocal`.

## Demo

```bash
pnpm --filter @xecutioner/rn-chat-demo start
```
