// Independent oracle: the approved rules at the rule-management baseline, hand-authored in order.
// Never derive it from rules.v1.json. A reviewed add leaves it unchanged, because every approved
// rule must still appear, in this order, with this kind and role, and FALLBACK-01 stays last. A
// reviewed removal of an approved rule deletes its entry here.
import type { RouteRule } from "../../browser-routing/matcher.ts";

export const approvedBaseline = [
  { id: "WORK-SUFFIX-01", kind: "host-suffix", destinationRole: "work-profile" },
  { id: "SHARED-PATH-01", kind: "exact-host", destinationRole: "work-profile" },
  { id: "SHARED-PATH-02", kind: "url-prefix", destinationRole: "work-profile" },
  { id: "SHARED-PATH-03", kind: "exact-host", destinationRole: "work-profile" },
  { id: "SHARED-PATH-04", kind: "url-prefix", destinationRole: "work-profile" },
  { id: "SHARED-PATH-05", kind: "url-prefix", destinationRole: "work-profile" },
  { id: "SHARED-PATH-06", kind: "url-prefix", destinationRole: "work-profile" },
  { id: "SHARED-PATH-07", kind: "url-prefix", destinationRole: "work-profile" },
  { id: "SHARED-PATH-08", kind: "url-prefix", destinationRole: "work-profile" },
  { id: "FALLBACK-01", kind: "fallback", destinationRole: "personal-profile" },
] as const;

const baselineIds: readonly string[] = approvedBaseline.map((rule) => rule.id);

type Described = Readonly<{ id: string; kind: string; destinationRole: string }>;

// True when the baseline appears in order, with the same kinds and roles, and the last rule is
// the baseline's last. Rules a review added may sit anywhere before it.
export function holdsBaseline(rules: readonly Described[]): boolean {
  const kept = rules.filter((rule) => baselineIds.includes(String(rule.id)));
  const describe = (rule: Described) => `${rule.id} ${rule.kind} ${rule.destinationRole}`;
  return (
    kept.map(describe).join("\n") === approvedBaseline.map(describe).join("\n") &&
    String(rules.at(-1)?.id) === approvedBaseline.at(-1)?.id
  );
}

// The baseline view: approved rules only, so mechanics rows see the same next free ID after any
// reviewed add.
export function baselineRules<T extends Pick<RouteRule, "id">>(rules: readonly T[]): T[] {
  return rules.filter((rule) => baselineIds.includes(String(rule.id)));
}
