"""Public-process tests. Synthetic child observations are independent oracles.

These checks prove routing and refusal, not hosted model or real broker behavior.
Run: python3 -m unittest discover -s tools/foundry -p 'test_*.py' -v
"""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


LAUNCHER = Path(__file__).with_name("monash-foundry")
OBSERVED_ENV = (
    "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL",
    "ANTHROPIC_FOUNDRY_API_KEY", "ANTHROPIC_FOUNDRY_AUTH_TOKEN",
    "ANTHROPIC_FOUNDRY_BASE_URL", "ANTHROPIC_FOUNDRY_RESOURCE",
    "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL", "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "OPENAI_API_KEY",
    "OPENAI_BASE_URL", "AZURE_OPENAI_API_KEY", "AZURE_OPENAI_API_KEY_MONASH",
    "OP_SERVICE_ACCOUNT_TOKEN",
    "AZURE_TOKEN_CREDENTIALS", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET",
    "AZURE_FEDERATED_TOKEN_FILE", "AZURE_CLIENT_CERTIFICATE_PATH",
    "AZURE_CLIENT_CERTIFICATE_PASSWORD", "AZURE_CLIENT_SEND_CERTIFICATE_CHAIN",
    "AZURE_USERNAME", "AZURE_PASSWORD", "AZURE_AUTHORITY_HOST",
    "AZURE_ADDITIONALLY_ALLOWED_TENANTS", "IDENTITY_ENDPOINT", "IDENTITY_HEADER",
    "MSI_ENDPOINT", "MSI_SECRET",
)


class LauncherProcessTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="foundry process test ")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.capture = self.root / "child.json"
        self.wrapper_capture = self.root / "wrapper.json"
        self.az_capture = self.root / "az.json"
        self.exit_control = self.root / "native-exit"
        self.broker_failure = self.root / "broker-failure"
        self.child = self.script("native-agent", f'''
import json, os, sys
from pathlib import Path
Path({str(self.capture)!r}).write_text(json.dumps({{
    "argv": sys.argv[1:], "cwd": os.getcwd(),
    "env": {{key: os.environ[key] for key in {OBSERVED_ENV!r} if key in os.environ}}
}}))
control = Path({str(self.exit_control)!r})
raise SystemExit(int(control.read_text()) if control.exists() else 0)
''')
        self.wrapper = self.script("credential-wrapper", f'''
import json, os, sys
from pathlib import Path
Path({str(self.wrapper_capture)!r}).write_text(json.dumps(sys.argv[1:]))
if Path({str(self.broker_failure)!r}).exists():
    print("Credential unavailable. Check the credential wrapper.", file=sys.stderr)
    raise SystemExit(7)
if len(sys.argv) < 6 or sys.argv[1] != "inject" or sys.argv[4] != "--":
    raise SystemExit(8)
child_env = {{key: os.environ[key] for key in ("HOME", "PATH", "LANG", "LC_ALL", "TMPDIR") if key in os.environ}}
child_env[sys.argv[2]] = "synthetic-child-key"
os.execvpe(sys.argv[5], sys.argv[5:], child_env)
''')
        self.az = self.script("azure-cli", '''
import json, os, sys
from pathlib import Path
Path(os.environ["FOUNDRY_TEST_AZ_CAPTURE"]).write_text(json.dumps(sys.argv[1:]))
if os.environ.get("FOUNDRY_TEST_AZ_FAIL"):
    print("Please run az login", file=sys.stderr)
    raise SystemExit(1)
account = {"name": "test-subscription", "id": "test-subscription-id",
           "tenantId": "test-tenant-id", "state": "Enabled", "isDefault": True}
print(json.dumps([account] if "list" in sys.argv else account))
''')
        self.config = {
            "tenant": "test-tenant-id",
            "subscription": "test-subscription",
            "codex": {"base_url": "https://example.openai.azure.com/openai/v1",
                      "deployment": "test-codex-deployment",
                      "credential_ref": "op://API Credentials/TEST/credential"},
            "claude": {"resource": "test-claude-resource", "opus": "test-opus",
                       "sonnet": "test-sonnet", "haiku": "test-haiku"},
            "commands": {"codex": str(self.child), "claude": str(self.child),
                         "with_one_password_token": str(self.wrapper), "az": str(self.az)},
        }
        self.config_file = self.root / "config.json"
        self.save_config()
        self.env = dict(os.environ)
        for key in OBSERVED_ENV:
            self.env.pop(key, None)
        self.env.update({
            "FOUNDRY_TEST_CAPTURE": str(self.capture),
            "FOUNDRY_TEST_WRAPPER_CAPTURE": str(self.wrapper_capture),
            "FOUNDRY_TEST_AZ_CAPTURE": str(self.az_capture),
            "ANTHROPIC_API_KEY": "synthetic-personal-secret",
            "ANTHROPIC_AUTH_TOKEN": "synthetic-personal-secret",
            "ANTHROPIC_BASE_URL": "https://unwanted.example",
            "ANTHROPIC_FOUNDRY_API_KEY": "synthetic-personal-secret",
            "ANTHROPIC_FOUNDRY_AUTH_TOKEN": "synthetic-personal-secret",
            "ANTHROPIC_FOUNDRY_BASE_URL": "https://unwanted.example",
            "CLAUDE_CODE_USE_BEDROCK": "1", "CLAUDE_CODE_USE_VERTEX": "1",
            "OPENAI_API_KEY": "synthetic-personal-secret",
            "OPENAI_BASE_URL": "https://unwanted.example",
            "AZURE_OPENAI_API_KEY": "synthetic-personal-secret",
            "AZURE_OPENAI_API_KEY_MONASH": "synthetic-personal-secret",
            "OP_SERVICE_ACCOUNT_TOKEN": "synthetic-personal-secret",
        })
        for key in OBSERVED_ENV[OBSERVED_ENV.index("AZURE_TOKEN_CREDENTIALS"):]:
            self.env[key] = "synthetic-personal-secret"

    def script(self, name, body):
        path = self.root / name
        path.write_text(f"#!{sys.executable}\n" + body)
        path.chmod(0o700)
        return path

    def save_config(self):
        self.config_file.write_text(json.dumps(self.config))

    def run_cli(self, *args, extra_env=None):
        env = self.env.copy()
        env.update(extra_env or {})
        result = subprocess.run(
            [sys.executable, str(LAUNCHER), "--config", str(self.config_file), *args],
            cwd=self.root, env=env, input="", text=True, capture_output=True, timeout=10,
        )
        self.assertNotIn("synthetic-personal-secret", result.stdout + result.stderr)
        self.assertNotIn("synthetic-child-key", result.stdout + result.stderr)
        return result

    def child_result(self):
        self.assertTrue(self.capture.exists(), "native child was not executed")
        return json.loads(self.capture.read_text())

    def test_help_is_side_effect_free(self):
        result = self.run_cli("--help")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("codex", result.stdout)
        self.assertIn("claude", result.stdout)
        self.assertFalse(self.capture.exists())
        self.assertFalse(self.wrapper_capture.exists())

    def test_noninteractive_menu_does_not_launch(self):
        result = self.run_cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.capture.exists())

    def test_dry_run_never_calls_credentials_azure_or_native(self):
        for agent in ("codex", "claude"):
            with self.subTest(agent=agent):
                result = self.run_cli("--dry-run", agent)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(agent, result.stdout + result.stderr)
                self.assertFalse(self.wrapper_capture.exists())
                self.assertFalse(self.az_capture.exists())
                self.assertFalse(self.capture.exists())

    def test_codex_provider_credential_scope_and_literal_arguments(self):
        prompt = "literal words 'quoted' $(must-not-run)"
        result = self.run_cli("codex", "--", "exec", "--ephemeral", prompt)
        self.assertEqual(result.returncode, 0, result.stderr)
        child = self.child_result()
        self.assertTrue(Path(child["cwd"]).samefile(self.root), "launcher changed working directory")
        self.assertIn(prompt, child["argv"])
        self.assertIn("exec", child["argv"])
        assignments = [child["argv"][i + 1] for i, arg in enumerate(child["argv"][:-1]) if arg == "-c"]
        config = {key.strip(): value.strip().strip('"') for key, value in (item.split("=", 1) for item in assignments)}
        self.assertEqual(config["model_provider"], "monash_foundry")
        self.assertEqual(config["model_providers.monash_foundry.base_url"], "https://example.openai.azure.com/openai/v1")
        self.assertEqual(config["model_providers.monash_foundry.wire_api"], "responses")
        self.assertEqual(config["model_providers.monash_foundry.env_key"], "AZURE_OPENAI_API_KEY")
        self.assertEqual(config["model"], "test-codex-deployment")
        self.assertEqual(child["env"], {"AZURE_OPENAI_API_KEY": "synthetic-child-key"})
        wrapper = json.loads(self.wrapper_capture.read_text())
        self.assertEqual(wrapper[:4], ["inject", "AZURE_OPENAI_API_KEY", "op://API Credentials/TEST/credential", "--"])

    def test_claude_native_foundry_is_explicit_and_has_no_personal_auth(self):
        result = self.run_cli("claude", "--", "-p", "Return a marker")
        self.assertEqual(result.returncode, 0, result.stderr)
        child = self.child_result()
        self.assertEqual(child["env"], {
            "CLAUDE_CODE_USE_FOUNDRY": "1", "ANTHROPIC_FOUNDRY_RESOURCE": "test-claude-resource",
            "ANTHROPIC_DEFAULT_OPUS_MODEL": "test-opus", "ANTHROPIC_DEFAULT_SONNET_MODEL": "test-sonnet",
            "ANTHROPIC_DEFAULT_HAIKU_MODEL": "test-haiku",
        })
        self.assertIn("test-sonnet", child["argv"])
        self.assertFalse(self.wrapper_capture.exists())
        self.assertTrue(self.az_capture.exists())
        settings = json.loads(child["argv"][child["argv"].index("--settings") + 1])
        self.assertEqual(settings["env"]["CLAUDE_CODE_USE_FOUNDRY"], "1")
        self.assertEqual(settings["env"]["ANTHROPIC_FOUNDRY_RESOURCE"], "test-claude-resource")
        for key in ("ANTHROPIC_API_KEY", "ANTHROPIC_FOUNDRY_AUTH_TOKEN", "ANTHROPIC_BASE_URL",
                    "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "OP_SERVICE_ACCOUNT_TOKEN"):
            self.assertEqual(settings["env"][key], "")
        self.assertNotIn("CODEX_HOME", settings["env"])
        self.assertNotIn("CLAUDE_CONFIG_DIR", settings["env"])

    def test_missing_azure_login_stops_before_claude(self):
        result = self.run_cli("claude", extra_env={"FOUNDRY_TEST_AZ_FAIL": "1"})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("az login", result.stderr)
        self.assertFalse(self.capture.exists())

    def test_broker_failure_never_falls_back(self):
        self.broker_failure.write_text("fail")
        result = self.run_cli("codex")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.capture.exists())

    def test_provider_overrides_are_refused_before_broker(self):
        for override in (("-c", 'model_provider="openai"'), ("--profile", "personal"), ("--oss",),
                         ("--remote", "https://unwanted.example"), ("--remote-auth-token-env=OTHER",)):
            with self.subTest(override=override):
                result = self.run_cli("codex", "--", *override)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(self.wrapper_capture.exists())
                self.assertFalse(self.capture.exists())

    def test_claude_settings_override_is_refused(self):
        result = self.run_cli("claude", "--", "--settings", "untrusted.json")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.capture.exists())

    def test_claude_cloud_and_fallback_flags_are_refused(self):
        for option in ("--cloud", "--environment=personal", "--fallback-model=unknown"):
            with self.subTest(option=option):
                result = self.run_cli("claude", "--", option)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(self.capture.exists())
                self.assertFalse(self.az_capture.exists())

    def test_wrong_tenant_stops_before_claude(self):
        self.config["tenant"] = "wrong-tenant-id"
        self.save_config()
        result = self.run_cli("claude")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("tenant", result.stderr)
        self.assertFalse(self.capture.exists())

    def test_unavailable_opus_is_not_mapped_to_another_model(self):
        self.config["claude"]["opus"] = None
        self.save_config()
        result = self.run_cli("claude", "--", "--model", "opus")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.capture.exists())
        result = self.run_cli("claude")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("ANTHROPIC_DEFAULT_OPUS_MODEL", self.child_result()["env"])

    def test_native_exit_status_is_preserved(self):
        self.exit_control.write_text("19")
        result = self.run_cli("codex")
        self.assertEqual(result.returncode, 19, result.stderr)

    def test_missing_config_value_is_not_silently_defaulted(self):
        del self.config["codex"]["deployment"]
        self.save_config()
        result = self.run_cli("codex")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.wrapper_capture.exists())

    def test_non_azure_or_unsafe_endpoint_is_refused_before_credentials(self):
        for endpoint in ("https://attacker.example/openai/v1", "http://example.openai.azure.com/openai/v1",
                         "https://example.openai.azure.com/openai/v1?key=wrong",
                         "https://user@example.openai.azure.com/openai/v1", "https://example.openai.azure.com/other"):
            with self.subTest(endpoint=endpoint):
                self.config["codex"]["base_url"] = endpoint
                self.save_config()
                result = self.run_cli("codex")
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(self.wrapper_capture.exists())
                self.assertFalse(self.capture.exists())

    def test_unknown_cli_option_is_refused(self):
        result = self.run_cli("--not-an-option")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.capture.exists())


if __name__ == "__main__":
    unittest.main()
