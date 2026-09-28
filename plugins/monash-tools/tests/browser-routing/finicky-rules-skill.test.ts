import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  negativeSharedFixtures,
  positiveRoutingFixtures,
  rejectedRoutingFixtures,
  suffixBoundaryFixture,
} from "./fixtures.ts";

const packageRoot = join(import.meta.dir, "../..");
const skillRoot = join(packageRoot, "skills/finicky-rules");

async function skillFiles(): Promise<string[]> {
  const entries = await readdir(skillRoot, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

async function privateLiterals(): Promise<string[]> {
  const document = JSON.parse(
    await readFile(join(packageRoot, "browser-routing/rules.v1.json"), "utf8"),
  ) as { rules: Record<string, unknown>[] };
  const matchValues = document.rules.flatMap((rule) =>
    ["host", "hostSuffix", "pathPrefix", "bundleId"].flatMap((key) =>
      typeof rule[key] === "string" ? [rule[key]] : [],
    ),
  );
  const fixtureUrls = [
    ...positiveRoutingFixtures,
    ...negativeSharedFixtures,
    suffixBoundaryFixture,
    ...rejectedRoutingFixtures,
  ].flatMap((fixture) => ("url" in fixture ? [fixture.url] : []));
  const fixtureParts = fixtureUrls.flatMap((text) => {
    try {
      const url = new URL(text);
      return [url.hostname, ...(url.pathname.length > 1 ? [url.pathname] : [])];
    } catch {
      return [];
    }
  });
  return [...matchValues, ...fixtureUrls, ...fixtureParts].filter((value) => value.length > 0);
}

describe("finicky-rules skill", () => {
  // Wrong behaviour caught: an example or pointer that copies a private host, path, or URL.
  test("carries no private rule or fixture literal", async () => {
    const literals = await privateLiterals();
    const files = await skillFiles();
    expect(literals.length >= 15).toBe(true);
    expect(files.length >= 2).toBe(true);
    for (const file of files) {
      const text = await readFile(file, "utf8");
      // Boolean assertions keep a private literal out of the failure message.
      expect(literals.some((literal) => text.includes(literal))).toBe(false);
    }
  });

  // Wrong behaviour caught: a renamed package script leaves the skill pointing at nothing.
  test("names only package scripts that exist", async () => {
    const skill = await readFile(join(skillRoot, "SKILL.md"), "utf8");
    const packageJson = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const named = new Set(
      [...skill.matchAll(/bun (?:--silent )?run ([a-z:-]+)/g)].map((match) => match[1]),
    );
    // Independent oracle: the scripts this skill is expected to route through.
    expect([...named].sort()).toEqual([
      "build:finicky",
      "check",
      "install:finicky",
      "route-check",
      "rules",
    ]);
    for (const name of named) {
      expect(name !== undefined && name in packageJson.scripts).toBe(true);
    }
  });

  // Wrong behaviour caught: one Harness manifest drifts, so the two Harnesses load different candidates.
  test("registers under both Harness manifests at one version", async () => {
    const skill = await readFile(join(skillRoot, "SKILL.md"), "utf8");
    const claude = JSON.parse(
      await readFile(join(packageRoot, ".claude-plugin/plugin.json"), "utf8"),
    ) as { name: string; version: string };
    const codex = JSON.parse(
      await readFile(join(packageRoot, ".codex-plugin/plugin.json"), "utf8"),
    ) as { name: string; skills: string; version: string };
    expect(skill.startsWith("---\nname: finicky-rules\ndescription: ")).toBe(true);
    expect(claude.name).toBe("monash-tools");
    expect(codex.name).toBe("monash-tools");
    expect(codex.version).toBe(claude.version);
    expect(join(packageRoot, codex.skills, "finicky-rules")).toBe(skillRoot);
  });
});
