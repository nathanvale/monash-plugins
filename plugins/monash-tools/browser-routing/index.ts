import { createRouteDecider } from "./matcher.ts";
import { APPROVED_RULES, RECURSION_BUNDLE_IDS } from "./rules.ts";

export type {
  DestinationRole,
  OpenerContext,
  RejectReason,
  RetryGuidance,
  RouteDecision,
  RouteInput,
  RuleId,
} from "./matcher.ts";

export const decideRoute = createRouteDecider(APPROVED_RULES, {
  recursionBundleIds: RECURSION_BUNDLE_IDS,
});
