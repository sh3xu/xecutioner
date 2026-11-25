# RN scripted UI demo

End-to-end demo of `@xecutioner/server` + thin client hooks completing a multi-screen task **without** a model API key or chat UI.

```bash
pnpm --filter @xecutioner/rn-chat-demo start
```

Flow: list → order detail → checkout (email + submit), driven by `runScriptedAgent` calling `ui_*` tools over WebSocket.

See `src/integration.snippet.tsx` for the ~10-line React Native bridge pattern.

**Docs:** [React Native usage](../../docs/react-native.md) · [Backend usage](../../docs/backend.md)
