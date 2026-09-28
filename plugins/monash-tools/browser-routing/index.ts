import { createRouteDecider } from "./matcher.ts";
import { RECURSION_BUNDLE_IDS } from "./routing-settings.ts";
import { bundleRulesOrEmpty } from "./rule-shape.ts";
import { APPROVED_RULES } from "./rules.ts";

export type {
  DestinationRole,
  OpenerContext,
  RejectReason,
  RetryGuidance,
  RouteDecision,
  RouteInput,
  RuleId,
} from "./matcher.ts";

export function createRouteDeciderFromSource(value: unknown) {
  return createRouteDecider(bundleRulesOrEmpty(value), {
    recursionBundleIds: RECURSION_BUNDLE_IDS,
  });
}

export const decideRoute = createRouteDecider(APPROVED_RULES, {
  recursionBundleIds: RECURSION_BUNDLE_IDS,
});
