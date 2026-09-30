// Shared restrictive staging for rule CLI process tests. A staged package holds byte-identical
// checked-in CLI source; its fixture owner extends an exact approved fixture copy with named,
// hand-authored synthetic fixtures, so the CLI's fixed relative fixture import loads that owner.
// The CLI has no fixture bypass. Nothing here touches the checkout's rules or fixtures.
import { expect } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type * as authored from "./rule-manage-process-fixtures.ts";

const directory = fileURLToPath(new URL("../../browser-routing/", import.meta.url));
const testDirectory = fileURLToPath(new URL("./", import.meta.url));
export const approvedSource = resolve(directory, "rules.v1.json");
export const approvedFixtureOwner = resolve(testDirectory, "fixtures.ts");
export const approvedFixtureAdditions = resolve(testDirectory, "fixtures.added.v1.json");
const authoredFixtures = resolve(testDirectory, "rule-manage-process-fixtures.ts");
const packageModules = resolve(directory, "../node_modules");
const temporaryDirectories: string[] = [];

export function digest(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

export async function removeTemporaryDirectories(): Promise<void> {
  for (const path of temporaryDirectories.splice(0)) {
    await rm(path, { recursive: true, force: true });
  }
}

// A mode-700 temporary directory, removed by removeTemporaryDirectories.
export async function restrictiveDirectory(prefix: string): Promise<string> {
  const folder = await mkdtemp(resolve(tmpdir(), prefix));
  temporaryDirectories.push(folder);
  await chmod(folder, 0o700);
  return folder;
}

// A mode-600 copy of the approved private rules, alone in its own mode-700 folder.
export async function approvedSourceCopy(folder?: string) {
  const parent = folder ?? (await restrictiveDirectory("finicky-rules-process-"));
  const path = resolve(parent, "rules.v1.json");
  await copyFile(approvedSource, path);
  await chmod(path, 0o600);
  const text = await readFile(path, "utf8");
  return { folder: parent, path, text, revision: digest(text) };
}

type AuthoredFixture = keyof typeof authored;

// Named exports of rule-manage-process-fixtures.ts appended to each approved inventory list.
export type FixtureSelection = Readonly<{
  positives?: readonly AuthoredFixture[];
  negatives?: readonly AuthoredFixture[];
  workNegatives?: readonly AuthoredFixture[];
}>;

function fixtureShim(selection: FixtureSelection): string {
  const list = (owner: string, key: keyof FixtureSelection) =>
    `  ${key}: [...${owner}.${key}${(selection[key] ?? []).map((name) => `, authored.${name}`).join("")}],`;
  const inventory = (owner: string) =>
    ["positives", "negatives", "workNegatives"]
      .map((key) => list(owner, key as keyof FixtureSelection))
      .join("\n");
  return `import { fixtureInventory as approved, handAuthoredInventory as approvedHand } from "./approved-fixtures.ts";
import * as authored from "./rule-manage-process-fixtures.ts";

export const handAuthoredInventory = {
${inventory("approvedHand")}
};

export const fixtureInventory = {
${inventory("approved")}
};
`;
}

export type StagedPackage = Readonly<{
  cli: (name: "rule-manage.ts" | "link-intake.ts") => string;
  // Replaces the staged fixture owner, as Nathan's own fixture edit would.
  setFixtures: (selection: FixtureSelection) => Promise<void>;
}>;

export async function stagedPackage(selection: FixtureSelection = {}): Promise<StagedPackage> {
  const root = await restrictiveDirectory("finicky-rules-package-");
  const sourceFolder = resolve(root, "browser-routing");
  const testFolder = resolve(root, "tests", "browser-routing");
  for (const folder of [sourceFolder, resolve(root, "tests"), testFolder]) {
    await mkdir(folder, { mode: 0o700 });
  }
  const sources = (await readdir(directory)).filter((name) => name.endsWith(".ts"));
  // The rule file is staged only so an in-memory bundle can resolve its import; every command
  // names its own temporary rule copy.
  for (const name of [...sources, "rules.v1.json"]) {
    await copyFile(resolve(directory, name), resolve(sourceFolder, name));
  }
  await copyFile(approvedFixtureOwner, resolve(testFolder, "approved-fixtures.ts"));
  // The approved owner reads its link additions from beside itself.
  await copyFile(approvedFixtureAdditions, resolve(testFolder, "fixtures.added.v1.json"));
  await copyFile(authoredFixtures, resolve(testFolder, "rule-manage-process-fixtures.ts"));
  const owner = resolve(testFolder, "fixtures.ts");
  await writeFile(owner, fixtureShim(selection));
  for (const folder of [sourceFolder, testFolder]) {
    for (const name of await readdir(folder)) await chmod(resolve(folder, name), 0o400);
  }
  await symlink(packageModules, resolve(root, "node_modules"));
  for (const name of sources) {
    const staged = await readFile(resolve(sourceFolder, name));
    expect(digest(staged) === digest(await readFile(resolve(directory, name)))).toBe(true);
  }
  return {
    cli: (name) => resolve(sourceFolder, name),
    setFixtures: async (next) => {
      await chmod(owner, 0o600);
      await writeFile(owner, fixtureShim(next));
      await chmod(owner, 0o400);
    },
  };
}
