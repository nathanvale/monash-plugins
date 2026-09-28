import * as z from "zod";
import { asRuleId, type RouteRule, validateRuleSet } from "./matcher.ts";

const id = z.string();
const work = { destinationRole: z.literal("work-profile"), id, negativeFixtureId: id.optional() };
const rule = z.discriminatedUnion("kind", [
  z.strictObject({ ...work, kind: z.literal("exact-host"), host: z.string() }),
  z.strictObject({ ...work, kind: z.literal("host-suffix"), hostSuffix: z.string() }),
  z.strictObject({
    ...work,
    kind: z.literal("url-prefix"),
    host: z.string(),
    pathPrefix: z.string(),
  }),
  z.strictObject({ ...work, kind: z.literal("opener"), bundleId: z.string() }),
  z.strictObject({
    destinationRole: z.literal("personal-profile"),
    id,
    kind: z.literal("fallback"),
  }),
]);

export const ruleDocumentSchema = z.strictObject({
  $schema: z.string().optional(),
  schemaVersion: z.literal(1),
  rules: z.array(rule).min(1),
});

export type RuleDocument = Readonly<{ schemaVersion: 1; rules: readonly RouteRule[] }>;

export class RuleDocumentError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export function parseRuleDocument(value: unknown): RuleDocument {
  if (
    typeof value === "object" &&
    value !== null &&
    "schemaVersion" in value &&
    value.schemaVersion !== 1
  ) {
    throw new RuleDocumentError("unsupported-schema-version");
  }
  const parsed = ruleDocumentSchema.safeParse(value);
  if (!parsed.success) {
    throw new RuleDocumentError("invalid-rule-structure");
  }
  const rules = parsed.data.rules.map((item) => ({
    ...item,
    id: asRuleId(item.id),
    ...(item.kind !== "fallback" && item.negativeFixtureId !== undefined
      ? { negativeFixtureId: asRuleId(item.negativeFixtureId) }
      : {}),
  })) as RouteRule[];
  const semantic = validateRuleSet(rules);
  if (!semantic.ok) {
    throw new RuleDocumentError(semantic.code);
  }
  return { schemaVersion: 1, rules };
}

export function parseRuleText(text: string): RuleDocument {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new RuleDocumentError("invalid-json");
  }
  return parseRuleDocument(value);
}
