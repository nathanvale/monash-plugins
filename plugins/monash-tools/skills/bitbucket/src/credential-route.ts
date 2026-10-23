import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

/** Envelope value naming the configured 1Password route as the credential source. */
export const CREDENTIAL_SOURCE = "one_password_mapping";
/** Child-process marker set only by the configured route after injection. */
export const CREDENTIAL_SOURCE_VARIABLE = "BB_CREDENTIAL_SOURCE";

const CONFIG_CONTRACT_ID = "bitbucket.credential-mappings";
const CONFIG_SCHEMA_VERSION = "1";
const SAFE_SLUG = /^[A-Za-z0-9._-]+$/;
const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+$/;
const WRAPPER_ERROR = /^with-one-password-token:error:([a-z0-9-]+):/m;

/** One owner-approved, nonsecret binding from a Bitbucket workspace to a 1Password item. */
export interface CredentialMapping {
	workspace: string;
	op_account: string;
	op_vault: string;
	op_item: string;
	op_username_field: string;
	op_credential_field: string;
	bitbucket_email?: string;
}

interface CredentialConfig {
	contract_id: string;
	schema_version: string;
	mappings: CredentialMapping[];
}

type MappingKey = Exclude<keyof CredentialMapping, "bitbucket_email">;

/** Configure flag, saved key, accepted shape and the repair wording for a mismatch. */
const MAPPING_FIELDS: ReadonlyArray<readonly [string, MappingKey, RegExp, string]> = [
	["--workspace", "workspace", SAFE_SLUG, "a Bitbucket workspace slug"],
	["--op-account", "op_account", /^[A-Z0-9]{26}$/, "the 26-character account_uuid reported by op whoami"],
	["--op-vault", "op_vault", /^[a-z0-9]{26}$/, "a 26-character 1Password vault ID"],
	["--op-item", "op_item", /^[a-z0-9]{26}$/, "a 26-character 1Password item ID"],
	["--op-username-field", "op_username_field", /^[A-Za-z0-9_-]{1,64}$/, "a 1Password field ID"],
	["--op-credential-field", "op_credential_field", /^[A-Za-z0-9_-]{1,64}$/, "a 1Password field ID"],
];

/** Classified credential-route failure; the CLI renders it as its error envelope. */
export class CredentialRouteError extends Error {
	constructor(
		readonly code: string,
		message: string,
		readonly nextSafeAction: string,
		readonly retrySafety: "same_input_safe" | "inspect_before_retry" = "same_input_safe",
	) {
		super(message);
	}
}

const CONFIGURE_REPAIR = "Run bb help configure, then pass the exact owner-approved IDs.";

/** Resolve the saved-mapping file from XDG_CONFIG_HOME or HOME. */
export function credentialConfigPath(environment: Record<string, string | undefined>): string | undefined {
	const xdg = environment.XDG_CONFIG_HOME;
	const base = xdg && isAbsolute(xdg) ? xdg : environment.HOME ? join(environment.HOME, ".config") : undefined;
	return base && join(base, "monash-tools", "bitbucket", "credential-mappings.json");
}

/**
 * Build a mapping from configure flags, refusing anything that is not an exact nonsecret ID.
 *
 * @param flag - Reads one configure flag value
 * @returns The validated mapping to preview or save
 */
export function buildMapping(flag: (name: string) => string | undefined): CredentialMapping {
	const mapping: Partial<CredentialMapping> = {};
	for (const [name, key, shape, description] of MAPPING_FIELDS) {
		const value = flag(name);
		if (!value) throw new CredentialRouteError("usage_error", `Missing required flag: ${name}.`, CONFIGURE_REPAIR);
		if (!shape.test(value)) throw new CredentialRouteError("usage_error", `${name} must be ${description}; never a secret or op:// reference.`, CONFIGURE_REPAIR);
		mapping[key] = value;
	}
	const email = flag("--bitbucket-email");
	if (email !== undefined && !EMAIL_SHAPE.test(email)) throw new CredentialRouteError("usage_error", "--bitbucket-email must be an email address.", CONFIGURE_REPAIR);
	return email === undefined ? mapping as CredentialMapping : { ...mapping as CredentialMapping, bitbucket_email: email };
}

function configInvalid(path: string, detail: string): CredentialRouteError {
	return new CredentialRouteError(
		"credential_config_invalid",
		`Saved credential mappings are invalid: ${detail}.`,
		`Move ${path} aside, then rerun bb configure with the approved mapping.`,
	);
}

function isMapping(value: unknown): value is CredentialMapping {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	const allowed = new Set<string>([...MAPPING_FIELDS.map(([, key]) => key), "bitbucket_email"]);
	if (Object.keys(record).some((key) => !allowed.has(key))) return false;
	if (!MAPPING_FIELDS.every(([, key, shape]) => typeof record[key] === "string" && shape.test(record[key] as string))) return false;
	return record.bitbucket_email === undefined || (typeof record.bitbucket_email === "string" && EMAIL_SHAPE.test(record.bitbucket_email));
}

function assertSafeConfigFile(path: string): void {
	const stats = lstatSync(path);
	const owner = process.getuid?.();
	if (!stats.isFile() || (stats.mode & 0o022) !== 0 || (owner !== undefined && stats.uid !== owner)) {
		throw new CredentialRouteError(
			"credential_config_unsafe",
			"Saved credential mappings must be a regular file owned by you and not group- or world-writable.",
			`Inspect ${path}; restore owner-only permissions or rerun bb configure with the approved mapping.`,
		);
	}
}

function parseConfig(path: string): CredentialConfig {
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw configInvalid(path, "not valid JSON");
	}
	const config = parsed as Partial<CredentialConfig> | null;
	if (!config || config.contract_id !== CONFIG_CONTRACT_ID || config.schema_version !== CONFIG_SCHEMA_VERSION) throw configInvalid(path, "unknown contract or schema version");
	if (!Array.isArray(config.mappings) || !config.mappings.every(isMapping)) throw configInvalid(path, "a mapping has an unsupported shape");
	if (new Set(config.mappings.map((mapping) => mapping.workspace)).size !== config.mappings.length) throw configInvalid(path, "a workspace is mapped twice");
	return config as CredentialConfig;
}

/** Load saved mappings, or undefined when none have been saved. */
export function loadCredentialConfig(path: string | undefined): CredentialMapping[] | undefined {
	if (!path || !existsSync(path)) return undefined;
	assertSafeConfigFile(path);
	return parseConfig(path).mappings;
}

/**
 * Preview or atomically save one workspace mapping with owner-only permissions.
 *
 * @returns Whether an existing mapping for the workspace is replaced
 */
export function saveCredentialMapping(path: string, mapping: CredentialMapping, execute: boolean): { replaces: boolean } {
	if (!execute) return { replaces: (loadCredentialConfig(path) ?? []).some((item) => item.workspace === mapping.workspace) };
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const lock = `${path}.lock`;
	try {
		mkdirSync(lock, { mode: 0o700 });
	} catch (error) {
		if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
		throw new CredentialRouteError(
			"credential_config_busy",
			"Another configure transaction holds the credential mapping lock.",
			`Inspect ${lock} and active bb configure processes. Retry after the writer finishes; remove an abandoned lock only after confirming no writer is active.`,
		);
	}
	try {
		// Keep the read, merge, and rename under the same cross-process lock.
		const existing = loadCredentialConfig(path) ?? [];
		const replaces = existing.some((item) => item.workspace === mapping.workspace);
		const config: CredentialConfig = {
			contract_id: CONFIG_CONTRACT_ID,
			schema_version: CONFIG_SCHEMA_VERSION,
			mappings: [...existing.filter((item) => item.workspace !== mapping.workspace), mapping],
		};
		const temporary = join(lock, "mapping.json");
		writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" });
		renameSync(temporary, path);
		return { replaces };
	} finally {
		rmSync(lock, { recursive: true });
	}
}

/** Select the mapping that serves a workspace; a workspace-free call needs exactly one mapping. */
export function selectMapping(mappings: CredentialMapping[], workspace: string | undefined): CredentialMapping {
	if (workspace !== undefined) {
		const mapping = mappings.find((item) => item.workspace === workspace);
		if (mapping) return mapping;
		throw new CredentialRouteError(
			"credential_mapping_missing",
			`No saved 1Password mapping serves workspace ${workspace}.`,
			`Obtain the approved mapping for this workspace, then run bb configure --workspace ${workspace} with its IDs. Do not list 1Password to find one.`,
		);
	}
	if (mappings.length === 1) return mappings[0];
	throw new CredentialRouteError(
		"credential_mapping_ambiguous",
		"Several workspace mappings are saved and this call names no workspace.",
		"Use a /repositories/<workspace>/... or /workspaces/<workspace>/... path, or invoke bb with caller credentials.",
	);
}

interface Captured {
	exitCode: number;
	stdout: string;
	stderr: string;
}

/** The wrapper scrubs its own environment; pass it only basic process metadata. */
function wrapperEnvironment(environment: Record<string, string | undefined>): Record<string, string> {
	const names = ["HOME", "PATH", "LANG", "LC_ALL", "TMPDIR"];
	return Object.fromEntries(names.flatMap((name) => environment[name] === undefined ? [] : [[name, environment[name] as string]]));
}

async function runCaptured(command: string[], environment: Record<string, string>, cwd: string): Promise<Captured> {
	const child = Bun.spawn(command, { cwd, env: environment, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
	const [exitCode, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
	return { exitCode, stdout, stderr };
}

function wrapperCode(stderr: string): string | undefined {
	return stderr.match(WRAPPER_ERROR)?.[1];
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
	try {
		const value: unknown = JSON.parse(text);
		return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
	} catch {
		return undefined;
	}
}

/** Everything the route needs to launch the CLI again behind the wrapper. */
export interface CredentialLaunch {
	mapping: CredentialMapping;
	environment: Record<string, string | undefined>;
	cwd: string;
	argv: string[];
	repository?: { workspace: string; repo: string };
	executesWrite: boolean;
	runtimePath: string;
	cliPath: string;
	forwardStderr: (text: string) => void;
}

interface RouteContext {
	launch: CredentialLaunch;
	wrapper: string;
	environment: Record<string, string>;
}

function resolveWrapper(environment: Record<string, string | undefined>): string {
	const wrapper = environment.HOME ? join(environment.HOME, "code", "dotfiles", "bin", "with-one-password-token") : undefined;
	try {
		if (wrapper) {
			accessSync(wrapper, constants.X_OK);
			return wrapper;
		}
	} catch {
		// Reported below with the same repair as an unset HOME.
	}
	throw new CredentialRouteError(
		"credential_wrapper_missing",
		"The 1Password token wrapper is not installed at ~/code/dotfiles/bin/with-one-password-token.",
		"Restore the dotfiles checkout on this host, run with-one-password-token check, then rerun bb.",
	);
}

async function checkCustody(context: RouteContext): Promise<void> {
	const result = await runCaptured([context.wrapper, "check"], context.environment, context.launch.cwd);
	if (result.exitCode === 0 && parseJsonObject(result.stdout.trim())?.status === "ok") return;
	throw new CredentialRouteError(
		"credential_custody_blocked",
		`with-one-password-token check is blocked: ${wrapperCode(result.stderr) ?? "unclassified"}.`,
		"Run with-one-password-token check for its redacted repair and fix custody through the dotfiles owner. Never source or copy its token file.",
	);
}

async function verifyAccount(context: RouteContext): Promise<void> {
	const result = await runCaptured([context.wrapper, "op", "whoami", "--format", "json"], context.environment, context.launch.cwd);
	const identity = result.exitCode === 0 ? parseJsonObject(result.stdout) : undefined;
	if (!identity) {
		throw new CredentialRouteError(
			"credential_account_unverified",
			`The scoped service account identity could not be read: ${wrapperCode(result.stderr) ?? "op whoami failed"}.`,
			"Confirm the scoped service-account token is current with the credential owner, then rerun bb.",
		);
	}
	if (identity.account_uuid !== context.launch.mapping.op_account) {
		throw new CredentialRouteError(
			"credential_account_mismatch",
			"The scoped service account does not serve the mapped 1Password account.",
			"Confirm the approved account_uuid with the credential owner, then rerun bb configure for this workspace.",
		);
	}
}

/** The only field carrying a mapped ID, whatever its type; a duplicate ID yields none. */
function soleField(fields: Array<Record<string, unknown>>, id: string, type: string): unknown {
	const matches = fields.filter((field) => field?.id === id);
	return matches.length === 1 && matches[0].type === type ? matches[0].value : undefined;
}

/** Validate the item and return the username from the same field that passed validation. */
function validateItem(record: Record<string, unknown>, mapping: CredentialMapping): { failure: string } | { email: string } {
	const fields = Array.isArray(record.fields) ? record.fields as Array<Record<string, unknown>> : [];
	if (record.id !== mapping.op_item || (record.vault as Record<string, unknown> | undefined)?.id !== mapping.op_vault) return { failure: "item_identity" };
	if (record.category !== "API_CREDENTIAL") return { failure: "category" };
	const email = soleField(fields, mapping.op_username_field, "STRING");
	if (typeof email !== "string" || !EMAIL_SHAPE.test(email)) return { failure: "username_field" };
	const credential = soleField(fields, mapping.op_credential_field, "CONCEALED");
	if (typeof credential !== "string" || !credential || /\s/.test(credential) || credential.startsWith("ops_")) return { failure: "credential_field" };
	return { email };
}

/** Read the fixed item once, validate its declared shapes, and keep only the nonsecret username. */
async function readUsername(context: RouteContext): Promise<string> {
	const { mapping } = context.launch;
	const result = await runCaptured([context.wrapper, "op", "item", "get", mapping.op_item, "--vault", mapping.op_vault, "--format", "json"], context.environment, context.launch.cwd);
	if (result.exitCode !== 0) {
		throw new CredentialRouteError(
			"credential_item_unreadable",
			`The mapped 1Password item could not be read: ${wrapperCode(result.stderr) ?? "op item get failed"}.`,
			"Confirm the scoped service account can read the mapped vault and item. Do not list vaults or items to find another.",
		);
	}
	const record = parseJsonObject(result.stdout);
	const validation = record ? validateItem(record, mapping) : { failure: "response" };
	if ("failure" in validation) {
		throw new CredentialRouteError(
			"credential_item_shape_invalid",
			`The mapped 1Password item failed the ${validation.failure} check.`,
			"Return the mapping to the credential owner: the item must be an API_CREDENTIAL with exactly one email STRING username field and exactly one single-line CONCEALED API credential field.",
		);
	}
	const { email } = validation;
	if (mapping.bitbucket_email !== undefined && email !== mapping.bitbucket_email) {
		throw new CredentialRouteError(
			"credential_username_mismatch",
			"The mapped item's username is not the configured Bitbucket account.",
			"Confirm the intended Bitbucket account with the credential owner, then rerun bb configure for this workspace.",
		);
	}
	return email;
}

function childArguments(launch: CredentialLaunch, email: string): string[] {
	const { mapping, repository } = launch;
	return [
		"inject", "BITBUCKET_API_TOKEN", `op://${mapping.op_vault}/${mapping.op_item}/${mapping.op_credential_field}`, "--",
		// The wrapper scrubs the caller environment, so nonsecret context is set after injection.
		"/usr/bin/env", `BITBUCKET_EMAIL=${email}`, `${CREDENTIAL_SOURCE_VARIABLE}=${CREDENTIAL_SOURCE}`,
		...(repository ? [`BB_WORKSPACE=${repository.workspace}`, `BB_REPO_SLUG=${repository.repo}`] : []),
		// Bun would otherwise reload the caller's cwd .env after the wrapper scrubbed it.
		launch.runtimePath, "--no-install", "--no-env-file", launch.cliPath, ...launch.argv,
	];
}

async function injectAndRun(context: RouteContext, email: string): Promise<number> {
	const { launch } = context;
	const child = Bun.spawn([context.wrapper, ...childArguments(launch, email)], {
		cwd: launch.cwd,
		env: context.environment,
		stdin: "inherit",
		stdout: "inherit",
		stderr: "pipe",
	});
	const [exitCode, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
	// A bb envelope means the child ran and already classified its own outcome.
	if (exitCode === 0 || stderr.includes("\"contract_id\":\"bitbucket.result\"")) {
		if (stderr.trim()) launch.forwardStderr(stderr.trimEnd());
		return exitCode;
	}
	const code = wrapperCode(stderr);
	const unknownWrite = launch.executesWrite && code === undefined;
	throw new CredentialRouteError(
		"credential_injection_failed",
		`Credential injection did not produce a bb result: ${code ?? `exit ${exitCode}`}.`,
		unknownWrite
			? "Inspect the affected Bitbucket resource before retrying; then confirm the mapped credential field with the credential owner."
			: "Confirm the mapped credential field with the credential owner, then rerun bb.",
		unknownWrite ? "inspect_before_retry" : "same_input_safe",
	);
}

/**
 * Run the requested bb command behind with-one-password-token using one saved mapping.
 *
 * @returns The child bb exit code after a successful launch
 */
export async function runWithMappedCredentials(launch: CredentialLaunch): Promise<number> {
	const context: RouteContext = {
		launch,
		wrapper: resolveWrapper(launch.environment),
		environment: wrapperEnvironment(launch.environment),
	};
	await checkCustody(context);
	await verifyAccount(context);
	const email = await readUsername(context);
	return injectAndRun(context, email);
}
