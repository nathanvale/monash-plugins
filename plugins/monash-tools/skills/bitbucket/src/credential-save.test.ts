import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIGURE_ARGV, configPath, configure, createFixture, errorEnvelope, runBb } from "./credential-fixture.ts";

const PACKAGED_CLI = join(import.meta.dir, "..", "dist", "cli.js");

describe("saved credential mapping transaction", () => {
	test("preview creates no directory or lock and an occupied lock rejects execute safely", () => {
		const fixture = createFixture({ wrapper: false });
		const path = configPath(fixture);
		expect(runBb(fixture, CONFIGURE_ARGV).status).toBe(0);
		expect(existsSync(dirname(path))).toBe(false);
		configure(fixture);
		const before = readFileSync(path, "utf8");
		mkdirSync(`${path}.lock`);
		expect(runBb(fixture, CONFIGURE_ARGV).status).toBe(0);
		const blocked = runBb(fixture, [...CONFIGURE_ARGV, "--execute"]);
		expect(blocked.status).toBe(1);
		const envelope = errorEnvelope(blocked);
		expect(envelope.error.code).toBe("credential_config_busy");
		expect(envelope.retry_safety).toBe("same_input_safe");
		expect(envelope.next_safe_action).toContain("Inspect");
		expect(readFileSync(path, "utf8")).toBe(before);
		expect(existsSync(`${path}.lock`)).toBe(true);
	});

	test("retains every successful workspace save across simultaneous CLI processes", async () => {
		const fixture = createFixture({ wrapper: false });
		configure(fixture);
		const path = configPath(fixture);
		const initial = JSON.parse(readFileSync(path, "utf8"));
		// Larger existing state exposes the old read/merge/rename race after the barrier.
		initial.mappings = Array.from({ length: 2000 }, (_, index) => ({ ...initial.mappings[0], workspace: `seed-${index}` }));
		writeFileSync(path, JSON.stringify(initial));
		const ready = join(fixture.cwd, "ready");
		mkdirSync(ready);
		const gate = join(fixture.cwd, "go");
		const preload = join(fixture.cwd, "barrier.ts");
		writeFileSync(preload, `import { existsSync, writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(ready)} + "/" + process.pid, "");
const deadline = Date.now() + 10000;
while (!existsSync(${JSON.stringify(gate)})) {
 if (Date.now() > deadline) throw new Error("Fixture barrier timed out");
 Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
}
`);
		const names = Array.from({ length: 12 }, (_, index) => `concurrent-${index}`);
		const children = names.map((workspace) => {
			const argv = [...CONFIGURE_ARGV];
			argv[argv.indexOf("--workspace") + 1] = workspace;
			return Bun.spawn([process.execPath, "--preload", preload, PACKAGED_CLI, ...argv, "--execute"], {
				cwd: fixture.cwd,
				env: { HOME: fixture.home, PATH: fixture.path },
				stdin: "ignore", stdout: "pipe", stderr: "pipe",
			});
		});
		try {
			const deadline = Date.now() + 10000;
			while (readdirSync(ready).length !== names.length && Date.now() < deadline) await Bun.sleep(10);
			expect(readdirSync(ready)).toHaveLength(12);
			writeFileSync(gate, "go");
			const results = await Promise.all(children.map(async (child) => ({
				status: await child.exited,
				stdout: await new Response(child.stdout).text(),
				stderr: await new Response(child.stderr).text(),
			})));
			const saved = JSON.parse(readFileSync(path, "utf8")).mappings.map((mapping: { workspace: string }) => mapping.workspace);
			expect(saved.filter((workspace: string) => workspace.startsWith("seed-"))).toHaveLength(2000);
			const successful = names.filter((_, index) => results[index].status === 0);
			expect(successful.length).toBeGreaterThan(0);
			for (const workspace of successful) expect(saved).toContain(workspace);
			for (const result of results.filter((result) => result.status !== 0)) {
				expect(errorEnvelope(result).error.code).toBe("credential_config_busy");
			}
			expect(existsSync(`${path}.lock`)).toBe(false);
		} finally {
			for (const child of children) if (child.exitCode === null) child.kill();
			await Promise.all(children.map((child) => child.exited));
		}
	}, 20000);
});
