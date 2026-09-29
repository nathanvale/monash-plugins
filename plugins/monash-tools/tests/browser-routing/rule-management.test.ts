import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as z from "zod";
import {
  parseRuleDocument,
  parseRuleText,
  ruleDocumentSchema,
} from "../../browser-routing/rule-document.ts";
import { parseRuleManageArgs } from "../../browser-routing/rule-manage.ts";
import {
  applyRuleEdit,
  proposeRule,
  sourceRevision,
  validateFixtureInventory,
} from "../../browser-routing/rule-management.ts";
import { fixtureInventory } from "./fixtures.ts";

const source = readFileSync(
  new URL("../../browser-routing/rules.v1.json", import.meta.url),
  "utf8",
);
const inventory = fixtureInventory;

describe("private rule document", () => {
  test("preserves the approved order, roles, and independent matcher expectations", () => {
    const rules = parseRuleText(source).rules;
    expect(rules.map((rule) => [String(rule.id), rule.destinationRole])).toEqual([
      ["WORK-SUFFIX-01", "work-profile"],
      ["SHARED-PATH-01", "work-profile"],
      ["SHARED-PATH-02", "work-profile"],
      ["SHARED-PATH-03", "work-profile"],
      ["SHARED-PATH-04", "work-profile"],
      ["SHARED-PATH-05", "work-profile"],
      ["SHARED-PATH-06", "work-profile"],
      ["SHARED-PATH-07", "work-profile"],
      ["SHARED-PATH-08", "work-profile"],
      ["FALLBACK-01", "personal-profile"],
    ]);
    expect(() => validateFixtureInventory(rules, inventory)).not.toThrow();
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

  test("independent fixtures detect a plausible path regression", () => {
    const changed = JSON.parse(source);
    const issueRule = changed.rules.find((rule: { id: string }) => rule.id === "SHARED-PATH-08");
    issueRule.pathPrefix = "/browse-disabled";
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
      id: "SHARED-PATH-09",
      kind: "url-prefix",
      negativeFixtureId: "NEG-SHARED-09",
      pathPrefix: "/work",
    };
    const extendedInventory = {
      ...inventory,
      positives: [
        ...inventory.positives,
        { expectedRuleId: "SHARED-PATH-09", url: "https://new.example.invalid/work/123" },
      ],
      negatives: [
        ...inventory.negatives,
        {
          expectedRuleId: "FALLBACK-01",
          fixtureId: "NEG-SHARED-09",
          positiveRuleId: "SHARED-PATH-09",
          url: "https://new.example.invalid/work-personal-neighbour",
        },
      ],
    };
    const added = applyRuleEdit(
      source,
      sourceRevision(source),
      { action: "add", reviewedScope: true, rule: newRule },
      extendedInventory,
    );
    expect(String(parseRuleText(added.text).rules.at(-2)?.id)).toBe("SHARED-PATH-09");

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
      { action: "remove", id: "SHARED-PATH-09" },
      inventory,
    );
    expect(parseRuleText(removed.text).rules.map((rule) => String(rule.id))).not.toContain(
      "SHARED-PATH-09",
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

  test("proposal keeps an exact path and offers an adjacent boundary without source effects", () => {
    const before = sourceRevision(source);
    const proposal = proposeRule("https://shared.example.invalid/team/issues/123?token=secret");
    expect(proposal).toEqual({
      boundaryExample: "https://shared.example.invalid/team/issues/123-personal-neighbour",
      kind: "url-prefix",
      match: { host: "shared.example.invalid", pathPrefix: "/team/issues/123" },
      queryIgnored: true,
    });
    expect(sourceRevision(source)).toBe(before);
    expect(() => proposeRule("https://shared.example.invalid/")).toThrow(
      "need-tenant-or-path-evidence",
    );
  });
});
