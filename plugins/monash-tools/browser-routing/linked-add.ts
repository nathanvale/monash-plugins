// A work route added from two captured links: the work link generates the rule and becomes its
// positive fixture, and a personal neighbour Nathan chose becomes its negative fixture. The rule
// and both fixtures are validated together against the whole inventory, then written as one
// guarded pair in a linked worktree.
import { readFile } from "node:fs/promises";
import {
  combinedInventory,
  type FixtureAdditions,
  pairedRevision,
  parseFixtureAdditions,
  renderFixtureAdditions,
} from "./fixture-additions.ts";
import { withSourceLock, writePair } from "./paired-write.ts";
import { parseRuleText, RuleDocumentError } from "./rule-document.ts";
import {
  checkRuleEdit,
  type FixtureBinding,
  type FixtureInventory,
  type LinkChange,
  type LinkProposal,
  linkChange,
  sourceRevision,
} from "./rule-management.ts";
import { inspectSourceCheckout, type SourceCheckout } from "./source-checkout.ts";

// Origin and path only: capture already dropped query and fragment.
export type LinkedEvidence = Readonly<{ workUrl: string; neighbourUrl: string }>;

export type LinkedPaths = Readonly<{ rulesPath: string; fixturesPath: string }>;

export type LinkedRequest = Readonly<{
  id: string;
  proposal: LinkProposal;
  evidence: LinkedEvidence;
  handAuthored: FixtureInventory;
}>;

export type LinkedCandidate = Readonly<{
  plan: LinkChange;
  checkout: SourceCheckout;
  revision: string;
  fixtureRevision: string;
  candidateRevision: string;
  texts: Readonly<{
    rulesBefore: string;
    rulesAfter: string;
    fixturesBefore: string;
    fixturesAfter: string;
  }>;
}>;

function routePoint(text: string): Readonly<{ host: string; path: string }> {
  const url = new URL(text);
  return { host: url.hostname.replace(/\.$/, ""), path: url.pathname.replace(/\/$/, "") };
}

// A neighbour proves the boundary only on the rule's own host, and only if it is another page.
function assertNeighbour(host: string, evidence: LinkedEvidence): void {
  const work = routePoint(evidence.workUrl);
  const neighbour = routePoint(evidence.neighbourUrl);
  if (neighbour.host !== host) throw new RuleDocumentError("negative-not-neighbour");
  if (neighbour.path === work.path) throw new RuleDocumentError("negative-same-as-work-link");
}

function withEvidence(
  additions: FixtureAdditions,
  binding: FixtureBinding,
  evidence: LinkedEvidence,
): FixtureAdditions {
  const positive = { expectedRuleId: binding.positive.expectedRuleId, url: evidence.workUrl };
  const { negative } = binding;
  if (negative.list === "negatives") {
    const { expectedRuleId, fixtureId, positiveRuleId } = negative;
    return {
      ...additions,
      positives: [...additions.positives, positive],
      negatives: [
        ...additions.negatives,
        { expectedRuleId, fixtureId, positiveRuleId, url: evidence.neighbourUrl },
      ],
    };
  }
  const { expectedRuleId, positiveRuleId } = negative;
  return {
    ...additions,
    positives: [...additions.positives, positive],
    workNegatives: [
      ...additions.workNegatives,
      { expectedRuleId, positiveRuleId, url: evidence.neighbourUrl },
    ],
  };
}

function candidateFrom(
  paths: LinkedPaths,
  request: LinkedRequest,
  rulesBefore: string,
  fixturesBefore: string,
): LinkedCandidate {
  const checkout = inspectSourceCheckout(paths.rulesPath, paths.fixturesPath);
  const revision = sourceRevision(rulesBefore);
  const plan = linkChange(parseRuleText(rulesBefore), request.id, request.proposal, "add");
  assertNeighbour(plan.edit.rule.host, request.evidence);
  const additions = withEvidence(
    parseFixtureAdditions(fixturesBefore),
    plan.fixtureBinding,
    request.evidence,
  );
  const inventory = combinedInventory(request.handAuthored, additions);
  // The whole inventory, including the boundary-example independence check, before any write.
  const rulesAfter = checkRuleEdit(rulesBefore, revision, plan.edit, inventory).text;
  const fixturesAfter = renderFixtureAdditions(additions);
  return {
    plan,
    checkout,
    revision,
    fixtureRevision: sourceRevision(fixturesBefore),
    candidateRevision: pairedRevision(rulesAfter, fixturesBefore, fixturesAfter),
    texts: { rulesBefore, rulesAfter, fixturesBefore, fixturesAfter },
  };
}

async function readPair(paths: LinkedPaths) {
  return {
    rules: await readFile(paths.rulesPath, "utf8"),
    fixtures: await readFile(paths.fixturesPath, "utf8"),
  };
}

// Validated but unwritten. Callers first refuse a pending journal.
export async function linkedCandidate(
  paths: LinkedPaths,
  request: LinkedRequest,
): Promise<LinkedCandidate> {
  const current = await readPair(paths);
  return candidateFrom(paths, request, current.rules, current.fixtures);
}

// Rebuilds the candidate under the rule lock and writes it only when it is the approved one.
export async function writeLinkedCandidate(
  paths: LinkedPaths,
  request: LinkedRequest,
  expectedRevision: string,
  expectedResult: string,
): Promise<LinkedCandidate> {
  return withSourceLock(paths.rulesPath, expectedRevision, async () => {
    const current = await readPair(paths);
    if (sourceRevision(current.rules) !== expectedRevision) {
      throw new RuleDocumentError("stale-source-revision");
    }
    const candidate = candidateFrom(paths, request, current.rules, current.fixtures);
    if (candidate.candidateRevision !== expectedResult) {
      throw new RuleDocumentError("candidate-changed");
    }
    await writePair(paths.rulesPath, paths.fixturesPath, candidate.texts);
    return candidate;
  });
}
