import { spawn } from "node:child_process";
import { dirname, isAbsolute } from "node:path";
import type { CliCall, LinkCliRunner, RunOutcome } from "./link-check";

export type RunnerSettings = Readonly<{ bunPath: string; packageDir: string; timeoutMs?: number }>;

// The link CLI builds the checkout bundle in memory, so allow more than the Raycast exec hook's 10 s default.
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_STDOUT_BYTES = 262_144;

// Spawns bun directly: no shell, the link only on stdin, stderr discarded unread, nothing logged.
// Raycast's Node process does not see mise shims, so bun's own directory leads PATH for the
// package script's nested `bun`. Bun's automatic shim is not enough: under an inherited
// `bun run` environment the nested `bun` exits 127 without this.
export function createCliRunner(settings: RunnerSettings): LinkCliRunner {
  return (call: CliCall) =>
    new Promise<RunOutcome>((resolve) => {
      if (!isAbsolute(settings.bunPath) || !isAbsolute(settings.packageDir)) {
        resolve({ kind: "settings-invalid" });
        return;
      }
      const child = spawn(settings.bunPath, [...call.args], {
        cwd: settings.packageDir,
        shell: false,
        stdio: ["pipe", "pipe", "ignore"],
        env: { ...process.env, PATH: `${dirname(settings.bunPath)}:${process.env.PATH ?? ""}` },
      });
      let settled = false;
      const settle = (outcome: RunOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(outcome);
      };
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        settle({ kind: "timed-out" });
      }, settings.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      const chunks: Buffer[] = [];
      let size = 0;
      child.stdout.on("data", (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > MAX_STDOUT_BYTES) {
          child.kill("SIGTERM");
          settle({ kind: "output-too-large" });
          return;
        }
        chunks.push(chunk);
      });
      child.on("error", () => settle({ kind: "spawn-failed" }));
      child.on("close", (code) => {
        const stdout = Buffer.concat(chunks).toString("utf8");
        // A signal-killed child has no exit code; -1 keeps it from reading as success.
        settle({ kind: "exited", exitCode: code ?? -1, stdout });
      });
      // A child that exits before reading stdin raises EPIPE here; the close handler reports it.
      child.stdin.on("error", () => undefined);
      child.stdin.end(call.stdin ?? "");
    });
}
