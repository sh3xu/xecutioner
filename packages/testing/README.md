# @xecutioner/testing

Mocks, conformance fixtures, scripted agent runner, and eval harness stubs for Xecutioner.

## Install

```bash
pnpm add @xecutioner/testing
# workspace:
# "@xecutioner/testing": "workspace:*"
```

## Exports

| Export | Purpose |
| ------ | ------- |
| `createMockUiClient` | In-memory / WS mock host for tests |
| `runScriptedAgent` | Ordered `ui_*` steps without a model |
| `loadFixture` / `runConformanceFixtures` | Protocol handshake/command/result checks |
| `SAMPLE_EVAL_TASKS` / `computeEvalMetrics` | Lightweight eval task stubs |

## Scripted agent

```ts
import { runScriptedAgent } from "@xecutioner/testing";

const results = await runScriptedAgent({
  invoke: (name, args) => plugin.invokeTool(sessionId, name, args),
  steps: [
    { tool: "ui_get_context", args: {} },
    { tool: "ui_navigate", args: { screenId: "checkout" } },
    { tool: "ui_input", args: { elementId: "email-input", text: "a@b.com" } },
    { tool: "ui_tap", args: { elementId: "submit-order" } },
  ],
});
```

Used by `examples/rn-chat-demo` for end-to-end coverage without an LLM.

## Conformance

Fixtures under `fixtures/` validate wire shapes. Extend the harness here instead of one-off runners in other packages.
