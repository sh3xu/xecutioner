import { validateCommand } from "@xecutioner/protocol";
import { afterEach, describe, expect, it } from "vitest";
import type { NavigationAdapter } from "../navigation/types.js";
import {
  type ExecutionerActionException,
  ExecutionerActions,
  ExecutionerElement,
  Xecutioner,
  XecutionerCommands,
  XecutionerPolicy,
  xecutionerPatternMatches,
} from "./index.js";

const instances: Xecutioner[] = [];

afterEach(() => {
  while (instances.length) {
    instances.pop()?.dispose();
  }
});

async function initLocal(config: Parameters<typeof Xecutioner.init>[0] = {}): Promise<Xecutioner> {
  const x = await Xecutioner.init({ connectOnInit: false, ...config });
  instances.push(x);
  return x;
}

describe("ExecutionerActions", () => {
  it("dispatches tap to the registered handler", async () => {
    const actions = new ExecutionerActions();
    let taps = 0;
    actions.onTap("btn", {
      label: "Go",
      onTap: () => {
        taps += 1;
      },
    });

    await actions.dispatch({ action: "tap", elementId: "btn" });
    expect(taps).toBe(1);
  });

  it("dispatches input through a bound setter", async () => {
    const actions = new ExecutionerActions();
    let value: string | undefined;
    actions.onInput("field", {
      getValue: () => value,
      setValue: (text) => {
        value = text;
      },
    });

    await actions.dispatch({ action: "input", elementId: "field", text: "hello" });
    expect(value).toBe("hello");
  });

  it("throws element_not_found for unknown ids", async () => {
    const actions = new ExecutionerActions();
    await expect(actions.dispatch({ action: "tap", elementId: "nope" })).rejects.toMatchObject({
      code: "element_not_found",
    } satisfies Partial<ExecutionerActionException>);
  });

  it("throws not_actionable when no handler is registered", async () => {
    const actions = new ExecutionerActions();
    actions.add(new ExecutionerElement({ id: "view", role: "view" }));
    await expect(actions.dispatch({ action: "tap", elementId: "view" })).rejects.toMatchObject({
      code: "not_actionable",
    });
  });

  it("supports suffix matching like the protocol finder", async () => {
    const actions = new ExecutionerActions();
    let taps = 0;
    actions.onTap("home:search-tab", {
      onTap: () => {
        taps += 1;
      },
    });

    await actions.dispatch({ action: "tap", elementId: "search-tab" });
    expect(taps).toBe(1);
  });

  it("toHostUiNodes exposes role, value and redaction", () => {
    const actions = new ExecutionerActions();
    actions.onInput("password", {
      role: "textbox",
      sensitive: true,
      getValue: () => "s3cret",
      setValue: () => undefined,
    });
    actions.onTap("ok", { label: "OK", onTap: () => undefined });

    const nodes = actions.toHostUiNodes();
    expect(nodes).toHaveLength(2);
    const password = nodes.find((n) => n.testID === "password");
    expect(password?.xecutionerRedact).toBe(true);
    expect(password?.accessibilityRole).toBe("textbox");
    expect(password?.actions).toContain("input");

    const ok = nodes.find((n) => n.testID === "ok");
    expect(ok?.accessibilityLabel).toBe("OK");
    expect(ok?.actions).toContain("tap");
  });
});

describe("XecutionerPolicy", () => {
  it("matches glob patterns", () => {
    expect(xecutionerPatternMatches("btn-*", "btn-submit")).toBe(true);
    expect(xecutionerPatternMatches("btn-?", "btn-a")).toBe(true);
    expect(xecutionerPatternMatches("exact", "exact")).toBe(true);
    expect(xecutionerPatternMatches("btn-*", "other")).toBe(false);
  });

  it("deny wins over approval", () => {
    const policy = new XecutionerPolicy({
      approvalElementPatterns: ["pay-*"],
      denyElementPatterns: ["pay-delete*"],
    });
    expect(policy.checkElement("pay-delete-card")).toBe("deny");
    expect(policy.checkElement("pay-confirm")).toBe("approval");
    expect(policy.checkElement("other")).toBe("allow");
  });
});

describe("XecutionerCommands", () => {
  it("builders produce valid protocol commands", () => {
    const commands = [
      XecutionerCommands.tap("a"),
      XecutionerCommands.input("b", "text"),
      XecutionerCommands.scroll("c", { direction: "down", amount: 100 }),
      XecutionerCommands.navigate("/home", { params: { x: 1 } }),
      XecutionerCommands.back(),
      XecutionerCommands.readScreen(),
      XecutionerCommands.getContext(),
      XecutionerCommands.waitFor({ elementId: "d", timeoutMs: 500 }),
    ];
    for (const command of commands) {
      const result = validateCommand(command);
      expect(result.ok, command.action).toBe(true);
    }
  });
});

describe("Xecutioner facade (local mode)", () => {
  it("executes tap/input/read through the real executor", async () => {
    const x = await initLocal();
    let taps = 0;
    let value: string | undefined;
    x.actions.onTap("btn", {
      label: "Go",
      onTap: () => {
        taps += 1;
      },
    });
    x.actions.onInput("field", {
      getValue: () => value,
      setValue: (text) => {
        value = text;
      },
    });

    const tapResult = await x.tap("btn");
    expect(tapResult.ok).toBe(true);
    expect(taps).toBe(1);

    const inputResult = await x.input("field", "abc");
    expect(inputResult.ok).toBe(true);
    expect(value).toBe("abc");

    const readResult = await x.readScreen();
    expect(readResult.ok).toBe(true);
    const ids =
      readResult.snapshot?.elements.flatMap((e) => [
        e.id,
        ...(e.children?.map((c) => c.id) ?? []),
      ]) ?? [];
    expect(ids).toContain("btn");
    expect(ids).toContain("field");
  });

  it("policy deny blocks element actions", async () => {
    const x = await initLocal({
      policy: new XecutionerPolicy({ denyElementPatterns: ["secret-*"] }),
    });
    let taps = 0;
    x.actions.onTap("secret-btn", {
      onTap: () => {
        taps += 1;
      },
    });

    const result = await x.tap("secret-btn");
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("blocked_by_policy");
    expect(taps).toBe(0);
  });

  it("policy approval delegates to the approval hook", async () => {
    let asked = 0;
    const x = await initLocal({
      policy: new XecutionerPolicy({ approvalElementPatterns: ["pay-*"] }),
      onApprovalRequest: async () => {
        asked += 1;
        return false;
      },
    });
    let taps = 0;
    x.actions.onTap("pay-now", {
      onTap: () => {
        taps += 1;
      },
    });

    const result = await x.tap("pay-now");
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("blocked_by_policy");
    expect(asked).toBeGreaterThan(0);
    expect(taps).toBe(0);
  });

  it("navigates through a supplied adapter and rejects unknown screens", async () => {
    let current = "/home";
    const navigated: string[] = [];
    const navigation: NavigationAdapter = {
      getState: () => ({
        screenId: current,
        stack: [current],
      }),
      getKnownRoutes: () => ["/home", "/search"],
      navigate: async (screenId) => {
        navigated.push(screenId);
        current = screenId;
      },
      back: async () => {
        current = "/home";
      },
    };

    const x = await initLocal({
      navigation,
      screens: [
        {
          id: "/search",
          title: "Search",
          description: "Search screen",
        },
      ],
    });

    const ok = await x.navigate("/search");
    expect(ok.ok).toBe(true);
    expect(navigated).toEqual(["/search"]);

    const bad = await x.navigate("/nope");
    expect(bad.ok).toBe(false);
    expect(bad.errorCode).toBe("unknown_screen");

    const context = await x.getContext();
    expect(context.ok).toBe(true);
    const destIds = context.appContext?.destinations.map((d) => d.id) ?? [];
    expect(destIds).toEqual(expect.arrayContaining(["/home", "/search"]));
  });

  it("screen policy patterns mark declared screens", async () => {
    let navigated = 0;
    const navigation: NavigationAdapter = {
      getState: () => ({ screenId: "/home", stack: ["/home"] }),
      getKnownRoutes: () => ["/home", "/admin"],
      navigate: async () => {
        navigated += 1;
      },
      back: async () => undefined,
    };

    const x = await initLocal({
      policy: new XecutionerPolicy({ denyScreens: ["/admin*"] }),
      navigation,
      screens: [
        {
          id: "/admin",
          title: "Admin",
          description: "Admin screen",
        },
      ],
    });

    const result = await x.navigate("/admin");
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("blocked_by_policy");
    expect(navigated).toBe(0);
  });
});
