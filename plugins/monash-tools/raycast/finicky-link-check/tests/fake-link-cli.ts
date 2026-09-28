// Stand-in for `bun run link` in a temporary package. It records the argv and stdin it received
// to FAKE_LINK_LOG, writes a canary to stderr, and answers per FAKE_LINK_MODE. It never touches
// real link state, rules or the installed Finicky target.
import { writeFileSync } from "node:fs";
import { diagnosisData, HANDLE, refusalEnvelope, successEnvelope } from "./fixtures";

const args = process.argv.slice(2);
const stdin = await Bun.stdin.text();
const log = process.env.FAKE_LINK_LOG;
if (log) writeFileSync(log, JSON.stringify({ args, stdin }), { mode: 0o600 });
process.stderr.write("stderr-canary https://work-canary.invalid/private-path-canary\n");

const mode = process.env.FAKE_LINK_MODE ?? "diagnosis";
const command = args[0] ?? "unknown";
if (mode === "hang") await new Promise(() => undefined);
if (mode === "huge") {
  process.stdout.write("x".repeat(400_000));
} else if (mode === "refuse") {
  process.stdout.write(refusalEnvelope(command, "too-many-links", 3));
  process.exitCode = 3;
} else if (command === "discard") {
  process.stdout.write(successEnvelope("discard", { handle: HANDLE, state: "discarded" }));
} else {
  process.stdout.write(successEnvelope(command, diagnosisData()));
}
