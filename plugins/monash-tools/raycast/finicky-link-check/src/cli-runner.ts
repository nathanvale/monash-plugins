import { type ChildProcessByStdio, spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { dirname, isAbsolute } from "node:path";
import type { ProcessCall, ProcessRunner, RunOutcome } from "./link-check";

export type RunnerSettings = Readonly<{ bunPath: string; packageDir: string; timeoutMs?: number }>;

// The link CLI builds the checkout bundle in memory, so allow more than the Raycast exec hook's 10 s default.
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_STDOUT_BYTES = 262_144;

// Spawns bun directly: no shell, the link only on stdin, nothing logged. Stderr is discarded unread
// unless the call asks for it: the rules CLI writes its redacted refusal envelope there.
// Raycast's Node process does not see mise shims, so bun's own directory leads PATH for the
// package script's nested `bun`. Bun's automatic shim is not enough: under an inherited
// `bun run` environment the nested `bun` exits 127 without this.
export function createCliRunner(settings: RunnerSettings): ProcessRunner {
  return (call: ProcessCall) =>
    new Promise<RunOutcome>((resolve) => {
      if (!isAbsolute(settings.bunPath) || !isAbsolute(settings.packageDir)) {
        resolve({ kind: "settings-invalid" });
        return;
      }
      // The stdio tuple is conditional, so Node cannot infer which streams exist; this names them.
      const child = spawn(settings.bunPath, [...call.args], {
        cwd: settings.packageDir,
        shell: false,
        stdio: ["pipe", "pipe", call.captureStderr ? "pipe" : "ignore"],
        env: { ...process.env, PATH: `${dirname(settings.bunPath)}:${process.env.PATH ?? ""}` },
      }) as ChildProcessByStdio<Writable, Readable, Readable | null>;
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
      const errorChunks: Buffer[] = [];
      let size = 0;
      // One byte budget covers both streams.
      const collect = (into: Buffer[]) => (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > MAX_STDOUT_BYTES) {
          child.kill("SIGTERM");
          settle({ kind: "output-too-large" });
          return;
        }
        into.push(chunk);
      };
      child.stdout.on("data", collect(chunks));
      child.stderr?.on("data", collect(errorChunks));
      child.on("error", () => settle({ kind: "spawn-failed" }));
      child.on("close", (code) => {
        const stdout = Buffer.concat(chunks).toString("utf8");
        const stderr = call.captureStderr ? { stderr: Buffer.concat(errorChunks).toString("utf8") } : {};
        // A signal-killed child has no exit code; -1 keeps it from reading as success.
        settle({ kind: "exited", exitCode: code ?? -1, stdout, ...stderr });
      });
      // A child that exits before reading stdin raises EPIPE here; the close handler reports it.
      child.stdin.on("error", () => undefined);
      child.stdin.end(call.stdin ?? "");
    });
}
