import type { UiElement } from "@xecutioner/protocol";
import type { HostUiNode, PerformActionRequest } from "../types.js";

/** Thrown by ExecutionerActions.dispatch with a protocol-style error code. */
export class ExecutionerActionException extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "ExecutionerActionException";
    this.code = code;
  }
}

export type ExecutionerTapHandler = () => void | Promise<void>;
export type ExecutionerInputHandler = (text: string) => void | Promise<void>;
export type ExecutionerScrollHandler = (options: {
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
}) => void | Promise<void>;
export type ExecutionerValueGetter = () => string | null | undefined;
export type ExecutionerFlagGetter = () => boolean;
export type ExecutionerBoundsResolver = () => UiElement["bounds"] | null | undefined;

const TAP_ROLES = new Set(["button", "link", "pressable", "checkbox", "switch", "tab"]);
const INPUT_ROLES = new Set(["textbox", "search", "textinput", "input"]);
const SCROLL_ROLES = new Set(["scrollview", "list", "scroll"]);

export type ExecutionerElementOptions = {
  id: string;
  role?: string;
  label?: string;
  labelGetter?: ExecutionerValueGetter;
  valueGetter?: ExecutionerValueGetter;
  sensitive?: boolean;
  enabledGetter?: ExecutionerFlagGetter;
  visibleGetter?: ExecutionerFlagGetter;
  selectedGetter?: ExecutionerFlagGetter;
  checkedGetter?: () => boolean | "mixed" | null | undefined;
  explicitActions?: string[];
  onTap?: ExecutionerTapHandler;
  onInput?: ExecutionerInputHandler;
  onScroll?: ExecutionerScrollHandler;
  boundsResolver?: ExecutionerBoundsResolver;
  metadata?: Record<string, unknown>;
};

/** A single addressable UI element known to the Xecutioner SDK. */
export class ExecutionerElement {
  readonly id: string;
  readonly role: string;
  readonly label?: string;
  readonly labelGetter?: ExecutionerValueGetter;
  readonly valueGetter?: ExecutionerValueGetter;
  readonly sensitive: boolean;
  readonly enabledGetter?: ExecutionerFlagGetter;
  readonly visibleGetter?: ExecutionerFlagGetter;
  readonly selectedGetter?: ExecutionerFlagGetter;
  readonly checkedGetter?: () => boolean | "mixed" | null | undefined;
  readonly explicitActions?: string[];
  readonly onTap?: ExecutionerTapHandler;
  readonly onInput?: ExecutionerInputHandler;
  readonly onScroll?: ExecutionerScrollHandler;
  readonly boundsResolver?: ExecutionerBoundsResolver;
  readonly metadata: Record<string, unknown>;

  constructor(options: ExecutionerElementOptions) {
    this.id = options.id;
    this.role = options.role ?? "view";
    this.label = options.label;
    this.labelGetter = options.labelGetter;
    this.valueGetter = options.valueGetter;
    this.sensitive = options.sensitive ?? false;
    this.enabledGetter = options.enabledGetter;
    this.visibleGetter = options.visibleGetter;
    this.selectedGetter = options.selectedGetter;
    this.checkedGetter = options.checkedGetter;
    this.explicitActions = options.explicitActions;
    this.onTap = options.onTap;
    this.onInput = options.onInput;
    this.onScroll = options.onScroll;
    this.boundsResolver = options.boundsResolver;
    this.metadata = options.metadata ?? {};
  }

  get effectiveLabel(): string | null | undefined {
    return this.label ?? this.labelGetter?.();
  }

  get effectiveValue(): string | null | undefined {
    return this.valueGetter?.();
  }

  get isEnabled(): boolean {
    return this.enabledGetter?.() ?? true;
  }

  get isVisible(): boolean {
    return this.visibleGetter?.() ?? true;
  }

  get isSelected(): boolean | undefined {
    return this.selectedGetter?.();
  }

  /** Actions this element can currently perform. */
  get resolvedActions(): string[] {
    if (this.explicitActions) {
      return this.explicitActions;
    }
    const out: string[] = [];
    if (this.onTap || TAP_ROLES.has(this.role)) {
      out.push("tap");
    }
    if (this.onInput || INPUT_ROLES.has(this.role)) {
      out.push("input");
    }
    if (this.onScroll || SCROLL_ROLES.has(this.role)) {
      out.push("scroll");
    }
    return out;
  }

  /** Convert to the framework-free host node consumed by snapshot capture. */
  toHostUiNode(): HostUiNode {
    const value = this.effectiveValue;
    return {
      testID: this.id,
      accessibilityLabel: this.effectiveLabel ?? undefined,
      accessibilityRole: this.role,
      accessibilityState: {
        disabled: this.isEnabled ? undefined : true,
        selected: this.isSelected,
        checked: this.checkedGetter?.() ?? undefined,
      },
      accessibilityValue: value != null ? { text: value } : undefined,
      accessible: true,
      xecutionerRedact: this.sensitive ? true : undefined,
      props: {
        value: value ?? undefined,
        ...(Object.keys(this.metadata).length > 0 ? { metadata: this.metadata } : {}),
      },
      bounds: this.boundsResolver?.() ?? undefined,
      actions: this.resolvedActions,
    };
  }
}

export type OnTapOptions = {
  role?: string;
  label?: string;
  labelGetter?: ExecutionerValueGetter;
  valueGetter?: ExecutionerValueGetter;
  sensitive?: boolean;
  enabledGetter?: ExecutionerFlagGetter;
  visibleGetter?: ExecutionerFlagGetter;
  selectedGetter?: ExecutionerFlagGetter;
  checkedGetter?: () => boolean | "mixed" | null | undefined;
  onTap: ExecutionerTapHandler;
  boundsResolver?: ExecutionerBoundsResolver;
  metadata?: Record<string, unknown>;
};

export type OnInputOptions = {
  role?: string;
  label?: string;
  labelGetter?: ExecutionerValueGetter;
  valueGetter?: ExecutionerValueGetter;
  sensitive?: boolean;
  enabledGetter?: ExecutionerFlagGetter;
  visibleGetter?: ExecutionerFlagGetter;
  selectedGetter?: ExecutionerFlagGetter;
  checkedGetter?: () => boolean | "mixed" | null | undefined;
  onTap?: ExecutionerTapHandler;
  onInput?: ExecutionerInputHandler;
  getValue?: () => string | null | undefined;
  setValue?: (text: string) => void;
  boundsResolver?: ExecutionerBoundsResolver;
  metadata?: Record<string, unknown>;
};

export type OnScrollOptions = {
  role?: string;
  label?: string;
  labelGetter?: ExecutionerValueGetter;
  enabledGetter?: ExecutionerFlagGetter;
  visibleGetter?: ExecutionerFlagGetter;
  onScroll: ExecutionerScrollHandler;
  boundsResolver?: ExecutionerBoundsResolver;
  metadata?: Record<string, unknown>;
};

/**
 * Registry + dispatcher for ExecutionerElements.
 *
 * Apps register elements once; the registry handles snapshot serialization and
 * command dispatch — no per-app performAction switch required.
 */
export class ExecutionerActions {
  private readonly elements = new Map<string, ExecutionerElement>();

  add(element: ExecutionerElement): ExecutionerElement {
    this.elements.set(element.id, element);
    return element;
  }

  remove(id: string): void {
    this.elements.delete(id);
  }

  get(id: string): ExecutionerElement | undefined {
    return this.elements.get(id);
  }

  contains(id: string): boolean {
    return this.elements.has(id);
  }

  list(): ExecutionerElement[] {
    return [...this.elements.values()];
  }

  onTap(id: string, options: OnTapOptions): ExecutionerElement {
    return this.add(
      new ExecutionerElement({
        id,
        role: options.role ?? "button",
        label: options.label,
        labelGetter: options.labelGetter,
        valueGetter: options.valueGetter,
        sensitive: options.sensitive,
        enabledGetter: options.enabledGetter,
        visibleGetter: options.visibleGetter,
        selectedGetter: options.selectedGetter,
        checkedGetter: options.checkedGetter,
        onTap: options.onTap,
        boundsResolver: options.boundsResolver,
        metadata: options.metadata,
      }),
    );
  }

  /**
   * Register an element that accepts text input.
   * Provide onInput for custom handling, or getValue/setValue to bind state.
   */
  onInput(id: string, options: OnInputOptions): ExecutionerElement {
    return this.add(
      new ExecutionerElement({
        id,
        role: options.role ?? "textbox",
        label: options.label,
        labelGetter: options.labelGetter,
        valueGetter: options.valueGetter ?? options.getValue,
        sensitive: options.sensitive,
        enabledGetter: options.enabledGetter,
        visibleGetter: options.visibleGetter,
        selectedGetter: options.selectedGetter,
        checkedGetter: options.checkedGetter,
        onTap: options.onTap,
        onInput:
          options.onInput ??
          (options.setValue ? (text: string) => options.setValue?.(text) : undefined),
        boundsResolver: options.boundsResolver,
        metadata: options.metadata,
      }),
    );
  }

  onScroll(id: string, options: OnScrollOptions): ExecutionerElement {
    return this.add(
      new ExecutionerElement({
        id,
        role: options.role ?? "scrollview",
        label: options.label,
        labelGetter: options.labelGetter,
        enabledGetter: options.enabledGetter,
        visibleGetter: options.visibleGetter,
        onScroll: options.onScroll,
        boundsResolver: options.boundsResolver,
        metadata: options.metadata,
      }),
    );
  }

  private find(elementId: string): ExecutionerElement | undefined {
    const direct = this.elements.get(elementId);
    if (direct) {
      return direct;
    }
    for (const element of this.elements.values()) {
      if (element.id.endsWith(`:${elementId}`)) {
        return element;
      }
    }
    return undefined;
  }

  /**
   * Dispatch a host action request to the registered element.
   * Throws ExecutionerActionException with a protocol-style error code.
   */
  async dispatch(request: PerformActionRequest): Promise<void> {
    const element = this.find(request.elementId);
    if (!element) {
      const sample = [...this.elements.keys()].slice(0, 8).join(", ");
      const more = this.elements.size > 8 ? ` (+${this.elements.size - 8} more)` : "";
      throw new ExecutionerActionException(
        "element_not_found",
        `Element "${request.elementId}" not found in ExecutionerActions. Registered elements: [${sample}${more}]`,
      );
    }
    if (!element.isVisible) {
      throw new ExecutionerActionException(
        "not_actionable",
        `Element "${request.elementId}" is registered, but currently not visible (visibleGetter returned false). Check if current screen matches.`,
      );
    }
    if (!element.isEnabled) {
      throw new ExecutionerActionException(
        "not_actionable",
        `Element "${request.elementId}" is currently disabled (enabledGetter returned false).`,
      );
    }

    switch (request.action) {
      case "tap": {
        if (!element.onTap) {
          throw new ExecutionerActionException(
            "not_actionable",
            `Element ${request.elementId} does not support tap`,
          );
        }
        await element.onTap();
        return;
      }
      case "input": {
        if (!element.onInput) {
          throw new ExecutionerActionException(
            "not_actionable",
            `Element ${request.elementId} does not support input`,
          );
        }
        await element.onInput(request.text ?? "");
        return;
      }
      case "scroll": {
        if (!element.onScroll) {
          throw new ExecutionerActionException(
            "not_actionable",
            `Element ${request.elementId} does not support scroll`,
          );
        }
        await element.onScroll({
          direction: request.direction,
          amount: request.amount,
        });
        return;
      }
      default:
        throw new ExecutionerActionException(
          "not_actionable",
          `Unsupported action ${request.action as string} for ${request.elementId}`,
        );
    }
  }

  /** Build host nodes for snapshot capture. Invisible elements are skipped. */
  toHostUiNodes(): HostUiNode[] {
    return this.list()
      .filter((element) => element.isVisible)
      .map((element) => element.toHostUiNode());
  }
}
