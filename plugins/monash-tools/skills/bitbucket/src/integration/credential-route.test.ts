import { beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { API_TOKEN, CREDENTIAL_FIELD, configPath, configure, createFixture, DRAFT_CREATE_ARGV, EMAIL, EXPECTED_OP_CALLS, errorEnvelope, expectNoSecrets, opCalls, REPO, requireGenuineWrapper, runBb, SERVICE_TOKEN, USERNAME_FIELD, validItem, WORKSPACE } from "../credential-fixture.ts";

beforeAll(requireGenuineWrapper);

describe("configured credentials composed with the genuine dotfiles wrapper", () => {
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

	test("keeps a working directory .env out of the injected bb child", () => {
		const fixture = createFixture({ wrapper: true });
		configure(fixture);
		// The dotfiles checkout holds the wrapper's .env with a service-account token.
		const fromDotfiles = { ...fixture, cwd: join(fixture.home, "code", "dotfiles") };
		const result = runBb(fromDotfiles, DRAFT_CREATE_ARGV);
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
		expect(JSON.parse(result.stdout).credential_source).toBe("one_password_mapping");
		expect(opCalls(fixture)).toEqual(EXPECTED_OP_CALLS);
		expectNoSecrets(result);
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
});
