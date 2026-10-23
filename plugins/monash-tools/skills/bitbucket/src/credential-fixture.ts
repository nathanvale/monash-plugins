import { afterEach, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Process-level proof of the configured 1Password route. Every run spawns the
// packaged entry (dist/cli.js) inside an isolated HOME with a fake service-account
// token and a fake `op`. Integration cases also copy the genuine dotfiles wrapper.
// Nothing here reads a live secret or reaches Bitbucket.

const PACKAGED_CLI = join(import.meta.dir, "..", "dist", "cli.js");
const WRAPPER_SOURCE = join(homedir(), "code", "dotfiles", "bin", "with-one-password-token");
// Composition cases copy the genuine wrapper; without it they fail with this repair.
const WRAPPER_MISSING_REPAIR = `Genuine wrapper missing at ${WRAPPER_SOURCE}. Restore the dotfiles checkout on this host, then rerun these tests.`;

// Independent oracle: fixture identities restated as literals, never derived from production code.
export const WORKSPACE = "fixture-ws";
export const REPO = "fixture-repo";
export const ACCOUNT = "FIXTUREACCOUNT000000000001";
export const VAULT = "fixturevault00000000000001";
export const ITEM = "fixtureitem000000000000001";
export const USERNAME_FIELD = "username";
export const CREDENTIAL_FIELD = "credential";
export const EMAIL = "agent@example.test";
export const API_TOKEN = "ATATT-fixture-api-credential-9F";
export const SERVICE_TOKEN = "ops_fixture_service_account_token_X1";

export const CONFIGURE_ARGV = [
	"configure", "--workspace", WORKSPACE, "--op-account", ACCOUNT, "--op-vault", VAULT,
	"--op-item", ITEM, "--op-username-field", USERNAME_FIELD, "--op-credential-field", CREDENTIAL_FIELD,
];
export const DRAFT_CREATE_ARGV = [
	"create", "--title", "Fixture draft", "--source", "feat/fixture", "--destination", "main",
	"--draft", "--workspace", WORKSPACE, "--repo", REPO,
];
export const EXPECTED_OP_CALLS = [
	"whoami --format json token=present",
	`item get ${ITEM} --vault ${VAULT} --format json token=present`,
	`read op://${VAULT}/${ITEM}/${CREDENTIAL_FIELD} token=present`,
];

const FAKE_OP = `#!/bin/bash
printf '%s token=%s\\n' "$*" "\${OP_SERVICE_ACCOUNT_TOKEN:+present}" >> "$HOME/op.log"
case "$1" in
  whoami) fixture=whoami.json ;;
  item) fixture=item.json ;;
  read) fixture=read.txt ;;
  *) exit 64 ;;
esac
[[ -f "$HOME/op-fixture/$fixture" ]] || { echo "[ERROR] fixture refuses $1" >&2; exit 1; }
cat "$HOME/op-fixture/$fixture"
`;

export interface Fixture {
	home: string;
	path: string;
	cwd: string;
}

export interface RunResult {
	status: number | null;
	stdout: string;
	stderr: string;
}

const fixtures: string[] = [];

afterEach(() => {
	for (const directory of fixtures.splice(0)) rmSync(directory, { recursive: true, force: true });
});

export function validItem(overrides: Record<string, unknown> = {}, fields?: unknown[]): string {
	return JSON.stringify({
		id: ITEM,
		vault: { id: VAULT },
		category: "API_CREDENTIAL",
		fields: fields ?? [
			{ id: USERNAME_FIELD, type: "STRING", value: EMAIL },
			{ id: CREDENTIAL_FIELD, type: "CONCEALED", value: API_TOKEN },
		],
		...overrides,
	});
}

export function createFixture(options: { wrapper: boolean }): Fixture {
	const root = mkdtempSync(join(tmpdir(), "bb-credential-route-"));
	fixtures.push(root);
	const home = join(root, "home");
	const dotfiles = join(home, "code", "dotfiles");
	mkdirSync(join(dotfiles, "bin"), { recursive: true });
	spawnSync("git", ["init", "--quiet", dotfiles]);
	writeFileSync(join(dotfiles, ".gitignore"), ".env\n");
	writeFileSync(join(dotfiles, ".env"), `OP_SERVICE_ACCOUNT_TOKEN=${SERVICE_TOKEN}\n`, { mode: 0o600 });
	if (options.wrapper) {
		if (!existsSync(WRAPPER_SOURCE)) throw new Error(WRAPPER_MISSING_REPAIR);
		copyFileSync(WRAPPER_SOURCE, join(dotfiles, "bin", "with-one-password-token"));
		chmodSync(join(dotfiles, "bin", "with-one-password-token"), 0o755);
	}

	const bin = join(root, "bin");
	mkdirSync(bin);
	writeFileSync(join(bin, "op"), FAKE_OP, { mode: 0o755 });
	const opFixture = join(home, "op-fixture");
	mkdirSync(opFixture);
	writeFileSync(join(opFixture, "whoami.json"), JSON.stringify({ url: "https://fixture.1password.example", account_uuid: ACCOUNT, user_type: "SERVICE_ACCOUNT" }));
	writeFileSync(join(opFixture, "item.json"), validItem());
	writeFileSync(join(opFixture, "read.txt"), API_TOKEN);

	const cwd = join(root, "work");
	mkdirSync(cwd);
	return { home, path: `${bin}:/usr/bin:/bin`, cwd };
}

// Public entries: the SKILL.md command, or the PATH `bb` bin through its shebang.
export type PublicEntry = "skill-command" | "shebang";
export const PUBLIC_ENTRIES: PublicEntry[] = ["skill-command", "shebang"];

export function runBb(fixture: Fixture, argv: string[], extraEnvironment: Record<string, string> = {}, entry: PublicEntry = "skill-command"): RunResult {
	const [command, ...prefix] = entry === "shebang" ? [PACKAGED_CLI] : [process.execPath, "--no-install", "--no-env-file", PACKAGED_CLI];
	const result = spawnSync(command, [...prefix, ...argv], {
		cwd: fixture.cwd,
		env: { HOME: fixture.home, PATH: `${fixture.path}:${dirname(process.execPath)}`, ...extraEnvironment },
		encoding: "utf8",
		timeout: 30_000,
	});
	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function configure(fixture: Fixture, extra: string[] = []): void {
	const result = runBb(fixture, [...CONFIGURE_ARGV, ...extra, "--execute"]);
	expect(result.status).toBe(0);
}

export function opCalls(fixture: Fixture): string[] {
	const log = join(fixture.home, "op.log");
	return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
}

export function configPath(fixture: Fixture): string {
	return join(fixture.home, ".config", "monash-tools", "bitbucket", "credential-mappings.json");
}

export function expectNoSecrets(result: RunResult): void {
	for (const secret of [API_TOKEN, SERVICE_TOKEN]) {
		expect(result.stdout).not.toContain(secret);
		expect(result.stderr).not.toContain(secret);
	}
}

export function errorEnvelope(result: RunResult): { error: { code: string; message: string }; next_safe_action: string; retry_safety: string } {
	expect(result.stdout).toBe("");
	const lines = result.stderr.trim().split("\n");
	expect(lines).toHaveLength(1);
	return JSON.parse(lines[0]);
}

export function requireGenuineWrapper(): void {
	try { accessSync(WRAPPER_SOURCE, constants.X_OK); } catch { throw new Error(WRAPPER_MISSING_REPAIR); }
}
