// Where a captured-link add writes: the rule file and its fixture additions must sit in one linked
// git worktree on a named branch other than main or master, with no merge, rebase or cherry-pick
// in progress. The CLI only reads git state here; it never stages, commits or switches branches.
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { RuleDocumentError } from "./rule-document.ts";

export type SourceCheckout = Readonly<{
  kind: "linked-worktree";
  folder: string;
  branch: string;
  uncommittedFiles: number;
  sourceFilesUncommitted: boolean;
}>;

// Ambient GIT_* variables (from a hook or another tool) could point git at a different repository.
// GIT_OPTIONAL_LOCKS=0 keeps `git status` from refreshing the index, so inspection writes nothing.
function gitEnv(): Record<string, string> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        !entry[0].startsWith("GIT_") && typeof entry[1] === "string",
    ),
  );
  return { ...env, GIT_OPTIONAL_LOCKS: "0" };
}

function git(cwd: string, args: readonly string[]): string | null {
  try {
    const run = Bun.spawnSync(["git", "-C", cwd, ...args], {
      env: gitEnv(),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    return run.exitCode === 0 ? run.stdout.toString() : null;
  } catch {
    return null;
  }
}

type Location = Readonly<{ top: string; gitDir: string; commonDir: string }>;

function locate(path: string): Location {
  const out = git(dirname(path), [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-dir",
    "--git-common-dir",
  ]);
  const [top, gitDir, commonDir] = out?.trim().split("\n") ?? [];
  if (!top || !gitDir || !commonDir) throw new RuleDocumentError("checkout-not-git");
  return { top, gitDir, commonDir };
}

const busyMarkers = [
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "rebase-merge",
  "rebase-apply",
];

// A pathspec relative to the file's own folder, so a symlinked temp or home path cannot place it
// outside the worktree git resolved.
function statusCount(cwd: string, pathspec: string): number {
  const args = ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", pathspec];
  const out = git(cwd, args);
  if (out === null) throw new RuleDocumentError("checkout-not-git");
  return out.split("\0").filter((entry) => /^.. /.test(entry)).length;
}

const fileChanged = (path: string) => statusCount(dirname(path), basename(path)) > 0;

export function inspectSourceCheckout(rulesPath: string, fixturesPath: string): SourceCheckout {
  const rules = locate(rulesPath);
  if (locate(fixturesPath).top !== rules.top) throw new RuleDocumentError("checkout-split");
  if (rules.gitDir === rules.commonDir) throw new RuleDocumentError("checkout-not-worktree");
  if (busyMarkers.some((name) => existsSync(join(rules.gitDir, name)))) {
    throw new RuleDocumentError("checkout-busy");
  }
  const branch = git(rules.top, ["symbolic-ref", "--quiet", "--short", "HEAD"])?.trim();
  if (!branch) throw new RuleDocumentError("checkout-detached");
  if (branch === "main" || branch === "master") {
    throw new RuleDocumentError("checkout-default-branch");
  }
  return {
    kind: "linked-worktree",
    folder: basename(rules.top),
    branch,
    uncommittedFiles: statusCount(rules.top, "."),
    sourceFilesUncommitted: fileChanged(rulesPath) || fileChanged(fixturesPath),
  };
}
