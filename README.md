# Xecutioner

**Install once, and your existing agent can operate your app on every client stack.**

Xecutioner is a backend plugin plus thin client libraries that give any developer’s AI agent the ability to **see and operate their app’s UI** (tap, scroll, input, read screen). You keep your chat UI and product logic. Xecutioner owns UI tools, sessions, policy, and optional UI-tool agent runners.

## Positioning

| You own                       | Xecutioner owns                                                             |
| ----------------------------- | --------------------------------------------------------------------------- |
| Chat UI, product routes, auth | UI tools, protocol, session routing, execution                              |
| App business logic            | Snapshot serialization & action executors                                   |
| Host approval UI rendering    | When approval is required (server + client policy)                          |
| Model API keys                | Optional `createOpenAiAgent` / `createAnthropicAgent` / `runWithTools` loops |

### Non-goals

- Chat UI or bubbles
- Voice
- Model hosting
- Memory or RAG
- OS-level control of other apps
- Full agent products / planners (optional runners are UI-tool loops only)

## Architecture

```
Developer's agent (their loop, model, chat UI)
   │  tools: { ...ui.tools(sessionId), ...theirTools }
   ▼
@xecutioner/server
   ├─ Tool definitions (ui_tap, ui_scroll, ui_input, ui_read_screen, …)
   ├─ Session router (session-bound WebSocket dispatch)
   ├─ Policy presets (allow-all default; allowlist / denylist / rate-limit)
   ├─ Pending-command tracker
   └─ WebSocket channel (default :8787/xecutioner)
   ▼
@xecutioner/react-native                 xecutioner_flutter
   ├─ Xecutioner.init + ExecutionerActions  ├─ Xecutioner.init + ExecutionerActions
   ├─ createUiClient (low-level)            ├─ createUiClient (low-level)
   ├─ XecutionerPolicy + reconnect          ├─ XecutionerPolicy + reconnect + streams
   └─ React Navigation adapter              ├─ GoRouter / Navigator / GetX adapters
                                            └─ Optional host / inspector widgets
```

## Monorepo

```
packages/
  protocol/       # JSON Schema, generated types, shared helpers, tool defs
  server/         # plugin core, router, WS channel, policy, HTTP helpers
  adapters/       # vercel-ai, openai, anthropic exporters + agent runners
  react-native/   # RN / JS client (Xecutioner.init SDK + thin createUiClient)
  flutter/        # Dart / Flutter client (pub package; outside pnpm)
  testing/        # mocks, conformance fixtures, scripted agent, eval stubs
examples/
  rn-chat-demo/       # scripted E2E over WS (server + mock host; no model)
  flutter-chat-demo/  # Dart client scripted demo via executeLocal
spec/
  protocol-v0.1.md
docs/
  backend.md
  flutter.md
  react-native.md
```

Tooling: **pnpm** workspaces, **Turborepo**, **Biome**, **Vitest**, **Changesets**. Flutter client uses **Dart** (`dart pub` / `dart test`) and is not part of the pnpm workspace.

## Docs

| Guide                                                      | Audience                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| [docs/backend.md](docs/backend.md)                         | Start the server, bind `ui_*` tools, policy, session pairing             |
| [docs/flutter.md](docs/flutter.md)                         | Flutter SDK: `Xecutioner.init`, actions, adapters, policy                |
| [docs/react-native.md](docs/react-native.md)               | RN thin client: `createUiClient`, host tree, React Navigation            |
| [packages/flutter/README.md](packages/flutter/README.md)   | Detailed Flutter feature reference                                       |
| [spec/protocol-v0.1.md](spec/protocol-v0.1.md)             | Wire protocol                                                            |

## Quickstart

```bash
pnpm install
pnpm build
pnpm test
```

### Server

```ts
import { createXecutioner } from "@xecutioner/server";
import { createOpenAiAgent } from "@xecutioner/adapters/openai";

const x = createXecutioner({ port: 8787 });
await x.listen();

const agent = createOpenAiAgent(x.plugin, {
  apiKey: process.env.OPENAI_API_KEY!,
  model: "gpt-4o-mini",
});

await agent.run({ goal: "Open settings", sessionId });
```

Mint `sessionId` on the backend and pass the same value to the client. Clients connect to `ws://host:8787/xecutioner`.

### React Native (preferred SDK)

```ts
import {
  createReactNavigationAdapter,
  ExecutionerActions,
  Xecutioner,
} from "@xecutioner/react-native";

const actions = new ExecutionerActions();
actions.onTap("submit-order", { label: "Submit order", onTap: () => submit() });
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
  screens: [
    { id: "orders", title: "Orders", description: "List of past orders" },
  ],
  actions,
  onAiActing: (acting) => setBanner(acting),
});
```

Low-level `createUiClient` / `HostHooks` remains available for demos and custom hosts. Full guide: [docs/react-native.md](docs/react-native.md).

### Flutter (preferred SDK)

```dart
import 'package:xecutioner_flutter/xecutioner_flutter.dart';

final actions = ExecutionerActions();
actions.onTap('submit-order', label: 'Submit order', onTap: () => submit());
actions.onInput(
  'email-input',
  label: 'Email',
  getValue: () => emailController.text,
  setValue: (text) => emailController.text = text,
);

final xecutioner = await Xecutioner.init(
  XecutionerConfig(
    url: 'ws://localhost:8787/xecutioner',
    sessionId: sessionId,
    app: const AppInfo(name: 'Shop', description: 'Orders and checkout'),
    navigation: createGoRouterAdapter(
      CreateGoRouterAdapterOptions(getRouter: () => router),
    ),
    screens: const [
      ScreenDefinition(id: 'orders', title: 'Orders', description: 'List of past orders'),
    ],
    actions: actions,
    onAiActing: (acting) => setBanner(acting),
  ),
);
```

Low-level `createUiClient` / `HostHooks` remains available for demos and custom hosts. Full guide: [docs/flutter.md](docs/flutter.md).

```bash
cd packages/flutter && dart pub get && dart test
cd examples/flutter-chat-demo && dart pub get && dart run bin/run_demo.dart
```

### Demo (no device / no API key)

```bash
pnpm --filter @xecutioner/rn-chat-demo start
```

Runs a WebSocket server, connects a mock host UI tree, and a **scripted agent** completes a multi-screen task via UI tools (no model).

```bash
cd examples/flutter-chat-demo && dart run bin/run_demo.dart
```

Runs the same multi-screen task against the Dart client via `executeLocal` (no Node server required).

## Tools

| Tool             | Purpose                                  |
| ---------------- | ---------------------------------------- |
| `ui_read_screen` | Capture compact UI snapshot (untrusted)  |
| `ui_tap`         | Tap element by id                        |
| `ui_scroll`      | Scroll element / screen                  |
| `ui_input`       | Type into a text field                   |
| `ui_wait_for`    | Wait for element / label                 |
| `ui_get_context` | Current route/stack + known destinations |
| `ui_navigate`    | Go directly to a screen by id            |
| `ui_back`        | Pop one navigation step                  |

Adapters export the same definitions for **Vercel AI SDK**, **OpenAI**, and **Anthropic**. Optional runners: `createOpenAiAgent`, `createAnthropicAgent`, `runWithTools`.

## Protocol essentials

- Snapshot: `snapshotId`, screen/route, elements (`id`, `role`, `label`, `value`, `state`, `bounds`, `actions`, `children`)
- Commands: `callId`, `snapshotId`, `idempotencyKey`, `deadline`
- Errors: `stale_snapshot`, `element_not_found`, `not_actionable`, `blocked_by_policy`, `timeout`, `client_unavailable`, …
- Element addressing: developer stable IDs first, generated refs as fallback
- See [spec/protocol-v0.1.md](spec/protocol-v0.1.md)

## Security notes

- **Screen content is untrusted.** Snapshots are delimited and labeled before they enter model context.
- **Session binding.** Commands go only to the client that owns the session.
- **Backend policy** is the enforcement point for tool/action authorization. Default is allow-all (local demos); use allowlist / denylist / rate-limit presets in production hosts.
- **Client policy** (`XecutionerPolicy` on Flutter and RN) can require approval, deny, or redact by element/screen pattern.
- Never put model API keys or agent planning in client packages.

## Roadmap

1. **Reliability** — stale detection hardening, wait_for polish, virtualized lists, semantic app tools, readiness audit
2. **Safety** — richer policy engine, approvals UX, redaction rules, injection suite, audit log, kill switch
3. **Transport & scale** — stateless piggyback, Redis routing, MCP wrapper
4. **Clients** — Android, iOS, web (conformance-gated); deeper RN/Flutter host widgets
5. **DX** — docs polish, trace viewer, OpenTelemetry, publishing

## Success metrics

- Time to first successful AI-driven tap under 15 minutes
- Same backend across client stacks without backend changes
- Eval suite task success rate (targets set in Phase 2)
- Zero lost/duplicated actions under multi-instance load tests

## Contributing

1. Use **pnpm** and **Biome** only.
2. Put shared logic in `@xecutioner/protocol` helpers — **never duplicate** functions; extend with optional params instead.
3. Change JSON Schema before TypeScript wire types (`pnpm generate`).
4. Keep clients free of agent/model code.
5. Add Vitest coverage for protocol and dispatch paths; Flutter uses `dart test`.

```bash
pnpm lint
pnpm test
pnpm build
```
