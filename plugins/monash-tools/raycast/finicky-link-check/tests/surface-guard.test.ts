// Pins the extension's reachable surface: two view commands, two path preferences, no publish or
// dev script, and no source path to a browser, a shell, storage, logs, deeplinks or AI tools.
// Raycast has no headless command runner, so the rendered component itself is covered by this
// guard plus typecheck, lint and build rather than by a UI test.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const extensionDir = join(import.meta.dir, "..");
const manifest = JSON.parse(readFileSync(join(extensionDir, "package.json"), "utf8"));
const sourceFiles = readdirSync(join(extensionDir, "src")).sort();
const sources = sourceFiles.map((name) => ({
  name,
  text: readFileSync(join(extensionDir, "src", name), "utf8"),
}));

function count(pattern: RegExp): number {
  return sources.reduce((total, file) => total + (file.text.match(pattern)?.length ?? 0), 0);
}

describe("manifest surface", () => {
  test("declares exactly two view commands and two path preferences", () => {
    expect(sourceFiles).toEqual([
      "add-work-link.tsx",
      "check-copied-link.tsx",
      "cli-runner.ts",
      "link-check.ts",
      "work-link-add.ts",
    ]);
    expect(manifest.commands.map((c: { name: string; mode: string }) => [c.name, c.mode])).toEqual([
      ["check-copied-link", "view"],
      ["add-work-link", "view"],
    ]);
    expect(manifest.preferences.map((p: { name: string; type: string }) => [p.name, p.type])).toEqual([
      ["bunPath", "file"],
      ["packageDir", "directory"],
    ]);
    for (const command of manifest.commands) expect(command.arguments).toBeUndefined();
  });

  test("stays private and cannot be published, developed or given AI tools from npm scripts", () => {
    expect(manifest.private).toBe(true);
    expect(manifest.owner).toBeUndefined();
    expect(manifest.access).toBeUndefined();
    expect(manifest.tools).toBeUndefined();
    expect(manifest.ai).toBeUndefined();
    expect(Object.keys(manifest.scripts).sort()).toEqual([
      "build",
      "check",
      "lint",
      "lint:manifest",
      "test",
      "typecheck",
    ]);
    // `ray lint` sends the manifest author to raycast.com, so the routine check never runs it.
    expect(manifest.scripts.check).not.toContain("lint:manifest");
    expect(manifest.scripts.lint).not.toContain("ray ");
    expect(JSON.stringify(manifest.scripts)).not.toMatch(/develop|publish/);
    // Without -o, `ray build` writes into ~/.config/raycast/extensions, which the live app reads.
    expect(manifest.scripts.build).toBe("ray build -e dist -o dist");
  });
});

describe("source surface", () => {
  // Independent oracle: APIs that would open a browser, reach a shell, persist, log, or widen the
  // clipboard read. None may appear anywhere in src.
  const forbidden: ReadonlyArray<readonly [string, RegExp]> = [
    ["open()", /\bopen\(/],
    ["Action.Open*", /Action\.Open/],
    ["ShowInFinder", /ShowInFinder/],
    ["BrowserExtension", /BrowserExtension/],
    ["runAppleScript", /runAppleScript/],
    ["LocalStorage", /LocalStorage/],
    ["Cache", /\bCache\b/],
    ["console", /\bconsole\./],
    ["useExec", /useExec/],
    ["exec or execSync", /\bexec(?:Sync|File|FileSync)?\(/],
    ["shell: true", /shell:\s*true/],
    ["deeplink", /raycast:\/\//],
    ["clipboard history offset", /offset/],
    ["Clipboard.copy or paste", /Clipboard\.(?:copy|paste)/],
    ["selected text", /getSelectedText/],
    ["network", /\bfetch\(/],
    ["file writes", /writeFile|appendFile|mkdir/],
  ];
  for (const [name, pattern] of forbidden) {
    test(`has no ${name}`, () => {
      expect(count(pattern)).toBe(0);
    });
  }

  test("reads the clipboard in exactly one place per command", () => {
    const reads = sources.map((file) => [file.name, file.text.match(/Clipboard\.readText\(/g)?.length ?? 0]);
    expect(reads.filter(([, n]) => n !== 0)).toEqual([
      ["add-work-link.tsx", 1],
      ["check-copied-link.tsx", 1],
    ]);
  });

  test("only the rules call builder reads stderr", () => {
    expect(count(/captureStderr: true/g)).toBe(1);
    const builder = sources.find((file) => file.name === "work-link-add.ts")?.text ?? "";
    expect(builder).toMatch(/function rulesCall[\s\S]*?captureStderr: true/);
  });

  test("the review states the URL-prefix path segment boundary", () => {
    const view = sources.find((file) => file.name === "add-work-link.tsx")?.text ?? "";
    expect(view).toContain("matches when its path equals the shown prefix or continues with a slash after it");
    expect(view).not.toContain("starts with the prefix");
  });

  test("conceals every copy from Raycast clipboard history", () => {
    const copies = count(/<Action\.CopyToClipboard\b/g);
    expect(copies).toBe(1);
    expect(count(/<Action\.CopyToClipboard\b[^>]*\bconcealed\b/g)).toBe(copies);
  });

  test("spawns only from the runner, without a shell", () => {
    expect(count(/\bspawn\(/g)).toBe(1);
    const runner = sources.find((file) => file.name === "cli-runner.ts")?.text ?? "";
    expect(runner).toContain("spawn(settings.bunPath, [...call.args]");
    expect(runner).toContain("shell: false");
    expect(runner).toContain('stdio: ["pipe", "pipe", call.captureStderr ? "pipe" : "ignore"]');
  });
});
