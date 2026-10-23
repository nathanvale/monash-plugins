import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ACCOUNT, API_TOKEN, CONFIGURE_ARGV, CREDENTIAL_FIELD, configPath, configure, createFixture, DRAFT_CREATE_ARGV, EMAIL, errorEnvelope, expectNoSecrets, ITEM, opCalls, PUBLIC_ENTRIES, runBb, SERVICE_TOKEN, USERNAME_FIELD, VAULT, WORKSPACE } from "./credential-fixture.ts";

describe("configured credential mapping through the packaged entry", () => {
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

describe("API workspace mapping selection", () => {
	test("decodes an encoded workspace before selecting its saved mapping", () => {
		const fixture = createFixture({ wrapper: false });
		configure(fixture);
		for (const path of ["/repositories/fixture%2Dws/fixture-repo", "/workspaces/fixture%2Dws"]) {
			const result = runBb(fixture, ["api", path]);
			expect(result.status).toBe(1);
			expect(errorEnvelope(result).error.code).toBe("credential_wrapper_missing");
		}
		expect(opCalls(fixture)).toEqual([]);
	});

	test("classifies malformed workspace encoding before credential launch", () => {
		const fixture = createFixture({ wrapper: false });
		configure(fixture);
		const result = runBb(fixture, ["api", "/workspaces/fixture%ZZws"]);
		expect(result.status).toBe(2);
		expect(errorEnvelope(result).error.code).toBe("usage_error");
		expect(errorEnvelope(result).error.message).toContain("invalid percent encoding");
		expect(opCalls(fixture)).toEqual([]);
	});
});

describe("public entry environment", () => {
	test("ignores a working directory .env before routing at every public entry", () => {
		for (const entry of PUBLIC_ENTRIES) {
			const fixture = createFixture({ wrapper: false });
			writeFileSync(join(fixture.cwd, ".env"), `BITBUCKET_EMAIL=${EMAIL}\nBITBUCKET_API_TOKEN=${API_TOKEN}\nOP_SERVICE_ACCOUNT_TOKEN=${SERVICE_TOKEN}\n`);
			const result = runBb(fixture, DRAFT_CREATE_ARGV, {}, entry);
			expect(result.status).toBe(1);
			expect(errorEnvelope(result).error.code).toBe("auth_missing");
			expectNoSecrets(result);
			expect(opCalls(fixture)).toEqual([]);
		}
	});

	test("keeps caller-supplied API credentials at every public entry", () => {
		for (const entry of PUBLIC_ENTRIES) {
			const fixture = createFixture({ wrapper: false });
			const result = runBb(fixture, DRAFT_CREATE_ARGV, { BITBUCKET_EMAIL: EMAIL, BITBUCKET_API_TOKEN: API_TOKEN }, entry);
			expect(result.status).toBe(0);
			const envelope = JSON.parse(result.stdout);
			expect(envelope.changed_state).toBe("preview");
			expect(envelope.credential_source).toBeUndefined();
			expectNoSecrets(result);
		}
	});
});
