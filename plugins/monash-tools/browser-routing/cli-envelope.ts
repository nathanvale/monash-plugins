import { randomUUID } from "node:crypto";

// Contract Core 2.0 success envelope shared by the package's agent-facing CLIs.
export type EffectClass = "inspect" | "repository-local" | "external";

export type SuccessInput = Readonly<{
  cli: string;
  command: string;
  commands: readonly string[];
  effectClass: EffectClass;
  effect: boolean;
  data: Record<string, unknown>;
  nextAction: string;
}>;

export function successEnvelope(input: SuccessInput): string {
  const { cli, command, effect } = input;
  const result = {
    runId: randomUUID(),
    commandIdentity: `${cli}.${command}`,
    outcome: "success",
    effectClass: input.effectClass,
    transactionState: effect ? "completed" : "unchanged",
    causeCode: effect ? "SUCCESS_COMPLETED" : "SUCCESS_UNCHANGED",
    failureClass: null,
    exitCode: 0,
    data: input.data,
    retryable: false,
    repairAction: null,
    effects: {
      completed: effect ? [command] : [],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    },
    nextAction: input.nextAction,
  };
  return JSON.stringify({
    envelopeVersion: 2,
    contractVersion: "2.0.0",
    message: `${command} completed`,
    availablePaths: input.commands.map((item) => `${cli}.${item}`),
    result,
  });
}
