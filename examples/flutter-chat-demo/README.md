# Flutter scripted UI demo

End-to-end style demo for `xecutioner_flutter` using a mock host UI tree — no device and no model API key.

Uses the **low-level** `createUiClient` + `executeLocal` path (no Node server). For the preferred app API (`Xecutioner.init` + `ExecutionerActions`), see the Flutter docs.

```bash
cd examples/flutter-chat-demo
dart pub get
dart run bin/run_demo.dart
dart test
```

**Docs:** [Flutter usage](../../docs/flutter.md) · [Backend usage](../../docs/backend.md)

For the full WebSocket + `@xecutioner/server` path, use `examples/rn-chat-demo` against the same protocol.
