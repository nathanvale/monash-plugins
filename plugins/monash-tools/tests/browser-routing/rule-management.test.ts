import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as z from "zod";
import { asRuleId } from "../../browser-routing/matcher.ts";
import {
  parseRuleDocument,
  parseRuleText,
  ruleDocumentSchema,
} from "../../browser-routing/rule-document.ts";
import { parseRuleManageArgs } from "../../browser-routing/rule-manage.ts";
import {
  applyRuleEdit,
  checkRuleEdit,
  classifyChange,
  draftRuleEdit,
  linkChange,
  proposeRule,
  type RuleChange,
  sourceRevision,
  suggestedRuleId,
  validateFixtureInventory,
} from "../../browser-routing/rule-management.ts";
import { approvedBaseline, baselineRules, holdsBaseline } from "./approved-baseline.ts";
import { fixtureInventory } from "./fixtures.ts";

const source = readFileSync(
  new URL("../../browser-routing/rules.v1.json", import.meta.url),
  "utf8",
);
const inventory = fixtureInventory;
const baselinePrefixIds: readonly string[] = approvedBaseline
  .filter((rule) => rule.kind === "url-prefix")
  .map((rule) => rule.id);

describe("private rule document", () => {
  test("preserves the approved order, roles, and independent matcher expectations", () => {
    const rules = parseRuleText(source).rules;
    // Reviewed additions may sit among them; every approved rule keeps its place, kind and role.
    expect(holdsBaseline(rules)).toBe(true);
    // The full inventory still proves every rule, approved or added, with its own evidence.
    expect(() => validateFixtureInventory(rules, inventory)).not.toThrow();
  });

  // Wrong behaviour caught: a preservation oracle that accepts a reordered, deleted, re-roled or
  // re-kinded approved rule, or a rule after the fallback, so approved routing rests on fixtures alone.
  test("the approved-baseline oracle accepts an insertion and refuses every drift", () => {
    const base = approvedBaseline.map((rule) => ({ ...rule }) as Record<string, string>);
    const added = { id: "SHARED-PATH-99", kind: "url-prefix", destinationRole: "work-profile" };
    const changed = (index: number, field: string, value: string) =>
      base.map((rule, at) => (at === index ? { ...rule, [field]: value } : rule));
    const swapped = [...base];
    [swapped[2], swapped[4]] = [
      swapped[4] as Record<string, string>,
      swapped[2] as Record<string, string>,
    ];
    // Independent oracle: each variant built from the baseline itself, and its verdict.
    const rows = [
      ["baseline", base, true],
      ["insertion before the fallback", [...base.slice(0, -1), added, ...base.slice(-1)], true],
      ["two approved rules swapped", swapped, false],
      ["an approved role flipped", changed(1, "destinationRole", "personal-profile"), false],
      ["an approved kind changed", changed(2, "kind", "exact-host"), false],
      ["an approved rule deleted", base.filter((_, at) => at !== 3), false],
      ["a rule after the fallback", [...base, added], false],
    ] as const;
    expect(rows.map(([name, rules]) => [name, holdsBaseline(rules as never)])).toEqual(
      rows.map(([name, , verdict]) => [name, verdict]),
    );
  });

  test("refuses unsupported versions and unknown fields before matching", () => {
    const document = JSON.parse(source);
    expect(() => parseRuleDocument({ ...document, schemaVersion: 2 })).toThrow(
      "unsupported-schema-version",
    );
    expect(() => parseRuleDocument({ ...document, unexpected: "private" })).toThrow(
      "invalid-rule-structure",
    );
  });

  test("structural errors identify a field without echoing its value", () => {
    const document = JSON.parse(source);
    document.rules[1].host = 42;
    try {
      parseRuleDocument(document);
      throw new Error("expected structural refusal");
    } catch (error) {
      expect(error).toMatchObject({ code: "invalid-rule-structure", path: "$.rules[1].host" });
      expect(String(error)).not.toContain("42");
    }
  });

  test("checked-in editor schema is derived from the runtime schema", () => {
    const schema = JSON.parse(
      readFileSync(new URL("../../browser-routing/rules.v1.schema.json", import.meta.url), "utf8"),
    );
    expect(schema).toEqual(z.toJSONSchema(ruleDocumentSchema));
  });

  test("independent fixtures detect a plausible host regression", () => {
    const changed = JSON.parse(source);
    const issueRule = changed.rules.find((rule: { id: string }) => rule.id === "SHARED-PATH-08");
    issueRule.host = "disabled.example.invalid";
    const parsed = parseRuleDocument(changed);
    expect(() => validateFixtureInventory(parsed.rules, inventory)).toThrow(
      "positive-fixture-regression",
    );
  });

  test("stale revisions and absent scope review refuse edits", () => {
    expect(() =>
      applyRuleEdit(source, "0".repeat(64), { action: "remove", id: "SHARED-PATH-08" }, inventory),
    ).toThrow("stale-source-revision");
    expect(() =>
      applyRuleEdit(
        source,
        sourceRevision(source),
        { action: "update", reviewedScope: false, rule: { id: "SHARED-PATH-08" } },
        inventory,
      ),
    ).toThrow("scope-review-required");
  });

  test("refuses to add an existing ID or to change a rule that does not exist", () => {
    const revision = sourceRevision(source);
    const absent = {
      destinationRole: "work-profile",
      host: "absent.example.invalid",
      id: "WORK-EXACT-99",
      kind: "exact-host",
    };
    const existing = parseRuleText(source).rules[0];

    expect(() =>
      applyRuleEdit(
        source,
        revision,
        { action: "add", reviewedScope: true, rule: existing },
        inventory,
      ),
    ).toThrow("duplicate-id");
    expect(() =>
      applyRuleEdit(
        source,
        revision,
        { action: "update", reviewedScope: true, rule: absent },
        inventory,
      ),
    ).toThrow("rule-not-found");
    expect(() =>
      applyRuleEdit(source, revision, { action: "remove", id: "WORK-EXACT-99" }, inventory),
    ).toThrow("rule-not-found");
  });

  test("cannot remove an independently expected route without updating fixture evidence", () => {
    expect(() =>
      applyRuleEdit(
        source,
        sourceRevision(source),
        { action: "remove", id: "SHARED-PATH-08" },
        inventory,
      ),
    ).toThrow("positive-fixture-inventory");
  });

  test("a reviewed add, update, and remove need matching independent fixture inventory", () => {
    const newRule = {
      destinationRole: "work-profile",
      host: "new.example.invalid",
      id: "SHARED-PATH-99",
      kind: "url-prefix",
      negativeFixtureId: "NEG-SHARED-99",
      pathPrefix: "/work",
    };
    const extendedInventory = {
      ...inventory,
      positives: [
        ...inventory.positives,
        { expectedRuleId: "SHARED-PATH-99", url: "https://new.example.invalid/work/123" },
      ],
      negatives: [
        ...inventory.negatives,
        {
          expectedRuleId: "FALLBACK-01",
          fixtureId: "NEG-SHARED-99",
          positiveRuleId: "SHARED-PATH-99",
          url: "https://new.example.invalid/workshop/7",
        },
      ],
    };
    const added = applyRuleEdit(
      source,
      sourceRevision(source),
      { action: "add", reviewedScope: true, rule: newRule },
      extendedInventory,
    );
    expect(String(parseRuleText(added.text).rules.at(-2)?.id)).toBe("SHARED-PATH-99");

    const updated = applyRuleEdit(
      added.text,
      added.revision,
      { action: "update", reviewedScope: true, rule: { ...newRule, pathPrefix: "/work/123" } },
      extendedInventory,
    );
    expect(parseRuleText(updated.text).rules.at(-2)).toMatchObject({ pathPrefix: "/work/123" });

    const removed = applyRuleEdit(
      updated.text,
      updated.revision,
      { action: "remove", id: "SHARED-PATH-99" },
      inventory,
    );
    expect(parseRuleText(removed.text).rules.map((rule) => String(rule.id))).not.toContain(
      "SHARED-PATH-99",
    );
    expect(removed.text).toBe(source);
  });

  test("one inventory owner can admit a second non-shared rule with its own negative", () => {
    const nextInventory = {
      ...fixtureInventory,
      positives: [
        ...fixtureInventory.positives,
        { expectedRuleId: "WORK-EXACT-02", url: "https://work2.example.invalid/" },
      ],
      workNegatives: [
        ...fixtureInventory.workNegatives,
        {
          expectedRuleId: "FALLBACK-01",
          positiveRuleId: "WORK-EXACT-02",
          url: "https://notwork2.example.invalid/",
        },
      ],
    };
    const added = applyRuleEdit(
      source,
      sourceRevision(source),
      {
        action: "add",
        reviewedScope: true,
        rule: {
          destinationRole: "work-profile",
          host: "work2.example.invalid",
          id: "WORK-EXACT-02",
          kind: "exact-host",
        },
      },
      nextInventory,
    );
    expect(String(parseRuleText(added.text).rules[1]?.id)).toBe("WORK-EXACT-02");
  });

  test("strict command parsing rejects unknown and misplaced arguments", () => {
    const revision = sourceRevision(source);
    const temporary = "/tmp/rule-process-test/rules.v1.json";
    expect(parseRuleManageArgs(["list", "--rules-file", temporary, "--json"])).toEqual({
      kind: "list",
      json: true,
      sourcePath: temporary,
    });
    expect(() => parseRuleManageArgs(["list", "--unknown"])).toThrow("invalid-usage");
    expect(() => parseRuleManageArgs(["propose", "--url", "-", "extra"])).toThrow("invalid-usage");
    expect(() => parseRuleManageArgs(["remove", "--if-revision", revision])).toThrow(
      "invalid-usage",
    );
    expect(() => parseRuleManageArgs(["list", "--json", "--json"])).toThrow("invalid-usage");
    expect(() => parseRuleManageArgs(["list", "--rules-file", "/tmp/not-rules.json"])).toThrow(
      "invalid-rules-file",
    );
  });

  // Wrong behaviour caught: a write from a handle that skips the approved candidate hash, or a
  // check that also claims a scope review it cannot make.
  test("handle edits need an ID, and a write needs the approved candidate hash", () => {
    const revision = sourceRevision(source);
    const handle = "00000000-0000-4000-8000-000000000000";
    const link = ["--url-handle", handle, "--link-state-dir", "/tmp/rule-link-test"];
    const guarded = ["add", ...link, "--if-revision", revision];
    expect(parseRuleManageArgs([...guarded, "--id", "SHARED-PATH-90", "--check"])).toMatchObject({
      kind: "add",
      check: true,
      link: { handle, id: "SHARED-PATH-90" },
    });
    expect(
      parseRuleManageArgs([
        ...guarded,
        "--id",
        "SHARED-PATH-90",
        "--path-depth",
        "2",
        "--reviewed-scope",
        "--if-result",
        revision,
      ]),
    ).toMatchObject({ check: false, expectedResult: revision, link: { pathDepth: 2 } });
    // Independent oracle: each refused combination and its code.
    const rows = [
      [[...guarded, "--check"], "id-required"],
      [[...guarded, "--id", "SHARED-PATH-90", "--reviewed-scope"], "result-required"],
      [
        [...guarded, "--id", "SHARED-PATH-90", "--reviewed-scope", "--if-result", "x"],
        "result-required",
      ],
      [[...guarded, "--id", "SHARED-PATH-90", "--check", "--reviewed-scope"], "invalid-usage"],
      [[...guarded, "--id", "SHARED-PATH-90", "--check", "--if-result", revision], "invalid-usage"],
      [[...guarded, "--id", "SHARED-PATH-90", "--check", "--path-depth", "two"], "invalid-usage"],
      [
        ["add", "--request", "-", "--if-revision", revision, "--check", "--id", "X-1"],
        "invalid-usage",
      ],
      [["propose", "--url", "-", "--id", "SHARED-PATH-90"], "invalid-usage"],
    ] as const;
    for (const [args, code] of rows) expect(() => parseRuleManageArgs(args)).toThrow(code);
    expect(
      parseRuleManageArgs(["remove", "SHARED-PATH-08", "--if-revision", revision, "--check"]),
    ).toMatchObject({ kind: "remove", check: true });
  });

  // Wrong behaviour caught: a request or removal write that cannot bind to the candidate Nathan
  // approved, or that accepts a malformed or check-time result.
  test("request and removal writes can bind to the approved candidate hash", () => {
    const revision = sourceRevision(source);
    const request = ["update", "--request", "-", "--if-revision", revision];
    const remove = ["remove", "SHARED-PATH-08", "--if-revision", revision];
    expect(
      parseRuleManageArgs([...request, "--if-result", revision, "--reviewed-scope"]),
    ).toMatchObject({ kind: "update", check: false, expectedResult: revision });
    expect(parseRuleManageArgs([...remove, "--if-result", revision])).toMatchObject({
      kind: "remove",
      check: false,
      expectedResult: revision,
    });
    // Binding stays optional, so existing reviewed requests keep working.
    expect("expectedResult" in parseRuleManageArgs([...request, "--reviewed-scope"])).toBe(false);
    // Independent oracle: each refused combination and its code.
    const rows = [
      [[...request, "--if-result", "x", "--reviewed-scope"], "result-required"],
      [[...remove, "--if-result", "x"], "result-required"],
      [[...request, "--if-result", revision, "--check"], "invalid-usage"],
      [[...remove, "--if-result", revision, "--check"], "invalid-usage"],
    ] as const;
    for (const [args, code] of rows) expect(() => parseRuleManageArgs(args)).toThrow(code);
  });

  test("proposal keeps an exact path and offers an adjacent boundary without source effects", () => {
    const before = sourceRevision(source);
    const proposal = proposeRule("https://shared.example.invalid/team/issues/123?token=secret");
    expect(proposal).toEqual({
      boundaryExample: "https://shared.example.invalid/team/issues/123-personal-neighbour",
      kind: "url-prefix",
      match: { host: "shared.example.invalid", pathPrefix: "/team/issues/123" },
      maxPathDepth: 3,
      pathDepth: 3,
      queryIgnored: true,
    });
    expect(sourceRevision(source)).toBe(before);
    expect(() => proposeRule("https://shared.example.invalid/")).toThrow(
      "need-tenant-or-path-evidence",
    );
  });
});

// Hand-authored synthetic link evidence for the engine rows; never an approved route.
const engineLink = "https://engine.example.invalid/tenant-engine/items/7";
const engineRule = (pathPrefix: string, host = "engine.example.invalid") => ({
  destinationRole: "work-profile" as const,
  host,
  id: asRuleId("SHARED-PATH-90"),
  kind: "url-prefix" as const,
  negativeFixtureId: asRuleId("NEG-SHARED-90"),
  pathPrefix,
});

describe("rule change from a captured link", () => {
  // Wrong behaviour caught: a depth that widens to the whole host or ends on an empty segment.
  test("path depth keeps leading segments and only narrows", () => {
    const narrowed = proposeRule(engineLink, 1);
    expect([narrowed.match.pathPrefix, narrowed.pathDepth, narrowed.maxPathDepth]).toEqual([
      "/tenant-engine",
      1,
      3,
    ]);
    expect(narrowed.boundaryExample).toBe(
      "https://engine.example.invalid/tenant-engine-personal-neighbour",
    );
    expect(proposeRule(engineLink, 2).match.pathPrefix).toBe("/tenant-engine/items");
    for (const depth of [0, 4, 1.5, -1]) {
      expect(() => proposeRule(engineLink, depth)).toThrow("path-depth-out-of-range");
    }
    expect(() => proposeRule("https://engine.example.invalid/a//b", 2)).toThrow(
      "path-depth-out-of-range",
    );
  });

  // Wrong behaviour caught: a broadening reported as a narrowing, so review looks safer than it is.
  test("classifies a candidate against the rule it replaces", () => {
    const candidate = { host: "engine.example.invalid", pathPrefix: "/tenant-engine/items" };
    // Independent oracle: each current scope and the class a reviewer should see.
    const rows = [
      [undefined, "new"],
      [engineRule("/tenant-engine/items"), "same"],
      [engineRule("/tenant-engine"), "narrows"],
      [engineRule("/tenant-engine/items/7"), "broadens"],
      [engineRule("/tenant-engine/other"), "moves"],
      [engineRule("/tenant-engine/items", "other.example.invalid"), "moves"],
      [
        {
          destinationRole: "work-profile" as const,
          host: "engine.example.invalid",
          id: asRuleId("WORK-EXACT-90"),
          kind: "exact-host" as const,
        },
        "narrows",
      ],
    ] as const;
    expect(rows.map(([current]) => classifyChange(current, candidate))).toEqual(
      rows.map(([, expected]) => expected),
    );
    for (const current of [
      {
        destinationRole: "work-profile" as const,
        hostSuffix: "engine.example.invalid",
        id: asRuleId("WORK-SUFFIX-90"),
        kind: "host-suffix" as const,
      },
      {
        bundleId: "invalid.engine.opener",
        destinationRole: "work-profile" as const,
        id: asRuleId("WORK-OPENER-90"),
        kind: "opener" as const,
      },
    ]) {
      expect(() => classifyChange(current, candidate)).toThrow("unsupported-link-update");
    }
  });

  // Wrong behaviour caught: a generated rule without the matcher's negative pairing, or a
  // binding that names the wrong fixture list.
  test("generates one work rule with fixed key order and names its fixture binding", () => {
    const document = parseRuleText(source);
    const shared = linkChange(document, "SHARED-PATH-90", proposeRule(engineLink, 2));
    expect(shared.change).toBe("new");
    expect(shared.edit.action).toBe("add");
    expect(JSON.stringify(shared.edit.rule)).toBe(
      JSON.stringify({
        id: "SHARED-PATH-90",
        kind: "url-prefix",
        destinationRole: "work-profile",
        host: "engine.example.invalid",
        pathPrefix: "/tenant-engine/items",
        negativeFixtureId: "NEG-SHARED-90",
      }),
    );
    expect(shared.fixtureBinding).toEqual({
      positive: { list: "positives", expectedRuleId: "SHARED-PATH-90" },
      negative: {
        list: "negatives",
        fixtureId: "NEG-SHARED-90",
        positiveRuleId: "SHARED-PATH-90",
        expectedRuleId: "FALLBACK-01",
      },
    });
    const work = linkChange(document, "WORK-PATH-90", proposeRule(engineLink));
    expect("negativeFixtureId" in work.edit.rule).toBe(false);
    expect(work.fixtureBinding.negative).toEqual({
      list: "workNegatives",
      positiveRuleId: "WORK-PATH-90",
      expectedRuleId: "FALLBACK-01",
    });
    expect(() => linkChange(document, "SHARED-PATH-08", proposeRule(engineLink), "add")).toThrow(
      "duplicate-id",
    );
    expect(() => linkChange(document, "SHARED-PATH-90", proposeRule(engineLink), "update")).toThrow(
      "rule-not-found",
    );
    // Independent oracle: the approved shared IDs end at 08, so the baseline view suggests 09.
    const baseline = { ...document, rules: baselineRules(document.rules) };
    expect(suggestedRuleId(baseline)).toBe("SHARED-PATH-09");
  });

  // Wrong behaviour caught: a refusal that names no fixture list, so Nathan cannot find the
  // entry to change, or one that prints a fixture value.
  test("fixture refusals name the list and entry without its value", () => {
    const revision = sourceRevision(source);
    const plan = linkChange(parseRuleText(source), "SHARED-PATH-90", proposeRule(engineLink, 2));
    const positive = { expectedRuleId: "SHARED-PATH-90", url: `${engineLink}?view=1` };
    const refusal = (run: () => unknown) => {
      try {
        run();
      } catch (error) {
        return error;
      }
      throw new Error("expected refusal");
    };
    expect(refusal(() => checkRuleEdit(source, revision, plan.edit, inventory))).toMatchObject({
      code: "positive-fixture-inventory",
      path: "$.positives",
    });
    const positiveOnly = { ...inventory, positives: [...inventory.positives, positive] };
    expect(refusal(() => checkRuleEdit(source, revision, plan.edit, positiveOnly))).toMatchObject({
      code: "negative-fixture-inventory",
      path: "$.negatives",
    });
    const work = linkChange(parseRuleText(source), "WORK-PATH-90", proposeRule(engineLink, 2));
    const workPositive = { ...positive, expectedRuleId: "WORK-PATH-90" };
    const workOnly = { ...inventory, positives: [...inventory.positives, workPositive] };
    expect(refusal(() => checkRuleEdit(source, revision, work.edit, workOnly))).toMatchObject({
      code: "negative-fixture-inventory",
      path: "$.workNegatives",
    });
    const stale = { ...positive, url: "https://engine.example.invalid/tenant-engine/other" };
    const staleInventory = {
      ...inventory,
      positives: [...inventory.positives, stale],
      negatives: [
        ...inventory.negatives,
        {
          expectedRuleId: "FALLBACK-01",
          fixtureId: "NEG-SHARED-90",
          positiveRuleId: "SHARED-PATH-90",
          url: "https://engine.example.invalid/tenant-engine/itemsx",
        },
      ],
    };
    const error = refusal(() => checkRuleEdit(source, revision, plan.edit, staleInventory));
    expect(error).toMatchObject({
      code: "positive-fixture-regression",
      path: `$.positives[${inventory.positives.length}]`,
    });
    expect(String(error)).not.toContain("engine.example.invalid");
  });

  // Wrong behaviour caught: the CLI's own boundary suggestion admitted as independent evidence.
  test("a negative equal to the generated rule's boundary suggestion is not independent", () => {
    const revision = sourceRevision(source);
    const plan = linkChange(parseRuleText(source), "SHARED-PATH-90", proposeRule(engineLink, 2));
    const withNegative = (url: string) => ({
      ...inventory,
      positives: [...inventory.positives, { expectedRuleId: "SHARED-PATH-90", url: engineLink }],
      negatives: [
        ...inventory.negatives,
        {
          expectedRuleId: "FALLBACK-01",
          fixtureId: "NEG-SHARED-90",
          positiveRuleId: "SHARED-PATH-90",
          url,
        },
      ],
    });
    // A copied suggestion with a changed scheme, trailing slash, and query is still a copy.
    const copied = withNegative(
      "http://engine.example.invalid/tenant-engine/items-personal-neighbour/?from=cli",
    );
    expect(() => checkRuleEdit(source, revision, plan.edit, copied)).toThrow(
      "negative-fixture-not-independent",
    );
    const authored = withNegative("https://engine.example.invalid/tenant-engine/archive");
    const checked = checkRuleEdit(source, revision, plan.edit, authored);
    // A new url-prefix rule from a request is judged against the suggestion propose gives it.
    const { boundaryExample: _, ...request } = plan.edit;
    expect(() => checkRuleEdit(source, revision, request, copied)).toThrow(
      "negative-fixture-not-independent",
    );
    // A manual update keeps its reviewed evidence, so an existing neighbour is never re-judged.
    const added = applyRuleEdit(source, revision, { ...request, reviewedScope: true }, authored);
    const update = { action: "update", rule: request.rule } as const;
    expect(checkRuleEdit(added.text, added.revision, update, copied).revision).toBe(
      draftRuleEdit(added.text, added.revision, update).revision,
    );

    // One candidate hash from propose, check, and the reviewed write.
    expect(draftRuleEdit(source, revision, plan.edit).revision).toBe(checked.revision);
    const written = applyRuleEdit(
      source,
      revision,
      { ...plan.edit, reviewedScope: true },
      authored,
    );
    expect(written.revision).toBe(checked.revision);
    expect(sourceRevision(written.text)).toBe(checked.revision);
  });
  // Wrong behaviour caught: a manual update that moves a url-prefix scope admitted on the CLI's
  // suggestion for the new scope, or a same-scope manual edit re-judged on reviewed evidence.
  test("a manual update is judged only when its host or pathPrefix changes", () => {
    const rule = {
      destinationRole: "work-profile",
      host: "manual.example.invalid",
      id: "SHARED-PATH-90",
      kind: "url-prefix",
      negativeFixtureId: "NEG-SHARED-90",
      pathPrefix: "/team-manual",
    };
    // Independent oracle: hand-authored URLs for each scope; the copies mimic the CLI suggestion.
    const withPair = (positive: string, negative: string) => ({
      ...inventory,
      positives: [...inventory.positives, { expectedRuleId: "SHARED-PATH-90", url: positive }],
      negatives: [
        ...inventory.negatives,
        {
          expectedRuleId: "FALLBACK-01",
          fixtureId: "NEG-SHARED-90",
          positiveRuleId: "SHARED-PATH-90",
          url: negative,
        },
      ],
    });
    const added = applyRuleEdit(
      source,
      sourceRevision(source),
      { action: "add", reviewedScope: true, rule },
      withPair(
        "https://manual.example.invalid/team-manual/1",
        "https://manual.example.invalid/team-archive",
      ),
    );
    const check = (next: object, evidence: ReturnType<typeof withPair>) =>
      checkRuleEdit(added.text, added.revision, { action: "update", rule: next }, evidence);

    const moved = { ...rule, pathPrefix: "/team-moved" };
    const movedPositive = "https://manual.example.invalid/team-moved/1";
    expect(() =>
      check(
        moved,
        withPair(movedPositive, "https://manual.example.invalid/team-moved-personal-neighbour"),
      ),
    ).toThrow("negative-fixture-not-independent");
    const rehosted = { ...rule, host: "rehosted.example.invalid" };
    expect(() =>
      check(
        rehosted,
        withPair(
          "https://rehosted.example.invalid/team-manual/1",
          "https://rehosted.example.invalid/team-manual-personal-neighbour",
        ),
      ),
    ).toThrow("negative-fixture-not-independent");
    const authored = withPair(movedPositive, "https://manual.example.invalid/team-moved-archive");
    expect(check(moved, authored).revision).toBe(
      draftRuleEdit(added.text, added.revision, { action: "update", rule: moved }).revision,
    );

    // Same scope, keys reordered: reviewed evidence shaped like the suggestion stays accepted.
    const reordered = Object.fromEntries(Object.entries(rule).reverse());
    const sameScope = withPair(
      "https://manual.example.invalid/team-manual/1",
      "https://manual.example.invalid/team-manual-personal-neighbour",
    );
    const kept = check(reordered, sameScope);
    expect(kept.revision === added.revision).toBe(false);
    expect(parseRuleText(kept.text).rules.find((item) => item.id === "SHARED-PATH-90")).toEqual(
      parseRuleText(added.text).rules.find((item) => item.id === "SHARED-PATH-90"),
    );

    // Every approved url-prefix neighbour has the suggestion's shape, and none is re-judged by a
    // same-scope manual update. In memory only; no rule value is printed.
    const revision = sourceRevision(source);
    const approved = (JSON.parse(source) as { rules: Record<string, unknown>[] }).rules.filter(
      (item) => baselinePrefixIds.includes(String(item.id)),
    );
    expect(approved.length).toBe(baselinePrefixIds.length);
    const passes = approved.map((item) => {
      const update = { action: "update", rule: Object.fromEntries(Object.entries(item).reverse()) };
      try {
        checkRuleEdit(source, revision, update as RuleChange, inventory);
        return true;
      } catch {
        return false;
      }
    });
    expect(passes.length > 0 && passes.every((passed) => passed)).toBe(true);
  });

  // Wrong behaviour caught: a manual update that turns another kind into a url-prefix scope
  // admitted on the CLI's suggestion for that new scope.
  test("a manual kind change into a url-prefix scope is judged", () => {
    const id = "WORK-KIND-90";
    const host = "kind.example.invalid";
    // Independent oracle: hand-authored URLs; the copy mimics the CLI suggestion.
    const withPair = (negative: string) => ({
      ...inventory,
      positives: [
        ...inventory.positives,
        { expectedRuleId: id, url: `https://${host}/team-kind/1` },
      ],
      workNegatives: [
        ...inventory.workNegatives,
        { expectedRuleId: "FALLBACK-01", positiveRuleId: id, url: negative },
      ],
    });
    // The host-wide kinds need a neighbour on another host; the path scope can use its own host.
    const hostWide = withPair("https://neighbour.example.invalid/team-kind");
    const authored = withPair(`https://${host}/team-other`);
    const copied = withPair(`https://${host}/team-kind-personal-neighbour`);
    const prefix = {
      destinationRole: "work-profile",
      host,
      id,
      kind: "url-prefix",
      pathPrefix: "/team-kind",
    };
    for (const rule of [
      { destinationRole: "work-profile", host, id, kind: "exact-host" },
      { destinationRole: "work-profile", hostSuffix: host, id, kind: "host-suffix" },
    ]) {
      const added = applyRuleEdit(
        source,
        sourceRevision(source),
        { action: "add", reviewedScope: true, rule },
        hostWide,
      );
      const update = { action: "update", rule: prefix } as const;
      expect(() => checkRuleEdit(added.text, added.revision, update, copied)).toThrow(
        "negative-fixture-not-independent",
      );
      expect(checkRuleEdit(added.text, added.revision, update, authored).revision).toBe(
        draftRuleEdit(added.text, added.revision, update).revision,
      );
    }
  });

  // Wrong behaviour caught: a same-scope link update of an approved rule asks Nathan to re-author
  // approved evidence, or rewrites the approved bytes in the CLI's own key order.
  test("a same-scope link update of an approved rule is a no-op", () => {
    const revision = sourceRevision(source);
    const document = parseRuleText(source);
    const approved = document.rules.filter((rule) => baselinePrefixIds.includes(rule.id));
    // Independent oracle: every approved url-prefix rule, however many rules a review added.
    expect(approved.length).toBe(baselinePrefixIds.length);
    for (const rule of approved) {
      if (rule.kind !== "url-prefix") continue;
      const depth = rule.pathPrefix.slice(1).split("/").length;
      // In memory only; the link is never printed.
      const proposal = proposeRule(`https://${rule.host}${rule.pathPrefix}/leaf`, depth);
      const plan = linkChange(document, rule.id, proposal);
      const checked = checkRuleEdit(source, revision, plan.edit, inventory);
      const written = applyRuleEdit(
        source,
        revision,
        { ...plan.edit, reviewedScope: true },
        inventory,
      );
      expect(
        plan.change === "same" &&
          checked.revision === revision &&
          written.text === source &&
          draftRuleEdit(source, revision, plan.edit).revision === revision,
      ).toBe(true);
    }
  });
});
