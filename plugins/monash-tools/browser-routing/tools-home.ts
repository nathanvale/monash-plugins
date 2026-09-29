import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";

// MONASH_TOOLS_HOME replaces the home folder for this package's home-derived defaults only: link
// state, install state and the Finicky target. Explicit flags and request fields still win. A set
// value must name a private directory, or every caller refuses before any read or write; it never
// falls back to the home folder. defaultsSource names the root without printing it.
const TOOLS_HOME_VARIABLE = "MONASH_TOOLS_HOME";

export type DefaultsSource = "home" | "override";

export type ToolsHome = Readonly<{ root: string; defaultsSource: DefaultsSource }>;

// The named directory itself: absolute, not a symlink, owned by this user, mode 700.
function privateDirectory(path: string): boolean {
  if (!isAbsolute(path) || path.includes("\0")) return false;
  try {
    const stats = lstatSync(path);
    return (
      stats.isDirectory() && stats.uid === process.getuid?.() && (stats.mode & 0o777) === 0o700
    );
  } catch {
    return false;
  }
}

export function toolsHome(refuse: (code: string) => Error): ToolsHome {
  const value = process.env[TOOLS_HOME_VARIABLE];
  if (value === undefined) return { root: homedir(), defaultsSource: "home" };
  if (!privateDirectory(value)) throw refuse("unsafe-tools-home");
  return { root: value, defaultsSource: "override" };
}
