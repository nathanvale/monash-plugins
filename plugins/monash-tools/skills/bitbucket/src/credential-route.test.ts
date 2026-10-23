import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

// Process-level proof of the configured 1Password route. Every run spawns the
// packaged entry (dist/cli.js) inside an isolated HOME that holds a copy of the
// real dotfiles wrapper, a fake service-account token and a fake `op`. Nothing
// here reads a live secret or reaches Bitbucket.

const PACKAGED_CLI = join(import.meta.dir, "..", "dist", "cli.js");
const WRAPPER_SOURCE = join(homedir(), "code", "dotfiles", "bin", "with-one-password-token");
// Composition cases copy the genuine wrapper; without it they fail with this repair.
const WRAPPER_MISSING_REPAIR = `Genuine wrapper missing at ${WRAPPER_SOURCE}. Restore the dotfiles checkout on this host, then rerun these tests.`;
const wrapperAvailable = existsSync(WRAPPER_SOURCE);

// Independent oracle: fixture identities restated as literals, never derived from production code.
const WORKSPACE = "fixture-ws";
const REPO = "fixture-repo";
const ACCOUNT = "FIXTUREACCOUNT000000000001";
const VAULT = "fixturevault00000000000001";
const ITEM = "fixtureitem000000000000001";
const USERNAME_FIELD = "username";
const CREDENTIAL_FIELD = "credential";
const EMAIL = "agent@example.test";
const API_TOKEN = "ATATT-fixture-api-credential-9F";
const SERVICE_TOKEN = "ops_fixture_service_account_token_X1";

const CONFIGURE_ARGV = [
	"configure", "--workspace", WORKSPACE, "--op-account", ACCOUNT, "--op-vault", VAULT,
	"--op-item", ITEM, "--op-username-field", USERNAME_FIELD, "--op-credential-field", CREDENTIAL_FIELD,
];
const DRAFT_CREATE_ARGV = [
	"create", "--title", "Fixture draft", "--source", "feat/fixture", "--destination", "main",
	"--draft", "--workspace", WORKSPACE, "--repo", REPO,
];
const EXPECTED_OP_CALLS = [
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

interface Fixture {
	home: string;
	path: string;
	cwd: string;
}

interface RunResult {
	status: number | null;
	stdout: string;
	stderr: string;
}

const fixtures: string[] = [];

afterEach(() => {
	for (const directory of fixtures.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function validItem(overrides: Record<string, unknown> = {}, fields?: unknown[]): string {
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

function createFixture(options: { wrapper: boolean }): Fixture {
	const root = mkdtempSync(join(tmpdir(), "bb-credential-route-"));
	fixtures.push(root);
	const home = join(root, "home");
	const dotfiles = join(home, "code", "dotfiles");
	mkdirSync(join(dotfiles, "bin"), { recursive: true });
	spawnSync("git", ["init", "--quiet", dotfiles]);
	writeFileSync(join(dotfiles, ".gitignore"), ".env\n");
	writeFileSync(join(dotfiles, ".env"), `OP_SERVICE_ACCOUNT_TOKEN=${SERVICE_TOKEN}\n`, { mode: 0o600 });
	if (options.wrapper) {
		if (!wrapperAvailable) throw new Error(WRAPPER_MISSING_REPAIR);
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

function runBb(fixture: Fixture, argv: string[], extraEnvironment: Record<string, string> = {}): RunResult {
	const result = spawnSync(process.execPath, ["--no-install", PACKAGED_CLI, ...argv], {
		cwd: fixture.cwd,
		env: { HOME: fixture.home, PATH: fixture.path, ...extraEnvironment },
		encoding: "utf8",
		timeout: 30_000,
	});
	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function configure(fixture: Fixture, extra: string[] = []): void {
	const result = runBb(fixture, [...CONFIGURE_ARGV, ...extra, "--execute"]);
	expect(result.status).toBe(0);
}

function opCalls(fixture: Fixture): string[] {
	const log = join(fixture.home, "op.log");
	return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
}

function configPath(fixture: Fixture): string {
	return join(fixture.home, ".config", "monash-tools", "bitbucket", "credential-mappings.json");
}

function expectNoSecrets(result: RunResult): void {
	for (const secret of [API_TOKEN, SERVICE_TOKEN]) {
		expect(result.stdout).not.toContain(secret);
		expect(result.stderr).not.toContain(secret);
	}
}

function errorEnvelope(result: RunResult): { error: { code: string; message: string }; next_safe_action: string; retry_safety: string } {
	expect(result.stdout).toBe("");
	const lines = result.stderr.trim().split("\n");
	expect(lines).toHaveLength(1);
	return JSON.parse(lines[0]);
}

describe("configured credential mapping through the packaged entry", () => {
	// Cases built with { wrapper: true } prove composition with the genuine wrapper.
	test("previews, then saves only the declared nonsecret mapping", () => {
		const fixture = createFixture({ wrapper: false });
		const preview = runBb(fixture, CONFIGURE_ARGV);
		expect(preview.status).toBe(0);
		expect(preview.stderr).toBe("");
		const previewEnvelope = JSON.parse(preview.stdout);
		expect(previewEnvelope.changed_state).toBe("preview");
		expect(previewEnvelope.effect).toBe("local");
		expect(existsSync(configPath(fixture))).toBe(false);

		const saved = runBb(fixture, [...CONFIGURE_ARGV, "--execute"]);
		expect(saved.status).toBe(0);
		expect(JSON.parse(saved.stdout).changed_state).toBe("complete");
		expect(JSON.parse(readFileSync(configPath(fixture), "utf8"))).toEqual({
			contract_id: "bitbucket.credential-mappings",
			schema_version: "1",
			mappings: [{
				workspace: WORKSPACE,
				op_account: ACCOUNT,
				op_vault: VAULT,
				op_item: ITEM,
				op_username_field: USERNAME_FIELD,
				op_credential_field: CREDENTIAL_FIELD,
			}],
		});
		expect(statSync(configPath(fixture)).mode & 0o777).toBe(0o600);
		expect(opCalls(fixture)).toEqual([]);
	});

	test("rejects secret-shaped or reference-shaped mapping values without saving", () => {
		const fixture = createFixture({ wrapper: false });
		for (const [flag, value] of [["--op-item", SERVICE_TOKEN], ["--op-vault", `op://${VAULT}`], ["--op-credential-field", "has space"]]) {
			const argv = [...CONFIGURE_ARGV];
			argv[argv.indexOf(flag) + 1] = value;
			const result = runBb(fixture, [...argv, "--execute"]);
			expect(result.status).toBe(2);
			expect(errorEnvelope(result).error.code).toBe("usage_error");
			expect(result.stderr).not.toContain(SERVICE_TOKEN);
		}
		expect(existsSync(configPath(fixture))).toBe(false);
	});

	test("injects the API credential into a normal bb invocation without exposing secrets", () => {
		const fixture = createFixture({ wrapper: true });
		configure(fixture);
		const result = runBb(fixture, DRAFT_CREATE_ARGV);
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
		const envelope = JSON.parse(result.stdout);
		expect(envelope.command).toBe("create");
		expect(envelope.changed_state).toBe("preview");
		expect(envelope.target).toBe(`${WORKSPACE}/${REPO}`);
		expect(envelope.credential_source).toBe("one_password_mapping");
		expect(envelope.data.request.body.draft).toBe(true);
		expect(opCalls(fixture)).toEqual(EXPECTED_OP_CALLS);
		expectNoSecrets(result);
		const savedConfig = readFileSync(configPath(fixture), "utf8");
		expect(savedConfig).not.toContain(API_TOKEN);
		expect(savedConfig).not.toContain(EMAIL);
	});

	test("asserts the configured Bitbucket email before injection", () => {
		const fixture = createFixture({ wrapper: true });
		configure(fixture, ["--bitbucket-email", "other@example.test"]);
		const result = runBb(fixture, DRAFT_CREATE_ARGV);
		expect(result.status).toBe(1);
		expect(errorEnvelope(result).error.code).toBe("credential_username_mismatch");
		expect(opCalls(fixture)).toEqual(EXPECTED_OP_CALLS.slice(0, 2));
		expectNoSecrets(result);
	});

	test("keeps explicit caller credentials and ambiguity rejection ahead of the mapping", () => {
		const fixture = createFixture({ wrapper: false });
		configure(fixture);
		const explicit = runBb(fixture, DRAFT_CREATE_ARGV, { BITBUCKET_EMAIL: EMAIL, BITBUCKET_API_TOKEN: "caller-token" });
		expect(explicit.status).toBe(0);
		const envelope = JSON.parse(explicit.stdout);
		expect(envelope.changed_state).toBe("preview");
		expect(envelope.credential_source).toBeUndefined();

		const ambiguous = runBb(fixture, DRAFT_CREATE_ARGV, { BITBUCKET_EMAIL: EMAIL, BITBUCKET_API_TOKEN: "caller-token", BB_ACCESS_TOKEN: "bearer" });
		expect(ambiguous.status).toBe(1);
		expect(errorEnvelope(ambiguous).error.code).toBe("auth_ambiguous");

		const partial = runBb(fixture, DRAFT_CREATE_ARGV, { BITBUCKET_EMAIL: EMAIL });
		expect(partial.status).toBe(1);
		expect(errorEnvelope(partial).error.code).toBe("auth_missing");
		expect(opCalls(fixture)).toEqual([]);
	});

	test("names the configure repair when no mapping is saved", () => {
		const fixture = createFixture({ wrapper: false });
		const result = runBb(fixture, DRAFT_CREATE_ARGV);
		expect(result.status).toBe(1);
		const envelope = errorEnvelope(result);
		expect(envelope.error.code).toBe("auth_missing");
		expect(envelope.next_safe_action).toContain("bb configure");
		expect(opCalls(fixture)).toEqual([]);
	});

	test("scopes a mapping to its workspace", () => {
		const fixture = createFixture({ wrapper: false });
		configure(fixture);
		const argv = [...DRAFT_CREATE_ARGV];
		argv[argv.indexOf("--workspace") + 1] = "another-ws";
		const result = runBb(fixture, argv);
		expect(result.status).toBe(1);
		const envelope = errorEnvelope(result);
		expect(envelope.error.code).toBe("credential_mapping_missing");
		expect(envelope.next_safe_action).toContain("--workspace another-ws");
		expect(opCalls(fixture)).toEqual([]);
	});

	test("reports wrapper custody failure with its redacted code", () => {
		const fixture = createFixture({ wrapper: true });
		configure(fixture);
		chmodSync(join(fixture.home, "code", "dotfiles", ".env"), 0o644);
		const result = runBb(fixture, DRAFT_CREATE_ARGV);
		expect(result.status).toBe(1);
		const envelope = errorEnvelope(result);
		expect(envelope.error.code).toBe("credential_custody_blocked");
		expect(envelope.error.message).toContain("token-file-mode");
		expect(opCalls(fixture)).toEqual([]);
		expectNoSecrets(result);
	});

	test("refuses a service account that serves another 1Password account", () => {
		const fixture = createFixture({ wrapper: true });
		configure(fixture);
		writeFileSync(join(fixture.home, "op-fixture", "whoami.json"), JSON.stringify({ account_uuid: "OTHERACCOUNT00000000000002", user_type: "SERVICE_ACCOUNT" }));
		const result = runBb(fixture, DRAFT_CREATE_ARGV);
		expect(result.status).toBe(1);
		expect(errorEnvelope(result).error.code).toBe("credential_account_mismatch");
		expect(opCalls(fixture)).toEqual(EXPECTED_OP_CALLS.slice(0, 1));
	});

	test("reports precise item shape failures without echoing field values", () => {
		const cases: Array<[string, string]> = [
			[validItem({ category: "LOGIN" }), "category"],
			[validItem({}, [{ id: USERNAME_FIELD, type: "STRING", value: EMAIL }]), "credential_field"],
			[validItem({}, [{ id: USERNAME_FIELD, type: "STRING", value: "not-an-email" }, { id: CREDENTIAL_FIELD, type: "CONCEALED", value: API_TOKEN }]), "username_field"],
			[validItem({}, [{ id: USERNAME_FIELD, type: "STRING", value: EMAIL }, { id: CREDENTIAL_FIELD, type: "CONCEALED", value: SERVICE_TOKEN }]), "credential_field"],
		];
		for (const [item, reason] of cases) {
			const fixture = createFixture({ wrapper: true });
			configure(fixture);
			writeFileSync(join(fixture.home, "op-fixture", "item.json"), item);
			const result = runBb(fixture, DRAFT_CREATE_ARGV);
			expect(result.status).toBe(1);
			const envelope = errorEnvelope(result);
			expect(envelope.error.code).toBe("credential_item_shape_invalid");
			expect(envelope.error.message).toContain(reason);
			expect(opCalls(fixture)).toEqual(EXPECTED_OP_CALLS.slice(0, 2));
			expectNoSecrets(result);
			expect(result.stderr).not.toContain("not-an-email");
		}
	});

	test("refuses a duplicate mapped field ID before injection, whatever its type", () => {
		// Independent oracle: a concealed decoy that must never reach any stream or the bb child argv.
		const concealedDecoy = "concealed-username-decoy-7Z";
		const cases: Array<[unknown[], string]> = [
			[[
				{ id: USERNAME_FIELD, type: "CONCEALED", value: concealedDecoy },
				{ id: USERNAME_FIELD, type: "STRING", value: EMAIL },
				{ id: CREDENTIAL_FIELD, type: "CONCEALED", value: API_TOKEN },
			], "username_field"],
			[[
				{ id: USERNAME_FIELD, type: "STRING", value: EMAIL },
				{ id: CREDENTIAL_FIELD, type: "STRING", value: concealedDecoy },
				{ id: CREDENTIAL_FIELD, type: "CONCEALED", value: API_TOKEN },
			], "credential_field"],
		];
		for (const [fields, reason] of cases) {
			const fixture = createFixture({ wrapper: true });
			configure(fixture);
			writeFileSync(join(fixture.home, "op-fixture", "item.json"), validItem({}, fields));
			const result = runBb(fixture, DRAFT_CREATE_ARGV);
			expect(result.status).toBe(1);
			const envelope = errorEnvelope(result);
			expect(envelope.error.code).toBe("credential_item_shape_invalid");
			expect(envelope.error.message).toContain(reason);
			// No `read` call means inject never ran, so no bb child received any argv.
			expect(opCalls(fixture)).toEqual(EXPECTED_OP_CALLS.slice(0, 2));
			expect(result.stdout).not.toContain(concealedDecoy);
			expect(result.stderr).not.toContain(concealedDecoy);
			expectNoSecrets(result);
		}
	});

	test("classifies unreadable item and failed injection as blocked setup", () => {
		const unreadable = createFixture({ wrapper: true });
		configure(unreadable);
		rmSync(join(unreadable.home, "op-fixture", "item.json"));
		const itemResult = runBb(unreadable, DRAFT_CREATE_ARGV);
		expect(itemResult.status).toBe(1);
		expect(errorEnvelope(itemResult).error.code).toBe("credential_item_unreadable");

		const injection = createFixture({ wrapper: true });
		configure(injection);
		rmSync(join(injection.home, "op-fixture", "read.txt"));
		const injectResult = runBb(injection, DRAFT_CREATE_ARGV);
		expect(injectResult.status).toBe(1);
		const envelope = errorEnvelope(injectResult);
		expect(envelope.error.code).toBe("credential_injection_failed");
		expect(envelope.retry_safety).toBe("same_input_safe");
		expect(injectResult.stderr).not.toContain("fixture refuses");
	});

	test("keeps unknown-outcome retry safety when an executed write cannot be launched", () => {
		const fixture = createFixture({ wrapper: true });
		configure(fixture);
		rmSync(join(fixture.home, "op-fixture", "read.txt"));
		const result = runBb(fixture, ["merge", "78", "--execute", "--workspace", WORKSPACE, "--repo", REPO]);
		expect(result.status).toBe(1);
		const envelope = errorEnvelope(result);
		expect(envelope.error.code).toBe("credential_injection_failed");
		expect(envelope.retry_safety).toBe("inspect_before_retry");
	});

	test("reports a missing wrapper as an actionable setup failure before any op call", () => {
		const fixture = createFixture({ wrapper: false });
		configure(fixture);
		const result = runBb(fixture, DRAFT_CREATE_ARGV);
		expect(result.status).toBe(1);
		const envelope = errorEnvelope(result);
		expect(envelope.error.code).toBe("credential_wrapper_missing");
		expect(envelope.error.message).toContain("~/code/dotfiles/bin/with-one-password-token");
		expect(envelope.next_safe_action).toContain("with-one-password-token check");
		expect(envelope.retry_safety).toBe("same_input_safe");
		expect(opCalls(fixture)).toEqual([]);
	});

	test("rejects an unsafe or malformed saved mapping", () => {
		const unsafe = createFixture({ wrapper: false });
		configure(unsafe);
		chmodSync(configPath(unsafe), 0o666);
		const unsafeResult = runBb(unsafe, DRAFT_CREATE_ARGV);
		expect(unsafeResult.status).toBe(1);
		expect(errorEnvelope(unsafeResult).error.code).toBe("credential_config_unsafe");

		const malformed = createFixture({ wrapper: false });
		configure(malformed);
		writeFileSync(configPath(malformed), "{broken", { mode: 0o600 });
		const malformedResult = runBb(malformed, DRAFT_CREATE_ARGV);
		expect(malformedResult.status).toBe(1);
		expect(errorEnvelope(malformedResult).error.code).toBe("credential_config_invalid");
		expect(opCalls(unsafe)).toEqual([]);
		expect(opCalls(malformed)).toEqual([]);
	});
});
