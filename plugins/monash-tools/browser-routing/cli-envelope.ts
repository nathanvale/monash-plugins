import { randomUUID } from "node:crypto";

// Contract Core 2.0 envelope shared by the package's agent-facing CLIs. Transaction state,
// success cause, and inventory completeness derive from the reported effects, so a caller
// cannot claim "unchanged" while listing a completed effect.
type EffectClass = "inspect" | "repository-local" | "external";

type Effects = Readonly<{ completed: readonly string[]; uncertain: readonly string[] }>;

type Common = Readonly<{
  cli: string;
  command: string;
  commands: readonly string[];
  effectClass: EffectClass;
  effects: Effects;
}>;

export type SuccessInput = Common & Readonly<{ data: Record<string, unknown>; nextAction: string }>;

export type RefusalInput = Common &
  Readonly<{
    causeCode: string;
    failureClass: "usage" | "domain" | "internal";
    exitCode: number;
    retryable: boolean;
    repairAction: string;
    handoff?: string;
  }>;

function transactionState(effects: Effects): "unknown" | "completed" | "unchanged" {
  if (effects.uncertain.length > 0) return "unknown";
  return effects.completed.length > 0 ? "completed" : "unchanged";
}

function effectInventory(effects: Effects) {
  return {
    completed: [...effects.completed],
    remaining: [],
    uncertain: [...effects.uncertain],
    inventoryComplete: effects.uncertain.length === 0,
  };
}

function envelope(input: Common, message: string, result: Record<string, unknown>): string {
  return JSON.stringify({
    envelopeVersion: 2,
    contractVersion: "2.0.0",
    message,
    availablePaths: input.commands.map((item) => `${input.cli}.${item}`),
    result: {
      runId: randomUUID(),
      commandIdentity: `${input.cli}.${input.command}`,
      ...result,
    },
  });
}

export function successEnvelope(input: SuccessInput): string {
  const changed = transactionState(input.effects) !== "unchanged";
  return envelope(input, `${input.command} completed`, {
    outcome: "success",
    effectClass: input.effectClass,
    transactionState: transactionState(input.effects),
    causeCode: changed ? "SUCCESS_COMPLETED" : "SUCCESS_UNCHANGED",
    failureClass: null,
    exitCode: 0,
    data: input.data,
    retryable: false,
    repairAction: null,
    effects: effectInventory(input.effects),
    nextAction: input.nextAction,
  });
}

export function refusalEnvelope(input: RefusalInput): string {
  const state = transactionState(input.effects);
  return envelope(input, `${input.command} refused: ${input.causeCode}`, {
    outcome: state === "unknown" ? "failed" : "refused",
    effectClass: input.effectClass,
    transactionState: state,
    causeCode: input.causeCode,
    failureClass: input.failureClass,
    exitCode: input.exitCode,
    data: null,
    retryable: input.retryable,
    repairAction: input.repairAction,
    effects: effectInventory(input.effects),
    ...(input.handoff === undefined
      ? { nextAction: input.repairAction }
      : { handoff: input.handoff }),
  });
}
