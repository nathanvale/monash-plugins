# Monash Foundry launcher

`monash-foundry` is the human-first entry point for launching either native
Codex or native Claude Code through the configured Monash Foundry route. It is
an exec launcher, not a proxy or an agent orchestrator. The current process
working directory, native harness homes, skills, hooks, sessions, and history
remain in place.

## Usage

```text
monash-foundry
monash-foundry [--config PATH] [--dry-run] codex  [-- NATIVE_ARGS...]
monash-foundry [--config PATH] [--dry-run] claude [-- NATIVE_ARGS...]
monash-foundry [--config PATH] check
monash-foundry --help
```

With no command, a TTY offers Codex, Claude Code, or Cancel. A non-TTY prints
help and does not launch an agent. Native arguments must follow `--`; they are
passed as an argv list without shell evaluation, so paths and arguments with
spaces retain their meaning.

Examples:

```sh
monash-foundry codex
monash-foundry claude -- --continue
monash-foundry --dry-run codex -- exec --ignore-user-config --ephemeral
monash-foundry check
```

`--dry-run` validates and displays a redacted launch plan. It does not invoke
Azure CLI, resolve a 1Password value, or make a provider request. It reports
auth and model health as unknown. `check` performs local diagnostics and an
Azure CLI account check for the Claude route, but no model request.

## Config contract

The coordinator provides `config.json` beside this executable. `--config PATH`
selects another file. The accepted shape is deliberately small:

```json
{
  "tenant": "azure-tenant-uuid",
  "subscription": "subscription-name-or-id",
  "codex": {
    "base_url": "https://RESOURCE.openai.azure.com/openai/v1",
    "deployment": "codex-deployment",
    "credential_ref": "<one-password-reference>"
  },
  "claude": {
    "resource": "foundry-resource",
    "opus": "claude-opus-deployment",
    "sonnet": "claude-sonnet-deployment",
    "haiku": "claude-haiku-deployment"
  },
  "commands": {
    "codex": "/optional/test/codex",
    "claude": "/optional/test/claude",
    "with_one_password_token": "/optional/test/with-one-password-token",
    "az": "/optional/test/az"
  }
}
```

`commands` is optional and exists to support process tests with fake
executables. Relative command paths are resolved from the current working
directory. Without an explicit path, the launcher checks `~/.local/bin` first,
then noninteractive `PATH`; it does not source shell profiles.

Unknown config keys are rejected. The launcher never reads a credential value
from JSON or from a credential environment override.
The Codex endpoint must use HTTPS on `*.openai.azure.com` with the `/openai/v1`
path and no user information, query or fragment. Rejected endpoints never reach
the credential wrapper.

The tenant must be the verified Azure tenant UUID. Set `claude.opus` to `null`
when no Opus deployment exists; the launcher then rejects `--model opus` rather
than mapping it to Sonnet. Current defaults are the verified GPT-5.5 and Sonnet
4.6 deployments. An interactive switch to an undeployed model still fails at
Foundry; this tool never provisions a deployment.

## Codex route

The launcher removes inherited personal and conflicting provider settings,
including `CODEX_HOME`, then invokes the existing wrapper:

```text
with-one-password-token inject AZURE_OPENAI_API_KEY <credential_ref> -- \
  /usr/bin/env TERM=<original-or-xterm-256color> [present-public-HERDR-vars] codex ...
```

The credential reference is passed to the wrapper; the secret is injected only
into the child process. Codex receives explicit `-c` overrides for:

- the `monash_foundry` custom provider;
- the configured Azure base URL and deployment;
- `wire_api="responses"`;
- `env_key="AZURE_OPENAI_API_KEY"`;
- `requires_openai_auth=false`;
- `model_reasoning_effort="medium"`; and
- `service_tier="default"`.

The bundled `codex-models.json` supplies the matching Codex 0.153.4 GPT-5.5
metadata, preventing an incompatible Azure `/models` discovery request. It
does not change the inference endpoint or provider. Regenerate from the pinned
official source with `python3 tools/foundry/refresh_codex_catalog.py >
tools/foundry/codex-models.json`. Requalify the catalogue when upgrading Codex.

Native Codex `--config` or `-c`, `--profile` or `-p`, `--oss`, and
`--local-provider`, `--remote`, and `--remote-auth-token-env` arguments are rejected because they could change provider,
home, or routing selection. `--model` or `-m` is accepted only when its value
is exactly the configured deployment. Other native arguments are preserved.

The wrapper process receives only its supported base environment: `HOME`,
`PATH`, `LANG`, `LC_ALL`, and `TMPDIR`. The `/usr/bin/env` hop restores
`TERM`, defaulting to `xterm-256color`, plus present `COLORTERM`,
`TERM_PROGRAM`, and the allowlisted `HERDR_ENV`, `HERDR_SOCKET_PATH`,
`HERDR_SESSION`, `HERDR_WORKSPACE_ID`, `HERDR_TAB_ID`, and `HERDR_PANE_ID`
values. `CODEX_SESSION_ID` and arbitrary environment variables are never
forwarded through this hop.

If the wrapper cannot resolve the configured credential, launch stops at the
wrapper boundary. Its repair output must remain non-secret.

The installed wrapper and its broker custody are live prerequisites. A broker
sign-in compatibility failure is an installation or custody issue, not a
launcher route that this file attempts to repair.

## Claude Code route

The launcher removes inherited Anthropic API credentials, Foundry API keys and
auth tokens, base URLs, model overrides, Azure OpenAI credentials including
namespaced Monash keys, Bedrock settings, Vertex settings, and both retired
home variables. It sets only the native Foundry route:

```text
CLAUDE_CODE_USE_FOUNDRY=1
ANTHROPIC_FOUNDRY_RESOURCE=<resource>
ANTHROPIC_DEFAULT_OPUS_MODEL=<opus>
ANTHROPIC_DEFAULT_SONNET_MODEL=<sonnet>
ANTHROPIC_DEFAULT_HAIKU_MODEL=<haiku>
```

Authentication uses the native Azure default credential chain after removing
inherited credential-chain selectors and service-account tokens. The launcher checks
the current default account with `az account show`, verifies the configured
subscription name or ID, exact tenant ID, enabled state, and default-account path, and stops
with this repair action when the check fails:

```text
az login --tenant <tenant> && az account set --subscription <subscription>
```

Claude 2.1.266 does not support selecting only AzureCliCredential with
`AZURE_TOKEN_CREDENTIALS`. Account preflight and a successful native request are
separate proof boundaries; do not infer one from the other.

The launcher adds a fixed command-line `--settings` environment block. It pins
the Foundry route and Azure CLI cache path and blanks competing auth/provider
values so user/project/local settings cannot restore them. Other settings,
including hooks and skills, continue to load. Organizational managed settings
outrank these command-line settings and must be checked during host qualification.

Claude `--settings` arguments are rejected because they could replace the
provider environment. Cloud/environment and fallback-model flags are also
rejected. A caller may choose `--model` or `-m` only with
`opus`, `sonnet`, `haiku`, or one of the three configured deployment values.
When no model is selected, the launcher explicitly passes the configured
Sonnet deployment so personal defaults cannot win.

## Output and ownership

Before a real exec, the launcher writes one concise line to stderr:

```text
host=<host> agent=<codex|claude> provider=<provider> deployment=<deployment>
```

It never prints secret values, credential output, or forwarded native argument
values. `exec` preserves the native process and exit code, allowing Herdr to
observe the intended Codex or Claude process directly.

Exit codes are `0` for success, cancellation, help, or a passing check, `2`
for usage/config errors, `3` for launch prerequisites or diagnostics, and `130`
for Ctrl-C. Native exit codes are inherited after `exec`.

Herdr entry wiring, installation, `config.json`, tests, live provider proof,
and Ledger closeout are coordinator-owned.
