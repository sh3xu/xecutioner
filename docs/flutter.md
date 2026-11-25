# Using Xecutioner in Flutter

The Flutter / Dart client (`xecutioner_flutter`) connects to `@xecutioner/server` over WebSocket, exposes a semantic UI surface to the agent, and executes tap / scroll / input / navigate commands. You keep your app UI, navigation, and agent loop.

**Preferred API:** `Xecutioner.init` + `ExecutionerActions`  
**Low-level API:** `createUiClient` + `HostHooks` (demos, conformance, custom hosts)

Package path: [`packages/flutter`](../packages/flutter)  
Feature reference: [`packages/flutter/README.md`](../packages/flutter/README.md)  
Demo: [`examples/flutter-chat-demo`](../examples/flutter-chat-demo)

## Install

Path dependency (monorepo):

```yaml
# pubspec.yaml
dependencies:
  xecutioner_flutter:
    path: ../packages/flutter # or your relative path
```

```bash
dart pub get
# or in a Flutter app:
flutter pub get
```

There is no hard dependency on `go_router` or GetX. Adapters are duck-typed / closure-based so unit tests run as pure Dart.

## End-to-end flow

```
Your agent (Node)  --tools-->  @xecutioner/server (WS :8787/xecutioner)
                                      |
                               same sessionId
                                      |
                               Xecutioner.init in the Flutter app
                                      |
                    ExecutionerActions + NavigationAdapter + policy
```

1. Backend listens and binds tools for a `sessionId`.
2. Flutter SDK connects with the **same** `sessionId`.
3. Agent calls `ui_*` tools; server forwards commands; client returns results.

## Minimal integration (preferred)

```dart
import 'package:xecutioner_flutter/xecutioner_flutter.dart';

late final Xecutioner xecutioner;
final actions = ExecutionerActions();

void registerActions() {
  actions.onInput(
    'email-input',
    label: 'Email',
    getValue: () => emailController.text,
    setValue: (text) => emailController.text = text,
  );
  actions.onTap(
    'submit-order',
    label: 'Submit order',
    onTap: () => submitOrder(),
  );
}

Future<void> startXecutioner({
  required String sessionId,
  required GoRouterLike router,
}) async {
  registerActions();

  xecutioner = await Xecutioner.init(
    XecutionerConfig(
      url: 'ws://127.0.0.1:8787/xecutioner', // use wss:// in production
      sessionId: sessionId,
      app: const AppInfo(
        name: 'Shop',
        description: 'Orders and checkout',
      ),
      navigation: createGoRouterAdapter(
        CreateGoRouterAdapterOptions(getRouter: () => router),
      ),
      screens: const [
        ScreenDefinition(
          id: 'orders',
          title: 'Orders',
          description: 'List of past orders',
        ),
        ScreenDefinition(
          id: 'order_detail',
          title: 'Order detail',
          description: 'One order: items, status, tracking',
          params: {'orderId': 'string'},
          reachableFrom: ['orders'],
        ),
        ScreenDefinition(
          id: 'checkout',
          title: 'Checkout',
          description: 'Enter email and submit the order',
          reachableFrom: ['order_detail'],
        ),
      ],
      actions: actions,
      policy: const XecutionerPolicy(
        approvalElementPatterns: ['submit-order'],
        redactElementPatterns: ['*-password', '*-cvv'],
      ),
      onApprovalRequest: (request) async {
        // Prompt the user; return false to block
        return true;
      },
      onAiActing: (acting) {
        // Optional: show "AI is acting" banner
      },
    ),
  );
}

void stopXecutioner() {
  xecutioner.dispose();
}
```

## ExecutionerActions

Register interactive elements once. The registry builds snapshot nodes and dispatches commands — no per-app `performAction` switch required.

```dart
actions.onInput(
  'search-input',
  label: 'Search query',
  visibleGetter: () => isSearchScreen,
  getValue: () => searchController.text,
  setValue: (text) => searchController.text = text,
);

actions.onTap(
  'search-submit',
  label: 'Search',
  visibleGetter: () => isSearchScreen,
  onTap: () => performSearch(),
);

actions.onTap(
  'terms-checkbox',
  role: 'checkbox',
  label: 'I accept terms',
  checkedGetter: () => termsAccepted,
  onTap: () => termsAccepted = !termsAccepted,
);

actions.onScroll(
  'feed-list',
  label: 'Activity feed',
  onScroll: ({direction, amount}) async {
    // Scroll your list controller
  },
);

// Sensitive fields are redacted in snapshots
actions.onInput(
  'login-password',
  label: 'Password',
  sensitive: true,
  getValue: () => passwordController.text,
  setValue: (text) => passwordController.text = text,
);
```

Escape hatches on `XecutionerConfig`:

- `getRootNode` — fully custom host tree (registry still used for dispatch)
- `performAction` — fallback when the registry cannot handle an element/action

## Navigation adapters

### Declared screen map

Register screens the agent should know about (`ui_get_context` / `ui_navigate`). Use stable `id` values that match what you pass to `navigate`.

### GoRouter

`createGoRouterAdapter` takes a duck-typed `GoRouterLike` (no hard `go_router` dependency):

```dart
final navigation = createGoRouterAdapter(
  CreateGoRouterAdapterOptions(getRouter: () => router),
);
```

### Navigator 1.0 (named routes)

```dart
final navigatorKey = GlobalKey<NavigatorState>();
final navigatorObserver = ExecutionerNavigatorObserver();

MaterialApp(
  navigatorKey: navigatorKey,
  navigatorObservers: [navigatorObserver],
  routes: myRoutes,
);

final navigation = createNavigatorAdapter(
  CreateNavigatorAdapterOptions(
    navigatorKey: navigatorKey,
    observer: navigatorObserver,
  ),
);
```

### GetX

```dart
final navigation = createGetXAdapter(
  CreateGetXAdapterOptions(
    currentRoute: () => Get.currentRoute,
    toNamed: (route, {arguments}) async =>
        Get.toNamed(route, arguments: arguments),
    back: () async => Get.back(),
    knownRoutes: () => ['/home', '/search', '/profile'],
  ),
);
```

### Custom adapter

```dart
NavigationAdapter(
  getState: () => RuntimeNavState(
    screenId: 'orders',
    stack: const ['orders'],
  ),
  getKnownRoutes: () => const ['orders', 'checkout'],
  navigate: (screenId, [params]) async { /* router.go(...) */ },
  back: () async { /* router.pop() */ },
);
```

## Client policy (`XecutionerPolicy`)

Declarative wildcards (`*`, `?`) evaluated on the client before handlers run:

```dart
const policy = XecutionerPolicy(
  approvalElementPatterns: [
    'payment-confirm-button',
    'delete-account-button',
    'transfer-funds-*',
  ],
  denyElementPatterns: ['root-admin-*'],
  redactElementPatterns: ['*-card-cvv', '*-ssn'],
  approvalScreens: ['/payment'],
  denyScreens: ['/admin'],
);
```

Deny wins over approval. Backend policy still authorizes tool dispatch; client policy adds host-side guardrails and redaction.

## Observability

```dart
xecutioner.logs.listen((msg) => debugPrint(msg));
xecutioner.connectionStatus.listen((online) { /* … */ });
xecutioner.acting.listen((isActing) { /* banner */ });
```

Log prefixes: `[WS]`, `[CMD]`, `[ACTION]`, `[POLICY]`.

Optional widgets: `XecutionerHost`, `XecutionerInspector` (debug overlay).

## Session binding

- Prefer a backend-minted `sessionId` (chat session, auth session, booking id, etc.).
- Pass the **same** id to `Xecutioner.init` and to `createOpenAiAgent` / `createVercelAiUiTools`.
- Do not rely on client auto-generated `xec_*` ids unless the backend observes `listOnlineSessions()` / `onSessionConnected` before binding tools.
- Commands for another session are never delivered to this client.

## Lifecycle

| Call / stream                    | When                                                                |
| -------------------------------- | ------------------------------------------------------------------- |
| `Xecutioner.init(config)`        | After router / actions are ready                                    |
| `connectOnInit` / `connect()`    | Connect to `url` (failures fall back to local mode)                 |
| `autoReconnect`                  | Reconnect on network loss; also on `AppLifecycleState.resumed`      |
| `isConnected` / `connectionStatus` | Gate UI that depends on AI control                                |
| `dispose()`                      | On logout or tear-down                                              |
| `executeLocal` / `tap` / `input` | Tests and offline demos without a live server                       |

## Low-level client (`createUiClient`)

For demos, conformance, or fully custom hosts:

```dart
final client = createUiClient(
  UiClientOptions(
    url: 'ws://127.0.0.1:8787/xecutioner',
    sessionId: sessionId,
    hooks: HostHooks(
      getRootNode: buildHostTree,
      contextReader: contextReader,
      performAction: onPerformAction,
    ),
  ),
);
await client.connect();
```

Manual `HostUiNode` trees use stable `testID`s. Mark sensitive nodes with `xecutionerRedact: true`. The package demo (`examples/flutter-chat-demo`) uses this path with `executeLocal`.

## Local demo (no server)

```bash
cd examples/flutter-chat-demo
dart pub get
dart run bin/run_demo.dart
dart test
```

Exercises context → navigate → input → tap via `executeLocal` against a mock host tree.

## Package tests

```bash
cd packages/flutter
dart pub get
dart test
```

## What not to put in the Flutter client

- Model API keys
- Agent planning / chat UI
- Business logic that belongs on your server

Backend owns tools, server policy, and session routing. See [backend.md](./backend.md).
