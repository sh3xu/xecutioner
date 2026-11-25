import {
  type Command,
  createCallId,
  createIdempotencyKey,
  DEFAULT_COMMAND_TIMEOUT_MS,
} from "@xecutioner/protocol";

type BaseCommandOptions = {
  callId?: string;
  idempotencyKey?: string;
  timeoutMs?: number;
  deadline?: number;
};

function deadlineFrom(options?: BaseCommandOptions): number {
  if (options?.deadline != null) {
    return options.deadline;
  }
  return Date.now() + (options?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS);
}

function base(
  action: Command["action"],
  options?: BaseCommandOptions,
): Pick<Command, "callId" | "action" | "idempotencyKey" | "deadline"> {
  return {
    callId: options?.callId ?? createCallId(),
    action,
    idempotencyKey: options?.idempotencyKey ?? createIdempotencyKey(),
    deadline: deadlineFrom(options),
  };
}

/** Builders for Commands so hosts and tests don't hand-assemble wire fields. */
export const XecutionerCommands = {
  tap(elementId: string, options?: BaseCommandOptions & { snapshotId?: string }): Command {
    return {
      ...base("tap", options),
      elementId,
      snapshotId: options?.snapshotId,
    };
  },

  input(
    elementId: string,
    text: string,
    options?: BaseCommandOptions & { snapshotId?: string },
  ): Command {
    return {
      ...base("input", options),
      elementId,
      text,
      snapshotId: options?.snapshotId,
    };
  },

  scroll(
    elementId: string,
    options?: BaseCommandOptions & {
      direction?: "up" | "down" | "left" | "right";
      amount?: number;
      snapshotId?: string;
    },
  ): Command {
    return {
      ...base("scroll", options),
      elementId,
      direction: options?.direction,
      amount: options?.amount,
      snapshotId: options?.snapshotId,
    };
  },

  navigate(
    screenId: string,
    options?: BaseCommandOptions & { params?: Record<string, unknown> },
  ): Command {
    return {
      ...base("navigate", options),
      screenId,
      params: options?.params,
    };
  },

  back(options?: BaseCommandOptions): Command {
    return base("back", options);
  },

  readScreen(options?: BaseCommandOptions): Command {
    return base("read_screen", options);
  },

  getContext(options?: BaseCommandOptions & { maxDestinations?: number }): Command {
    return {
      ...base("get_context", options),
      maxDestinations: options?.maxDestinations,
    };
  },

  waitFor(
    options?: BaseCommandOptions & {
      elementId?: string;
      labelContains?: string;
    },
  ): Command {
    return {
      ...base("wait_for", options),
      waitCondition: {
        elementId: options?.elementId,
        labelContains: options?.labelContains,
        timeoutMs: options?.timeoutMs,
      },
    };
  },
} as const;
