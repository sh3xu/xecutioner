/** Client-side policy decisions for element actions and screen navigation. */
export type XecutionerPolicyDecision = "allow" | "approval" | "deny";

/**
 * Glob-style pattern matcher: `*` matches any sequence, `?` one character.
 * Patterns are matched against the whole value (case-sensitive).
 */
export function xecutionerPatternMatches(pattern: string, value: string): boolean {
  if (pattern === value) {
    return true;
  }
  if (!pattern.includes("*") && !pattern.includes("?")) {
    return false;
  }

  let regex = "^";
  for (const ch of pattern) {
    if (ch === "*") {
      regex += ".*";
    } else if (ch === "?") {
      regex += ".";
    } else {
      regex += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  regex += "$";
  return new RegExp(regex).test(value);
}

export type XecutionerPolicyOptions = {
  /** Element ids requiring user approval before tap/input/scroll. */
  approvalElementPatterns?: string[];
  /** Element ids that must never be actuated. */
  denyElementPatterns?: string[];
  /** Element ids whose snapshot label/value must be redacted. */
  redactElementPatterns?: string[];
  /** Screen ids requiring approval before navigation. */
  approvalScreens?: string[];
  /** Screen ids that must never be navigated to. */
  denyScreens?: string[];
};

/**
 * Declarative allow / approval / deny / redact rules evaluated on the client.
 */
export class XecutionerPolicy {
  readonly approvalElementPatterns: string[];
  readonly denyElementPatterns: string[];
  readonly redactElementPatterns: string[];
  readonly approvalScreens: string[];
  readonly denyScreens: string[];

  static readonly permissive = new XecutionerPolicy();

  constructor(options: XecutionerPolicyOptions = {}) {
    this.approvalElementPatterns = options.approvalElementPatterns ?? [];
    this.denyElementPatterns = options.denyElementPatterns ?? [];
    this.redactElementPatterns = options.redactElementPatterns ?? [];
    this.approvalScreens = options.approvalScreens ?? [];
    this.denyScreens = options.denyScreens ?? [];
  }

  private anyMatch(patterns: string[], value: string): boolean {
    return patterns.some((pattern) => xecutionerPatternMatches(pattern, value));
  }

  /** Decision for an element action. Deny wins over approval. */
  checkElement(elementId: string): XecutionerPolicyDecision {
    if (this.anyMatch(this.denyElementPatterns, elementId)) {
      return "deny";
    }
    if (this.anyMatch(this.approvalElementPatterns, elementId)) {
      return "approval";
    }
    return "allow";
  }

  /** Decision for navigating to a screen. */
  checkScreen(screenId: string): XecutionerPolicyDecision {
    if (this.anyMatch(this.denyScreens, screenId)) {
      return "deny";
    }
    if (this.anyMatch(this.approvalScreens, screenId)) {
      return "approval";
    }
    return "allow";
  }

  /** Whether snapshot output for this element must be redacted. */
  shouldRedact(elementId: string): boolean {
    return this.anyMatch(this.redactElementPatterns, elementId);
  }
}
